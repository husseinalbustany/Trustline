import {
  BACKOFF_MINUTES,
  CLAIM_MS,
  CLIENT_BUDGET_MS,
  digestDay,
  EMAIL_EVERY_MS,
  EXPIRES_AFTER_MS,
  heldMessage,
  MAX_ATTEMPTS,
  pauseMessage,
} from './email-worker.service.js';
import type { MailHeld, MailRoute } from './mail-routes.js';
import type { MailSender } from './sender.js';
import { categoryOf, IMMEDIATE_KINDS, SAFETY_WHILE_SUSPENDED } from './kinds.js';

describe('the email worker', () => {
  it('queues the daily digest from 07:00 on the organization’s own clock', () => {
    expect(digestDay(new Date('2026-11-28T06:59:00Z'), 'UTC')).toBeNull();
    expect(digestDay(new Date('2026-11-28T07:00:00Z'), 'UTC')).toBe('2026-11-28');
    expect(digestDay(new Date('2026-11-28T23:59:00Z'), 'UTC')).toBe('2026-11-28');
    // Riyadh is three hours ahead: 07:00 there is 04:00 in UTC.
    expect(digestDay(new Date('2026-11-28T03:59:00Z'), 'Asia/Riyadh')).toBeNull();
    expect(digestDay(new Date('2026-11-28T04:00:00Z'), 'Asia/Riyadh')).toBe('2026-11-28');
    // Its day, not UTC's: past midnight there, it is not yet 07:00...
    expect(digestDay(new Date('2026-11-28T22:00:00Z'), 'Asia/Riyadh')).toBeNull();
    // ...and 14 hours ahead, 18:00 in UTC is 08:00 the next day.
    expect(digestDay(new Date('2026-11-28T18:00:00Z'), 'Pacific/Kiritimati')).toBe('2026-11-29');
  });

  it('gives up after five attempts, well within the day an email is worth sending in', () => {
    expect(MAX_ATTEMPTS).toBe(5);
    const waited = BACKOFF_MINUTES.reduce((a, b) => a + b, 0) * 60_000;
    expect(waited + MAX_ATTEMPTS * CLAIM_MS).toBeLessThan(EXPIRES_AFTER_MS);
  });

  it('gives one client’s queue a time in each run, well within a claim', () => {
    expect(CLIENT_BUDGET_MS).toBeGreaterThanOrEqual(EMAIL_EVERY_MS);
    expect(CLIENT_BUDGET_MS).toBeLessThan(CLAIM_MS);
  });
});

describe('what the worker logs of a mail service that cannot send', () => {
  const connectionId = '00000000-0000-4000-8000-0000000000c1';
  const clientId = '00000000-0000-4000-8000-0000000000a1';
  const held = (reason: MailHeld['held']): MailHeld => ({
    held: reason,
    key: `connection:${connectionId}`,
    connectionId,
    connectionKind: 'smtp',
    credentialEnv: 'MAIL_CREDENTIAL_SPEC',
  });

  it('says why a client’s own connection is held, for each reason, and that its email waits', () => {
    expect(heldMessage(held('credentials_missing'), clientId)).toContain('MAIL_CREDENTIAL_SPEC is not set');
    expect(heldMessage(held('credential_host_mismatch'), clientId)).toContain('belongs to another host');
    expect(heldMessage(held('host_not_allowed'), clientId)).toContain('its host is not one on the internet');
    expect(heldMessage(held('connection_inactive'), clientId)).toContain('is deactivated');
    expect(heldMessage(held('login_required'), clientId)).toContain('it has no login');
    for (const reason of ['credentials_missing', 'credential_host_mismatch', 'host_not_allowed', 'login_required'] as const) {
      expect(heldMessage(held(reason), clientId)).not.toContain('deactivated');
    }
    for (const reason of ['credentials_missing', 'credential_host_mismatch', 'host_not_allowed', 'login_required', 'connection_inactive'] as const) {
      const message = heldMessage(held(reason), clientId);
      expect(message).toContain(connectionId);
      expect(message).toContain(clientId);
      expect(message).toContain('Its email waits');
    }
  });

  it('says what was paused, for how long, and never an address', () => {
    const sender: MailSender = { mode: 'smtp', send: () => Promise.resolve(), close: () => Promise.resolve() };
    const own: MailRoute = { key: `connection:${connectionId}`, sender, from: { address: 'quality@client.example', name: 'Q' }, connectionId, connectionKind: 'smtp' };
    const deployment: MailRoute = { key: 'default', sender, connectionId: null, connectionKind: null };
    const until = 0;
    expect(pauseMessage(own, clientId, { reason: 'unreachable', code: 'ETIMEDOUT', until })).toMatch(/could not be reached \(ETIMEDOUT\): nothing is sent through it for 2 minutes/);
    expect(pauseMessage(deployment, clientId, { reason: 'unreachable', code: 'ECONNECTION', until })).toContain('check SMTP_HOST');
    expect(pauseMessage(own, clientId, { reason: 'sender', code: '553', until })).toContain("the connection's other clients go on");
    expect(pauseMessage(deployment, clientId, { reason: 'sender', code: '553', until })).toContain(`client ${clientId}'s email (553): nothing of that client's is sent for 5 minutes, other clients go on`);
    expect(pauseMessage(own, clientId, { reason: 'login', code: 'EAUTH', until })).toContain('for 5 minutes');
    for (const reason of ['login', 'sender', 'unreachable'] as const) {
      expect(pauseMessage(own, clientId, { reason, code: '553', until })).not.toContain('@');
    }
  });
});

describe('what is emailed at once', () => {
  it('a new report or a handover only when serious, the others always', () => {
    expect(categoryOf('incident_reported', { serious: true })).toBe('immediate');
    expect(categoryOf('incident_reported', { serious: false })).toBeNull();
    expect(categoryOf('incident_handed_over', { serious: false })).toBeNull();
    expect(categoryOf('incident_handed_over', { serious: true })).toBe('immediate');
    for (const kind of [
      'sentinel_flagged',
      'incident_assigned',
      'sign_off_requested',
      'document_step_assigned',
      'review_approval_requested',
    ] as const) {
      expect(categoryOf(kind, { serious: false })).toBe('immediate');
    }
    expect(categoryOf('acknowledgements_overdue_digest', { serious: false })).toBe(
      'weekly_digest',
    );
    for (const kind of [
      'comment_added',
      'status_changed',
      'sign_off_decided',
      'due_soon',
      'overdue',
      'public_form_paused',
      'document_returned',
      'document_published',
      'acknowledgement_assigned',
      'review_due',
    ] as const) {
      expect(categoryOf(kind, { serious: true })).toBeNull();
    }
  });

  it('still sends what is about incidents while the subscription is suspended, and not approvals', () => {
    // Approvals wait: a step, a "no change" review (business decision 6),
    // and a committee pack or committee minutes to sign, which cannot be
    // signed while suspended.
    const approvals = ['document_step_assigned', 'review_approval_requested', 'risk_step_assigned', 'report_pack_to_sign', 'committee_minutes_to_sign', 'investigation_step_assigned'];
    for (const kind of IMMEDIATE_KINDS.filter((k) => !approvals.includes(k))) {
      expect(SAFETY_WHILE_SUSPENDED).toContain(kind);
    }
    for (const kind of approvals) expect(SAFETY_WHILE_SUSPENDED).not.toContain(kind);
    expect(SAFETY_WHILE_SUSPENDED).toContain('acknowledgements_overdue_digest');
  });
});
