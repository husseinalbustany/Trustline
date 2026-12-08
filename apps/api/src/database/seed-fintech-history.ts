import { monthsAfter } from '../compliance/compliance.service.js';
import { shiftDay } from '../i18n/time-zones.js';
import type { StoryKey } from './seed-fintech-client.js';
import { pdfFile } from './seed-fintech-evidence.js';
import { en, type Call, type People, type Person, type Upload } from './seed-fintech-pci.js';

/**
 * The compliance calendar's past, before the company used Trustline: each
 * check's earlier cycles, brought in as checks recorded later
 * (docs/specs/compliance-calendar.md, decisions 12 and 13), with the day
 * each was really performed and where its record is kept: the compliance
 * tracker spreadsheet, tickets, the paper register, the QSA's workpapers.
 * Each is recorded by a compliance manager who is not the check's reviewer
 * and signed by the reviewer, as the API requires.
 *
 * Most cycles were on time; a few late, each saying why; one missed (the
 * access review the company ran yearly, not every six months, as its risk
 * register says), recorded as not done, since the next cycle exists only
 * once one is signed. Two were done with issues, with their remediation,
 * done at the time. Nothing here says what the payment page incident later
 * disproved: the script reviews before it covered the scripts of the
 * company's own release, and say so.
 */

/** One past cycle, oldest first. `late`: days after its due day it was performed; else it was a few days early. */
export type Past = {
  note: string;
  evidence: string;
  source: 'tracker' | 'paper' | 'qsa' | 'tickets';
  late?: number;
  result?: 'done_with_issues' | 'not_done';
  remediation?: string;
  /** What was done about it at the time: an action, completed with this note. */
  fix?: { title: string; owner: StoryKey; done: string };
};

const REASON: Record<Past['source'], (row: number) => string> = {
  tracker: (row) => `Performed before Trustline; brought in from the compliance tracker spreadsheet, row ${row}.`,
  paper: (row) => `Performed before Trustline; brought in from the paper register of security checks, page ${row}.`,
  qsa: () => 'Performed before Trustline; brought in from the QSA\'s workpapers of the last annual assessment.',
  tickets: (row) => `Performed before Trustline; brought in from the operations ticket queue and the compliance tracker spreadsheet, row ${row}.`,
};

/** A few cycles alike: the same note, evidence numbered per cycle. */
const alike = (n: number, note: string, evidence: (i: number) => string, source: Past['source'] = 'tracker'): Past[] =>
  Array.from({ length: n }, (_, i) => ({ note, evidence: evidence(i), source }));

/** Each check's earlier cycles, by its starter code or its custom title. */
export const HISTORY: Record<string, Past[]> = {
  operational_review: [
    ...alike(2, 'Quarter sampled: log reviews, network rule reviews, configuration standards, alert responses and change records. All performed as the procedures require.', (i) => `Quarterly operational review record, Q${i + 1}`),
    { note: 'Quarter sampled as the procedure requires; all tasks performed. Done six days after its due day: the quarter-end close took the PCI compliance manager that week.', evidence: 'Quarterly operational review record, Q3', source: 'tracker', late: 6 },
    { note: 'Quarter sampled: all tasks performed, the access review excepted (missed; see that check).', evidence: 'Quarterly operational review record, Q4', source: 'tracker' },
  ],
  scope_confirmation: alike(2, 'Scope confirmed against the data flows and the inventory: the card transaction intake, the card-linked data store and the bank file transfer gateway; no account data found elsewhere by the discovery scan.', (i) => `Scope confirmation memo SC-${i + 1}`),
  ir_plan_test: [{ note: 'Tabletop exercise on a changed payment page script: roles, containment, notices to the acquirer, the card brands and the partner banks, and recovery. Two gaps in the contact list were corrected in Issue 3 of the plan.', evidence: 'Tabletop exercise record TT-2026-02', source: 'paper' }],
  ir_plan_review: [{ note: 'Plan reviewed; no change of substance. The contact list is updated after the tabletop exercise.', evidence: 'Security Incident Response Plan, Issue 2, review record', source: 'tracker' }],
  tra_review: [{ note: 'TRA-01 to TRA-07 reviewed: threats and systems unchanged, frequencies kept, TRA-03 (11.6.1) weekly among them.', evidence: 'TRA register, yearly review', source: 'tracker' }],
  crypto_review: [{ note: 'Cipher suites and protocols reviewed on every public endpoint and the bank file transfer link; keys and certificates matched the inventory.', evidence: 'Cryptography review sheet, last year', source: 'tracker' }],
  technology_review: [{ note: 'Hardware and software in scope reviewed for end of support: two container base images were moved to supported versions.', evidence: 'Technology review sheet; tickets OPS-2210, OPS-2214', source: 'tickets' }],
  policy_review: [{ note: 'The policy set reviewed for the year; Issue 2 of each was approved by the steering group and the Information Security Policy by the executive committee.', evidence: 'Steering group minutes, policy review item', source: 'tracker' }],
  vulnerability_scans: [
    { note: 'Internal authenticated scans clean after rescans; ASV external scan passing.', evidence: 'Internal scan reports and ASV report, Q1', source: 'tracker' },
    { note: 'Internal scans clean after rescans; ASV external scan passing.', evidence: 'Internal scan reports and ASV report, Q2', source: 'tracker' },
    {
      note: 'The first ASV scan failed on an outdated TLS setting on the bank file transfer gateway; fixed and rescanned to a pass within the quarter. Internal scans clean after rescans.',
      evidence: 'ASV failing and passing reports, Q3; ticket OPS-2391', source: 'tickets', result: 'done_with_issues',
      remediation: 'The gateway\'s TLS settings were brought under the configuration standard, so that a rebuilt gateway keeps them.',
      fix: { title: 'Bring the bank file transfer gateway\'s TLS settings under the configuration standard', owner: 'farah', done: 'Done at the time, before Trustline: the settings are in the gateway\'s build template (ticket OPS-2391); the passing ASV rescan is the evidence.' },
    },
    { note: 'Internal scans clean after rescans; ASV external scan passing.', evidence: 'Internal scan reports and ASV report, Q4', source: 'tracker' },
  ],
  access_review: [
    { note: 'Yearly review of access to the cardholder data environment with each system owner; nine accounts removed.', evidence: 'Access review workbook; tickets OPS-2102 to OPS-2110', source: 'tickets' },
    {
      note: 'Not performed: access was reviewed once a year, not every six months as 7.2.4 requires. Found at the quarterly operational review.',
      evidence: 'Quarterly operational review record, Q4', source: 'tracker', late: 21, result: 'not_done',
      remediation: 'The review is now scheduled every six months in the compliance calendar; the next one is owned by the Head of Operations and IT.',
      fix: { title: 'Schedule the access review every six months', owner: 'tomas', done: 'Done: the six-monthly review is in the compliance calendar from go-live; the first is due now.' },
    },
  ],
  segmentation_test: alike(2, 'The penetration tester\'s segmentation test: the office, support and redemption site networks cannot reach the cardholder data environment.', (i) => `Segmentation test report ST-${2025 + i}-${i + 1}`, 'qsa'),
  penetration_tests: [{ note: 'Internal and external penetration tests by the testing provider; three medium findings fixed and retested.', evidence: 'Penetration test report PT-2025; retest letter', source: 'qsa' }],
  awareness_review: [{ note: 'Awareness programme reviewed: phishing and card data handling added for support staff.', evidence: 'Awareness programme review note', source: 'paper' }],
  charter_review: [{ note: 'Charter confirmed by the executive team: the Information Security Officer is responsible and reports to the board every quarter.', evidence: 'Executive meeting minutes, item 6', source: 'paper' }],
  ir_team_training: [{ note: 'Incident response team trained on the plan and the playbooks; attendance kept.', evidence: 'Training attendance sheet, IR team', source: 'paper' }],
  'Network security control rule review': alike(2, 'Rules reviewed: still needed, justified, as narrow as can be; unused rules removed under change records.', (i) => `Rule review sheet, H${i + 1}; change records`, 'tickets'),
  'Quarterly scan for unauthorized wireless access points': [
    { note: 'Both office floors scanned: only authorized access points found.', evidence: 'Wireless scan record, Q1', source: 'paper' },
    {
      note: 'One unauthorized access point found on floor 3: a consumer router a team had plugged into a meeting room port. Removed the same day; the port disabled.',
      evidence: 'Wireless scan record, Q2; ticket OPS-2288', source: 'tickets', result: 'done_with_issues',
      remediation: 'Meeting room network ports were moved to the guest network, which reaches nothing in scope.',
      fix: { title: 'Move meeting room network ports to the guest network', owner: 'farah', done: 'Done at the time, before Trustline (ticket OPS-2288); the next quarter\'s scan found nothing.' },
    },
    { note: 'Both office floors scanned: only authorized access points found.', evidence: 'Wireless scan record, Q3', source: 'paper' },
  ],
  'Payment page script review': [
    ...alike(3, 'Scripts in the script inventory confirmed authorized, served from our own servers with integrity checks, and still justified. The review compares the inventory with the scripts of our own release; tamper detection ran every week with no alert.', (i) => `Script inventory review, month ${i + 1}`),
    { note: 'Scripts in the script inventory confirmed as in the month before. Done five days late: the reviewer was on leave and no one stood in.', evidence: 'Script inventory review, month 4', source: 'tracker', late: 5 },
    ...alike(2, 'Scripts in the script inventory confirmed authorized, served from our own servers with integrity checks, and still justified. The review compares the inventory with the scripts of our own release; tamper detection ran every week with no alert.', (i) => `Script inventory review, month ${i + 5}`),
  ],
  'Data discovery scan for card numbers outside the cardholder data environment': [
    { note: 'Mailboxes, tickets, the log store and shared drives scanned: nothing that looks like a card number.', evidence: 'Discovery scan report DS-1', source: 'tracker' },
    {
      note: 'Card-number-like strings found in the payment interface\'s debug logs: processor test values, not live card numbers, but the logs should not carry them.',
      evidence: 'Discovery scan report DS-2; ticket ENG-1187', source: 'tickets', result: 'done_with_issues',
      remediation: 'Debug logging was switched off in production and a masking filter added to the log shipper.',
      fix: { title: 'Mask card-number-like strings before logs leave the servers', owner: 'priya', done: 'Done at the time, before Trustline (ticket ENG-1187); the next scan found nothing.' },
    },
    { note: 'Mailboxes, tickets, the log store and shared drives scanned: nothing that looks like a card number.', evidence: 'Discovery scan report DS-3', source: 'tracker' },
  ],
  'Annual PCI DSS assessment as a service provider': [{ note: 'QSA fieldwork over two weeks; report on compliance and attestation of compliance for service providers signed, every requirement in place.', evidence: 'ROC and AOC, last assessment; QSA workpapers', source: 'qsa' }],
  'AOC and responsibility matrix given to each partner bank': [{ note: 'The new AOC and the responsibility matrix sent to the acquirer and both partner banks within a week of signing; each contract checked for the written acknowledgement.', evidence: 'Sending log, AOC distribution; contract schedules', source: 'tracker' }],
};

type CheckView = { id: string; revision: number; nextDueOn: string | null; occurrences: { id: string; status: string; dueOn: string; performedAt: string | null }[] };

/**
 * The first due day whose chain of cycles (each a frequency after the one
 * before, as the API counts it) reaches `current` after `cycles` cycles:
 * the 31st of a month is not always reached back exactly.
 */
export function firstDueFor(current: string, frequencyMonths: number, cycles: number) {
  const chain = (from: string) => Array.from({ length: cycles }).reduce<string>((d) => monthsAfter(d, frequencyMonths), from);
  const guess = monthsAfter(current, -frequencyMonths * cycles);
  for (const shift of [0, -1, 1, -2, 2, -3, 3]) {
    if (chain(shiftDay(guess, shift)) === current) return shiftDay(guess, shift);
  }
  return guess;
}

const open = (view: CheckView) => view.occurrences.find((o) => o.status === 'open')!;

/**
 * Records a check's earlier cycles, oldest first, each recorded later and
 * signed; answers the check, its open occurrence the one now due. Rows
 * of the tracker numbered across the calendar, as one spreadsheet would.
 * A cycle whose record is a report or a ticket (the QSA's workpapers, the
 * ticket queue) has a copy of it attached by whoever records it, before
 * the reviewer signs; one kept in the tracker or the paper register is
 * only referred to. An action done at the time has its proof attached by
 * its owner. `files`: how many were attached.
 */
export async function recordHistory(call: Call, upload: Upload, p: People, today: string, view: CheckView, past: Past[], recorder: Person, reviewer: Person, row: { n: number }, title: string) {
  let files = 0;
  for (const cycle of past) {
    const occurrence = open(view);
    // A few days early unless late; never before the cycle began, never on or after go-live.
    const performedOn = shiftDay(occurrence.dueOn, cycle.late ?? -(1 + (row.n % 4)));
    row.n += 1;
    view = await call<CheckView>('POST', `/compliance/occurrences/${occurrence.id}/perform`, {
      result: cycle.result ?? 'done',
      note: en(cycle.note),
      evidenceReference: cycle.evidence,
      performedOn,
      lateReason: en(REASON[cycle.source](row.n + 11)),
    }, recorder.cookie);
    if (cycle.result) {
      await call('POST', `/compliance/occurrences/${occurrence.id}/remediation`, { note: en(cycle.remediation!) }, recorder.cookie);
      const owner = p[cycle.fix!.owner];
      // Raised and completed today, saying it was done at the time: an action has no earlier day of its own.
      const made = await call<{ id: string; revision: number; action?: { id: string; revision: number } }>('POST', `/compliance/occurrences/${occurrence.id}/actions`, {
        revision: 1,
        title: en(cycle.fix!.title),
        description: en('Brought in with the cycle recorded later: done at the time, before Trustline.'),
        ownerId: owner.id,
        dueOn: today,
        strength: 'intermediate',
        hierarchy: 'administrative',
      }, recorder.cookie);
      const action = made.action ?? made;
      await upload('action', action.id, 'completion_evidence', pdfFile(`Closure record ${cycle.fix!.title}`, [
        ['Action', cycle.fix!.title],
        ['Raised from', `${title}, cycle due ${occurrence.dueOn}`],
        ['Completion', cycle.fix!.done],
        ['Record kept', cycle.evidence],
      ]), owner.cookie);
      files += 1;
      await call('POST', `/actions/${action.id}/complete`, { revision: action.revision, note: cycle.fix!.done }, owner.cookie);
    }
    const attachmentIds: string[] = [];
    if (cycle.source === 'qsa' || cycle.source === 'tickets') {
      const file = await upload('control_check_occurrence', occurrence.id, 'evidence', pdfFile(cycle.evidence, [
        ['Control check', title],
        ['Cycle due', occurrence.dueOn],
        ['Performed on', performedOn],
        ['Result', { done: 'Done', done_with_issues: 'Done with issues', not_done: 'Not done' }[cycle.result ?? 'done']],
        ['What was done', cycle.note],
        ...(cycle.remediation ? [['Remediation', cycle.remediation] as [string, string]] : []),
        ['Original record', `${cycle.evidence}. ${REASON[cycle.source](row.n + 11)}`],
      ]), recorder.cookie);
      attachmentIds.push(file.id);
      files += 1;
    }
    const performed = view.occurrences.find((o) => o.id === occurrence.id)!;
    view = await call<CheckView>('POST', `/compliance/occurrences/${occurrence.id}/sign`, {
      password: reviewer.password,
      performedAt: performed.performedAt,
      attachmentIds,
    }, reviewer.cookie);
  }
  return { view, files };
}
