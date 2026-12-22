import { shiftDay } from '../i18n/time-zones.js';
import type { FintechClient, StoryKey, UnitKey } from './seed-fintech-client.js';
import { csvFile, pdfFile, type EvidenceFile } from './seed-fintech-evidence.js';
import { firstDueFor, HISTORY, recordHistory } from './seed-fintech-history.js';

/**
 * The PCI DSS programme of the fintech demonstration client
 * (seed-fintech.ts), through the API: the compliance calendar, the
 * third-party provider register, the PCI inventory, and the external
 * notices of the major incident, with the evidence files of each
 * (seed-fintech-evidence.ts). Every company, bank, provider and person
 * here is invented, and no text holds a card number.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Call = <T = any>(method: string, path: string, body?: unknown, cookie?: string) => Promise<T>;
/** A person as the seed acts as them: their account, their password for signatures, their session. */
export type Person = { id: string; email: string; password: string; cookie: string };
export type People = Record<StoryKey, Person>;
/** A file added to a record, as `POST /attachments` takes one; answers the attachment. */
export type Upload = (recordType: string, recordId: string, purpose: 'evidence' | 'completion_evidence' | 'supporting', file: EvidenceFile, cookie: string) => Promise<{ id: string }>;
export type Ctx = {
  call: Call;
  upload: Upload;
  p: People;
  units: Record<UnitKey, string>;
  today: string;
  /** A moment some days ago, at an hour (UTC). */
  at: (daysAgo: number, hour: number) => string;
  client: FintechClient;
  /** References the story's records are given, for the records that speak of them. */
  story: { scriptIncident?: string; mailboxIncident?: string; investigation?: string; scriptAction?: string; riskIds?: string[] };
};

export const en = (text: string) => ({ en: text });

/**
 * The first of these parts played by someone who is none of `not`: where
 * the story needs two different people (a reviewer who is not the
 * performer) and one person plays both parts. Null when nobody fits.
 */
export const other = (p: People, prefer: StoryKey[], not: (Person | null)[]) =>
  prefer.map((k) => p[k]).find((x) => !not.some((n) => n?.id === x.id)) ?? null;

/** Each person once, where one person plays several parts. */
export const once = (list: Person[]) => [...new Map(list.map((x) => [x.id, x])).values()];

type CheckView = { id: string; revision: number; nextDueOn: string | null; occurrences: { id: string; status: string; dueOn: string; performedAt: string | null }[] };

/** An action raised on an occurrence: its title, why, its owner, and its due day in days from today. */
type Act = { title: string; description: string; owner: StoryKey; dueIn: number; strength: 'stronger' | 'intermediate' | 'weaker'; hierarchy: 'engineering' | 'administrative' };

/**
 * The compliance calendar: every starter check of the profile and the
 * custom checks of a service provider's card programme, one check per
 * control.
 *
 * The calendar started in Trustline today. Each check's earlier cycles,
 * kept before Trustline, are brought in first as checks recorded later,
 * with the day each was performed (seed-fintech-history.ts). The
 * occurrence now due is then handled as it happens: those due in the last
 * few days or today performed and signed today; two overdue, each with an
 * action that says why and when it will be done; one performed and
 * waiting for its review; two done with issues, signed with their
 * remediation. Each occurrence performed now has its evidence file, added
 * by its performer before the reviewer signs what is there; of the earlier
 * cycles, those whose record is a report or a ticket have theirs.
 */
export async function complianceCalendar({ call, upload, p, today, story, client }: Ctx) {
  const keeper = other(p, ['tomas', 'leila', 'admin'], [])!;
  const starters = (await call<{ items: { code: string; title: { en: string }; description: { en: string }; requirements: string[]; frequencyMonths: number }[] }>('GET', '/compliance/starters', undefined, keeper.cookie)).items;
  const incident = story.scriptIncident ?? 'the payment page incident';
  const investigation = story.investigation ?? 'its investigation';
  type Plan = {
    starter?: string;
    custom?: { title: string; description: string; requirements: string[]; frequencyMonths: number };
    /** Requirements the check also covers, besides the starter's. */
    also?: string[];
    performer: StoryKey;
    reviewer: StoryKey;
    dueIn: number;
    state: 'open' | 'performed' | 'signed' | 'issues';
    note?: string;
    evidence?: string;
    /** The evidence file, when it is not the record sheet made from the note. */
    file?: EvidenceFile;
    review?: string;
    remediation?: string;
    /** On a result with issues: the action that remedies it. On an overdue occurrence: why, and when it will be done. */
    action?: Act;
    /** Only scheduled in a client from a people file: nothing is recorded in a real person's name. */
    inventedOnly?: true;
  };
  const plans: Plan[] = [
    {
      starter: 'operational_review', performer: 'tomas', reviewer: 'leila', dueIn: 0, state: 'signed',
      note: 'Quarter sampled: daily log reviews, network rule reviews, configuration standards, responses to security alerts and change records. All performed as the procedures require, except the payment page script review, done late and with issues (see its occurrence).',
      evidence: 'Quarterly operational review record, this quarter',
      review: 'Sample checked against the change records and the alert log.',
    },
    { starter: 'scope_confirmation', performer: 'tomas', reviewer: 'leila', dueIn: 10, state: 'open' },
    { starter: 'ir_plan_test', performer: 'leila', reviewer: 'tomas', dueIn: 140, state: 'open' },
    {
      starter: 'ir_plan_review', performer: 'leila', reviewer: 'tomas', dueIn: 3, state: 'performed',
      note: `Plan reviewed after the payment page incident (${incident}): alerts now go to the on-call responder, the tamper detection runs hourly, and a log source that stops sending raises an alert. The update is a new version of the plan, in its approval route.`,
      evidence: 'Security Incident Response Plan, new version in review',
    },
    {
      starter: 'tra_review', performer: 'tomas', reviewer: 'leila', dueIn: 45, state: 'open',
      action: { title: 'Revise TRA-03 (11.6.1): tamper detection on the payment page every hour', description: `The investigation of ${incident} found the weekly frequency too slow: the changed script ran for about nine hours before the weekly run caught it.`, owner: 'tomas', dueIn: 14, strength: 'intermediate', hierarchy: 'administrative' },
    },
    {
      starter: 'crypto_review', performer: 'farah', reviewer: 'leila', dueIn: 0, state: 'signed',
      note: 'Cipher suites and protocols on every public endpoint and on the partner banks\' file transfer link reviewed: TLS 1.2 and 1.3 only, no CBC suites. Keys and certificates match the PCI inventory; the expired log forwarding certificate is retired there.',
      evidence: 'Cryptography review sheet, this year',
      review: 'Matches the inventory in Trustline.',
    },
    { starter: 'technology_review', performer: 'farah', reviewer: 'tomas', dueIn: 20, state: 'open' },
    { starter: 'policy_review', performer: 'leila', reviewer: 'tomas', dueIn: 300, state: 'open' },
    {
      // One quarterly sign-off for internal and external scans (11.3.1, 11.3.2).
      starter: 'vulnerability_scans', also: ['11.3.1.1', '11.3.1.2', '11.3.2.1'], performer: 'jonas', reviewer: 'leila', dueIn: -1, state: 'issues',
      note: 'Internal authenticated scans: clean after rescans. External scans by the Approved Scanning Vendor: passing, on the second run; one high finding on the support portal was fixed and rescanned after its deadline.',
      evidence: 'Internal scan reports and ASV passing report, this quarter',
      remediation: 'The late fix showed that high findings on the support portal were not routed to its team. Routing corrected; the next quarter\'s scans are checked for it.',
      action: { title: 'Route high and critical scan findings to the owning team within one day', description: 'Each scanned address and host is mapped to its owning team in the scanner, and unmapped findings go to security operations.', owner: 'jonas', dueIn: 14, strength: 'intermediate', hierarchy: 'administrative' },
      review: 'Both passing reports read; the late fix and its remediation agreed.',
    },
    {
      starter: 'access_review', performer: 'farah', reviewer: 'leila', dueIn: -9, state: 'open',
      action: { title: 'Complete the overdue six-monthly access review of the cardholder data environment', description: 'Overdue: access was reviewed once a year until now, not every six months as 7.2.4 requires (see the risk of a compromised privileged credential). The review starts with the bastion hosts and the card-linked data store.', owner: 'farah', dueIn: 10, strength: 'intermediate', hierarchy: 'administrative' },
    },
    {
      starter: 'segmentation_test', performer: 'jonas', reviewer: 'tomas', dueIn: 0, state: 'signed',
      note: 'The penetration tester\'s six-monthly segmentation test report received: the office, support and redemption site networks cannot reach the card transaction intake service or the card-linked data store.',
      evidence: 'Segmentation test report, this half-year',
      review: 'Report read; no path found.',
    },
    { starter: 'penetration_tests', performer: 'jonas', reviewer: 'tomas', dueIn: 75, state: 'open' },
    { starter: 'awareness_review', performer: 'leila', reviewer: 'tomas', dueIn: 120, state: 'open' },
    { starter: 'charter_review', performer: 'samir', reviewer: 'tomas', dueIn: 30, state: 'open' },
    { starter: 'ir_team_training', performer: 'leila', reviewer: 'tomas', dueIn: 25, state: 'open' },
    {
      custom: { title: 'Network security control rule review', description: 'Every firewall rule and security group reviewed: still needed, justified, and as narrow as it can be.', requirements: ['1.2.7', '1.2.5'], frequencyMonths: 6 },
      performer: 'farah', reviewer: 'leila', dueIn: 0, state: 'signed',
      note: 'Rules reviewed; four unused rules removed under change records.', evidence: 'Rule review sheet, this half-year', review: 'Removals checked against the change records.',
    },
    {
      custom: { title: 'Quarterly scan for unauthorized wireless access points', description: 'Every office is scanned for wireless access points not on the list of authorized ones; any found is located and removed.', requirements: ['11.2.1', '11.2.2'], frequencyMonths: 3 },
      performer: 'farah', reviewer: 'tomas', dueIn: -6, state: 'open',
      action: { title: 'Run the overdue wireless scan of both office floors', description: `Overdue: it fell due while the operations team was working on ${incident}. Rescheduled within the week; the list of authorized access points is confirmed at the same time.`, owner: 'farah', dueIn: 4, strength: 'weaker', hierarchy: 'administrative' },
    },
    {
      custom: { title: 'Payment page script review', description: 'Each script on the payment pages is confirmed as authorized, its integrity checked, and its business justification still valid. The tamper detection runs on its own; this monthly review confirms it ran and that its alerts were answered.', requirements: ['6.4.3', '11.6.1'], frequencyMonths: 1 },
      performer: 'priya', reviewer: 'leila', dueIn: -3, state: 'issues',
      note: `Seven scripts on the redemption page. Six are served from our own servers with integrity checks, are in the script inventory and are justified. The seventh, the partner analytics script, was loaded from the partner's content network (Larkspan Content Network, fictional) with no integrity check and was not in the inventory: it is the script changed in ${incident}, and has been off the page since. Tamper detection ran every week; its one alert is that incident. Done three days late, during the incident.`,
      evidence: 'Script inventory of the redemption page, this month',
      file: csvFile('Script inventory of the redemption page, this month', ['Script', 'Served from', 'Integrity check', 'In inventory', 'Justification', 'Result'], [
        ['Page framework bundle', 'Own servers', 'Yes', 'Yes', 'Runs the redemption page', 'Authorized'],
        ['Points balance widget', 'Own servers', 'Yes', 'Yes', 'Shows the member their points', 'Authorized'],
        ['Top-up form loader', 'Own servers', 'Yes', 'Yes', 'Loads the processor hosted payment fields', 'Authorized'],
        ['Session keep-alive', 'Own servers', 'Yes', 'Yes', 'Keeps the member signed in during redemption', 'Authorized'],
        ['Accessibility helper', 'Own servers', 'Yes', 'Yes', 'Keyboard and screen reader support', 'Authorized'],
        ['Error reporting', 'Own servers', 'Yes', 'Yes', 'Reports page errors to engineering', 'Authorized'],
        ['Partner analytics script', 'Partner content network (fictional)', 'No', 'No', 'None recorded', 'Not authorized: removed from the page'],
      ]),
      remediation: `The analytics script stays off the page until it is served from our own servers with an integrity check, as ${investigation} recommends; that action is owned by Engineering${story.scriptAction ? ` (${story.scriptAction})` : ''}. Third-party scripts are being brought into the change procedure.`,
      action: { title: 'No third-party script reaches a payment page without a change record and an inventory entry', description: `As ${investigation} recommends: the change procedure covers scripts loaded from others, and the script inventory is checked at each release.`, owner: 'priya', dueIn: 30, strength: 'intermediate', hierarchy: 'administrative' },
      review: 'Inventory matches the page; the third-party script is off the page and its remediation is tracked in the investigation.',
    },
    {
      custom: { title: 'Data discovery scan for card numbers outside the cardholder data environment', description: 'The support mailboxes, the ticket system, the log store and shared drives are scanned for anything that looks like a card number; each find is removed and recorded as an incident.', requirements: ['12.5.2', '3.2.1', '12.10.7'], frequencyMonths: 3 },
      performer: 'tomas', reviewer: 'leila', dueIn: 5, state: 'open',
    },
    {
      custom: {
        title: 'Annual PCI DSS assessment as a service provider',
        description: 'The QSA\'s fieldwork, the report on compliance (ROC) and the attestation of compliance (AOC) for service providers signed within 12 months of the last, and the AOC sent to the acquirer and to every partner bank. Fieldwork is booked six weeks before the due day.',
        requirements: ['12.5.2', '12.9.2'], frequencyMonths: 12,
      },
      performer: 'tomas', reviewer: 'leila', dueIn: 65, state: 'open',
    },
    {
      custom: {
        title: 'AOC and responsibility matrix given to each partner bank',
        description: 'Each partner bank\'s contract holds our written acknowledgement and the responsibility matrix (12.9.1); after each assessment the new AOC and the matrix are sent to every bank, and each sending is recorded (12.9.2).',
        requirements: ['12.9.1', '12.9.2'], frequencyMonths: 12,
      },
      performer: 'tomas', reviewer: 'leila', dueIn: 80, state: 'open',
    },
    // Vulnerability management (requirements 5, 6 and 11).
    {
      custom: { title: 'Vulnerability register review', description: 'New vulnerabilities from vendor advisories, scans and tests are ranked and entered in the register, each with its owner, its due date and the proof of its closure. The review confirms that nothing is missing, late or closed without proof.', requirements: ['6.3.1', '6.3.3', '11.3.1.1', '11.3.1.3', '11.4.4'], frequencyMonths: 1 },
      performer: 'jonas', reviewer: 'leila', dueIn: 0, state: 'issues', inventedOnly: true,
      note: 'Eight findings in the register: six closed, each with its proof, and two open within their time. One closed finding was late: the high one on the support portal, fixed eight days after its due date.',
      evidence: 'Vulnerability register, this month',
      file: csvFile('Vulnerability register, this month', ['Finding', 'Found by', 'Rank', 'System', 'Owner', 'Found', 'Due', 'Closed', 'Proof of closure'], ([
        ['VR-031 Outdated library in the web server', 'Internal scan', 'Critical', 'Redemption site', 'Head of engineering', -74, -44, -66, 'Clean rescan'],
        ['VR-032 Missing security update on the bastion hosts', 'Vendor advisory', 'High', 'Bastion hosts', 'IT and cloud operations lead', -70, -40, -52, 'Patch record and clean rescan'],
        ['VR-033 Weak session timeout', 'Internal scan', 'Medium', 'Redemption site', 'Head of engineering', -60, 30, -31, 'Clean rescan'],
        ['VR-034 Cross-site scripting in a search field', 'External ASV scan', 'High', 'Support portal', 'Customer support lead', -50, -20, -12, 'Passing ASV rescan'],
        ['VR-035 Container base image near end of support', 'Component check in the build', 'Medium', 'Card transaction intake service', 'Head of engineering', -45, 45, -20, 'Release record with the new image'],
        ['VR-036 Vulnerable logging component', 'Component check in the build', 'High', 'Payment interface', 'Head of engineering', -28, 2, -15, 'Clean component check'],
        ['VR-037 Verbose error page', 'Internal scan', 'Low', 'Office network', 'IT and cloud operations lead', -20, 70, null, 'Open'],
        ['VR-038 Database engine security update', 'Vendor advisory', 'High', 'Card-linked data store', 'IT and cloud operations lead', -9, 21, null, 'Open: change approved, in test'],
      ] as [string, string, string, string, string, number, number, number | null, string][]).map(([finding, by, rank, system, owner, found, due, closed, proof]) => [finding, by, rank, system, owner, shiftDay(today, found), shiftDay(today, due), closed === null ? '' : shiftDay(today, closed), proof])),
      remediation: 'Findings on the support portal now go straight to the team that owns it (see the quarterly scans). The open high finding has an action with its due date.',
      action: { title: 'Install the database engine security update on the card-linked data store (VR-038)', description: 'High finding from a vendor advisory. The change is approved and in test; it is closed with the patch record and a clean rescan, within the one month our policy sets for high findings.', owner: 'farah', dueIn: 21, strength: 'stronger', hierarchy: 'engineering' },
      review: 'Register compared with the scan reports and the patch records: complete.',
    },
    {
      custom: { title: 'Patch status and software component inventory', description: 'Every system in scope compared with the vendors\' current releases: critical and high patches in place within one month, no software past its end of support. The inventory of our own and third-party software components is current with the last release.', requirements: ['6.3.2', '6.3.3', '12.3.4'], frequencyMonths: 1 },
      performer: 'farah', reviewer: 'tomas', dueIn: 0, state: 'signed', inventedOnly: true,
      note: 'All systems in scope compared. Every critical and high patch released more than a month ago is in place. No unsupported software. The component inventory matches the last release of each application.',
      evidence: 'Patch status and component inventory, this month',
      file: csvFile('Patch status and component inventory, this month', ['Component', 'Kind', 'Used in', 'Vendor support', 'Critical and high patches older than a month', 'Result'], [
        ['Card transaction intake service', 'Own software', 'Cardholder data environment', 'Maintained by Engineering', 'None missing', 'In order'],
        ['Redemption site', 'Own software', 'Payment page', 'Maintained by Engineering', 'None missing', 'In order'],
        ['Web framework', 'Third-party component', 'Redemption site', 'Supported', 'None missing', 'In order'],
        ['Cryptography library', 'Third-party component', 'Card transaction intake service', 'Supported', 'None missing', 'In order'],
        ['Database engine', 'Third-party software', 'Card-linked data store', 'Supported', 'None missing; a newer one is in test (VR-038)', 'In order'],
        ['Server operating system', 'Third-party software', 'Bastion hosts', 'Supported', 'None missing', 'In order'],
      ]),
      review: 'Three systems compared with the scanner\'s own list: they agree.',
    },
    {
      custom: { title: 'Protective controls: anti-malware, web application firewall, intrusion detection and file integrity', description: 'Each control confirmed running on every system that needs it, up to date, not switched off by users, and sending its alerts: anti-malware, the web application firewall in front of public applications, intrusion detection, and the weekly file integrity comparison.', requirements: ['5.2.1', '5.2.2', '5.3.1', '5.3.2', '5.3.5', '6.4.2', '11.5.1', '11.5.2'], frequencyMonths: 1 },
      performer: 'jonas', reviewer: 'tomas', dueIn: 0, state: 'signed', inventedOnly: true,
      note: 'Anti-malware on every server and laptop, definitions of the day. The web application firewall is in blocking mode on the redemption site and the support portal. Intrusion detection watches the edge of the cardholder data environment and its critical points. File integrity comparisons ran every week. A test alert from each of the four reached the on-call responder.',
      evidence: 'Protective controls check sheet, this month',
      review: 'Test alerts found in the alert log at the times given.',
    },
    // Logging and incident response (requirements 10 and 12.10).
    {
      custom: { title: 'Log reviews, retention and failures of critical controls', description: 'The daily log reviews were done every day and their exceptions followed up; logs are kept for 12 months, the last three ready to search; every failure of a critical security control was detected, answered and its cause fixed.', requirements: ['10.4.1', '10.4.1.1', '10.4.3', '10.5.1', '10.7.2', '10.7.3'], frequencyMonths: 1 },
      performer: 'farah', reviewer: 'leila', dueIn: 0, state: 'issues', inventedOnly: true,
      note: 'Daily reviews done every day. Twelve months of logs are kept, the last three ready to search. One failure of a critical control: log forwarding from the payment interface servers stopped for about eight hours when a certificate ran out, and no alert was raised. The logs of that night were recovered from the servers and reviewed: nothing unusual.',
      evidence: 'Log review record, this month',
      remediation: 'Certificate replaced and entered in the inventory with its end date. An alert on a silent log source is being added.',
      action: { title: 'Raise an alert within 15 minutes when a log source stops sending', description: 'The failure of log forwarding was found at the morning check, not by an alert (10.7.2). The alert goes to the on-call responder.', owner: 'farah', dueIn: 14, strength: 'stronger', hierarchy: 'engineering' },
      review: 'The incident, its recovered logs and the remediation read; agreed.',
    },
    {
      custom: { title: 'Incident response readiness: responders around the clock and alert handling', description: 'The on-call roster covers every hour of the quarter with a trained responder and a deputy; a test call was answered in time; alerts from monitoring tools were handled as the plan says.', requirements: ['12.10.3', '12.10.4', '12.10.5'], frequencyMonths: 3 },
      performer: 'jonas', reviewer: 'leila', dueIn: 0, state: 'signed', inventedOnly: true,
      note: 'Roster complete for the quarter, with a deputy for each week. Everyone on it took the incident response course in June 2026. A test call at 02:10 was answered in six minutes. Four alerts sampled: each opened within the hour and closed with a reason.',
      evidence: 'On-call roster and alert handling sample, this quarter',
      review: 'Roster compared with the training records.',
    },
  ];

  let made = 0;
  let history = 0;
  let files = 0;
  const row = { n: 0 };
  const raise = (occurrence: string, by: Person, act: Act) =>
    call('POST', `/compliance/occurrences/${occurrence}/actions`, {
      revision: 1,
      title: en(act.title),
      description: en(act.description),
      ownerId: p[act.owner].id,
      dueOn: shiftDay(today, act.dueIn),
      strength: act.strength,
      hierarchy: act.hierarchy,
    }, by.cookie);
  for (const planned of plans) {
    const plan: Plan = planned.inventedOnly && client.fromFile ? { ...planned, dueIn: 30, state: 'open', action: undefined } : planned;
    const source = plan.starter ? starters.find((s) => s.code === plan.starter) : null;
    if (plan.starter && !source) throw new Error(`No starter check "${plan.starter}"`);
    const performer = p[plan.performer];
    // The reviewer holds compliance.manage and is not the performer.
    const reviewer = other(p, [plan.reviewer, 'leila', 'tomas', 'admin'], [performer]);
    if (!reviewer) {
      console.log(`  Compliance check skipped (no reviewer other than its performer): ${source?.title.en ?? plan.custom!.title}`);
      continue;
    }
    const frequencyMonths = source?.frequencyMonths ?? plan.custom!.frequencyMonths;
    // Its earlier cycles, before Trustline: the first is due that many cycles before the one now due.
    const past = HISTORY[plan.starter ?? plan.custom!.title] ?? [];
    const current = shiftDay(today, plan.dueIn);
    let check = await call<CheckView>('POST', '/compliance/checks', {
      title: en(source?.title.en ?? plan.custom!.title),
      description: en(source?.description.en ?? plan.custom!.description),
      requirements: [...(source?.requirements ?? plan.custom!.requirements), ...(plan.also ?? [])],
      frequencyMonths,
      performerId: performer.id,
      reviewerId: reviewer.id,
      firstDueOn: past.length > 0 ? firstDueFor(current, frequencyMonths, past.length) : current,
      ...(plan.starter && { starterCode: plan.starter }),
    }, keeper.cookie);
    made += 1;
    if (past.length > 0) {
      // Recorded by a compliance manager who is not its reviewer, signed by the reviewer.
      const recorder = other(p, ['tomas', 'leila', 'admin'], [reviewer]);
      if (recorder) {
        const recorded = await recordHistory(call, upload, p, today, check, past, recorder, reviewer, row, source?.title.en ?? plan.custom!.title);
        check = recorded.view;
        files += recorded.files;
        history += past.length;
      }
    }
    const now = check.occurrences.find((o) => o.status === 'open')!;
    // The chain of cycles lands on the day the story gives, or the open one is moved to it: only
    // forward to today or later, as the API allows; a day already past keeps the chain's (a day or two off).
    if (now.dueOn !== current && current >= today) check = await call<CheckView>('PATCH', `/compliance/checks/${check.id}`, { revision: check.revision, nextDueOn: current }, keeper.cookie);
    const occurrence = now.id;
    if (plan.state === 'open') {
      if (plan.action) await raise(occurrence, keeper, plan.action);
      continue;
    }
    const done = await call<CheckView>('POST', `/compliance/occurrences/${occurrence}/perform`, {
      result: plan.state === 'issues' ? 'done_with_issues' : 'done',
      note: en(plan.note!),
      evidenceReference: plan.evidence ?? null,
    }, performer.cookie);
    // The evidence of what was performed, added by its performer: the reviewer signs what is there.
    const title = source?.title.en ?? plan.custom!.title;
    const evidence = await upload('control_check_occurrence', occurrence, 'evidence', plan.file ?? pdfFile(plan.evidence ?? title, [
      ['Control check', title],
      ['PCI DSS requirements', [...(source?.requirements ?? plan.custom!.requirements), ...(plan.also ?? [])].join(', ')],
      ['Due', current],
      ['Performed on', today],
      ['Result', plan.state === 'issues' ? 'Done with issues' : 'Done'],
      ['What was done', plan.note!],
      ...(plan.remediation ? [['Remediation', plan.remediation] as [string, string]] : []),
    ]), performer.cookie);
    files += 1;
    if (plan.state === 'performed') continue;
    if (plan.state === 'issues') {
      // Signed only with its remediation (PCI DSS 12.4.2.1).
      await call('POST', `/compliance/occurrences/${occurrence}/remediation`, { note: en(plan.remediation!) }, performer.cookie);
      if (plan.action) await raise(occurrence, performer, plan.action);
    }
    const performed = done.occurrences.find((o) => o.id === occurrence)!;
    await call('POST', `/compliance/occurrences/${occurrence}/sign`, {
      password: reviewer.password,
      performedAt: performed.performedAt,
      attachmentIds: [evidence.id],
      reviewNote: en(plan.review ?? 'Evidence read.'),
    }, reviewer.cookie);
  }
  return { checks: made, history, files };
}

type Responsibility = 'provider' | 'client' | 'shared' | 'not_applicable';
const matrix = (lines: Record<string, Responsibility>, notes: Record<string, string> = {}) =>
  Object.entries(lines).map(([requirement, responsibility]) => ({ requirement, responsibility, note: notes[requirement] ? en(notes[requirement]) : null }));

/**
 * The third-party service provider register (PCI DSS 12.8): invented
 * providers with their services, written acknowledgements, compliance
 * standing, responsibility matrix and reviews, the three the incidents
 * name among them (the content network that served the changed script,
 * the helpdesk where a card number was found, the code hosting of the
 * phishing). The processor's AOC has run out and the content network and
 * the helpdesk were never assessed, as the risk register says. The cloud
 * host's AOC runs out within weeks, and several yearly reviews fall due in
 * the next two months. Each review has its record attached.
 */
export async function providerRegister({ call, upload, p, today, story }: Ctx) {
  const keeper = other(p, ['tomas', 'leila', 'admin'], [])!;
  const day = (n: number) => shiftDay(today, n);
  type Review = [number, 'compliant' | 'not_compliant' | 'no_evidence', string];
  type Spec = {
    name: string;
    services: string;
    accountData: 'handles' | 'could_affect';
    owner: StoryKey;
    status: 'onboarding' | 'active';
    dueDiligence: [number, string] | null;
    agreement: [number, string] | null;
    /** The written acknowledgement of 12.8.2: in the agreement unless said otherwise. */
    acknowledged?: boolean;
    compliance: 'aoc' | 'in_client_assessment' | 'not_assessed';
    aocDaysAgo?: number;
    /** The next review, in days from today, where it is sooner than a year after the last one. */
    nextReviewIn?: number;
    lines: Record<string, Responsibility>;
    notes?: Record<string, string>;
    reviews?: Review[];
    ended?: [number, string];
  };
  const all = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [String(i + 1), 'not_applicable' as Responsibility]));
  const incident = story.scriptIncident ?? 'the payment page incident';
  const mailbox = story.mailboxIncident ?? 'an incident';
  let files = 0;
  const specs: Spec[] = [
    {
      name: 'Stratus Harbor Cloud (fictional)',
      services: 'Infrastructure and platform cloud hosting of the card transaction intake service, the card-linked data store, the redemption site and the payment interface.',
      accountData: 'handles', owner: 'farah', status: 'active',
      dueDiligence: [-420, 'Security questionnaire, AOC as a service provider and responsibility matrix reviewed before migration.'],
      agreement: [-400, 'MSA-CLOUD-2025-03, security schedule 2'],
      // Its AOC runs out in 40 days; the new one is asked for at the yearly review, due just after.
      compliance: 'aoc', aocDaysAgo: 325,
      lines: { '1': 'shared', '2': 'shared', '3': 'shared', '4': 'shared', '5': 'client', '6': 'client', '7': 'shared', '8': 'shared', '9': 'provider', '10': 'shared', '11': 'shared', '12': 'shared' },
      notes: { '9': 'Physical security of the data centres.', '1': 'The provider secures its network; we keep our security groups.', '3': 'The key service and its HSMs are theirs; our keys and their use are ours.' },
      reviews: [[-320, 'compliant', 'Current AOC as a service provider read; our responsibilities match the matrix.']],
    },
    {
      name: 'Pellucid Payments (fictional)',
      services: 'Payment processing and acquiring for member top-ups on the redemption page: the hosted payment fields, authorisation and settlement. Card numbers for top-ups are entered in its fields and never reach our systems.',
      accountData: 'handles', owner: 'tomas', status: 'active',
      dueDiligence: [-700, 'Acquirer and processor checked against the card brands\' lists of registered service providers.'],
      agreement: [-690, 'Merchant and processing agreement PA-2024-117, clause 14'],
      compliance: 'aoc', aocDaysAgo: 380,
      lines: { ...all, '3': 'provider', '4': 'shared', '6': 'shared', '8': 'provider', '10': 'provider', '11': 'shared', '12': 'shared' },
      notes: { '6': 'We keep the page that loads their payment fields (6.4.3, 11.6.1); they keep the fields.' },
      reviews: [
        [-375, 'compliant', 'AOC read; our responsibilities match the matrix.'],
        [-10, 'no_evidence', 'Its AOC ran out on its anniversary and the new one has not arrived; asked for twice. Escalated to the Information Security Officer under the provider procedure.'],
      ],
    },
    {
      name: 'Lanternfish Security Operations (fictional)',
      services: 'Managed security service: round-the-clock log monitoring, alert triage and first response for the cardholder data environment.',
      accountData: 'could_affect', owner: 'jonas', status: 'active',
      dueDiligence: [-500, 'References and staff screening confirmed; remote access limited to the log store.'],
      agreement: [-480, 'MSSP-2025-01, schedule B (responsibilities)'],
      compliance: 'in_client_assessment', nextReviewIn: 50,
      lines: { ...all, '10': 'shared', '11': 'shared', '12': 'shared', '8': 'client' },
      notes: { '10': 'They watch the alerts; we keep the logs and their retention.' },
    },
    {
      name: 'Larkspan Content Network (fictional)',
      services: `Marketing analytics for the redemption site. Its script was loaded on every page, the payment page included, straight from its content network; changed at the source, it caused ${incident}. Off the payment page since.`,
      accountData: 'could_affect', owner: 'priya', status: 'active',
      dueDiligence: null,
      agreement: [-500, 'Marketing services order MS-2024-31, with no security schedule'],
      acknowledged: false,
      compliance: 'not_assessed', nextReviewIn: 14,
      lines: { ...all, '6': 'client', '11': 'client', '12': 'shared' },
      notes: {
        '6': 'We authorise and inventory every script on our payment pages, theirs included (6.4.3).',
        '11': 'We detect changes to scripts as members’ browsers receive them (11.6.1).',
        '12': 'A security schedule with their written acknowledgement is being negotiated (12.8.2).',
      },
      reviews: [[-4, 'not_compliant', 'Reviewed after the payment page incident: brought in by Marketing without due diligence or a written acknowledgement, and its network served a changed script. Its script stays off the payment page until we serve it ourselves with an integrity check.']],
    },
    {
      name: 'Quillmere Helpdesk (fictional)',
      services: 'Hosted support ticket system for member support. Not meant to hold account data: card numbers members send are removed, and the tickets are scanned for card numbers every quarter.',
      accountData: 'could_affect', owner: 'nour', status: 'active',
      dueDiligence: [-600, 'Security questionnaire and its independent security report read at onboarding; access limited to the support team, through single sign-on.'],
      agreement: [-590, 'Subscription terms and data processing agreement HD-2024-06'],
      compliance: 'not_assessed', nextReviewIn: 30,
      lines: { ...all, '3': 'client', '8': 'shared', '12': 'shared' },
      notes: { '3': 'We keep card numbers out of tickets and remove any found (12.10.7).', '8': 'They run the sign-in; we require single sign-on with a second step.' },
      reviews: [[-3, 'no_evidence', `After a card number was found in a ticket (${mailbox}): asked them to confirm that removed ticket text is purged from their backups, and about masking card numbers at intake. No answer yet.`]],
    },
    {
      name: 'Ferrowick Code Hosting (fictional)',
      services: 'Hosts our source code and runs the build pipeline that deploys to the cardholder data environment.',
      accountData: 'could_affect', owner: 'priya', status: 'active',
      dueDiligence: [-700, 'Independent security report read; organisation settings reviewed: branch protection and review rules.'],
      agreement: [-690, 'Enterprise subscription terms CH-2024-02, security addendum'],
      compliance: 'not_assessed',
      lines: { ...all, '6': 'shared', '8': 'shared', '12': 'shared' },
      notes: { '6': 'They keep the platform; we keep branch protection, review rules and pipeline secrets.', '8': 'A second sign-in step is required of every account of our organisation, since the phishing incident.' },
      reviews: [[-5, 'compliant', 'Reviewed after the phishing incident: a second sign-in step is now enforced for every account of our organisation, and no sign-in from an unknown place was found. Their latest independent security report read.']],
    },
    {
      name: 'Copperline Penetration Testing (fictional)',
      services: 'Annual internal and external penetration tests and the six-monthly segmentation tests.',
      accountData: 'could_affect', owner: 'leila', status: 'active',
      dueDiligence: [-150, 'Testers\' qualifications and their independence from the systems tested confirmed (11.4.1).'],
      agreement: [-140, 'Testing engagement letter TE-2026-04'],
      compliance: 'not_assessed',
      lines: { ...all, '11': 'shared' },
      reviews: [[-60, 'compliant', 'Methodology and the last report read; findings were retested.']],
    },
    {
      name: 'Arbor Assurance (fictional QSA firm)',
      services: 'Qualified Security Assessor for our annual assessment as a service provider: the report on compliance and the attestation of compliance. Reads evidence in Trustline as an external reviewer.',
      accountData: 'could_affect', owner: 'tomas', status: 'active',
      dueDiligence: [-300, 'QSA company listing and the assessors\' qualifications confirmed. Our last ROC and AOC were signed with them; the next fieldwork is booked ahead of the annual assessment check.'],
      agreement: [-290, 'Assessment engagement AE-2026'],
      compliance: 'not_assessed',
      lines: { ...all, '12': 'client' },
      notes: { '12': 'The assessor meets no requirement for us; listed so that its access is tracked.' },
    },
    {
      name: 'Signalpost Scanning (fictional ASV)',
      services: 'Approved Scanning Vendor: quarterly external vulnerability scans of every address in scope.',
      accountData: 'could_affect', owner: 'jonas', status: 'active',
      dueDiligence: [-380, 'ASV listing confirmed, scope of addresses agreed.'],
      agreement: [-370, 'Scanning subscription SS-2025-09'],
      compliance: 'not_assessed',
      lines: { ...all, '11': 'shared' },
      reviews: [[-340, 'compliant', 'Listing still current; scan reports received each quarter.']],
    },
    {
      name: 'Fernpost Messaging (fictional)',
      services: 'Text and email messages to loyalty members: sign-in codes and redemption confirmations. No account data is sent to it.',
      accountData: 'could_affect', owner: 'nour', status: 'onboarding',
      dueDiligence: null, agreement: null, compliance: 'not_assessed',
      lines: {},
    },
    {
      name: 'Driftwood Logs (fictional, ended)',
      services: 'Former hosted log management for the payment interface servers.',
      accountData: 'could_affect', owner: 'farah', status: 'active',
      dueDiligence: [-900, 'Checked at onboarding.'], agreement: [-890, 'LOG-2023-02'],
      compliance: 'not_assessed',
      lines: { ...all, '10': 'shared' },
      ended: [-90, 'Replaced by the central log store watched by the managed security service.'],
    },
  ];
  for (const s of specs) {
    const aocDate = s.aocDaysAgo !== undefined ? day(-s.aocDaysAgo) : null;
    // An AOC stands for a year.
    const aocExpiresOn = s.aocDaysAgo !== undefined ? day(365 - s.aocDaysAgo) : null;
    let view = await call<{ id: string; revision: number }>('POST', '/providers', {
      name: en(s.name),
      services: en(s.services),
      accountData: s.accountData,
      ownerId: p[s.owner].id,
      status: s.status,
      dueDiligenceOn: s.dueDiligence ? day(s.dueDiligence[0]) : null,
      dueDiligenceNote: s.dueDiligence ? en(s.dueDiligence[1]) : null,
      writtenAcknowledgement: s.acknowledged ?? !!s.agreement,
      agreementSignedOn: s.agreement ? day(s.agreement[0]) : null,
      agreementReference: s.agreement?.[1] ?? null,
      compliance: s.compliance,
      aocDate,
      aocExpiresOn,
      nextReviewOn: s.nextReviewIn !== undefined ? day(s.nextReviewIn) : null,
    }, keeper.cookie);
    const lines = matrix(s.lines, s.notes);
    if (lines.length > 0) view = await call('PUT', `/providers/${view.id}/responsibilities`, { lines, revision: view.revision }, keeper.cookie);
    for (const [daysAgo, outcome, note] of s.reviews ?? []) {
      const reviewed = await call<{ id: string; revision: number; reference: string; reviews: { id: string; reviewedOn: string }[] }>('POST', `/providers/${view.id}/reviews`, {
        reviewedOn: day(daysAgo),
        outcome,
        ...(aocDate && { aocDate, aocExpiresOn }),
        note: en(note),
        revision: view.revision,
      }, keeper.cookie);
      view = reviewed;
      // The review's record (12.8.4): what was read, and what was found.
      const review = reviewed.reviews.find((r) => r.reviewedOn === day(daysAgo));
      if (review) {
        // Named for the provider, not its reference and day: a long run of digits in a file's name is refused as a possible card number.
        await upload('provider_review', review.id, 'evidence', pdfFile(`Provider review record ${s.name}`, [
          ['Provider', `${s.name} (${reviewed.reference})`],
          ['Services', s.services],
          ['Reviewed on', day(daysAgo)],
          ['Outcome', { compliant: 'Compliant', not_compliant: 'Not compliant', no_evidence: 'No evidence received' }[outcome]],
          ...(aocDate ? [['Attestation of compliance', `Dated ${aocDate}, valid until ${aocExpiresOn}`] as [string, string]] : []),
          ['Agreement', s.agreement?.[1] ?? 'None'],
          ['Finding', note],
        ]), keeper.cookie);
        files += 1;
      }
    }
    // A review sets the next one a year on; where the story has it sooner, the register says so.
    if (s.nextReviewIn !== undefined && (s.reviews ?? []).length > 0) {
      view = await call('PATCH', `/providers/${view.id}`, { revision: view.revision, nextReviewOn: day(s.nextReviewIn) }, keeper.cookie);
    }
    if (s.ended) await call('POST', `/providers/${view.id}/end`, { endedOn: day(s.ended[0]), reason: en(s.ended[1]), revision: view.revision }, keeper.cookie);
  }
  return { providers: specs.length, files };
}

/**
 * The PCI inventory: the system components in scope (12.5.1), and the keys
 * and certificates with their custodians and end dates (12.3.3, 4.2.1.1,
 * 3.6, 3.7). Never key material: only what identifies each.
 *
 * The scope as the company's role makes it. As a service provider it
 * receives partner banks' card transaction files and stores their PANs,
 * unreadable (3.5.1): the intake service and the card-linked data store
 * are the cardholder data environment. As a merchant for member top-ups it
 * never receives a card number: the processor's hosted payment fields take
 * it, so the redemption site and the payment interface are connected to
 * the CDE, not in it, the payment page in scope for 6.4.3 and 11.6.1.
 */
export async function pciInventory({ call, p, today }: Ctx) {
  // Kept by those who hold inventory.manage: the security officer, or the administrator.
  const writer = other(p, ['leila', 'tomas', 'admin'], [])!;
  type Component = [string, string, string, 'cde' | 'connected' | 'security_impacting' | 'out_of_scope', string, StoryKey];
  const components: Component[] = [
    ['Card transaction intake service', 'Service provider scope. Receives each partner bank\'s daily card transaction file over mutually authenticated TLS, makes the keyed hash of each PAN for matching (3.5.1.1), encrypts the PAN (3.5.1), credits points, and deletes the file within 24 hours.', 'application', 'cde', 'Cloud, CDE account', 'priya'],
    ['Card-linked data store', 'Holds the partner banks\' PANs, encrypted, for the 90-day dispute window, and their keyed hashes and last four digits for matching. Never a full PAN in clear.', 'database', 'cde', 'Cloud, CDE account, encrypted storage', 'farah'],
    ['Bank file transfer gateway', 'The only way partner banks\' files come in: mutually authenticated TLS, one client certificate per bank, files passed straight to the intake service.', 'cloud_service', 'cde', 'Cloud, CDE account', 'farah'],
    ['CDE container cluster', 'Runs the intake service and the gateway; separated from every other workload by its own account and network.', 'cloud_service', 'cde', 'Cloud, CDE account', 'farah'],
    ['Points redemption web application', 'Merchant scope. The member-facing redemption site, including the top-up payment page, which loads the processor\'s hosted payment fields: card numbers are typed into those fields and never reach this application. In scope for 6.4.3 and 11.6.1.', 'application', 'connected', 'Cloud, production account, two regions', 'priya'],
    ['Payment interface service', 'Sends top-up authorisation requests to the processor with the processor\'s token, and receives the results. Sees no card number, only tokens and the last four digits the processor returns.', 'application', 'connected', 'Cloud, production account', 'priya'],
    ['Member database', 'Member accounts and points, and the processor\'s tokens for top-ups. No PAN: points from card transactions arrive from the intake service by member number.', 'database', 'connected', 'Cloud, production account, encrypted storage', 'farah'],
    ['Web application firewall', 'Filters traffic to the redemption site and the payment page (6.4.2).', 'network_device', 'security_impacting', 'Cloud edge', 'farah'],
    ['Central log store', 'Receives the logs of every system in scope; watched by the managed security service.', 'cloud_service', 'security_impacting', 'Cloud, security account', 'jonas'],
    ['Cloud key service', 'Holds the key-encrypting keys in hardware security modules; wraps and unwraps the data-encryption keys of the card-linked data store.', 'cloud_service', 'security_impacting', 'Cloud, security account', 'leila'],
    ['Bastion hosts', 'The only administrative way into the CDE and production networks, with multi-factor sign-in.', 'server', 'security_impacting', 'Cloud, CDE and production accounts', 'farah'],
    ['Build pipeline', 'Builds and deploys every release to the CDE container cluster, from the hosted code repository.', 'cloud_service', 'security_impacting', 'Hosted code service and cloud, build account', 'priya'],
    ['Engineering laptops', 'Developers\' and operators\' workstations that reach the bastion hosts.', 'workstation', 'connected', 'Offices and home working', 'farah'],
    ['Support ticket system', 'Hosted helpdesk for member support. Out of scope by design: it must hold no account data. A card number a member sent was found in a ticket and removed (incident); tickets are scanned for card numbers every quarter.', 'cloud_service', 'out_of_scope', 'Hosted service', 'nour'],
    ['Office wireless access points', 'Staff wireless network in the offices. Segmented from the CDE; scanned every quarter for unauthorized access points.', 'network_device', 'out_of_scope', 'Main office, floors 2 and 3', 'farah'],
  ];
  const ids: Record<string, string> = {};
  for (const [name, purpose, kind, scope, location, owner] of components) {
    ids[name] = (await call<{ id: string }>('POST', '/inventory/components', { name: en(name), purpose: en(purpose), kind, scope, location, ownerId: p[owner].id }, writer.cookie)).id;
  }
  const legacy = await call<{ id: string; revision: number }>('POST', '/inventory/components', {
    name: en('Legacy file transfer server'),
    purpose: en('Received partner banks\' files before the bank file transfer gateway replaced it.'),
    kind: 'server', scope: 'cde', location: 'Former data centre', ownerId: p.farah.id,
  }, writer.cookie);
  await call('POST', `/inventory/components/${legacy.id}/retire`, { reason: en('Replaced by the bank file transfer gateway; disks destroyed with a certificate of destruction.'), revision: legacy.revision }, writer.cookie);

  type Crypto = [string, string, 'certificate' | 'key', string, string | null, string | null, StoryKey, number];
  const crypto: Crypto[] = [
    ['PAN data-encryption key', 'Encrypts the partner banks\' PANs in the card-linked data store (3.5.1); wrapped by the key-encrypting key, changed every 12 months.', 'key', 'AES-256-GCM', null, 'Card-linked data store', 'leila', 300],
    ['PAN matching key', 'Makes the keyed hash of each PAN for matching transactions to members (3.5.1.1).', 'key', 'HMAC-SHA-256', null, 'Card transaction intake service', 'leila', 300],
    ['Key-encrypting key in the cloud key service', 'Wraps the data-encryption and matching keys; never leaves the hardware security modules.', 'key', 'AES-256, HSM-backed', null, 'Cloud key service', 'leila', 700],
    ['Bank file transfer server certificate', 'Identifies the gateway to the partner banks over mutually authenticated TLS (4.2.1).', 'certificate', 'TLS 1.2 and 1.3, ECDSA P-256', 'Tallow Trust public CA (fictional)', 'Bank file transfer gateway', 'farah', 160],
    ['Redemption site TLS certificate', 'Protects members\' sessions and the payment page in transit (4.2.1).', 'certificate', 'TLS 1.2 and 1.3, ECDHE-RSA-AES256-GCM-SHA384, RSA-2048', 'Tallow Trust public CA (fictional)', 'Points redemption web application', 'farah', 20],
    ['Processor mutual TLS client certificate', 'Identifies the payment interface to the processor.', 'certificate', 'TLS 1.2, ECDSA P-256', 'Processor\'s private CA', 'Payment interface service', 'priya', 48],
    ['Log forwarding client certificate', 'Authenticates the servers in scope to the central log store.', 'certificate', 'TLS 1.3, RSA-3072', 'Internal CA', 'Central log store', 'jonas', 350],
    ['Bastion SSH certificate authority key', 'Signs short-lived administrator certificates for the bastion hosts.', 'key', 'Ed25519', null, 'Bastion hosts', 'farah', 180],
  ];
  for (const [name, purpose, kind, algorithm, issuer, component, owner, endsIn] of crypto) {
    await call('POST', '/inventory/crypto', {
      name: en(name), purpose: en(purpose), kind, algorithm, issuer,
      componentId: component ? ids[component] : null,
      ownerId: p[owner].id,
      endsOn: shiftDay(today, endsIn),
    }, writer.cookie);
  }
  // The certificate whose expiry stopped log forwarding (the incident), replaced by the one above.
  const old = await call<{ id: string; revision: number }>('POST', '/inventory/crypto', {
    name: en('Log forwarding client certificate (previous)'),
    purpose: en('Authenticated the payment interface servers to the log store until it ran out.'),
    kind: 'certificate', algorithm: 'TLS 1.2, RSA-2048', issuer: 'Internal CA',
    componentId: ids['Central log store'], ownerId: p.jonas.id, endsOn: shiftDay(today, -3),
  }, writer.cookie);
  await call('POST', `/inventory/crypto/${old.id}/retire`, { reason: en('Expired and replaced; its expiry stopped log forwarding (see the incident).'), revision: old.revision }, writer.cookie);
  return { components: components.length + 1, crypto: crypto.length + 1 };
}

type Notice = { id: string; recipientType: string; name: string; status: string; revision: number; dueAt: string };

/**
 * The external notices of the major incident (PCI DSS 12.10.1): the log the
 * application started from its defaults when the incident became a major
 * one, the time of suspicion set, and every notice sent within its
 * deadline: the acquirer by phone two hours after the alert, Mastercard
 * and Visa through the acquirer's portal the same day, one brand not
 * required. The forensic investigator and the partner banks added; one
 * bank's contract deadline is still ahead. The data protection authority
 * stays pending past the default deadline, with a note that says what
 * that deadline is and is not.
 */
export async function incidentNotices({ call, at }: Ctx, incidentId: string, triager: Person) {
  const path = `/incidents/${incidentId}/notices`;
  await call('PUT', `${path}/clock`, { suspectedAt: at(6, 7) }, triager.cookie);
  const add = (recipientType: string, name: string, dueHours: number, note: string | null) =>
    call('POST', path, { recipientType, name, dueHours, note }, triager.cookie);
  await add('other', 'Forensic investigator: Ashgrove Forensics (fictional PFI)', 96, 'Engaged through the acquirer to investigate the changed script.');
  await add('customer_bank', 'Partner bank: Corvane Bank (fictional)', 48, 'Contract clause 9.2: within 48 hours of suspicion.');
  await add('customer_bank', 'Partner bank: Wrenfield Savings (fictional)', 192, 'Contract schedule 3: within 8 days of suspicion. Held for the forensic investigator\'s first findings on which members used the top-up page, so that the bank is told what touches its cardholders.');
  const log = await call<{ items: Notice[] }>('GET', path, undefined, triager.cookie);
  const send = (n: Notice, daysAgo: number, hour: number, method: string, theirReference: string, note?: string) =>
    call('PATCH', `${path}/${n.id}`, { revision: n.revision, sent: { at: at(daysAgo, hour), method, theirReference }, ...(note && { note }) }, triager.cookie);
  const of = (type: string) => log.items.filter((n) => n.recipientType === type).sort((a, b) => a.name.localeCompare(b.name));
  const [acquirer] = of('acquirer');
  // Two hours after the alert, as the investigation's timeline has it.
  if (acquirer) await send(acquirer, 6, 9, 'phone', 'ACQ-INC-4471', 'Called the acquirer\'s incident line; confirmed by email the same hour.');
  // The card brands, through the acquirer, the same day: one is not accepted on the page.
  const brands = of('card_brand');
  for (const [i, brand] of brands.entries()) {
    if (i === 0 && brands.length > 2) {
      await call('PATCH', `${path}/${brand.id}`, { revision: brand.revision, notRequired: { reason: 'This card brand is not accepted on the redemption page; the acquirer confirmed no notice is needed.' } }, triager.cookie);
    } else {
      await send(brand, 6, 12, 'portal', `BRAND-CASE-${7300 + i}`, 'Reported through the acquirer\'s portal, five hours after the alert.');
    }
  }
  for (const n of of('other')) await send(n, 4, 11, 'email', 'PFI engagement EL-2207');
  const corvane = of('customer_bank').find((b) => b.name.includes('Corvane'));
  if (corvane) await send(corvane, 5, 9, 'email', 'CB-SEC-0912');
  // The data protection authority: pending, past the default deadline, and said why.
  for (const dpa of of('data_protection_authority')) {
    await call('PATCH', `${path}/${dpa.id}`, {
      revision: dpa.revision,
      note: 'The 72 hours are Trustline\'s default for this kind of notice (the GDPR\'s deadline), kept as a working deadline: they are not a deadline set by the law that applies to us. Legal is establishing whether any data protection authority must be told for the members affected, and under which law.',
    }, triager.cookie);
  }
  return (await call<{ items: Notice[] }>('GET', path, undefined, triager.cookie)).items.length;
}

/** What the PCI DSS evidence view now holds, for the run's last line. */
export async function evidenceSummary({ call }: Ctx, reader: Person) {
  type Rec = { kind: string; id: string; lastPerformed?: { recordedLate: boolean } | null };
  const view = await call<{ available: boolean; hidden: string[]; requirements: { number: string; items: { ref: string; records: Rec[] }[] }[] }>('GET', '/pci-evidence', undefined, reader.cookie);
  const withRecords = view.requirements.filter((r) => r.items.some((i) => i.records.length > 0)).length;
  const items = view.requirements.flatMap((r) => r.items);
  const filled = items.filter((i) => i.records.length > 0).length;
  const records = items.reduce((n, i) => n + i.records.length, 0);
  const empty = items.filter((i) => i.records.length === 0).map((i) => i.ref);
  // Checks as the view shows them: last performed, and of those recorded later.
  const checks = new Map(items.flatMap((i) => i.records).filter((r) => r.kind === 'check').map((r) => [r.id, r]));
  const lastPerformed = [...checks.values()].filter((r) => r.lastPerformed).length;
  const lastRecordedLate = [...checks.values()].filter((r) => r.lastPerformed?.recordedLate).length;
  const measures = await call<{ measured: number; onTime: number; late: number; notPerformed: number; onTimePercent: number | null; recordedLate: { total: number; onTime: number; late: number } }>('GET', '/compliance/measures', undefined, reader.cookie);
  const me = await call<{ tenant: { demonstration: boolean } }>('GET', '/auth/me', undefined, reader.cookie);
  return {
    checks: { total: checks.size, lastPerformed, lastRecordedLate },
    measures,
    demonstration: me.tenant.demonstration, requirements: `${withRecords} of ${view.requirements.length}`, parts: `${filled} of ${items.length}`, records, hidden: view.hidden, empty };
}
