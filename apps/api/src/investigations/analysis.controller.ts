import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { SessionGuard, type AuthedRequest } from '../identity/session.guard.js';
import { ForModule } from '../subscriptions/module.decorator.js';
import { AnalysisService, type EntryKind } from './analysis.service.js';
import {
  categorySchema,
  categoryUpdateSchema,
  causeSchema,
  causeUpdateSchema,
  chainSchema,
  chainUpdateSchema,
  noteSchema,
  noteUpdateSchema,
  parse,
  parseId,
  revisionQuery,
  timelineSchema,
  timelineUpdateSchema,
} from './input.js';

/**
 * The analysis of an investigation (docs/specs/investigations.md, step 2).
 * No permission is asked here: the right to write comes from being on the
 * investigation's team or holding `investigations.manage` over its unit
 * (decision 4), and the right to read from reading the investigation; the
 * service checks both, 404 for an investigation out of reach, 403
 * `not_on_team` for a reader who is neither, 409 `not_open` once submitted.
 */
@Controller('investigations')
@UseGuards(SessionGuard)
@ForModule('investigations')
export class AnalysisController {
  constructor(private readonly analysis: AnalysisService) {}

  @Get(':id/analysis')
  get(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.analysis.get(req.auth, parseId(id));
  }

  @Post(':id/timeline')
  addTimeline(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const investigationId = parseId(id);
    return this.analysis.addTimeline(req.auth, investigationId, parse(timelineSchema, body));
  }

  @Patch(':id/timeline/:entryId')
  updateTimeline(@Param('id') id: string, @Param('entryId') entryId: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const [investigationId, entry] = [parseId(id), parseId(entryId)];
    return this.analysis.updateTimeline(req.auth, investigationId, entry, parse(timelineUpdateSchema, body));
  }

  @Post(':id/notes')
  addNote(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const investigationId = parseId(id);
    return this.analysis.addNote(req.auth, investigationId, parse(noteSchema, body));
  }

  @Patch(':id/notes/:entryId')
  correctNote(@Param('id') id: string, @Param('entryId') entryId: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const [investigationId, entry] = [parseId(id), parseId(entryId)];
    return this.analysis.correctNote(req.auth, investigationId, entry, parse(noteUpdateSchema, body));
  }

  @Post(':id/whys')
  addChain(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const investigationId = parseId(id);
    return this.analysis.addChain(req.auth, investigationId, parse(chainSchema, body));
  }

  @Patch(':id/whys/:entryId')
  updateChain(@Param('id') id: string, @Param('entryId') entryId: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const [investigationId, entry] = [parseId(id), parseId(entryId)];
    return this.analysis.updateChain(req.auth, investigationId, entry, parse(chainUpdateSchema, body));
  }

  @Post(':id/categories')
  addCategory(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const investigationId = parseId(id);
    return this.analysis.addCategory(req.auth, investigationId, parse(categorySchema, body));
  }

  @Patch(':id/categories/:entryId')
  renameCategory(@Param('id') id: string, @Param('entryId') entryId: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const [investigationId, entry] = [parseId(id), parseId(entryId)];
    return this.analysis.renameCategory(req.auth, investigationId, entry, parse(categoryUpdateSchema, body));
  }

  @Post(':id/causes')
  addCause(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const investigationId = parseId(id);
    return this.analysis.addCause(req.auth, investigationId, parse(causeSchema, body));
  }

  @Patch(':id/causes/:entryId')
  updateCause(@Param('id') id: string, @Param('entryId') entryId: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const [investigationId, entry] = [parseId(id), parseId(entryId)];
    return this.analysis.updateCause(req.auth, investigationId, entry, parse(causeUpdateSchema, body));
  }

  // Taking an entry off: `DELETE /:id/<kind>/:entryId?revision=`.

  @Delete(':id/timeline/:entryId')
  removeTimeline(@Param('id') id: string, @Param('entryId') entryId: string, @Query() query: unknown, @Req() req: AuthedRequest) {
    return this.remove('timeline', id, entryId, query, req);
  }

  @Delete(':id/notes/:entryId')
  removeNote(@Param('id') id: string, @Param('entryId') entryId: string, @Query() query: unknown, @Req() req: AuthedRequest) {
    return this.remove('note', id, entryId, query, req);
  }

  @Delete(':id/whys/:entryId')
  removeChain(@Param('id') id: string, @Param('entryId') entryId: string, @Query() query: unknown, @Req() req: AuthedRequest) {
    return this.remove('chain', id, entryId, query, req);
  }

  @Delete(':id/categories/:entryId')
  removeCategory(@Param('id') id: string, @Param('entryId') entryId: string, @Query() query: unknown, @Req() req: AuthedRequest) {
    return this.remove('category', id, entryId, query, req);
  }

  @Delete(':id/causes/:entryId')
  removeCause(@Param('id') id: string, @Param('entryId') entryId: string, @Query() query: unknown, @Req() req: AuthedRequest) {
    return this.remove('cause', id, entryId, query, req);
  }

  private remove(kind: EntryKind, id: string, entryId: string, query: unknown, req: AuthedRequest) {
    const [investigationId, entry] = [parseId(id), parseId(entryId)];
    return this.analysis.remove(req.auth, investigationId, kind, entry, parse(revisionQuery, query).revision);
  }
}
