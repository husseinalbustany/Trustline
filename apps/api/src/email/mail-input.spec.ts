import { BadRequestException } from '@nestjs/common';
import { assertMailConnection, createMailConnectionSchema, MAIL_PORTS, updateMailConnectionSchema } from './mail-input.js';

const codeOf = (run: () => void) => {
  try {
    run();
  } catch (error) {
    if (error instanceof BadRequestException) return (error.getResponse() as { code?: string }).code ?? null;
    throw error;
  }
  return null;
};

describe('what a mail connection must be', () => {
  const smtp = { kind: 'smtp', host: 'smtp.mail.example', port: 587, tls: 'starttls', username: 'relay', credentialEnv: 'MAIL_CREDENTIAL_RELAY' } as const;
  const noLogin = { ...smtp, username: null, credentialEnv: null };

  it('has a login in production, where only a credential pins it to its host (security review 45, M1)', () => {
    expect(codeOf(() => assertMailConnection(noLogin, { NODE_ENV: 'production' }))).toBe('login_required');
    expect(codeOf(() => assertMailConnection(smtp, { NODE_ENV: 'production' }))).toBeNull();
    // Half a login is said as that, wherever it runs.
    expect(codeOf(() => assertMailConnection({ ...noLogin, username: 'relay' }, { NODE_ENV: 'production' }))).toBe('login_incomplete');
    expect(codeOf(() => assertMailConnection({ ...smtp, username: null }, { NODE_ENV: 'production' }))).toBe('login_incomplete');
    // Outside production, a server that asks for no login is allowed.
    for (const NODE_ENV of ['development', 'test', undefined]) {
      expect(codeOf(() => assertMailConnection(noLogin, { NODE_ENV })), String(NODE_ENV)).toBeNull();
    }
    // The setting that lets tests reach private hosts lifts nothing in production.
    expect(
      codeOf(() => assertMailConnection(noLogin, { NODE_ENV: 'production', MAIL_CONNECTIONS_ALLOW_PRIVATE_HOSTS: 'true' })),
    ).toBe('login_required');
  });

  it('is not asked for a login by a change that only switches it off, and for every other rule still (security review 47, M1)', () => {
    const production = { NODE_ENV: 'production' };
    expect(codeOf(() => assertMailConnection(noLogin, production, { switchingOff: true }))).toBeNull();
    expect(codeOf(() => assertMailConnection(noLogin, production, { switchingOff: false }))).toBe('login_required');
    expect(codeOf(() => assertMailConnection({ ...noLogin, username: 'relay' }, production, { switchingOff: true }))).toBe('login_incomplete');
    expect(codeOf(() => assertMailConnection({ ...noLogin, host: '10.0.0.5' }, production, { switchingOff: true }))).toBe('host_not_allowed');
  });

  it('is on one of the ports mail is submitted on (security review 45, C1)', () => {
    expect([...MAIL_PORTS]).toEqual([25, 465, 587, 2525]);
    const body = { kind: 'smtp', name: 'Relay', host: 'smtp.mail.example' };
    for (const port of MAIL_PORTS) {
      expect(createMailConnectionSchema.safeParse({ ...body, port }).success, String(port)).toBe(true);
      expect(updateMailConnectionSchema.safeParse({ port }).success, String(port)).toBe(true);
    }
    for (const port of [0, 1, 22, 80, 443, 587.5, 1025, 5432, 6379, 8025, 65_535, 70_000, -25, '587']) {
      expect(createMailConnectionSchema.safeParse({ ...body, port }).success, String(port)).toBe(false);
      expect(updateMailConnectionSchema.safeParse({ port }).success, String(port)).toBe(false);
    }
    // Left out: 587, or 465 with TLS from the start (newMailConnection).
    expect(createMailConnectionSchema.safeParse(body).success).toBe(true);
  });
});
