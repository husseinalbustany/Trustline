import { shiftDay } from '../i18n/time-zones.js';
import { INFOSEC_STARTER_DOCUMENTS, type InfosecGroup } from '../identity/infosec-content.js';
import { STORY, STORY_KEYS, type StoryKey } from './seed-fintech-client.js';
import { pdfFile } from './seed-fintech-evidence.js';
import { en, once, other, type Ctx, type Person } from './seed-fintech-pci.js';
import { TEXTS } from './seed-fintech-texts.js';

/**
 * The fintech demonstration client's documents (seed-fintech.ts).
 *
 * The company's PCI DSS programme was formalised before it used Trustline:
 * its PCI-critical documents were approved then, and are brought in as
 * Trustline brings in any organization's existing documents, by import
 * (`POST /policies/imports`), with the day each was approved, by which
 * body, and where the signed original is kept. Nothing is approved here
 * after the fact. Their owners confirm the imports (one is left to confirm
 * within the 30 days the app gives). The incident response plan's update
 * after the payment page incident is a new version going through the
 * approval route now. Every other starter document is a draft being
 * written in Trustline.
 */

/** A starter's PCI DSS requirements as reference lines, which the PCI DSS evidence view reads. */
export const pci = (requirements: string[]) => requirements.map((r) => `PCI DSS ${r}`);

/**
 * The requirements each document answers besides the starter list's: the
 * parts of a parent it names (10.4.1 under 10.4), which the evidence view
 * lists on their own, and what the document covers more (the x.1.2 roles,
 * 3.5.x, 6.3.2, the TRAs). At most 30 together.
 */
const REFERENCES: Record<string, string[]> = {
  '1': ['12.1.1', '12.1.2', '12.1.3', '12.1.4', '12.4.1', '12.6.3', '1.1.2', '2.1.2', '3.1.2', '4.1.2', '5.1.2', '6.1.2', '7.1.2', '8.1.2', '9.1.2', '10.1.2', '11.1.2'],
  '5': ['12.3.1', '12.3.2', '5.3.2.1', '7.2.5.1', '8.6.3', '10.4.2.1', '11.3.1.1', '11.6.1', '12.10.4.1'],
  '7': ['1.1.1', '1.1.2', '1.2.1', '1.2.5', '1.2.7', '1.3.1', '1.3.2', '1.4.1', '1.4.2', '1.5.1'],
  '8': ['2.1.1', '2.1.2', '2.2.1', '2.2.2', '2.2.4', '2.2.5', '2.2.7'],
  '9': ['3.1.1', '3.1.2', '3.2.1', '3.3.1', '3.4.1', '3.5.1', '3.5.1.1', '3.5.1.2', '9.4.6', '9.4.7', '12.10.7'],
  '10': ['3.6.1', '3.6.1.1', '3.6.1.2', '3.7.1', '3.7.2', '3.7.3', '3.7.4', '3.7.5', '3.7.6', '3.7.7', '3.7.9', '4.1.1', '4.1.2', '4.2.1', '4.2.1.1', '12.3.3'],
  '11': ['5.1.1', '5.1.2', '5.2.1', '5.2.2', '5.2.3', '5.2.3.1', '5.3.1', '5.3.2', '5.3.2.1', '5.4.1'],
  '12': ['6.1.1', '6.1.2', '6.2.1', '6.2.2', '6.2.3', '6.2.4', '6.3.2', '6.4.1', '6.4.2', '6.4.3', '6.5.1', '6.5.2', '6.5.3', '6.5.4', '6.5.5', '6.5.6'],
  '13': ['6.3.1', '6.3.2', '6.3.3', '11.1.2', '11.3.1', '11.3.1.1', '11.3.1.2', '11.3.1.3', '11.3.2', '11.3.2.1'],
  '14': ['7.1.1', '7.1.2', '7.2.1', '7.2.2', '7.2.3', '7.2.4', '7.2.5', '7.2.5.1', '7.2.6', '8.1.1', '8.1.2', '8.2.1', '8.2.2', '8.2.5', '8.2.6', '8.3.1', '8.3.6', '8.4.1', '8.4.2', '8.4.3', '8.5.1', '8.6.1', '8.6.2', '8.6.3'],
  '15': ['9.1.1', '9.1.2', '9.2.1', '9.3.1', '9.4.1', '9.4.6', '9.4.7', '9.5.1'],
  '16': ['10.1.1', '10.1.2', '10.2.1', '10.2.1.1', '10.2.1.2', '10.2.2', '10.3.1', '10.3.2', '10.3.3', '10.3.4', '10.4.1', '10.4.1.1', '10.4.2', '10.4.2.1', '10.4.3', '10.5.1', '10.6.1', '10.6.2', '10.6.3', '10.7.1', '10.7.2', '10.7.3'],
  '17': ['11.1.1', '11.1.2', '11.4.1', '11.4.2', '11.4.3', '11.4.4', '11.4.5', '11.4.6', '11.5.1', '11.5.1.1', '11.5.2', '11.6.1'],
  '18b': ['12.10.1', '12.10.7', '3.2.1'],
};

/**
 * The documents approved before Trustline, as their originals say: days
 * ago it was approved, its edition, the body that approved it, and its
 * next review in days from today. Approved bodies, never a person's name.
 */
type Original = { approvedDaysAgo: number; label: string; approvedBy: string; nextReviewIn: number };
const STEERING = 'Information security steering group';
const ORIGINALS: Record<string, Original> = {
  // Reviewed and reissued at the yearly policy review.
  '1': { approvedDaysAgo: 65, label: 'Issue 2', approvedBy: 'Executive committee', nextReviewIn: 295 },
  '9': { approvedDaysAgo: 65, label: 'Issue 2', approvedBy: STEERING, nextReviewIn: 295 },
  '10': { approvedDaysAgo: 65, label: 'Issue 2', approvedBy: STEERING, nextReviewIn: 295 },
  '12': { approvedDaysAgo: 65, label: 'Issue 2', approvedBy: STEERING, nextReviewIn: 295 },
  '13': { approvedDaysAgo: 65, label: 'Issue 2', approvedBy: STEERING, nextReviewIn: 295 },
  '14': { approvedDaysAgo: 65, label: 'Issue 2', approvedBy: STEERING, nextReviewIn: 295 },
  '20': { approvedDaysAgo: 65, label: 'Issue 2', approvedBy: STEERING, nextReviewIn: 295 },
  '4': { approvedDaysAgo: 230, label: 'Issue 2', approvedBy: STEERING, nextReviewIn: 135 },
  '16': { approvedDaysAgo: 150, label: 'Issue 2', approvedBy: STEERING, nextReviewIn: 210 },
  '22': { approvedDaysAgo: 230, label: 'Issue 2', approvedBy: STEERING, nextReviewIn: 135 },
  '23': { approvedDaysAgo: 230, label: 'Issue 1', approvedBy: STEERING, nextReviewIn: 135 },
  '5': { approvedDaysAgo: 120, label: 'Issue 2', approvedBy: STEERING, nextReviewIn: 240 },
  '18': { approvedDaysAgo: 200, label: 'Issue 3', approvedBy: STEERING, nextReviewIn: 160 },
  '18a': { approvedDaysAgo: 200, label: 'Issue 2', approvedBy: STEERING, nextReviewIn: 160 },
  '18b': { approvedDaysAgo: 200, label: 'Issue 2', approvedBy: STEERING, nextReviewIn: 160 },
  // Written after the first assessment; reviewed after each AOC.
  // Its yearly review falls due in the next weeks.
  '21': { approvedDaysAgo: 325, label: 'Issue 1', approvedBy: STEERING, nextReviewIn: 40 },
};

/** Said to be approved only in the built-in client. In a client from a people file they are drafts, for its own people to approve. */
const INVENTED_ONLY = new Set(['4', '16', '22', '23']);

/** Who owns a starter document in the story, by the first of its suggested owners. */
const OWNER_OF: Partial<Record<InfosecGroup, StoryKey>> = {
  ciso: 'leila',
  security_architect: 'leila',
  secops_lead: 'leila',
  executive_sponsor: 'samir',
  pci_manager: 'tomas',
  risk_manager: 'tomas',
  procurement: 'tomas',
  compliance: 'tomas',
  hr: 'tomas',
  legal: 'tomas',
  it_ops_lead: 'farah',
  facilities: 'farah',
  head_of_engineering: 'priya',
};

/** Documents staff acknowledge. In the built-in client everyone has. */
const STAFF_DOCUMENTS = new Set(['1', '4', '9']);
/** In a client from a people file, acknowledged by some of those asked, waited for from the others. */
const ACKNOWLEDGED_BY_SOME: Record<string, StoryKey[]> = {
  '1': ['priya', 'marco', 'farah', 'jonas', 'nour', 'samir', 'tomas'],
  '9': ['nour', 'elena', 'marco', 'priya', 'jonas'],
};

/** Every document staff acknowledge is acknowledged again each year (12.6.3), whatever the starter list says. */
const REACKNOWLEDGE_MONTHS = 12;

/** Imports whose owner has not yet confirmed them: the app gives 30 days. */
const UNCONFIRMED = new Set(['12']);

type Version = { revision: number };

export async function documents({ call, upload, p, units, today, client }: Ctx) {
  // The import is signed by a quality officer (policies.import); the update
  // of the incident response plan is prepared by them, reviewed by the
  // other officer, and waits for the approving authority.
  const importer = p.tomas;
  const reviewer = other(p, ['leila', 'tomas'], [importer]);
  const types = await call<{ id: string; code: string; sections: { key: string; required: boolean }[] }[]>('GET', '/policies/types', undefined, importer.cookie);
  const categories = await call<{ id: string; code: string }[]>('GET', '/policies/categories', undefined, importer.cookie);
  const categoryId = (code: string) => (categories.find((c) => c.code === code) ?? categories[0]).id;
  const company = client.shortName;
  const day = (n: number) => shiftDay(today, n);
  const counts = { imported: 0, confirmed: 0, in_review: 0, draft: 0, acknowledgements: 0, files: 0 };

  const base = (source: (typeof INFOSEC_STARTER_DOCUMENTS)[number]) => {
    const ownerKey = OWNER_OF[source.owners[0]] ?? 'leila';
    return {
      ownerKey,
      body: {
        typeId: types.find((t) => t.code === source.typeCode)!.id,
        categoryId: categoryId(source.number === '2' || source.number === '20' ? 'GOV' : 'INF'),
        title: en(source.title.en),
        ownerId: p[ownerKey].id,
        ownerUnitId: units[STORY[ownerKey].home ?? 'SEC'],
        reviewMonths: source.reviewMonths,
        references: pci([...new Set([...source.requirements, ...(REFERENCES[source.number] ?? [])])]),
      },
    };
  };

  // The documents approved before Trustline, in one batch under one signature.
  const isImported = (number: string) => number in ORIGINALS && !(client.fromFile && INVENTED_ONLY.has(number));
  const imported = INFOSEC_STARTER_DOCUMENTS.filter((d) => isImported(d.number));
  const batch = await call<{ documents: { index: number; id: string; versionId: string }[] }>('POST', '/policies/imports', {
    password: importer.password,
    documents: imported.map((source) => {
      const original = ORIGINALS[source.number];
      return {
        ...base(source).body,
        revisionLabel: original.label,
        approvedOn: day(-original.approvedDaysAgo),
        approvedBy: original.approvedBy,
        originalKeptAt: en('Document management system, ISMS register: the signed PDF of this issue.'),
        effectiveOn: day(-original.approvedDaysAgo + 7),
        nextReviewOn: day(original.nextReviewIn),
        content: { en: TEXTS[source.number](company) },
        acknowledgementRequired: STAFF_DOCUMENTS.has(source.number),
      };
    }),
  }, importer.cookie);
  counts.imported = batch.documents.length;

  for (const made of batch.documents) {
    const source = imported[made.index];
    const { ownerKey } = base(source);
    const owner = p[ownerKey];
    const path = `/policies/documents/${made.id}`;
    // Staff acknowledge the policy again every year (12.6.3).
    const reacknowledgeMonths = source.reacknowledgeMonths ?? (STAFF_DOCUMENTS.has(source.number) ? REACKNOWLEDGE_MONTHS : null);
    if (reacknowledgeMonths) {
      const doc = await call<Version>('GET', path, undefined, importer.cookie);
      await call('PATCH', path, { reacknowledgeMonths, revision: doc.revision }, importer.cookie);
    }
    // A supporting file: the record of the approval the import states, never the document's own text.
    if (STAFF_DOCUMENTS.has(source.number) || source.number === '18') {
      const original = ORIGINALS[source.number];
      await upload('document', made.id, 'supporting', pdfFile(`Approval record ${source.title.en} ${original.label}`, [
        ['Document', `${source.title.en}, ${original.label}`],
        ['Approved by', original.approvedBy],
        ['Approved on', day(-original.approvedDaysAgo)],
        ['Effective from', day(-original.approvedDaysAgo + 7)],
        ['Minute', `The ${original.approvedBy.toLowerCase()} approved ${original.label} of this document as presented, with no change asked for.`],
        ['Signed original', 'Kept in the document management system, ISMS register.'],
      ]), importer.cookie);
      counts.files += 1;
    }
    if (owner.id !== importer.id && !UNCONFIRMED.has(source.number)) {
      const doc = await call<Version>('GET', path, undefined, owner.cookie);
      await call('POST', `${path}/confirm-import`, { password: owner.password, revision: doc.revision }, owner.cookie);
      counts.confirmed += 1;
    }
    const readers = client.fromFile ? (ACKNOWLEDGED_BY_SOME[source.number] ?? []) : STAFF_DOCUMENTS.has(source.number) ? STORY_KEYS : [];
    for (const reader of once(readers.map((k) => p[k]))) {
      await call('POST', `${path}/versions/${made.versionId}/acknowledge`, { password: reader.password }, reader.cookie);
      counts.acknowledgements += 1;
    }
    if (source.number === '18') counts.in_review += await updatePlan(call, path, importer, reviewer);
  }

  // Every other starter document: a draft being written in Trustline.
  for (const source of INFOSEC_STARTER_DOCUMENTS.filter((d) => !isImported(d.number))) {
    const { body } = base(source);
    const doc = await call<{ id: string; inProgress: { id: string } }>('POST', '/policies/documents', {
      ...body,
      acknowledgementRequired: false,
      reacknowledgeMonths: source.reacknowledgeMonths ?? null,
    }, importer.cookie);
    const path = `/policies/documents/${doc.id}/versions/${doc.inProgress.id}`;
    const version = await call<Version>('GET', path, undefined, importer.cookie);
    const type = types.find((t) => t.code === source.typeCode)!;
    const draft: Record<string, string> = {
      purpose: `Draft. To set out what ${company} expects of its people under the ${source.title.en}, and why.`,
      scope: `Everyone who works for ${company}, and every system that stores, processes or transmits account data or can affect its security.`,
      responsibilities: 'To be written: who owns this document, and who does each step.',
    };
    const required = Object.fromEntries(type.sections.filter((s) => s.required).map((s) => [s.key, draft[s.key] ?? 'To be written.']));
    await call('PATCH', path, { revision: version.revision, content: { en: required } }, importer.cookie);
    counts.draft += 1;
  }
  return counts;
}

/**
 * The incident response plan's update after the payment page incident: a
 * new version of the imported plan, its changed steps, submitted and
 * reviewed, waiting for the approving authority. 1 if it reached review.
 */
async function updatePlan(call: Ctx['call'], path: string, writer: Person, reviewer: Person | null) {
  await call('POST', `${path}/versions`, {}, writer.cookie);
  const doc = await call<{ inProgress: { id: string } }>('GET', path, undefined, writer.cookie);
  const versionPath = `${path}/versions/${doc.inProgress.id}`;
  let version = await call<Version & { content: { en?: Record<string, string> } }>('GET', versionPath, undefined, writer.cookie);
  const steps = version.content.en?.steps ?? '';
  const report = `## 1. Report
Anyone who suspects an incident reports it in Trustline at once, or by phone to the on-call responder out of hours. Alerts from the payment page tamper detection, the log monitoring service and file integrity monitoring go straight to the on-call responder, never only to a shared mailbox, and are responded to under this plan (12.10.5). The tamper detection runs every hour.

A log source that stops sending is itself an alert (10.7.2).`;
  version = await call('PATCH', versionPath, {
    revision: version.revision,
    content: { en: { steps: steps.replace(/^## 1\. Report\n[\s\S]*?(?=\n## 2\.)/, `${report}\n`) } },
    changeSummary: en('After the payment page incident: tamper and log alerts go to the on-call responder, the tamper detection runs hourly, and a silent log source raises an alert (12.10.6).'),
  }, writer.cookie);
  if (!reviewer) return 0;
  version = await call('POST', `${versionPath}/submit`, { revision: version.revision }, writer.cookie);
  await call('POST', `${versionPath}/approve`, { revision: version.revision, password: reviewer.password, comment: 'Matches the investigation\'s recommendations.' }, reviewer.cookie);
  return 1;
}
