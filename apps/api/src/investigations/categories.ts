import type { Transaction } from '../database/client.js';
import { investigationCategories } from '../database/schema.js';

/**
 * The fishbone's starting categories, in order (docs/specs/investigations.md,
 * decision 11); each worded by its code in the web app's dictionaries and in
 * the report's PDF.
 */
export const STARTING_CATEGORIES = ['people', 'tasks', 'equipment', 'environment', 'organization', 'communication', 'person_served'] as const;
export type StartingCategory = (typeof STARTING_CATEGORIES)[number];

/** Gives a new investigation the starting categories, written by who opened it. */
export async function addStartingCategories(tx: Transaction, tenantId: string, investigationId: string, userId: string) {
  await tx
    .insert(investigationCategories)
    .values(STARTING_CATEGORIES.map((code, i) => ({ tenantId, investigationId, writtenBy: userId, code, position: i + 1 })));
}
