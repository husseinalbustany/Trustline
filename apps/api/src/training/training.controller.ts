import { Body, Controller, Get, HttpCode, Param, Patch, Post, Put, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { TrainingCertificates } from './certificate/certificate.service.js';
import { TrainingFiles } from './file/file.service.js';
import { AttendanceSheets } from './sheet/sheet.js';
import {
  requireEverywhere,
  requirePermission,
  SessionGuard,
  type AuthedRequest,
} from '../identity/session.guard.js';
import { ForModule, OpenWhileSuspended } from '../subscriptions/module.decorator.js';
import { TrainingAssignmentsService } from './assignments.service.js';
import { TrainingCatalogueService } from './catalogue.service.js';
import { TrainingRecordsService } from './records.service.js';
import {
  certificateQuery,
  fileExportQuery,
  assignmentListQuery,
  completeSchema,
  externalRecordSchema,
  importCheckSchema,
  importSchema,
  voidSchema,
  assignSchema,
  courseCreateSchema,
  courseListQuery,
  courseUpdateSchema,
  draftSchema,
  dueSchema,
  parse,
  parseId,
  publishSchema,
  requirementCreateSchema,
  requirementEndSchema,
  requirementListQuery,
  requirementUpdateSchema,
  settingsSchema,
  withdrawSchema,
} from './input.js';

/**
 * The training module (docs/specs/training.md), steps 2 and 3: the
 * module's settings, the course catalogue, the training matrix and
 * assignments, and "My training". Every route is the `training` module's;
 * each checks its permission here and its place (the unit) in the
 * services, through `training/visibility.ts`.
 */
@Controller('training')
@UseGuards(SessionGuard)
@ForModule('training')
export class TrainingController {
  constructor(
    private readonly catalogue: TrainingCatalogueService,
    private readonly assignments: TrainingAssignmentsService,
    private readonly records: TrainingRecordsService,
    private readonly certificates: TrainingCertificates,
    private readonly files: TrainingFiles,
    private readonly sheets: AttendanceSheets,
  ) {}

  // The module's settings: read by anyone signed in, since the due days of
  // the matrix come from them; changed for the whole organization only.
  @Get('settings')
  settings(@Req() req: AuthedRequest) {
    return this.catalogue.settings(req.auth);
  }

  @Patch('settings')
  updateSettings(@Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'training.manage');
    return this.catalogue.updateSettings(req.auth, parse(settingsSchema, body));
  }

  /** What is asked of the caller: open to every member of staff. */
  @Get('me')
  me(@Req() req: AuthedRequest) {
    return this.assignments.me(req.auth);
  }

  // The catalogue: published courses for everyone; the rest for managers.

  @Get('courses')
  courses(@Query() query: unknown, @Req() req: AuthedRequest) {
    return this.catalogue.list(req.auth, parse(courseListQuery, query));
  }

  @Post('courses')
  createCourse(@Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'training.manage');
    return this.catalogue.create(req.auth, parse(courseCreateSchema, body));
  }

  @Get('courses/:id')
  course(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.catalogue.get(req.auth, parseId(id));
  }

  /** For its managers and its owner; the service says which. */
  @Patch('courses/:id')
  updateCourse(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const courseId = parseId(id);
    return this.catalogue.update(req.auth, courseId, parse(courseUpdateSchema, body));
  }

  @Put('courses/:id/versions/draft')
  putDraft(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const courseId = parseId(id);
    return this.catalogue.putDraft(req.auth, courseId, parse(draftSchema, body));
  }

  @Post('courses/:id/versions/draft/publish')
  @HttpCode(200)
  publish(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const courseId = parseId(id);
    return this.catalogue.publish(req.auth, courseId, parse(publishSchema, body), req.ip ?? null);
  }

  // The matrix.

  @Get('requirements')
  requirements(@Query() query: unknown, @Req() req: AuthedRequest) {
    return this.assignments.requirements(req.auth, parse(requirementListQuery, query));
  }

  @Post('requirements')
  createRequirement(@Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'training.manage');
    return this.assignments.createRequirement(req.auth, parse(requirementCreateSchema, body));
  }

  @Patch('requirements/:id')
  updateRequirement(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'training.manage');
    const requirementId = parseId(id);
    return this.assignments.updateRequirement(req.auth, requirementId, parse(requirementUpdateSchema, body));
  }

  @Post('requirements/:id/end')
  @HttpCode(200)
  endRequirement(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'training.manage');
    const requirementId = parseId(id);
    return this.assignments.endRequirement(req.auth, requirementId, parse(requirementEndSchema, body));
  }

  // Assignments.

  @Get('assignments')
  assignmentList(@Query() query: unknown, @Req() req: AuthedRequest) {
    return this.assignments.list(req.auth, parse(assignmentListQuery, query));
  }

  @Post('assignments')
  assign(@Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'training.manage');
    return this.assignments.assign(req.auth, parse(assignSchema, body));
  }

  /**
   * Past training records from a CSV (quality review 5, T9): checked first,
   * writing nothing; then imported, all or none, signed by the importer,
   * marked `imported`. For managers of training over the whole organization.
   */
  @Post('records/imports/check')
  @HttpCode(200)
  checkImport(@Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'training.manage');
    return this.records.checkImport(req.auth, parse(importCheckSchema, body).csv);
  }

  @Post('records/imports')
  importRecords(@Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'training.manage');
    return this.records.importPast(req.auth, parse(importSchema, body), req.ip ?? null);
  }

  /** Its person, and readers of their training. */
  @Get('assignments/:id')
  assignment(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.assignments.get(req.auth, parseId(id));
  }

  @Post('assignments/:id/due')
  @HttpCode(200)
  changeDue(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const assignmentId = parseId(id);
    return this.assignments.changeDue(req.auth, assignmentId, parse(dueSchema, body));
  }

  @Post('assignments/:id/withdraw')
  @HttpCode(200)
  withdraw(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const assignmentId = parseId(id);
    return this.assignments.withdraw(req.auth, assignmentId, parse(withdrawSchema, body));
  }

  // Training records (step 4).

  /** The caller completes an online course asked of them, and signs. Open while suspended (decision 21). */
  @Post('courses/:id/complete')
  @OpenWhileSuspended()
  complete(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const courseId = parseId(id);
    return this.records.completeOnline(req.auth, courseId, parse(completeSchema, body).password, req.ip ?? null);
  }

  @Post('records/external')
  recordExternal(@Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'training.manage');
    return this.records.recordExternal(req.auth, parse(externalRecordSchema, body), req.ip ?? null);
  }

  /** Its person, and readers of their training. */
  @Get('records/:id')
  record(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.records.get(req.auth, parseId(id));
  }

  /**
   * The record's certificate as a PDF (docs/specs/training.md,
   * "Certificates"): its person and the readers of their training; 410
   * `voided`; 503 `pdf_unavailable`. Audited.
   */
  @Get('records/:id/certificate')
  async certificate(@Param('id') id: string, @Query() query: unknown, @Req() req: AuthedRequest, @Res() res: Response) {
    const recordId = parseId(id);
    const file = await this.certificates.make(req.auth, recordId, parse(certificateQuery, query), req.ip ?? null);
    res.status(200);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-SHA256', file.sha256);
    res.end(file.pdf);
  }

  @Post('records/:id/void')
  @HttpCode(200)
  voidRecord(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'training.manage');
    const recordId = parseId(id);
    return this.records.void(req.auth, recordId, parse(voidSchema, body), req.ip ?? null);
  }

  /**
   * A person's training file (quality review 5, T2): assignments, records,
   * quiz results and attendance, newest first. The person, and readers of
   * their training, the External reviewer included.
   */
  @Get('people/:userId/file')
  file(@Param('userId') userId: string, @Req() req: AuthedRequest) {
    return this.files.get(req.auth, parseId(userId));
  }

  /** The same, as CSV or PDF (`format`), in one of the client's languages. Audited. */
  @Get('people/:userId/file/export')
  async fileExport(@Param('userId') userId: string, @Query() query: unknown, @Req() req: AuthedRequest, @Res() res: Response) {
    const person = parseId(userId);
    const file = await this.files.export(req.auth, person, parse(fileExportQuery, query), req.ip ?? null);
    res.status(200);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-SHA256', file.sha256);
    res.end(file.body);
  }

  /**
   * A held session's attendance sheet (quality review 5, T5): its trainers,
   * and readers of training over its unit, the External reviewer included.
   */
  @Get('sessions/:id/sheet')
  sheet(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.sheets.get(req.auth, parseId(id));
  }

  /** The same, as CSV or PDF. Audited. */
  @Get('sessions/:id/sheet/export')
  async sheetExport(@Param('id') id: string, @Query() query: unknown, @Req() req: AuthedRequest, @Res() res: Response) {
    const sessionId = parseId(id);
    const file = await this.sheets.export(req.auth, sessionId, parse(fileExportQuery, query), req.ip ?? null);
    res.status(200);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-SHA256', file.sha256);
    res.end(file.body);
  }

  /** A person's training records: the person, and readers of their training. */
  @Get('people/:userId/records')
  personRecords(@Param('userId') userId: string, @Req() req: AuthedRequest) {
    return this.records.ofPerson(req.auth, parseId(userId));
  }
}
