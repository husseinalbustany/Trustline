import { Body, Controller, Get, HttpCode, NotFoundException, Param, Patch, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { requirePermission, SessionGuard, type AuthedRequest } from '../identity/session.guard.js';
import { ForModule, OpenWhileSuspended } from '../subscriptions/module.decorator.js';
import { TrainingCertificatesService } from './certificates.service.js';
import { parse, parseId } from './input.js';
import {
  attendanceSchema,
  checkInSchema,
  paperSchema,
  peopleListQuery,
  sessionCreateSchema,
  sessionListQuery,
  sessionPeopleSchema,
  sessionReasonSchema,
  sessionRevisionSchema,
  sessionUpdateSchema,
  walkInQuery,
  signOffSchema,
  statesSchema,
} from './sessions-input.js';
import { TrainingSessionsService } from './sessions.service.js';
import { TrainingPeopleService } from './people.service.js';
import { grantSchema, quizSchema, submitSchema } from './quizzes-input.js';
import { TrainingQuizzesService } from './quizzes.service.js';

/** A certificate number as it is printed. */
const CERTIFICATE_NUMBER = /^CRT-\d{4}-\d{5,}$/;

/**
 * Training sessions, signed attendance and certificates
 * (docs/specs/training.md, steps 4 to 6), beside the routes of
 * `training.controller.ts`. Routes that only managers use check
 * `training.manage` here; the place (a manager of the unit, a trainer of
 * the session, the person) is checked in the services, through
 * `training/visibility.ts`. Trainers need no permission: being named on
 * the session is their place.
 */
@Controller('training')
@UseGuards(SessionGuard)
@ForModule('training')
export class TrainingSessionsController {
  constructor(
    private readonly certificates: TrainingCertificatesService,
    private readonly sessions: TrainingSessionsService,
    private readonly quizzes: TrainingQuizzesService,
    private readonly people: TrainingPeopleService,
  ) {}

  /** People to choose, within the caller's training reach: id, name and unit only. */
  @Get('people')
  peopleList(@Query() query: unknown, @Req() req: AuthedRequest) {
    return this.people.list(req.auth, parse(peopleListQuery, query));
  }

  // Sessions: managers of the unit, trainers, and the people on the list.

  @Get('sessions')
  list(@Query() query: unknown, @Req() req: AuthedRequest) {
    return this.sessions.list(req.auth, parse(sessionListQuery, query));
  }

  @Post('sessions')
  create(@Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'training.manage');
    return this.sessions.create(req.auth, parse(sessionCreateSchema, body));
  }

  @Get('sessions/:id')
  get(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.sessions.get(req.auth, parseId(id));
  }

  @Patch('sessions/:id')
  update(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'training.manage');
    const sessionId = parseId(id);
    return this.sessions.update(req.auth, sessionId, parse(sessionUpdateSchema, body));
  }

  @Post('sessions/:id/cancel')
  @HttpCode(200)
  cancel(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'training.manage');
    const sessionId = parseId(id);
    return this.sessions.cancel(req.auth, sessionId, parse(sessionReasonSchema, body));
  }

  @Put('sessions/:id/people')
  sessionPeople(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'training.manage');
    const sessionId = parseId(id);
    return this.sessions.people(req.auth, sessionId, parse(sessionPeopleSchema, body));
  }

  // Signing.

  @Post('sessions/:id/signing/open')
  @HttpCode(200)
  openSigning(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const sessionId = parseId(id);
    return this.sessions.openSigning(req.auth, sessionId, parse(sessionRevisionSchema, body));
  }

  @Get('sessions/:id/qr')
  qr(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.sessions.qr(req.auth, parseId(id));
  }

  /**
   * The attendee on their own device; or a trainer's shared device, with
   * `userId`. Open while suspended, with the sign-off and online
   * completion (decision 21): staff stay trained.
   */
  @Post('sessions/:id/attendance')
  @OpenWhileSuspended()
  sign(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const sessionId = parseId(id);
    return this.sessions.sign(req.auth, sessionId, parse(attendanceSchema, body), req.ip ?? null);
  }

  /** A walk-in on the trainer's shared device, by exact employee number or email. */
  @Get('sessions/:id/walk-in')
  @OpenWhileSuspended()
  walkIn(@Param('id') id: string, @Query() query: unknown, @Req() req: AuthedRequest) {
    const sessionId = parseId(id);
    return this.sessions.findWalkIn(req.auth, sessionId, parse(walkInQuery, query).find);
  }

  /** By the session's QR code: any wrong or old code is an unknown session. */
  @Post('check-in')
  @OpenWhileSuspended()
  checkIn(@Body() body: unknown, @Req() req: AuthedRequest) {
    const input = parse(checkInSchema, body);
    return this.sessions.sign(req.auth, input.sessionId, { password: input.password, code: input.code }, req.ip ?? null);
  }

  @Post('sessions/:id/attendance/:attendanceId/strike')
  @HttpCode(200)
  strike(@Param('id') id: string, @Param('attendanceId') attendanceId: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const sessionId = parseId(id);
    const attendance = parseId(attendanceId);
    return this.sessions.strike(req.auth, sessionId, attendance, parse(sessionReasonSchema, body));
  }

  @Post('sessions/:id/paper')
  @HttpCode(200)
  paper(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const sessionId = parseId(id);
    return this.sessions.paper(req.auth, sessionId, parse(paperSchema, body));
  }

  @Put('sessions/:id/states')
  states(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const sessionId = parseId(id);
    return this.sessions.states(req.auth, sessionId, parse(statesSchema, body));
  }

  @Post('sessions/:id/sign-off')
  @HttpCode(200)
  @OpenWhileSuspended()
  signOff(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const sessionId = parseId(id);
    return this.sessions.signOff(req.auth, sessionId, parse(signOffSchema, body), req.ip ?? null);
  }

  // Quizzes.

  /** The course's quiz: settings and one's own attempts; questions and answers for its managers. */
  @Get('courses/:id/quiz')
  quiz(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.quizzes.get(req.auth, parseId(id));
  }

  /** The quiz of the course's draft, as a whole: its managers and owner. */
  @Put('courses/:id/quiz')
  putQuiz(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const courseId = parseId(id);
    return this.quizzes.put(req.auth, courseId, parse(quizSchema, body));
  }

  /** Starts an attempt: the person with the course open. Open while suspended, as completion is. */
  @Post('courses/:id/attempts')
  @OpenWhileSuspended()
  start(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.quizzes.start(req.auth, parseId(id));
  }

  @Post('attempts/:id/submit')
  @HttpCode(200)
  @OpenWhileSuspended()
  submit(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const attemptId = parseId(id);
    return this.quizzes.submit(req.auth, attemptId, parse(submitSchema, body));
  }

  @Post('courses/:id/attempts/grant')
  @HttpCode(200)
  grant(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'training.manage');
    const courseId = parseId(id);
    return this.quizzes.grant(req.auth, courseId, parse(grantSchema, body));
  }

  // Certificates.

  /** What a record's certificate says, for the PDF: the person and readers of their training. */
  @Get('records/:id/certificate-data')
  certificateData(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.certificates.certificate(req.auth, parseId(id));
  }

  /** A certificate checked by its number (its QR code opens this). */
  @Get('certificates/:number')
  verify(@Param('number') number: string, @Req() req: AuthedRequest) {
    if (!CERTIFICATE_NUMBER.test(number)) throw new NotFoundException();
    return this.certificates.verify(req.auth, number);
  }
}
