import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Post,
  Put,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { identifier } from '../i18n/text.js';
import { tooManyRequests } from '../incidents/public-limits.js';
import { sessionCookieOptions } from '../security/cookies.js';
import {
  AuthService,
  MIN_PASSWORD_LENGTH,
  SESSION_HOURS,
  USER_THEMES,
} from './auth.service.js';
import {
  ForModule,
  OpenInExitWindow, OpenWhileSuspended,
} from '../subscriptions/module.decorator.js';
import { permissionInUse } from './permissions.js';
import { signInLimits } from './sign-in-limits.js';
import {
  OpenToReviewers,
  SESSION_COOKIE,
  SessionGuard,
  type AuthedRequest,
} from './session.guard.js';

// Who is asking, before anyone is signed in. A value with a control
// character in it is refused as malformed here, before any lookup: sent to
// the database it would be answered with an error, and for the email only
// when the organization exists, which would tell a stranger that it does.
// The password and the token are never looked up as written (one is checked
// against a hash, the other hashed first), so they may hold anything.
const org = identifier(100);

const loginSchema = z.object({
  org,
  email: identifier(320),
  password: z.string().min(1).max(1024),
  client: z.enum(['web', 'mobile']).default('web'),
});

const inviteSchema = z.object({ org, token: z.string().min(1).max(200) });

const forgotSchema = z.strictObject({ org, email: identifier(320) });

const codeSchema = z.strictObject({
  org,
  challenge: z.string().min(1).max(200),
  code: z.string().regex(/^\d{6}$/),
});

// The second factor: six digits from the authenticator, or a recovery code
// (`xxxx-xxxx-xxxx`, case, spaces and hyphens ignored).
const secondFactorCode = z.string().trim().min(6).max(20).regex(/^[A-Za-z0-9 -]+$/);

const twoFactorSchema = z.strictObject({
  org,
  challenge: z.string().min(1).max(200),
  code: secondFactorCode,
});

const enrolStartSchema = z.strictObject({ org, challenge: z.string().min(1).max(200) });

const enrolConfirmSchema = z.strictObject({
  org,
  challenge: z.string().min(1).max(200),
  code: z.string().regex(/^\d{6}$/),
});

const acceptSchema = inviteSchema.extend({
  password: z.string().min(MIN_PASSWORD_LENGTH).max(1024),
  // For an emailed link on an account with two-factor on (security review 40).
  code: secondFactorCode.optional(),
});

@Controller('auth')
@ForModule('core')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('login')
  @HttpCode(200)
  async login(
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    // The ceilings per network address, before anything is read (security
    // review 46, S5; 47, S2): 429 whatever the body, here and on the routes
    // below. A request the route then refuses is counted as such when it
    // is answered (sign-in-limits.ts): nothing to call for it here.
    signInLimits.count('login', req, res);
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();

    const result = await this.auth.login({ ...parsed.data, ip: req.ip ?? null });
    if (!result) throw new UnauthorizedException();
    // Two-factor (docs/specs/two-factor.md): a code from the authenticator
    // is asked next, at `POST /auth/login/two-factor`; or, for someone whose
    // roles require it and who has not set it up, the setting up, at
    // `POST /auth/login/two-factor/enrol`. No session yet either way.
    if ('twoFactor' in result) {
      return {
        code: result.twoFactor === 'verify' ? 'two_factor_required' : 'two_factor_enrolment_required',
        challenge: result.challenge,
      };
    }
    // An external reviewer: a one-time code was sent by email, to be given
    // with this challenge to `POST /auth/login/code`.
    if ('challenge' in result) return { code: 'one_time_code_sent', challenge: result.challenge };
    return this.signedIn(res, result.token, parsed.data.client);
  }

  /** The second step of an external reviewer's sign-in. 401 for anything wrong. */
  @Post('login/code')
  @HttpCode(200)
  async loginWithCode(
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    signInLimits.count('emailCode', req, res);
    const parsed = codeSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    const result = await this.auth.loginWithCode({ ...parsed.data, ip: req.ip ?? null });
    if (!result) throw new UnauthorizedException();
    return this.signedIn(res, result.token, result.client);
  }

  /**
   * The second step of a two-factor sign-in: a code from the authenticator
   * or a recovery code. 401 `two_factor_failed` for anything wrong.
   */
  @Post('login/two-factor')
  @HttpCode(200)
  async loginWithTwoFactor(
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    signInLimits.count('twoFactor', req, res);
    const parsed = twoFactorSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    const result = await this.auth.loginWithTwoFactor({ ...parsed.data, ip: req.ip ?? null });
    if (!result) throw new UnauthorizedException({ code: 'two_factor_failed' });
    const signedIn = this.signedIn(res, result.token, result.client);
    return result.recoveryCodesLeft === null ? signedIn : { ...signedIn, recoveryCodesLeft: result.recoveryCodesLeft };
  }

  /**
   * Setting up two-factor during sign-in: the secret, shown once, as text
   * and as the URI for a QR code. A new call replaces it. 401 for anything
   * wrong.
   */
  @Post('login/two-factor/enrol')
  @HttpCode(200)
  async startLoginEnrolment(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    signInLimits.count('enrolStart', req, res);
    const parsed = enrolStartSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    const result = await this.auth.startLoginEnrolment(parsed.data);
    if (!result) throw new UnauthorizedException({ code: 'two_factor_failed' });
    return result;
  }

  /** Its first code: the session, and the ten recovery codes, shown once. */
  @Post('login/two-factor/enrol/confirm')
  @HttpCode(200)
  async confirmLoginEnrolment(
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    signInLimits.count('enrolConfirm', req, res);
    const parsed = enrolConfirmSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    const result = await this.auth.confirmLoginEnrolment({ ...parsed.data, ip: req.ip ?? null });
    if (!result) throw new UnauthorizedException({ code: 'two_factor_failed' });
    return { ...this.signedIn(res, result.token, result.client), recoveryCodes: result.recoveryCodes };
  }

  private signedIn(res: Response, token: string, client: 'web' | 'mobile') {
    // A mobile app keeps the token itself. A browser never sees it.
    if (client === 'mobile') return { token };
    res.cookie(SESSION_COOKIE, token, {
      ...sessionCookieOptions,
      maxAge: SESSION_HOURS * 3_600_000,
    });
    return { ok: true };
  }

  @Get('me')
  @UseGuards(SessionGuard)
  @OpenInExitWindow()
  /**
   * Who is signed in, for the screens: the client with the modules it has
   * and the state of its subscription, and the user's permissions. Only the
   * permissions of modules the client has, so that the menu holds nothing
   * of a module that is off; the roles keep the others.
   */
  async me(@Req() req: AuthedRequest) {
    const { tenant, user, permissions, scope } = req.auth;
    const inUse = (p: string) => permissionInUse(p, tenant.modules);
    return {
      tenant,
      user,
      // How they sign (business decision 9): `password`, `pin` (no
      // password: single sign-on only), or `none` until they set a PIN.
      signingMethod: await this.auth.signingMethodOf(req.auth),
      permissions: permissions.filter(inUse),
      scope: Object.fromEntries(
        Object.entries(scope).filter(([p]) => inUse(p)),
      ),
    };
  }

  @Post('logout')
  @HttpCode(204)
  @UseGuards(SessionGuard)
  @OpenWhileSuspended()
  @OpenInExitWindow()
  @OpenToReviewers()
  async logout(
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.auth.logout(req.auth);
    res.clearCookie(SESSION_COOKIE, sessionCookieOptions);
  }

  /**
   * "Forgot password" (A2): 202 `{ ok: true }` whatever the organization and
   * the address, so that the answer never tells whether either exists. All
   * the work, the lookups included, is done after the answer (security
   * review 40, M2): a link is emailed to an account that may have one
   * (AuthService.forgotPassword). 429 `too_many_requests` past
   * FORGOT_PASSWORD_PER_IP_PER_HOUR from one address; 503 `link_not_sent`
   * where no email can be sent at all.
   */
  @Post('password/forgot')
  @HttpCode(202)
  async forgotPassword(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const wait = this.auth.forgotByAddress.hit(this.auth.forgotKey(req.ip));
    if (wait > 0) throw tooManyRequests(res, wait);
    const parsed = forgotSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    this.auth.assertCanSendLinks();
    // Nothing is looked up before the answer (security review 40, M2).
    this.auth.forgotLater({ ...parsed.data, ip: req.ip ?? null });
    return { ok: true };
  }

  /** Tells the set-password page who the link is for. */
  @Post('invite/check')
  @HttpCode(200)
  async checkInvite(@Body() body: unknown) {
    const parsed = inviteSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    const info = await this.auth.checkInvite(
      parsed.data.org,
      parsed.data.token,
    );
    if (!info) throw new NotFoundException();
    return info;
  }

  @Post('invite/accept')
  @HttpCode(204)
  async acceptInvite(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    signInLimits.count('acceptInvite', req, res);
    const parsed = acceptSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    const { org, token, password } = parsed.data;
    const accepted = await this.auth.acceptInvite(org, token, password, parsed.data.code, req.ip ?? null);
    // An emailed link for an account with two-factor on: a code is needed too.
    if (accepted === 'two_factor_code_required' || accepted === 'two_factor_failed') {
      throw new UnauthorizedException({ code: accepted });
    }
    if (!accepted) {
      throw new NotFoundException();
    }
  }
}

// The current PIN is asked to change one (security review 11).
const themeSchema = z.strictObject({ theme: z.enum(USER_THEMES) });

const signingPinSchema = z.strictObject({
  pin: z.string().max(40),
  currentPin: z.string().max(40).optional(),
});

/**
 * The person's own signing PIN (business decision 9), for a person who has
 * no password: set or changed only by them, within ten minutes of signing
 * in. Never shown, to anyone. Open while the subscription is suspended: it
 * is about the person, as their preferences are.
 */
@Controller('me')
@UseGuards(SessionGuard)
@ForModule('core')
export class SigningPinController {
  constructor(private readonly auth: AuthService) {}

  /** The person's own theme (UI refresh, step 1b): `system`, `light` or `dark`. Audited. */
  @Put('theme')
  @OpenWhileSuspended()
  async theme(@Body() body: unknown, @Req() req: AuthedRequest) {
    const parsed = themeSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    return this.auth.setTheme(req.auth, parsed.data.theme, req.ip ?? null);
  }

  @Put('signing-pin')
  @HttpCode(204)
  @OpenWhileSuspended()
  async set(@Body() body: unknown, @Req() req: AuthedRequest) {
    const parsed = signingPinSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    await this.auth.setSigningPin(req.auth, parsed.data, req.ip ?? null);
  }
}


const passwordSchema = z.strictObject({ password: z.string().min(1).max(1024) });
const confirmSchema = z.strictObject({ code: z.string().regex(/^\d{6}$/) });
const renewSchema = z.strictObject({ password: z.string().min(1).max(1024), code: z.string().regex(/^\d{6}$/) });

/**
 * The person's own two-factor sign-in (docs/specs/two-factor.md): its
 * state; turning it on, after the password; new recovery codes, after the
 * password and a code. Never turned off here: only another administrator
 * resets it (`POST /users/:id/two-factor/reset`). Staff only.
 */
@Controller('auth/two-factor')
@UseGuards(SessionGuard)
@ForModule('core')
export class TwoFactorController {
  constructor(private readonly auth: AuthService) {}

  @Get()
  @OpenWhileSuspended()
  status(@Req() req: AuthedRequest) {
    return this.auth.twoFactorStatus(req.auth);
  }

  @Post('enrol')
  @HttpCode(200)
  @OpenWhileSuspended()
  enrol(@Body() body: unknown, @Req() req: AuthedRequest) {
    const parsed = passwordSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    return this.auth.startOwnEnrolment(req.auth, parsed.data.password, req.ip ?? null);
  }

  @Post('confirm')
  @HttpCode(200)
  @OpenWhileSuspended()
  confirm(@Body() body: unknown, @Req() req: AuthedRequest) {
    const parsed = confirmSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    return this.auth.confirmOwnEnrolment(req.auth, parsed.data.code, req.ip ?? null);
  }

  @Post('recovery-codes')
  @HttpCode(200)
  @OpenWhileSuspended()
  recoveryCodes(@Body() body: unknown, @Req() req: AuthedRequest) {
    const parsed = renewSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    return this.auth.renewRecoveryCodes(req.auth, parsed.data.password, parsed.data.code, req.ip ?? null);
  }
}
