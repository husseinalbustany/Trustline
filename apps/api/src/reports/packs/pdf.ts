import { escapeHtml } from '../../exports/html.js';
import { wordDay, wordMonth } from '../../i18n/dates.js';
import { directionOf, pickText, type Locale, type Localized } from '../../i18n/locales.js';
import type { IndustryProfile } from '../../i18n/profiles.js';
import { dayOf, momentIn } from '../../i18n/time-zones.js';
import { REGISTER_VALUES } from '../../risks/export-wording.js';
import type { MeasureCode } from '../measures.js';
import { reportsWording } from '../wording/index.js';
import type { PackSection } from './content.js';
import { packWording } from './wording.js';

const FONT = `"Trustline Document", "DejaVu Sans", "Noto Sans", "Noto Naskh Arabic", sans-serif`;
const LRI = '⁦';
const FSI = '⁨';
const PDI = '⁩';

/** A CSS string: quotes, backslashes and line breaks escaped. */
const cssString = (text: string) => `"${text.replace(/[\\"]/g, (c) => `\\${c}`).replace(/[\n\r\f]/g, ' ')}"`;

/** Values set apart: codes left to right, words in their own direction (language review 12). */
const fill = (template: string, values: Record<string, string>, codes: string[] = []) =>
  template.replace(/\{([A-Za-z0-9]+)\}/g, (all, k: string) =>
    k in values ? (codes.includes(k) ? `${LRI}${values[k]}${PDI}` : `${FSI}${values[k]}${PDI}`) : all,
  );

type View = {
  number: string;
  month: string;
  unitName: Localized | null;
  asAt: Date | string;
  contentHash: string | null;
  issuedAt: Date | string | null;
  preparedBy: { name: Localized | string | null } | null;
  chair: { name: Localized | string | null } | null;
  committee?: { name: Localized } | null;
  meetingOn?: string | null;
  content: Record<string, unknown>;
  commentary: Record<string, Localized>;
};

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * An issued committee pack as one page of HTML for the shared renderer
 * (docs/specs/reports-and-measures.md, "Committee packs", PDF): made from
 * its frozen content, so that it reads the same every time. Every page's
 * margins carry the pack's number and month at the head, and at the foot
 * its number, page x of y, its content hash and "figures as at"; the
 * cover says who prepared it and which chair signed it. Nothing is loaded
 * from anywhere.
 */
export function packPdfHtml(input: { locale: Locale; profile?: IndustryProfile; defaultLocale: string; organization: Localized; zone: string; view: View; fontFaces: string }) {
  const { locale, view } = input;
  // In the client's profile's terms (docs/specs/industry-profiles.md, decision 9).
  const w = packWording(locale, input.profile);
  const r = reportsWording(locale, input.profile);
  const risk = REGISTER_VALUES[locale];
  const dir = directionOf(locale);
  const start = dir === 'rtl' ? 'right' : 'left';
  const end = dir === 'rtl' ? 'left' : 'right';
  const pick = (v: Localized | string | null | undefined) =>
    !v ? '' : typeof v === 'string' ? v : pickText(v, locale, input.defaultLocale);
  const e = escapeHtml;
  const c = input.view.content as Any;
  const sections = (c.sections ?? []) as PackSection[];
  const month = wordMonth(view.month, locale);
  const asAt = momentIn(new Date(view.asAt), input.zone);
  const hash = view.contentHash ?? '';
  const table = (heads: string[], rows: string[][]) =>
    rows.length === 0
      ? `<p>${e(w.incidents.none)}</p>`
      : `<table><thead><tr>${heads.map((h) => `<th scope="col">${e(h)}</th>`).join('')}</tr></thead><tbody>${rows
          .map((row) => `<tr>${row.map((cell) => `<td>${e(cell)}</td>`).join('')}</tr>`)
          .join('')}</tbody></table>`;
  const ref = (v: string) => `${LRI}${v}${PDI}`;
  const yesNo = (v: boolean | null | undefined) => (v === null || v === undefined ? w.notSet : v ? w.yes : w.no);
  const day = (iso: string | null | undefined) => (iso ? wordDay(iso.length > 10 ? dayOf(new Date(iso), input.zone) : iso, locale) : w.notSet);
  const commentary = (s: PackSection) => {
    const text = pick(view.commentary?.[s]);
    return text
      ? `<div class="commentary"><h3>${e(w.sections.commentary)}</h3>${text
          .split(/\n{2,}/)
          .map((p) => `<p>${e(p).replace(/\n/g, '<br>')}</p>`)
          .join('')}</div>`
      : '';
  };
  const count = (n: number | null, hidden?: boolean) => (hidden ? w.incidents.fewerThanFive : n === null ? w.notSet : String(n));

  const body: string[] = [];
  // The cover.
  const scope = view.unitName ? pick(view.unitName) : w.organization;
  body.push(`<section class="cover"><h1>${e(w.title)}</h1><p class="org">${e(pick(input.organization))}</p><table class="control">${[
    [w.cover.number, ref(view.number)],
    [w.cover.scope, scope],
    [w.cover.month, month],
    [w.cover.preparedBy, pick(view.preparedBy?.name)],
    [w.cover.committee, view.committee ? pick(view.committee.name) : w.notSet],
    [w.cover.meetingOn, view.meetingOn ? wordDay(view.meetingOn, locale) : w.notSet],
    [w.cover.chair, pick(view.chair?.name)],
    [w.cover.signedOn, view.issuedAt ? wordDay(dayOf(new Date(view.issuedAt), input.zone), locale) : w.notSet],
    [w.cover.asAt, asAt],
  ]
    .map(([k, v]) => `<tr><th scope="row">${e(k)}</th><td>${e(v)}</td></tr>`)
    .join('')}<tr><th scope="row">${e(w.cover.contentHash)}</th><td class="hash">${e(hash)}</td></tr></table>${
    view.committee && view.meetingOn
      ? `<p class="statement">${e(fill(w.reviewed, { committee: pick(view.committee.name), date: wordDay(view.meetingOn, locale) }))}</p>`
      : ''
  }${
    view.issuedAt ? `<p>${e(fill(w.signedBy, { name: pick(view.chair?.name), date: wordDay(dayOf(new Date(view.issuedAt), input.zone), locale) }))}</p>` : ''
  }</section>`);

  if (sections.includes('measures')) {
    const rows = ((c.measures ?? []) as Any[]).map((m) => {
      const last = m.months[m.months.length - 1];
      const value = (v: number | null) => (v === null || v === undefined ? w.measures.noFigure : m.valueUnit === 'percent' ? `${v}%` : String(v));
      return [
        r.measures[m.code as MeasureCode] ?? m.code,
        last ? value(last.value) : w.measures.noFigure,
        m.target === null ? w.notSet : value(m.target),
        last && last.met !== null && last.met !== undefined ? yesNo(last.met) : w.notJudged,
        (m.months as Any[]).map((x) => (x.value === null ? '–' : String(x.value))).join(' · '),
      ];
    });
    body.push(`<section><h2>${e(w.sections.measures)}</h2>${table([w.measures.measure, w.measures.latest, w.measures.target, w.measures.met, w.measures.trend], rows)}${commentary('measures')}</section>`);
  }

  if (sections.includes('incidents') && c.incidents) {
    const i = c.incidents as Any;
    const cat = (id: string) => pick(i.categories?.[id]) || id;
    const unit = (id: string) => pick(i.units?.[id]) || id;
    body.push(
      `<section><h2>${e(w.sections.incidents)}</h2><p>${e(fill(w.incidents.reported, { count: count(i.reported, i.reportedFewerThanFive) }, ['count']))}</p>${i.duplicates === undefined ? '' : `<p>${e(fill(w.incidents.duplicates, { count: count(i.duplicates, i.duplicatesFewerThanFive) }, ['count']))}</p>`}`,
      `<h3>${e(w.incidents.byType)}</h3>${table([w.incidents.byType, w.incidents.count], (i.byType as Any[]).map((x) => [r.types[x.type as keyof typeof r.types] ?? x.type, count(x.count, x.fewerThanFive)]))}`,
      `<h3>${e(w.incidents.byHarm)}</h3>${table([w.incidents.harm, w.incidents.count], (i.byHarm as Any[]).map((x) => [r.harm[x.level as keyof typeof r.harm] ?? x.level, count(x.count, x.fewerThanFive)]))}`,
      i.serious === undefined
        ? `<p>${e(fill(w.incidents.seriousCount, { count: count(i.seriousCount, i.seriousFewerThanFive) }, ['count']))}</p>`
        : `<h3>${e(w.incidents.serious)}</h3>${table(
        [w.incidents.reference, w.incidents.category, w.incidents.unit, w.incidents.harm, w.incidents.status, w.incidents.triagedOnTime, w.incidents.closeBy],
        (i.serious as Any[]).map((s) => [
          ref(s.reference),
          cat(s.categoryId),
          unit(s.orgUnitId),
          `${r.harm[s.harmLevel as keyof typeof r.harm] ?? s.harmLevel}${s.sentinel ? ` · ${w.incidents.sentinel}` : ''}`,
          w.incidents.statuses[s.status as keyof typeof w.incidents.statuses] ?? s.status,
          yesNo(s.triagedOnTime),
          day(s.closeDueAt),
        ]),
      )}`,
      `<h3>${e(w.incidents.overdue)}</h3>${table(
        [w.incidents.reference, w.incidents.status, w.incidents.due],
        (i.overdue as Any[]).map((o) => [ref(o.reference), w.incidents.overdueKind[o.kind as 'triage' | 'closure'], day(o.dueAt)]),
      )}`,
      `<h3>${e(fill(w.incidents.topCategories, { from: wordMonth(i.topCategoriesFrom, locale) }))}</h3>${table(
        [w.incidents.category, w.incidents.count, w.incidents.share],
        (i.topCategories as Any[]).map((t) => [cat(t.categoryId), count(t.count, t.fewerThanFive), t.share === null || t.share === undefined ? '' : `${t.share}%`]),
      )}`,
      `${commentary('incidents')}</section>`,
    );
  }

  if (sections.includes('documents') && c.documents) {
    const d = c.documents as Any;
    const title = (t: Localized | null) => (t ? pick(t) : w.documents.restricted);
    body.push(
      `<section><h2>${e(w.sections.documents)}</h2>`,
      `<h3>${e(w.documents.published)}</h3>${table([w.documents.number, w.documents.version, w.documents.titleCol], (d.published as Any[]).map((x) => [ref(x.number), String(x.version), title(x.title)]))}`,
      `<h3>${e(w.documents.retired)}</h3>${table([w.documents.number, w.documents.titleCol], (d.retired as Any[]).map((x) => [ref(x.number), title(x.title)]))}`,
      `<h3>${e(w.documents.dueForReview)}</h3>${table([w.documents.number, w.documents.titleCol, w.documents.reviewOn], (d.dueForReviewNextMonth as Any[]).map((x) => [ref(x.number), title(x.title), day(x.nextReviewOn)]))}`,
      `<p>${e(fill(w.documents.stepsOverdue, { count: String(d.approvalStepsOverdue) }, ['count']))}</p>${commentary('documents')}</section>`,
    );
  }

  if (sections.includes('risks') && c.risks) {
    const k = c.risks as Any;
    const band = (b: string | null) => (b ? (w.risks.bands[b as keyof typeof w.risks.bands] ?? b) : w.notSet);
    body.push(
      `<section><h2>${e(w.sections.risks)}</h2>`,
      `<h3>${e(w.risks.serious)}</h3>${table(
        [w.risks.reference, w.risks.titleCol, w.risks.unit, w.risks.current, w.risks.target, w.risks.direction, w.risks.standing, w.risks.review],
        (k.seriousRisks as Any[]).map((x) => [
          ref(x.reference),
          pick(x.title),
          pick(k.units?.[x.orgUnitId]) || w.organization,
          band(x.currentBand),
          band(x.targetBand),
          w.risks.directions[x.direction as keyof typeof w.risks.directions] ?? x.direction,
          risk[`standing.${x.standing}` as keyof typeof risk] ?? x.standing,
          x.review ? w.risks.reviews[x.review as 'overdue' | 'due'] : '',
        ]),
      )}`,
      `<h3>${e(w.risks.escalated)}</h3>${table([w.risks.reference, w.risks.current], (k.escalated as Any[]).map((x) => [ref(x.reference), band(x.band)]))}`,
      `<h3>${e(w.risks.deEscalated)}</h3>${table([w.risks.reference, w.risks.current], (k.deEscalated as Any[]).map((x) => [ref(x.reference), band(x.band)]))}`,
      // Packs frozen before closures were reported have none (quality review 4, R1).
      `<h3>${e(w.risks.closed)}</h3>${table(
        [w.risks.reference, w.risks.titleCol, w.risks.highest, w.risks.current, w.risks.basis],
        ((k.closed ?? []) as Any[]).map((x) => [
          ref(x.reference),
          pick(x.title),
          band(x.highestBand),
          band(x.currentBand),
          x.basis ? (w.risks.bases[x.basis as keyof typeof w.risks.bases] ?? x.basis) : w.notSet,
        ]),
      )}`,
      `<h3>${e(w.risks.acceptancesMade)}</h3>${table([w.risks.reference, w.risks.current, w.risks.until], (k.acceptancesMade as Any[]).map((x) => [ref(x.reference), band(x.band), day(x.untilOn)]))}`,
      `<h3>${e(w.risks.acceptancesLapsed)}</h3>${table([w.risks.reference, w.risks.current], (k.acceptancesLapsed as Any[]).map((x) => [ref(x.reference), band(x.band)]))}`,
      `<h3>${e(w.risks.overdueActions)}</h3>${table([w.risks.action, w.risks.risk, w.risks.dueOn], (k.overdueActions as Any[]).map((x) => [ref(x.reference), x.riskReference ? ref(x.riskReference) : '', day(x.dueOn)]))}`,
      c.beforeCommittees
        ? `<h3>${e(w.committees.title)}</h3>${table(
            [w.committees.reference, w.committees.committee, w.committees.since, w.committees.lastReviewed],
            ((c.beforeCommittees as Any).risks as Any[]).map((x) => [
              ref(x.reference),
              pick((c.beforeCommittees as Any).committees?.[x.committeeId]) || '',
              x.escalatedAt ? day(x.escalatedAt) : w.notSet,
              x.lastReviewedOn ? day(x.lastReviewedOn) : w.committees.never,
            ]),
          )}`
        : '',
      `${commentary('risks')}</section>`,
    );
  }

  if (sections.includes('training') && c.training) {
    const t = c.training as Any;
    const pct = (v: number | null) => (v === null || v === undefined ? w.notJudged : `${v}%`);
    body.push(
      `<section><h2>${e(w.sections.training)}</h2>`,
      `<h3>${e(w.training.byUnit)}</h3>${table(
        [w.training.unit, w.training.due, w.training.completed, w.training.share, w.training.overdue],
        [
          ...(t.byUnit as Any[]).map((u) => {
            const unit = u.unitId ? pick(t.units?.[u.unitId]) || u.unitId : w.training.noUnit;
            // Hidden from this reader (security review 26, item 5).
            if (u.fewerThanFive) return [unit, w.incidents.fewerThanFive, '', '', ''];
            return [unit, String(u.due), String(u.completed), pct(u.share), String(u.overdue)];
          }),
          ...((t.byUnit as Any[]).length > 0
            ? [
                t.total.fewerThanFive
                  ? [w.training.total, w.incidents.fewerThanFive, '', '', '']
                  : [w.training.total, String(t.total.due), String(t.total.completed), pct(t.total.share), String(t.total.overdue)],
              ]
            : []),
        ],
      )}`,
      `<h3>${e(w.training.expiring)}</h3>${table([w.training.course, w.training.people], (t.expiringNextMonth as Any[]).map((x) => [ref(x.code), count(x.count, x.fewerThanFive)]))}`,
      `${commentary('training')}</section>`,
    );
  }

  // Every source's actions (actions.md, "The measure"): counts, and the
  // overdue ones by reference.
  if (sections.includes('actions') && c.actions) {
    const a = c.actions as Any;
    const wa = w.actions;
    const row = (label: string, s: Any) => [
      label,
      String(s.open),
      String(s.overdue),
      String(s.weaker),
      String(s.completed),
      String(s.verifiedEffective),
      String(s.verifiedNotEffective),
    ];
    body.push(
      `<section><h2>${e(w.sections.actions)}</h2>`,
      `<h3>${e(wa.bySource)}</h3>${table(
        [wa.source, wa.open, wa.overdue, wa.weaker, wa.completed, wa.effective, wa.notEffective],
        [
          ...(a.bySource as Any[]).map((s) => row(wa.sources[s.source as keyof typeof wa.sources] ?? s.source, s)),
          ...((a.bySource as Any[]).length > 0 ? [row(wa.total, a.total)] : []),
        ],
      )}`,
      `<p>${e(fill(wa.moved, { count: String(a.dueDaysMoved) }))}</p>`,
      `<p>${e(fill(wa.checks, { count: String(a.checksToDo) }))}</p>`,
      `<h3>${e(wa.overdueList)}</h3>${table(
        [wa.reference, wa.source, wa.due],
        (a.overdue as Any[]).map((o) => [ref(o.reference), wa.sources[o.source as keyof typeof wa.sources] ?? o.source, day(o.dueOn)]),
      )}`,
      a.overdueMore > 0 ? `<p>${e(fill(wa.more, { count: String(a.overdueMore) }))}</p>` : '',
      `${commentary('actions')}</section>`,
    );
  }

  if (sections.includes('investigations') && c.investigations) {
    const v = c.investigations as Any;
    const wi = w.investigations;
    const yesNo = (b: boolean) => (b ? wi.yes : wi.no);
    const part = (heading: string, p: Any, heads: string[], row: (x: Any) => string[]) =>
      `<h3>${e(heading)}</h3><p>${e(fill(wi.count, { count: String(p.count) }, ['count']))}</p>${
        p.listHidden ? `<p>${e(wi.listHidden)}</p>` : p.count > 0 ? table(heads, (p.list as Any[]).map(row)) : ''
      }`;
    body.push(
      `<section><h2>${e(w.sections.investigations)}</h2>`,
      part(wi.opened, v.opened, [wi.reference, wi.sentinelEvent], (x) => [ref(x.reference), yesNo(x.sentinel)]),
      part(wi.approved, v.approved, [wi.reference, wi.onTime], (x) => [ref(x.reference), yesNo(x.onTime)]),
      part(wi.overdue, v.overdue, [wi.reference, wi.dueOn, wi.sentinelEvent], (x) => [ref(x.reference), day(x.dueOn), yesNo(x.sentinel)]),
      part(wi.sentinel, v.sentinelWithoutApproved, [wi.sentinelEvent, wi.deadline, wi.investigation], (x) => [
        ref(x.reference),
        day(x.deadline),
        x.investigation ? ref(x.investigation.reference) : wi.no,
      ]),
      `${commentary('investigations')}</section>`,
    );
  }

  // Actions from the committee (docs/specs/committees.md, decision 8): as
  // they stood when the pack was sent to its chair.
  if (c.committeeActions) {
    const k = c.committeeActions as Any;
    const wc = w.committeeActions;
    const list = (k.overdueList as Any[]).map((x) => [ref(x.reference), pick(x.title), pick(x.owner), day(x.dueOn), ref(x.meeting)]);
    body.push(
      `<section><h2>${e(wc.title)}</h2><p>${e(fill(wc.asAt, { time: momentIn(new Date(k.asAt), input.zone) }))}</p>`,
      `<table class="control">${[
        [wc.open, String(k.open)],
        [wc.overdue, String(k.overdue)],
        [wc.completed, String(k.completedInMonth)],
      ]
        .map(([x, v]) => `<tr><th scope="row">${e(x)}</th><td>${e(v)}</td></tr>`)
        .join('')}</table>`,
      list.length === 0 ? `<p>${e(wc.none)}</p>` : table([wc.reference, wc.action, wc.owner, wc.due, wc.meeting], list),
      // Packs sent before (quality review 8, should-fix 2) have no such list.
      ...((k.recordsDiscussed as Any[] | undefined)?.length
        ? [`<h3>${e(wc.recordsDiscussed)}</h3>`, table([wc.record, wc.meeting, wc.heldOn], (k.recordsDiscussed as Any[]).map((x) => [ref(x.reference), ref(x.meeting), day(x.meetingOn)]))]
        : []),
      '</section>',
    );
  }

  const box = `font-family: ${FONT}; font-size: 8pt; line-height: 1.35; color: #000; direction: ${dir};`;
  const pageOf = w.pageOf
    .split(/(\{page\}|\{pages\})/)
    .filter((p) => p !== '')
    .map((p) => (p === '{page}' ? 'counter(page)' : p === '{pages}' ? 'counter(pages)' : cssString(p)))
    .join(' ');
  return [
    '<!doctype html>',
    `<html lang="${locale}" dir="${dir}">`,
    '<head>',
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:">`,
    `<title>${e(`${view.number} · ${w.title}`)}</title>`,
    '<style>',
    input.fontFaces,
    `@page {
  size: A4;
  margin: 20mm 14mm 24mm;
  @top-${start} { content: ${cssString(fill(w.head, { number: view.number, month }, ['number']))}; ${box} text-align: start; }
  @top-${end} { content: ${cssString(pick(input.organization))}; ${box} text-align: ${end}; }
  @bottom-${start} { content: ${cssString(fill(w.foot, { number: view.number, hash: hash.slice(0, 16), asAt }, ['number', 'hash', 'asAt']))}; ${box} text-align: start; vertical-align: top; }
  @bottom-${end} { content: ${pageOf}; ${box} text-align: ${end}; vertical-align: top; white-space: nowrap; }
}`,
    `body { font-family: ${FONT}; font-size: 9.5pt; line-height: 1.4; color: #000; margin: 0; }
h1 { font-size: 16pt; margin: 0 0 2mm; }
h2 { font-size: 12pt; margin: 6mm 0 2mm; break-after: avoid; }
h3 { font-size: 10pt; margin: 4mm 0 1.5mm; break-after: avoid; }
.org { font-size: 11pt; margin: 0 0 5mm; }
.statement { font-weight: 700; margin: 4mm 0 2mm; }
table { border-collapse: collapse; width: 100%; margin-block-end: 2mm; }
th, td { text-align: start; vertical-align: top; padding-block: 0.8mm; padding-inline: 1.5mm; border-block-end: 0.2mm solid #999; }
thead th { border-block-end: 0.4mm solid #000; }
tr { break-inside: avoid; }
/* A reference or number reads whole. */
td:first-child { white-space: nowrap; }
.control { width: auto; }
.control th { white-space: nowrap; }
.hash { font-family: "DejaVu Sans Mono", monospace; font-size: 8pt; direction: ltr; unicode-bidi: isolate; overflow-wrap: anywhere; }
.cover { break-after: page; }
.commentary { border-inline-start: 1mm solid #555; padding-inline-start: 3mm; margin-block: 3mm; }`,
    '</style>',
    '</head>',
    '<body>',
    ...body,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}
