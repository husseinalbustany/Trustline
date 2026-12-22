import { shiftDay } from '../i18n/time-zones.js';
import { STORY_KEYS, type StoryKey } from './seed-fintech-client.js';
import { csvFile, pdfFile, type EvidenceFile } from './seed-fintech-evidence.js';
import { en, type Ctx } from './seed-fintech-pci.js';
import { employeeNumber, JUNE_ROUND } from './seed-fintech-training.js';

/**
 * HR's part of the fintech demonstration client's PCI DSS programme
 * (requirements 12.6, 12.7 and parts of 7 and 8), as three checks of the
 * compliance calendar: the yearly training and policy sign-off, the
 * screening of new staff, and the joiner and leaver checklists, each with
 * the sampled employee records an assessor asks for.
 *
 * **The records are only for the built-in client, whose people are
 * invented.** For a client from a people file, the checks are scheduled and
 * empty: no form, screening result or signature is made up for a real person.
 */

/** When each part of the story was hired. Screening ended before the first day. */
const HIRED: Record<StoryKey, { on: string; screened: string }> = {
  admin: { on: '2023-02-06', screened: '2023-01-27' },
  samir: { on: '2021-09-01', screened: '2021-08-20' },
  leila: { on: '2022-03-14', screened: '2022-03-04' },
  tomas: { on: '2023-05-08', screened: '2023-04-26' },
  jonas: { on: '2024-01-15', screened: '2024-01-05' },
  priya: { on: '2022-06-20', screened: '2022-06-10' },
  marco: { on: '2025-03-03', screened: '2025-02-19' },
  farah: { on: '2022-10-03', screened: '2022-09-23' },
  nour: { on: '2023-11-13', screened: '2023-11-01' },
  elena: { on: '2026-04-13', screened: '2026-04-02' },
};

/** Two invented people who left, who have no account in Trustline. */
const LEAVERS = [
  { number: '011', name: 'Ruben Halloway', job: 'Support agent', last: '2026-08-28', at: '16:40', returned: '2026-08-28', secrets: 'None known to them' },
  { number: '012', name: 'Ingrid Sørli', job: 'Software developer', last: '2026-10-16', at: '17:05', returned: '2026-10-19', secrets: 'Two deployment keys replaced the same day' },
];

type CheckView = { id: string; occurrences: { id: string; status: string; performedAt: string | null }[] };

/** The day the June 2026 round was closed: the first cycle of the yearly check. */
export const ROUND_CLOSED = '2026-06-15';

export async function hrChecks({ call, upload, p, today, client }: Ctx) {
  const performer = p.tomas;
  const reviewer = p.leila;
  const nameOf = (key: StoryKey) => client.people.find((x) => x.plays.includes(key))!;
  const number = (key: StoryKey) => employeeNumber(client.codePrefix, key);

  const checks: { title: string; description: string; requirements: string[]; frequencyMonths: number; note: string; reference: string; review: string; closed?: string; files: () => EvidenceFile[] }[] = [
    {
      title: 'HR: yearly awareness training and policy sign-off',
      description: 'Every member of staff has taken the security awareness and phishing courses at hire and in the last 12 months, and has signed for them and for the security and acceptable use policies. HR compares the staff list with the training records and the signed forms.',
      requirements: ['12.6.1', '12.6.3', '12.6.3.1', '12.6.3.2', '12.1.3', '12.2.1'],
      frequencyMonths: 12,
      closed: ROUND_CLOSED,
      note: 'June 2026 round: all ten members of staff took both courses and signed the form. Nobody is missing. New staff take both before they work with account data.',
      reference: 'HR forms TA-2026-06, one per person; training log of June 2026',
      review: 'Staff list, training log and the ten signed forms compared: complete.',
      files: () => [
        csvFile('Training log and sign-off June 2026', ['Employee number', 'Name', 'Job title', 'Security awareness', 'Phishing and social engineering', 'Policies signed', 'Form'],
          STORY_KEYS.map((k) => [number(k), nameOf(k).name, nameOf(k).jobTitle ?? 'Administrator', JUNE_ROUND[k], JUNE_ROUND[k], JUNE_ROUND[k], `TA-2026-06/${number(k)}`])),
        ...STORY_KEYS.map((k) => pdfFile(`Signed form ${number(k)} awareness and policies June 2026`, [
          ['Form', `TA-2026-06/${number(k)}`],
          ['Employee', `${nameOf(k).name}, ${nameOf(k).jobTitle ?? 'Administrator'} (invented person)`],
          ['Training taken', 'Security awareness; Phishing and social engineering'],
          ['Policies read', 'Information Security Policy; Acceptable Use of End-User Technologies, in the issues in force on the day of signing'],
          ['Statement', 'I have taken this training and understood it. I have read these policies, I understand my part in protecting account data, and I will follow them. I will report any suspected incident at once.'],
          ['Signed', `${nameOf(k).name}, ${JUNE_ROUND[k]}`],
          ['Received by HR', JUNE_ROUND[k]],
        ])),
      ],
    },
    {
      title: 'HR: screening before access to the cardholder data environment',
      description: 'A sample of staff with access to the cardholder data environment, every recent hire among them: the screening ended, with its result recorded, before the first day of work, within the limits of local law.',
      requirements: ['12.7.1'],
      frequencyMonths: 6,
      note: 'Six people sampled, the latest hire among them. For each, screening ended before the first day and its result is on file. The reports themselves stay with HR.',
      reference: 'HR screening register',
      review: 'Dates of screening and first day compared for the six: in order.',
      files: () => [
        csvFile('Screening results sample', ['Employee number', 'Name', 'Identity', 'Work history', 'References', 'Criminal record, where the law allows', 'Screening ended', 'First day', 'Result'],
          (['elena', 'marco', 'jonas', 'farah', 'priya', 'tomas'] as const).map((k) => [number(k), nameOf(k).name, 'Checked', 'Checked', 'Two received', 'Nothing found', HIRED[k].screened, HIRED[k].on, 'Cleared'])),
      ],
    },
    {
      title: 'HR: joiner and leaver checklists',
      description: 'The checklist of everyone who joined or left since the last check: access approved by role for joiners; for leavers, every account disabled by the end of the last day, shared secrets changed and equipment returned.',
      requirements: ['7.2.2', '7.2.3', '8.2.4', '8.2.5', '9.3.1.1'],
      frequencyMonths: 6,
      note: 'One joiner and two leavers. Access was approved by role for the joiner. Both leavers\' accounts were disabled on their last day. One laptop came back on the next working day; its owner\'s account was already disabled and its disk is encrypted.',
      reference: 'HR checklists JL-2026',
      review: 'Checklists compared with the identity provider\'s log: both accounts disabled on the last day.',
      files: () => [
        pdfFile('Joiner checklist 2026', [
          ['Employee', `${number('elena')} ${nameOf('elena').name}, ${nameOf('elena').jobTitle} (invented person)`],
          ['First day', HIRED.elena.on],
          ['Screening', `Cleared on ${HIRED.elena.screened}, before the first day`],
          ['Access', 'Support agent role: the ticket system and the member lookup, last four digits only. Asked for by the support lead, approved by the system owner'],
          ['Training and policies', 'Awareness and phishing courses taken and policies signed in the first week, and again in the June 2026 round'],
          ['Equipment', 'Laptop, badge and authenticator given'],
          ['Checklist closed by', 'HR'],
        ]),
        ...LEAVERS.map((l) => pdfFile(`Termination checklist ${client.codePrefix} ${l.number}`, [
          ['Employee', `${client.codePrefix}-${l.number} ${l.name}, ${l.job} (invented person)`],
          ['Last day', l.last],
          ['Accounts disabled', `${l.last} at ${l.at}: identity provider, VPN, mail, code hosting and support tools`],
          ['Shared secrets', l.secrets],
          ['Badge and keys', `Returned ${l.last}; badge switched off the same day`],
          ['Laptop and authenticator', `Returned ${l.returned}`],
          ['Reminder of confidentiality', `Signed on ${l.last}`],
          ['Checklist closed by', 'HR, the line manager and IT'],
        ])),
      ],
    },
  ];

  let files = 0;
  for (const check of checks) {
    const invented = !client.fromFile && performer.id !== reviewer.id;
    // A client of real people: its first cycle is ahead of it, with nothing recorded.
    const firstDueOn = !invented ? shiftDay(today, 30) : (check.closed ?? today);
    // The reviewer is never the performer.
    const second = performer.id !== reviewer.id ? reviewer : [p.admin, p.samir].find((x) => x.id !== performer.id);
    if (!second) continue;
    const made = await call<CheckView>('POST', '/compliance/checks', {
      title: en(check.title),
      description: en(check.description),
      requirements: check.requirements,
      frequencyMonths: check.frequencyMonths,
      performerId: performer.id,
      reviewerId: second.id,
      firstDueOn,
    }, performer.cookie);
    if (!invented) continue;
    const occurrence = made.occurrences.find((o) => o.status === 'open')!.id;
    const done = await call<CheckView>('POST', `/compliance/occurrences/${occurrence}/perform`, {
      result: 'done',
      note: en(check.note),
      evidenceReference: check.reference,
      ...(check.closed && { performedOn: check.closed, lateReason: en('Performed before Trustline; brought in from HR\'s signed forms and training log of June 2026.') }),
    }, performer.cookie);
    const attachmentIds: string[] = [];
    for (const file of check.files()) attachmentIds.push((await upload('control_check_occurrence', occurrence, 'evidence', file, performer.cookie)).id);
    files += attachmentIds.length;
    await call('POST', `/compliance/occurrences/${occurrence}/sign`, {
      password: second.password,
      performedAt: done.occurrences.find((o) => o.id === occurrence)!.performedAt,
      attachmentIds,
      reviewNote: en(check.review),
    }, second.cookie);
  }
  return { checks: checks.length, files };
}
