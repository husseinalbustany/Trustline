import { randomBytes } from 'node:crypto';
import { HttpException, Injectable, Logger } from '@nestjs/common';
import { and, count, eq, gt, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import { roleAssignments, roles, sessions, twoFactorChallenges, twoFactorRecoveryCodes, users, userTwoFactor } from '../database/schema.js';
import type { Localized } from '../i18n/locales.js';
import {
  matchStep,
  newRecoveryCode,
  newSecret,
  openSecret,
  otpauthUri,
  RECOVERY_CODES,
  recoveryCodeHash,
  sealSecret,
  twoFactorAvailable,
  unavailable,
} from '../security/totp.js';
import { hashToken } from './provisioning.service.js';

/**
 * Who must use two-factor sign-in (docs/specs/two-factor.md): staff who hold
 * any of these anywhere. They can change who has access, how the client is
 * set up, or read everything that was done.
 */
export const TWO_FACTOR_PERMISSIONS = [
  'users.manage',
  'roles.manage',
  'settings.manage',
  'compliance.manage',
  'audit.view',
  // Every person's address and what they were emailed, as the audit trail
  // is read (security review of the API, L1).
  'email.log.view',
];

/**
 * Outside production, `TWO_FACTOR_ENFORCEMENT=off` stops requiring it (for
 * local work and the tests of everything else); in production it is always
 * required. Anyone who has turned it on uses it either way.
 */
const enforced = (env: NodeJS.ProcessEnv = process.env) => env.NODE_ENV === 'production' || env.TWO_FACTOR_ENFORCEMENT !== 'off';

/**
 * What to say in the log when the API starts with the requirement switched
 * off, or null (security review 46, C7): a copy with real data and no
 * `NODE_ENV=production` would otherwise let its administrators in on a
 * password alone without anyone being told.
 */
export const twoFactorEnforcementWarning = (env: NodeJS.ProcessEnv = process.env) =>
  enforced(env)
    ? null
    : 'TWO_FACTOR_ENFORCEMENT is off: administrators are not required to use two-factor sign-in. For local work and tests only; never where there is real data. Ignored when NODE_ENV=production.';

export const twoFactorRequired = (kind: string, permissions: string[]) =>
  enforced() && kind === 'staff' && permissions.some((p) => TWO_FACTOR_PERMISSIONS.includes(p));

/** How long the pending sign-in lasts, and how many wrong codes it takes. */
export const CHALLENGE_MINUTES = 10;
export const CHALLENGE_TRIES = 5;
/** Wrong first codes that void a secret shown for enrolment. */
export const ENROL_TRIES = 5;
/** How long a shown secret waits for its first code. */
export const ENROL_MINUTES = 15;

/**
 * Wrong codes typed inside a session (for new recovery codes) that lock that
 * use, and for how long (security review 46, M1). Counted on the person's
 * two-factor row, which a right password does not set back.
 */
export const SESSION_CODE_TRIES = 5;
export const SESSION_CODE_LOCK_MINUTES = 15;

/**
 * For how long after someone's two-factor was reset a new-password link for
 * them is emailed only (security review 46, S3).
 */
export const RESET_LINK_EMAIL_ONLY_HOURS = 24;

export const ISSUER = 'Trustline';

type Purpose = 'verify' | 'enrol';

/**
 * The second factor (docs/specs/two-factor.md): each person's TOTP secret,
 * their recovery codes, and the pending sign-in between password and code.
 * Every method works in the caller's transaction, which is already under
 * the client's row-level security; auditing is the caller's.
 */
@Injectable()
export class TwoFactorService {
  private readonly logger = new Logger(TwoFactorService.name);

  /**
   * A stored secret, opened; null when it cannot be (security review 46,
   * S6): sealed under another TWO_FACTOR_KEY, or damaged. The caller then
   * refuses the code as a wrong one, not with a 500. Said in the log,
   * without the secret; a missing key stays 503 `two_factor_unavailable`.
   */
  private open(sealed: string, tenantId: string, userId: string) {
    try {
      return openSecret(sealed, tenantId, userId);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      this.logger.error('A stored two-factor secret could not be opened: TWO_FACTOR_KEY is not the key it was sealed with, or the row is damaged. Its codes are refused.');
      return null;
    }
  }

  /** The person's state: enabled, since when, and recovery codes left. */
  async stateOf(tx: Transaction, userId: string) {
    const [row] = await tx
      .select({ enabledAt: userTwoFactor.enabledAt })
      .from(userTwoFactor)
      .where(eq(userTwoFactor.userId, userId));
    const [{ left }] = await tx
      .select({ left: count() })
      .from(twoFactorRecoveryCodes)
      .where(and(eq(twoFactorRecoveryCodes.userId, userId), isNull(twoFactorRecoveryCodes.usedAt), isNull(twoFactorRecoveryCodes.voidedAt)));
    return { enabled: !!row?.enabledAt, enrolledAt: row?.enabledAt ?? null, recoveryCodesLeft: row?.enabledAt ? left : 0 };
  }

  /** Who has two-factor on: everyone of the client, or one person. Ids only. */
  async enabledAmong(tx: Transaction, userId?: string) {
    const rows = await tx
      .select({ userId: userTwoFactor.userId })
      .from(userTwoFactor)
      .where(and(isNotNull(userTwoFactor.enabledAt), userId ? eq(userTwoFactor.userId, userId) : undefined));
    return new Set(rows.map((r) => r.userId));
  }

  /**
   * The staff whose roles require two-factor and who have not set it up:
   * one person, or the holders of one role. Ids only. Nobody where it is
   * not enforced. Asked before a change of roles or of a role, for
   * `endSessionsOfNewlyOwing` after it.
   */
  async owingEnrolment(tx: Transaction, among: { userId: string } | { roleId: string }) {
    if (!enforced()) return new Set<string>();
    const required = sql`array[${sql.join(TWO_FACTOR_PERMISSIONS.map((p) => sql`${p}`), sql`, `)}]::text[]`;
    const rows = await tx
      .selectDistinct({ id: users.id })
      .from(users)
      .innerJoin(roleAssignments, eq(roleAssignments.userId, users.id))
      .innerJoin(roles, eq(roles.id, roleAssignments.roleId))
      .leftJoin(userTwoFactor, eq(userTwoFactor.userId, users.id))
      .where(
        and(
          eq(users.kind, 'staff'),
          sql`${roles.permissions} && ${required}`,
          isNull(userTwoFactor.enabledAt),
          'userId' in among
            ? eq(users.id, among.userId)
            : inArray(users.id, tx.select({ id: roleAssignments.userId }).from(roleAssignments).where(eq(roleAssignments.roleId, among.roleId))),
        ),
      );
    return new Set(rows.map((r) => r.id));
  }

  /**
   * Whether a new-password link for this person goes to them by email only,
   * never to the administrator who asked for it (security review 46, S3):
   * they have two-factor on, or their roles require it, or it was reset in
   * the last RESET_LINK_EMAIL_ONLY_HOURS. Otherwise one administrator could
   * reset a colleague's two-factor, take the link, set a password, enrol an
   * authenticator of their own and act as them.
   */
  async resetLinkByEmailOnly(tx: Transaction, userId: string, at = new Date()) {
    const [row] = await tx
      .select({ enabledAt: userTwoFactor.enabledAt, resetAt: userTwoFactor.resetAt })
      .from(userTwoFactor)
      .where(eq(userTwoFactor.userId, userId));
    if (row?.enabledAt) return true;
    if (row?.resetAt && row.resetAt.getTime() > at.getTime() - RESET_LINK_EMAIL_ONLY_HOURS * 3_600_000) return true;
    return (await this.owingEnrolment(tx, { userId })).size > 0;
  }

  /**
   * After a change of roles or of a role (security review 46, S1): whoever
   * it made owe two-factor, having not set it up, loses every session and
   * pending sign-in, in the caller's transaction, so that nothing the change
   * gave is used on a password alone; at their next sign-in they set it up.
   * Returns those who had a live session ended, for the caller to audit.
   */
  async endSessionsOfNewlyOwing(tx: Transaction, before: Set<string>, among: { userId: string } | { roleId: string }) {
    const newly = [...(await this.owingEnrolment(tx, among))].filter((id) => !before.has(id));
    if (newly.length === 0) return [];
    const now = new Date();
    await tx
      .update(twoFactorChallenges)
      .set({ usedAt: now })
      .where(and(inArray(twoFactorChallenges.userId, newly), isNull(twoFactorChallenges.usedAt)));
    const ended = await tx
      .update(sessions)
      .set({ revokedAt: now })
      .where(and(inArray(sessions.userId, newly), isNull(sessions.revokedAt), gt(sessions.expiresAt, now)))
      .returning({ userId: sessions.userId });
    return [...new Set(ended.map((e) => e.userId))];
  }

  /** A pending sign-in: the challenge for the client to keep. One live per person. */
  async issueChallenge(tx: Transaction, tenantId: string, userId: string, purpose: Purpose, client: 'web' | 'mobile') {
    if (!twoFactorAvailable()) throw unavailable();
    const challenge = randomBytes(32).toString('base64url');
    await tx
      .update(twoFactorChallenges)
      .set({ usedAt: new Date() })
      .where(and(eq(twoFactorChallenges.userId, userId), isNull(twoFactorChallenges.usedAt)));
    await tx.insert(twoFactorChallenges).values({
      tenantId,
      userId,
      challengeHash: hashToken(challenge),
      purpose,
      client,
      expiresAt: new Date(Date.now() + CHALLENGE_MINUTES * 60_000),
    });
    return challenge;
  }

  /** A live challenge of this purpose, under a lock; null when unknown, used or expired. */
  async findChallenge(tx: Transaction, challenge: string, purpose: Purpose) {
    const [row] = await tx
      .select({
        id: twoFactorChallenges.id,
        userId: twoFactorChallenges.userId,
        client: twoFactorChallenges.client,
        attempts: twoFactorChallenges.attempts,
      })
      .from(twoFactorChallenges)
      .where(
        and(
          eq(twoFactorChallenges.challengeHash, hashToken(challenge)),
          eq(twoFactorChallenges.purpose, purpose),
          isNull(twoFactorChallenges.usedAt),
          gt(twoFactorChallenges.expiresAt, new Date()),
        ),
      )
      .for('update');
    if (!row) return null;
    return { ...row, client: row.client === 'mobile' ? ('mobile' as const) : ('web' as const) };
  }

  /** A wrong code on a challenge: one try counted; the last uses it up. */
  async challengeFailed(tx: Transaction, challenge: { id: string; attempts: number }) {
    const attempts = challenge.attempts + 1;
    await tx
      .update(twoFactorChallenges)
      .set({ attempts, usedAt: attempts >= CHALLENGE_TRIES ? new Date() : null })
      .where(eq(twoFactorChallenges.id, challenge.id));
  }

  /** Ends every pending sign-in of a person (a new password, a reset). */
  async endChallenges(tx: Transaction, userId: string) {
    await tx
      .update(twoFactorChallenges)
      .set({ usedAt: new Date() })
      .where(and(eq(twoFactorChallenges.userId, userId), isNull(twoFactorChallenges.usedAt)));
  }

  async useChallenge(tx: Transaction, id: string) {
    await tx.update(twoFactorChallenges).set({ usedAt: new Date() }).where(eq(twoFactorChallenges.id, id));
  }

  /**
   * A new secret for the person to add to their authenticator, kept pending
   * until its first code; one shown before is voided. 409 is the caller's
   * when two-factor is already on. The secret is returned once, here.
   */
  async startEnrolment(tx: Transaction, tenantId: string, userId: string, account: string) {
    const secret = newSecret();
    const sealed = sealSecret(secret, tenantId, userId);
    const now = new Date();
    await tx
      .insert(userTwoFactor)
      .values({ tenantId, userId, pendingSecretEncrypted: sealed, pendingCreatedAt: now, pendingAttempts: 0, updatedAt: now })
      .onConflictDoUpdate({
        target: [userTwoFactor.tenantId, userTwoFactor.userId],
        set: { pendingSecretEncrypted: sealed, pendingCreatedAt: now, pendingAttempts: 0, updatedAt: now },
      });
    const uri = otpauthUri(secret, ISSUER, account);
    return { secret: new URL(uri).searchParams.get('secret')!, otpauthUri: uri };
  }

  /**
   * The first code from a pending secret: right, it becomes the secret in
   * use (with ten new recovery codes, returned once); wrong, a try is
   * counted and the fifth voids it. `none` when nothing is pending.
   */
  async confirmEnrolment(tx: Transaction, tenantId: string, userId: string, code: string, at = new Date()) {
    const [row] = await tx
      .select({
        enabledAt: userTwoFactor.enabledAt,
        pending: userTwoFactor.pendingSecretEncrypted,
        pendingCreatedAt: userTwoFactor.pendingCreatedAt,
        attempts: userTwoFactor.pendingAttempts,
      })
      .from(userTwoFactor)
      .where(eq(userTwoFactor.userId, userId))
      .for('update');
    if (row?.enabledAt) return { outcome: 'enabled' as const };
    const fresh = !!row?.pendingCreatedAt && row.pendingCreatedAt.getTime() > at.getTime() - ENROL_MINUTES * 60_000;
    if (!row?.pending || !fresh) {
      // Past its time: not kept, even encrypted (security review 46, C4).
      if (row?.pending) {
        await tx
          .update(userTwoFactor)
          .set({ pendingSecretEncrypted: null, pendingCreatedAt: null, pendingAttempts: 0, updatedAt: new Date() })
          .where(eq(userTwoFactor.userId, userId));
      }
      return { outcome: 'none' as const };
    }
    const secret = this.open(row.pending, tenantId, userId);
    if (!secret) {
      // No code can ever confirm it: dropped, to start again.
      await tx
        .update(userTwoFactor)
        .set({ pendingSecretEncrypted: null, pendingCreatedAt: null, pendingAttempts: 0, updatedAt: new Date() })
        .where(eq(userTwoFactor.userId, userId));
      return { outcome: 'none' as const };
    }
    const step = matchStep(secret, code, at, 0);
    if (step === null) {
      const attempts = row.attempts + 1;
      const voided = attempts >= ENROL_TRIES;
      await tx
        .update(userTwoFactor)
        .set(voided ? { pendingSecretEncrypted: null, pendingCreatedAt: null, pendingAttempts: 0, updatedAt: new Date() } : { pendingAttempts: attempts, updatedAt: new Date() })
        .where(eq(userTwoFactor.userId, userId));
      return { outcome: 'wrong' as const };
    }
    await tx
      .update(userTwoFactor)
      .set({
        secretEncrypted: row.pending,
        enabledAt: new Date(),
        lastUsedStep: step,
        pendingSecretEncrypted: null,
        pendingCreatedAt: null,
        pendingAttempts: 0,
        updatedAt: new Date(),
      })
      .where(eq(userTwoFactor.userId, userId));
    const recoveryCodes = await this.newRecoveryCodes(tx, tenantId, userId);
    return { outcome: 'ok' as const, recoveryCodes };
  }

  /**
   * A code at sign-in: six digits from the authenticator (a step not used
   * before), or a recovery code not used before. Which it was, or null.
   */
  async verify(tx: Transaction, tenantId: string, userId: string, code: string, at = new Date()) {
    const [row] = await tx
      .select({ secret: userTwoFactor.secretEncrypted, lastUsedStep: userTwoFactor.lastUsedStep })
      .from(userTwoFactor)
      .where(eq(userTwoFactor.userId, userId))
      .for('update');
    if (!row?.secret) return null;
    const trimmed = code.trim();
    if (/^\d{6}$/.test(trimmed)) {
      const secret = this.open(row.secret, tenantId, userId);
      const step = secret ? matchStep(secret, trimmed, at, row.lastUsedStep) : null;
      if (step === null) return null;
      await tx.update(userTwoFactor).set({ lastUsedStep: step, updatedAt: new Date() }).where(eq(userTwoFactor.userId, userId));
      return { method: 'totp' as const };
    }
    const [used] = await tx
      .update(twoFactorRecoveryCodes)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(twoFactorRecoveryCodes.userId, userId),
          eq(twoFactorRecoveryCodes.codeHash, recoveryCodeHash(tenantId, trimmed)),
          isNull(twoFactorRecoveryCodes.usedAt),
          isNull(twoFactorRecoveryCodes.voidedAt),
        ),
      )
      .returning({ id: twoFactorRecoveryCodes.id });
    if (!used) return null;
    const { recoveryCodesLeft } = await this.stateOf(tx, userId);
    return { method: 'recovery_code' as const, recoveryCodesLeft };
  }

  /**
   * Whether codes typed inside a session are locked for this person now
   * (security review 46, M1), under a lock on their row, so that guesses at
   * once are counted one by one.
   */
  async sessionCodesLocked(tx: Transaction, userId: string, at = new Date()) {
    const [row] = await tx
      .select({ lockedUntil: userTwoFactor.lockedUntil })
      .from(userTwoFactor)
      .where(eq(userTwoFactor.userId, userId))
      .for('update');
    return !!row?.lockedUntil && row.lockedUntil > at;
  }

  /**
   * A wrong code typed inside a session: counted, and the
   * SESSION_CODE_TRIES-th locks codes there for SESSION_CODE_LOCK_MINUTES.
   * True when this one locked it. Call after `sessionCodesLocked`.
   */
  async sessionCodeFailed(tx: Transaction, userId: string) {
    const [row] = await tx
      .update(userTwoFactor)
      .set({
        failedAttempts: sql`case when ${userTwoFactor.failedAttempts} + 1 >= ${SESSION_CODE_TRIES} then 0 else ${userTwoFactor.failedAttempts} + 1 end`,
        lockedUntil: sql`case when ${userTwoFactor.failedAttempts} + 1 >= ${SESSION_CODE_TRIES} then now() + make_interval(mins => ${SESSION_CODE_LOCK_MINUTES}) else ${userTwoFactor.lockedUntil} end`,
        updatedAt: new Date(),
      })
      .where(eq(userTwoFactor.userId, userId))
      .returning({ lockedUntil: userTwoFactor.lockedUntil });
    return !!row?.lockedUntil && row.lockedUntil > new Date();
  }

  /** A right code typed inside a session: its wrong ones counted back to none. */
  async sessionCodePassed(tx: Transaction, userId: string) {
    await tx.update(userTwoFactor).set({ failedAttempts: 0, lockedUntil: null }).where(eq(userTwoFactor.userId, userId));
  }

  /** Ten new recovery codes, the old ones voided. Returned once, here. */
  async newRecoveryCodes(tx: Transaction, tenantId: string, userId: string) {
    await tx
      .update(twoFactorRecoveryCodes)
      .set({ voidedAt: new Date() })
      .where(and(eq(twoFactorRecoveryCodes.userId, userId), isNull(twoFactorRecoveryCodes.usedAt), isNull(twoFactorRecoveryCodes.voidedAt)));
    const codes = Array.from({ length: RECOVERY_CODES }, newRecoveryCode);
    await tx.insert(twoFactorRecoveryCodes).values(codes.map((code) => ({ tenantId, userId, codeHash: recoveryCodeHash(tenantId, code) })));
    return codes;
  }

  /**
   * Turns two-factor off for a person, by someone else (the table refuses
   * the person themselves), with a reason. Their recovery codes are voided
   * and any pending sign-in ended. False when it was not on.
   */
  async reset(tx: Transaction, userId: string, by: string, reason: Localized) {
    const [row] = await tx
      .select({ enabledAt: userTwoFactor.enabledAt })
      .from(userTwoFactor)
      .where(eq(userTwoFactor.userId, userId))
      .for('update');
    if (!row?.enabledAt) return false;
    await tx
      .update(userTwoFactor)
      .set({
        secretEncrypted: null,
        enabledAt: null,
        lastUsedStep: 0,
        pendingSecretEncrypted: null,
        pendingCreatedAt: null,
        pendingAttempts: 0,
        failedAttempts: 0,
        lockedUntil: null,
        resetAt: new Date(),
        resetBy: by,
        resetReason: reason,
        updatedAt: new Date(),
      })
      .where(eq(userTwoFactor.userId, userId));
    await tx
      .update(twoFactorRecoveryCodes)
      .set({ voidedAt: new Date() })
      .where(and(eq(twoFactorRecoveryCodes.userId, userId), isNull(twoFactorRecoveryCodes.usedAt), isNull(twoFactorRecoveryCodes.voidedAt)));
    await tx
      .update(twoFactorChallenges)
      .set({ usedAt: new Date() })
      .where(and(eq(twoFactorChallenges.userId, userId), isNull(twoFactorChallenges.usedAt)));
    return true;
  }
}

