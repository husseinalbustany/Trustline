import type { Localized } from '../i18n/locales.js';

/**
 * The starting approval route of an investigation's report
 * (docs/specs/investigations.md, decision 14): one approval step by the
 * Quality officer role. Each client changes it in the investigations
 * settings; made only where the client has that built-in role.
 */
export const DEFAULT_INVESTIGATION_ROUTE: {
  name: Localized;
  steps: { kind: 'review' | 'approve'; roleCode: string; dueInDays: number }[];
} = {
  name: { en: 'Approval of an investigation report', ar: 'اعتماد تقرير تحقيق', fr: 'Approbation d’un rapport d’enquête' },
  steps: [{ kind: 'approve', roleCode: 'quality_officer', dueInDays: 7 }],
};
