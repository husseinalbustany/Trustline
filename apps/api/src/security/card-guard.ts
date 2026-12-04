import { AsyncLocalStorage } from 'node:async_hooks';
import { BadRequestException } from '@nestjs/common';
import { holdsCardNumber } from './card-numbers.js';

/**
 * Whether the request being handled is for a client whose profile refuses
 * card numbers (industry profiles, decision 10; security review 34,
 * decision 1). Set for every signed-in request by `CardGuardContext`, and
 * by the public routes once their client is known; unset (off) anywhere
 * else, background work included.
 */
const context = new AsyncLocalStorage<{ refuseCards: boolean }>();

/** Runs `work` with the guard on or off. */
export const withCardGuard = <T>(refuseCards: boolean, work: () => T): T => context.run({ refuseCards }, work);

/** Whether the guard is on for this request. */
export const cardGuardOn = () => context.getStore()?.refuseCards === true;

/** The refusal: a code, never the text or the field. */
export const cardNumberRefusal = () => new BadRequestException({ code: 'card_number_detected' });

/**
 * Refuses a free-text value holding a card number while the guard is on:
 * called by the shared text schemas (i18n/text.ts, i18n/locales.ts) after
 * their own checks, and by the few free-text fields written without them
 * (document sections, drafts, imported files). Identifiers are never
 * passed here, so none can be taken for a card number (review 34, M3).
 */
export function assertNoCardNumber(...values: unknown[]) {
  if (cardGuardOn() && values.some((v) => holdsCardNumber(v))) throw cardNumberRefusal();
}

/** For a zod schema of free text: `.refine(noCardNumber)`, throwing the 400 itself. */
export const noCardNumber = (value: unknown) => {
  assertNoCardNumber(value);
  return true;
};
