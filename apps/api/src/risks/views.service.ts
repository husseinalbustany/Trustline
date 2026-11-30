import { BadRequestException, Injectable } from '@nestjs/common';
import { and, asc, count, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import { actions, riskCategories, riskControls, riskIncidentLinks, risks, users } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { pickText, SUPPORTED_LOCALES, type Locale, type Localized } from '../i18n/locales.js';
import { csv, csvFileName } from '../policies/csv.js';
import { copyOf, matrixInUse, namesOf, standingOf, summaryOf, todayOf } from './common.js';
import type { BandCode } from './defaults.js';
import { REGISTER_COLUMNS, REGISTER_HEADINGS, REGISTER_VALUES, type RegisterHeading, type RegisterValue } from './export-wording.js';
import type { RegisterExportInput, RiskFilters } from './input.js';
import type { Matrix } from './matrix.js';
import { copyColumnsOf, orderOf, RiskRegisterService } from './register.service.js';
import { riskViewerOf, type RiskViewer } from './visibility.js';

/** The most rows a file holds, as for the document list. */
export const REGISTER_EXPORT_MAX_ROWS = 50_000;
/** The most risks a printed register lists; the rest are counted. */
export const REGISTER_PRINT_MAX_ROWS = 1_000;
/** How many of a risk's actions the printed register lists (quality review 4, S2). */
export const PRINTED_ACTIONS = 5;

/** The filters as the trail keeps them: the search text never, only that there was one. */
export function auditedRiskFilters({ q, ...rest }: Omit<RiskFilters, 'sort'> & { sort?: string }) {
  return { ...rest, search: q ? { used: true, length: q.length } : { used: false } };
}

/**
 * The register as a whole (step 8 of docs/specs/risk-management.md): the
 * heat map, the CSV file and the print, each over exactly the risks the
 * list gives under the same filters (`RiskRegisterService.filters`), so
 * that a cell's count is the list's total for that cell. Read only, and
 * as the caller may read: `visibility.ts` decides, as everywhere.
 */
@Injectable()
export class RiskViewsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
    private readonly register: RiskRegisterService,
  ) {}

  /**
   * The heat map: how many risks have their rating of `rating` (current by
   * default) in each cell of the matrix in use, with its band; how many are
   * not rated so (`unrated`, a proposal with no current rating), and how
   * many are rated on an earlier version whose cell the map cannot show
   * (`otherVersion`). `total` is the list's total under the same filters.
   */
  heatMap(auth: AuthContext, input: RiskFilters) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const viewer = await riskViewerOf(tx, auth);
      const matrix = await matrixInUse(tx);
      return this.heatMapIn(tx, auth, viewer, matrix, input);
    });
  }

  private async heatMapIn(tx: Transaction, auth: AuthContext, viewer: RiskViewer, matrix: Matrix, input: RiskFilters) {
    const where = this.register.filters(viewer, input, todayOf(auth), matrix.id);
    const copy = copyColumnsOf(input.rating);
    const groups = await tx
      .select({ likelihood: copy.likelihood, impact: copy.impact, matrixId: copy.matrixId, n: count() })
      .from(risks)
      .innerJoin(riskCategories, eq(riskCategories.id, risks.categoryId))
      .where(where)
      .groupBy(copy.likelihood, copy.impact, copy.matrixId);
    const inCell = new Map<string, number>();
    let total = 0;
    let unrated = 0;
    let otherVersion = 0;
    for (const g of groups) {
      total += g.n;
      if (g.likelihood === null || g.impact === null || g.matrixId === null) unrated += g.n;
      else if (g.matrixId !== matrix.id) otherVersion += g.n;
      else inCell.set(`${g.likelihood}:${g.impact}`, (inCell.get(`${g.likelihood}:${g.impact}`) ?? 0) + g.n);
    }
    return {
      rating: input.rating,
      matrix: {
        id: matrix.id,
        version: matrix.version,
        likelihood: matrix.likelihood.map((l) => ({ level: l.level, label: l.label })),
        impact: matrix.impact.map((l) => ({ level: l.level, label: l.label })),
        bands: matrix.bands.map((b) => ({ code: b.code, name: b.name })),
      },
      // Likelihood from the highest, impact from the lowest, as the grid
      // reads (the screen mirrors it in Arabic).
      cells: [...matrix.cells]
        .sort((a, b) => b.likelihood - a.likelihood || a.impact - b.impact)
        .map((c) => ({ likelihood: c.likelihood, impact: c.impact, band: c.band, count: inCell.get(`${c.likelihood}:${c.impact}`) ?? 0 })),
      total,
      unrated,
      otherVersion,
    };
  }

  /** The language of a file: the one asked for, else the caller's, else the client's. */
  private async fileLocale(tx: Transaction, auth: AuthContext, asked: Locale | undefined): Promise<Locale> {
    const ours = (l: string | null | undefined): l is Locale =>
      !!l && auth.tenant.locales.includes(l) && (SUPPORTED_LOCALES as readonly string[]).includes(l);
    if (asked) {
      if (!ours(asked)) throw new BadRequestException({ code: 'language_mismatch' });
      return asked;
    }
    const [me] = await tx.select({ locale: users.preferredLocale }).from(users).where(eq(users.id, auth.user.id));
    if (ours(me?.locale)) return me.locale;
    return ours(auth.tenant.defaultLocale) ? auth.tenant.defaultLocale : 'en';
  }

  /**
   * What a surveyor reads on paper beside each risk (quality review 4, S2):
   * its controls in force with their effectiveness, and a short list of its
   * actions (open and in progress first, then by due day; at most
   * PRINTED_ACTIONS, with how many there are), never cancelled ones. Only
   * for risks the caller reads in full (`visible`), as the list's rows are.
   */
  private async detailsOf(tx: Transaction, ids: string[]) {
    const controls = ids.length
      ? await tx
          .select({ riskId: riskControls.riskId, description: riskControls.description, effectiveness: riskControls.effectiveness })
          .from(riskControls)
          .where(and(inArray(riskControls.riskId, ids), eq(riskControls.active, true)))
          .orderBy(asc(riskControls.createdAt), asc(riskControls.id))
      : [];
    const acts = ids.length
      ? await tx
          .select({ riskId: actions.riskId, reference: actions.reference, title: actions.title, status: actions.status, dueOn: actions.dueOn })
          .from(actions)
          .where(and(inArray(actions.riskId, ids), ne(actions.status, 'cancelled')))
          .orderBy(sql`${actions.status} in ('open', 'in_progress') desc`, asc(actions.dueOn), asc(actions.reference))
      : [];
    const out = new Map<string, { controls: { description: Localized; effectiveness: string }[]; actions: { reference: string; title: Localized; status: string; dueOn: string }[]; actionsTotal: number }>();
    for (const id of ids) out.set(id, { controls: [], actions: [], actionsTotal: 0 });
    for (const c of controls) out.get(c.riskId)!.controls.push({ description: c.description, effectiveness: c.effectiveness });
    for (const a of acts) {
      const d = out.get(a.riskId!)!;
      d.actionsTotal += 1;
      if (d.actions.length < PRINTED_ACTIONS) d.actions.push({ reference: a.reference, title: a.title, status: a.status, dueOn: a.dueOn });
    }
    return out;
  }

  /** How many incidents are linked to each risk, while the incidents module is on. */
  private async linkCounts(tx: Transaction, auth: AuthContext, ids: string[]) {
    if (!auth.tenant.modules.includes('incidents') || ids.length === 0) return null;
    const rows = await tx
      .select({ riskId: riskIncidentLinks.riskId, n: count() })
      .from(riskIncidentLinks)
      .where(and(inArray(riskIncidentLinks.riskId, ids), isNull(riskIncidentLinks.removedAt)))
      .groupBy(riskIncidentLinks.riskId);
    return new Map(rows.map((r) => [r.riskId, r.n]));
  }

  /**
   * The register as a CSV file (`csv.ts`): the risks of the list under its
   * filters and order, at most 50,000, in the language asked for (one of
   * the client's), the caller's or the client's. Headings and values from
   * `export-wording.ts`; band names are the client's. Audited as
   * `risks_exported`, with the filters but not the search text.
   */
  exportRegister(auth: AuthContext, input: RegisterExportInput) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const viewer = await riskViewerOf(tx, auth);
      const matrix = await matrixInUse(tx);
      const locale = await this.fileLocale(tx, auth, input.locale);
      const { locale: _locale, sort, ...filters } = input;
      const today = todayOf(auth);
      const where = this.register.filters(viewer, filters, today, matrix.id);
      const rows = await this.register.rows(tx, today, where, orderOf(sort), REGISTER_EXPORT_MAX_ROWS);
      const names = await namesOf(tx, {
        people: rows.map((r) => r.ownerId),
        units: rows.map((r) => r.orgUnitId),
        categories: rows.map((r) => r.categoryId),
        committees: rows.map((r) => r.escalatedToCommitteeId),
      });
      const links = await this.linkCounts(tx, auth, rows.map((r) => r.id));
      const details = await this.detailsOf(tx, rows.map((r) => r.id));
      const pick = (text: Localized | null | undefined) => (text ? pickText(text, locale, auth.tenant.defaultLocale) : null);
      const words = REGISTER_VALUES[locale];
      const headings = REGISTER_HEADINGS[locale];
      const bandName = new Map(matrix.bands.map((b) => [b.code, b.name]));
      const band = (code: string | null) => (code ? pick(bandName.get(code as BandCode)) : null);
      const body = csv(
        REGISTER_COLUMNS.map((c) => headings[c]),
        rows.map((r) => {
          const ratings = Object.fromEntries(
            (['inherent', 'current', 'target'] as const).flatMap((kind) => {
              const c = copyOf(r, kind);
              return [
                [`${kind}Likelihood`, c?.likelihood ?? null],
                [`${kind}Impact`, c?.impact ?? null],
                [`${kind}Score`, c?.score ?? null],
                [`${kind}Band`, band(c?.band ?? null)],
              ];
            }),
          );
          const standing = standingOf(r, r.toleranceBand, r.openActions);
          const d = details.get(r.id)!;
          const value: Record<RegisterHeading, string | number | null> = {
            reference: r.reference,
            title: pick(r.title),
            cause: pick(r.cause),
            // "Description (effectiveness); …" and "Reference: title (state, due day); …".
            controls:
              d.controls.map((c) => `${pick(c.description)} (${words[`effectiveness.${c.effectiveness}` as RegisterValue]})`).join('; ') || null,
            actions:
              d.actions.map((a) => `${a.reference}: ${pick(a.title)} (${words[`action.${a.status}` as RegisterValue]}, ${a.dueOn})`).join('; ') || null,
            unit: r.orgUnitId ? pick(names.units[r.orgUnitId]) : words.wholeOrganization,
            category: pick(names.categories[r.categoryId]),
            owner: pick(names.people[r.ownerId]),
            status: words[`status.${r.status}`],
            ...(ratings as Record<string, string | number | null>),
            tolerance: band(r.toleranceBand),
            standing: standing ? words[`standing.${standing}`] : null,
            treatment: r.treatment ? words[`treatment.${r.treatment}`] : null,
            targetOn: r.targetOn,
            openActions: r.openActions,
            overdueActions: r.overdueActions,
            lastReviewedOn: r.lastReviewedOn,
            nextReviewOn: r.nextReviewOn,
            committee: r.escalatedToCommitteeId ? pick(names.committees[r.escalatedToCommitteeId]) : null,
            acceptedUntil: r.acceptedUntil,
            linkedIncidents: links ? (links.get(r.id) ?? 0) : null,
          } as Record<RegisterHeading, string | number | null>;
          return REGISTER_COLUMNS.map((c) => value[c]);
        }),
      );
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'risks_exported', 'tenant', auth.tenant.id, {
        filters: auditedRiskFilters({ ...filters, sort }),
        locale,
        rows: rows.length,
      });
      return { body, fileName: csvFileName('risk-register', today) };
    });
  }

  /**
   * What the printed register shows (A4 landscape on the screen's side):
   * the organization, the filters as asked, the day, the heat map with its
   * figures, and the risks of the list in its order, at most 1,000
   * (`truncated` says when there are more), with the names they need.
   */
  printRegister(auth: AuthContext, input: Omit<RegisterExportInput, 'locale'>) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const viewer = await riskViewerOf(tx, auth);
      const matrix = await matrixInUse(tx);
      const { sort, ...filters } = input;
      const today = todayOf(auth);
      const heatMap = await this.heatMapIn(tx, auth, viewer, matrix, filters);
      const where = this.register.filters(viewer, filters, today, matrix.id);
      const rows = await this.register.rows(tx, today, where, orderOf(sort), REGISTER_PRINT_MAX_ROWS);
      const details = await this.detailsOf(tx, rows.map((r) => r.id));
      return {
        organization: auth.tenant.name,
        printedOn: today,
        filters: input,
        heatMap,
        // The row as listed, with what a surveyor reads on paper (S2).
        items: rows.map((r) => ({
          ...summaryOf(r, today, matrix.id),
          cause: r.cause,
          treatment: r.treatment,
          targetOn: r.targetOn,
          ...details.get(r.id)!,
        })),
        total: heatMap.total,
        truncated: heatMap.total > rows.length,
        ...(await namesOf(tx, {
          people: rows.map((r) => r.ownerId),
          units: [...rows.map((r) => r.orgUnitId), filters.unitId && filters.unitId !== 'whole' ? filters.unitId : null],
          categories: [...rows.map((r) => r.categoryId), filters.categoryId ?? null],
          committees: [...rows.map((r) => r.escalatedToCommitteeId), filters.committeeId ?? null],
        })),
      };
    });
  }

  /**
   * What the printed page of one risk shows: the risk as its reader sees
   * it on its page (in full, or the summary an action's owner reads), with
   * the organization and the day, and nothing to do (`moves` left out).
   * 404 as for the page.
   */
  printRisk(auth: AuthContext, id: string) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const viewer = await riskViewerOf(tx, auth);
      const { moves: _moves, ...view } = await this.register.view(tx, auth, viewer, id);
      return { ...view, organization: auth.tenant.name, printedOn: todayOf(auth) };
    });
  }
}
