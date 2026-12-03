import { offerOf, type ClientAi } from '../ai/client-ai.js';
import { aiPlatformSettings } from '../database/schema.js';
import { PERMISSIONS, SYSTEM_ROLES } from '../identity/permissions.js';
import { mayGrant } from '../identity/scope.js';

const connection = {
  id: 'c',
  name: 'C',
  kind: 'anthropic' as const,
  region: 'global',
  inferenceType: 'global' as const,
  models: [],
  credentialEnv: 'AI_CREDENTIAL_ANTHROPIC_X',
  active: true,
};
const client = (insightsCleared: boolean): ClientAi => ({
  medicalOptionExists: true,
  settings: {
    offered: true,
    allowanceOverrides: {},
    medicalOptionAllowed: false,
    monthlySpendingLimitMicroUsd: null,
    clientEnabled: true,
    clientSwitchedBy: null,
    clientSwitchedAt: null,
    updatedAt: new Date(),
  },
  features: {
    drafting: { connection, model: 'm', quickModel: null },
    insights: { connection, model: 'm', quickModel: null },
    assistant: null,
  },
  insightsCleared,
  planAllowances: { drafting: null, insights: null, assistant: null },
  allowances: { drafting: null, insights: null, assistant: null },
});
const modules = ['incidents', 'policies', 'ai_assistant'] as const;

/**
 * Insights on incidents may be offered to no client until a recogniser of
 * named entities is added or the legal review accepts the risk in writing
 * (docs/specs/ai-providers-and-allowances.md, "Limits of name removal").
 */
describe('the gate of insights on incidents', () => {
  it('is off by default', () => {
    const column = aiPlatformSettings.insightsCleared;
    expect(column.notNull).toBe(true);
    expect(column.default).toBe(false);
  });

  it('keeps insights from a client fully configured for them, and nothing else', () => {
    expect(offerOf(client(false), [...modules], 'insights')).toEqual({ offered: false, reason: 'not_cleared' });
    expect(offerOf(client(false), [...modules], 'drafting')).toEqual({ offered: true });
    expect(offerOf(client(true), [...modules], 'insights')).toEqual({ offered: true });
    // The chat assistant, whose conversations can carry personal details,
    // waits for the same clearance.
    const withAssistant = (cleared: boolean) => {
      const c = client(cleared);
      c.features.assistant = c.features.insights;
      return c;
    };
    expect(offerOf(withAssistant(false), [...modules], 'assistant')).toEqual({ offered: false, reason: 'not_cleared' });
    expect(offerOf(withAssistant(true), [...modules], 'assistant')).toEqual({ offered: true });
    // Every other reason reads first, as before the gate.
    expect(offerOf(client(false), [...modules], 'assistant')).toEqual({ offered: false, reason: 'not_configured' });
    // A client without the modules is told that first.
    expect(offerOf(client(false), ['policies'], 'insights')).toEqual({ offered: false, reason: 'module' });
  });

  it('leaves the right to sign the medical agreement with nobody until it is given', () => {
    expect(PERMISSIONS).toContain('ai.medical_agreement');
    for (const role of SYSTEM_ROLES) expect([role.code, role.permissions.includes('ai.medical_agreement')]).toEqual([role.code, false]);
    // Whoever manages the whole organization's settings may give it.
    expect(mayGrant({ scope: { 'settings.manage': 'all' } }, 'ai.medical_agreement', null)).toBe(true);
    expect(mayGrant({ scope: { 'settings.manage': ['u1'] } }, 'ai.medical_agreement', null)).toBe(false);
  });
});
