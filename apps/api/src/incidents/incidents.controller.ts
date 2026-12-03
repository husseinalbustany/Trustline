import {
  BadRequestException,
  ForbiddenException,
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import {
  incidentChannel,
  incidentCommentVisibility,
  incidentHarmLevel,
  incidentStatus,
  incidentType,
} from '../database/schema.js';
import {
  requirePermission,
  SessionGuard,
  type AuthedRequest,
} from '../identity/session.guard.js';
import { optionalText, text } from '../i18n/text.js';
import { shiftDay, startOfDay } from '../i18n/time-zones.js';
import { IncidentAiSources } from './ai-sources.service.js';
import { IncidentCategoriesService } from './categories.service.js';
import { IncidentsService } from './incidents.service.js';
import { IncidentRecords } from './records.service.js';
import { SUPPORTED_LOCALES } from '../i18n/locales.js';
import { CSV_CONTENT_TYPE } from '../policies/csv.js';
import { MOVE_KINDS } from './status.js';
import { parseReport, reportSchema } from './report-input.js';
import { ForModule } from '../subscriptions/module.decorator.js';

const flag = z.enum(['true', 'false']).transform((v) => v === 'true');

/** The revision of the incident the caller was looking at, if they say. */
const revision = z.number().int().min(1).optional();

// An empty value in the address (`?status=`) means the filter is not set.
const blankAsUnset = (query: unknown) =>
  query && typeof query === 'object'
    ? Object.fromEntries(Object.entries(query).filter(([, v]) => v !== ''))
    : query;

const listFields = {
    status: z.enum(incidentStatus.enumValues).optional(),
    type: z.enum(incidentType.enumValues).optional(),
    harmLevel: z.enum(incidentHarmLevel.enumValues).optional(),
    sentinel: flag.optional(),
    // A category of another hospital, or none at all, finds nothing.
    categoryId: z.uuid().optional(),
    // How it arrived. Only for those who may see who reported, and then
    // only among the incidents they are told that of: see the service.
    channel: z.enum(incidentChannel.enumValues).optional(),
    orgUnitId: z.uuid().optional(),
    // Days, both included, on the date of reporting: days on the hospital's
    // own calendar, whatever time zone the caller's browser is in.
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    // The start of a reference, or all of it: "inc-2026-0004". Digits alone
    // are also taken as the end of one: "42".
    reference: z
      .string()
      .trim()
      .max(20)
      .regex(/^[A-Za-z0-9-]+$/)
      .optional(),
    // What the summary counts as open, and as serious, so that each count
    // on the dashboard can link to exactly the incidents it counted.
    open: flag.default(false),
    serious: flag.default(false),
    // What the summary counts as overdue: past the deadline it is working
    // towards. Only among incidents the caller handles.
    overdue: flag.default(false),
    assignedToMe: flag.default(false),
    mine: flag.default(false),
    sort: z.enum(['newest', 'oldest', 'harm', 'due']).default('newest'),
};

const listSchema = z.preprocess(
  blankAsUnset,
  z.strictObject({
    ...listFields,
    page: z.coerce.number().int().min(1).max(100_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  }),
);

// The list as filtered, as a CSV (quality review 8): its filters, and a language.
const exportSchema = z.preprocess(blankAsUnset, z.strictObject({ ...listFields, locale: z.enum(SUPPORTED_LOCALES).optional() }));
const pdfSchema = z.preprocess(blankAsUnset, z.strictObject({ locale: z.enum(SUPPORTED_LOCALES).optional() }));

const triageSchema = z.strictObject({
  harmLevel: z.enum(incidentHarmLevel.enumValues),
  isSentinel: z.boolean(),
  categoryId: z.uuid().optional(),
  ownerUnitId: z.uuid(),
  assignedTo: z
    .uuid()
    .nullish()
    .transform((v) => v ?? null),
  revision,
});

// Duplicates (docs/specs/incident-duplicates.md): the incident kept, and why.
const markDuplicateSchema = z.strictObject({ keptId: z.uuid(), reason: text(1, 2000), revision });
const undoDuplicateSchema = z.strictObject({ reason: text(1, 2000), revision });

const statusSchema = z.strictObject({
  to: z.enum(incidentStatus.enumValues),
  // Which move is meant, as `moves` on the incident names it. Needed only
  // where two moves lead to the same status; checked whenever it is sent.
  kind: z.enum(MOVE_KINDS).optional(),
  note: optionalText(2000),
  revision,
});

const medicalDecisionSchema = z.strictObject({ needed: z.boolean() });

const categoryListSchema = z.strictObject({
  includeInactive: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});

const commentSchema = z.strictObject({
  body: text(1, 2000),
  visibility: z.enum(incidentCommentVisibility.enumValues),
});

@Controller('incident-categories')
@UseGuards(SessionGuard)
@ForModule('incidents')
export class IncidentCategoriesController {
  constructor(
    private readonly incidents: IncidentsService,
    private readonly categories: IncidentCategoriesService,
  ) {}

  /**
   * The categories a report can be filed under, in display order. With
   * `includeInactive=true`, the switched-off ones too (each with `active`),
   * for the incident list's filter and reports: for whoever reads incidents
   * or keeps the settings.
   */
  @Get()
  list(@Query() query: unknown, @Req() req: AuthedRequest) {
    const parsed = categoryListSchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException();
    if (!parsed.data.includeInactive) return this.incidents.categories(req.auth);
    const { permissions } = req.auth;
    if (!permissions.includes('incidents.view') && !permissions.includes('settings.manage')) {
      throw new ForbiddenException({ code: 'missing_permission', permission: 'incidents.view' });
    }
    return this.categories.everyCategory(req.auth);
  }
}

/**
 * Every route here stays open while the subscription is suspended, as all
 * of the incidents module does (SessionGuard): reporting, triage, status
 * changes, comments and sign-off never wait on a billing matter.
 */
@Controller('incidents')
@UseGuards(SessionGuard)
@ForModule('incidents')
export class IncidentsController {
  constructor(
    private readonly incidents: IncidentsService,
    private readonly records: IncidentRecords,
    private readonly aiSources: IncidentAiSources,
  ) {}

  @Post()
  report(@Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'incidents.report');
    return this.incidents.report(req.auth, parseReport(reportSchema, body));
  }

  /**
   * Open to every signed-in user: the service returns only what they may
   * see, which for most staff is what they reported themselves.
   */
  @Get()
  list(@Query() query: unknown, @Req() req: AuthedRequest) {
    const parsed = listSchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException();
    // How a report arrived says whether it was anonymous, so asking is for
    // those who may be told who reported, somewhere.
    if (parsed.data.channel) requirePermission(req, 'incidents.see_reporter');
    const { from, to, ...filters } = parsed.data;
    const { timeZone } = req.auth.tenant;
    return this.incidents.list(req.auth, {
      ...filters,
      ...(from && { reportedFrom: startOfDay(from, timeZone) }),
      // Up to the end of the last day, which is where the next one starts.
      ...(to && { reportedBefore: startOfDay(shiftDay(to, 1), timeZone) }),
    });
  }

  /**
   * The list as filtered, as a CSV (quality review 8, should-fix 1): what
   * `GET /incidents` gives this reader, with the same filters and rules.
   * Before ':id'. Audited.
   */
  @Get('export.csv')
  async exportCsv(@Query() query: unknown, @Req() req: AuthedRequest, @Res() res: Response) {
    const parsed = exportSchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException();
    if (parsed.data.channel) requirePermission(req, 'incidents.see_reporter');
    const { from, to, locale, ...filters } = parsed.data;
    const { timeZone } = req.auth.tenant;
    // The filters' names, never their values. The flags that default to
    // false only when set; `sentinel` whenever given, false included, since
    // `sentinel=false` narrows the file too (security review 31, L1).
    const defaulted = new Set(['open', 'serious', 'overdue', 'assignedToMe', 'mine']);
    const names = Object.entries(parsed.data)
      .filter(([k, v]) => k !== 'locale' && k !== 'sort' && v !== undefined && !(defaulted.has(k) && v === false))
      .map(([k]) => k);
    const file = await this.records.csv(
      req.auth,
      {
        ...filters,
        ...(locale && { locale }),
        ...(from && { reportedFrom: startOfDay(from, timeZone) }),
        ...(to && { reportedBefore: startOfDay(shiftDay(to, 1), timeZone) }),
      },
      names,
      req.ip ?? null,
    );
    res.status(200);
    res.setHeader('Content-Type', CSV_CONTENT_TYPE);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.end(file.body);
  }

  /** One incident printed, for whoever reads it, as its page shows it to them. Audited. */
  @Get(':id/pdf')
  async pdf(@Param('id') id: string, @Query() query: unknown, @Req() req: AuthedRequest, @Res() res: Response) {
    const incidentId = this.parseId(id);
    const parsed = pdfSchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException();
    const file = await this.records.pdf(req.auth, incidentId, parsed.data, req.ip ?? null);
    res.status(200);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-SHA256', file.sha256);
    res.end(file.body);
  }

  // Declared before ':id', or Nest would take "summary" for an id.
  @Get('summary')
  summary(@Req() req: AuthedRequest) {
    return this.incidents.summary(req.auth);
  }

  // Also before ':id'. For the triage panel, so it asks for the right to
  // triage, not the right to manage users.
  @Get('assignable-users')
  assignableUsers(@Req() req: AuthedRequest) {
    requirePermission(req, 'incidents.triage');
    return this.incidents.assignableUsers(req.auth);
  }

  @Get(':id')
  get(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.incidents.get(req.auth, this.parseId(id));
  }

  @Post(':id/triage')
  @HttpCode(200)
  triage(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: AuthedRequest,
  ) {
    requirePermission(req, 'incidents.triage');
    const incidentId = this.parseId(id);
    const parsed = triageSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    return this.incidents.triage(req.auth, incidentId, parsed.data);
  }

  /**
   * No single permission opens this route, because the right depends on the
   * move: most need the right to triage, signing off a closure needs the
   * right to sign off, and whoever asked for a closure may withdraw it. The
   * service checks the right for the move asked for, on the incident itself,
   * before anything else about the incident can show in the answer.
   */
  @Post(':id/status')
  @HttpCode(200)
  changeStatus(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: AuthedRequest,
  ) {
    const incidentId = this.parseId(id);
    const parsed = statusSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    const { to, kind, note, revision } = parsed.data;
    return this.incidents.changeStatus(
      req.auth,
      incidentId,
      to,
      note,
      revision,
      kind,
    );
  }

  /**
   * Marks this incident as a duplicate of the one kept
   * (docs/specs/incident-duplicates.md): for whoever may triage the kept
   * one and sees this one. See `IncidentsService.markDuplicate`.
   */
  @Post(':id/duplicate')
  @HttpCode(200)
  markDuplicate(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const incidentId = this.parseId(id);
    const parsed = markDuplicateSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    return this.incidents.markDuplicate(req.auth, incidentId, parsed.data);
  }

  /** Undoes the marking, with a reason, until the kept incident is closed. */
  @Post(':id/duplicate/undo')
  @HttpCode(200)
  undoDuplicate(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const incidentId = this.parseId(id);
    const parsed = undoDuplicateSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    return this.incidents.undoDuplicate(req.auth, incidentId, parsed.data);
  }

  /** Reports that may be of the same event: for whoever may triage this one. */
  @Get(':id/duplicates/candidates')
  possibleDuplicates(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.incidents.possibleDuplicates(req.auth, this.parseId(id));
  }

  /**
   * Releases the memory of a sentinel flag that triage took off (security
   * review 28, M1): a second person who may sign off its closure, with a
   * reason. Audited.
   */
  @Post(':id/sentinel-release')
  @HttpCode(200)
  releaseSentinel(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'incidents.sign_off');
    const incidentId = this.parseId(id);
    const parsed = z.strictObject({ reason: text(1, 2000), revision: z.number().int().min(1) }).safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    return this.incidents.releaseSentinel(req.auth, incidentId, parsed.data);
  }

  /**
   * Marks the incident as needing a medical decision, or not
   * (docs/specs/ai-insights.md, decision 5): whoever may triage it. The AI
   * assistant then makes no suggestion on it unless the client has the
   * medical option. Audited.
   */
  @Post(':id/medical-decision')
  @HttpCode(200)
  markMedicalDecision(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: AuthedRequest,
  ) {
    requirePermission(req, 'incidents.triage');
    const incidentId = this.parseId(id);
    const parsed = medicalDecisionSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    return this.aiSources.markMedicalDecision(req.auth, incidentId, parsed.data.needed);
  }

  /** Anyone who may see the incident may comment on it. */
  @Post(':id/comments')
  comment(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: AuthedRequest,
  ) {
    const incidentId = this.parseId(id);
    const parsed = commentSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    return this.incidents.comment(req.auth, incidentId, parsed.data);
  }

  private parseId(id: string) {
    const parsed = z.uuid().safeParse(id);
    if (!parsed.success) throw new NotFoundException();
    return parsed.data;
  }
}
