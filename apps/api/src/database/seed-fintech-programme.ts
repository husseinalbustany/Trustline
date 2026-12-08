import { shiftDay } from '../i18n/time-zones.js';
import { INFOSEC_STARTER_COURSES } from '../identity/infosec-content.js';
import type { StoryKey } from './seed-fintech-client.js';
import { pci } from './seed-fintech-documents.js';
import { pdfFile } from './seed-fintech-evidence.js';
import { en, once, other, type Ctx, type Person } from './seed-fintech-pci.js';

/**
 * How the fintech demonstration client (seed-fintech.ts) runs its
 * programme from here on, so that its calendar has something on it for the
 * next two months: the information security steering group and its
 * meetings, the incident response team's classroom session, and the risk
 * reviews recorded after the payment page incident. Through the API, as
 * the rest of the story. Invented throughout.
 */

/**
 * The steering group's two roles, made for this client (they give no
 * permission: a committee's roles only say who sits on it), and who holds
 * each: the chief executive chairs it; the security officers and the
 * heads of the three departments are its members.
 */
export const STEERING_ROLES = {
  steering_chair: { name: 'Steering group chair', description: 'Chairs the information security steering group and signs its minutes.' },
  steering_member: { name: 'Steering group member', description: 'Sits on the information security steering group and reads its minutes.' },
} as const;
export const STEERING_ROLE_OF: Partial<Record<StoryKey, keyof typeof STEERING_ROLES>> = {
  samir: 'steering_chair',
  leila: 'steering_member',
  tomas: 'steering_member',
  priya: 'steering_member',
  farah: 'steering_member',
  nour: 'steering_member',
};

type Meeting = { id: string; revision: number; contentHash: string; items: { id: string }[] };
type Item = { title: string; discussion: string; decision?: string; actions?: { title: string; owner: StoryKey; dueIn: number; strength: 'stronger' | 'intermediate' | 'weaker' }[] };

/**
 * The information security steering group, the body the company's
 * documents name as their approver: its meeting of two days ago, which
 * took the payment page incident, the overdue checks and the processor's
 * AOC, with the actions it decided, its minutes sent to the chair and
 * signed; and the next meeting, planned with its agenda.
 *
 * Kept by someone who holds neither of its roles, as the API requires of
 * whoever names a committee's roles; prepared by a compliance manager and
 * signed by the chair, who are two people. Where one person plays the
 * parts that must be two (a client from a people file), what cannot be
 * done is left undone and said.
 */
export async function steeringGroup({ call, p, today, story }: Ctx, roleIds: Record<string, string>) {
  const sitting = once((Object.keys(STEERING_ROLE_OF) as StoryKey[]).map((k) => p[k]));
  const keeper = other(p, ['admin', 'tomas', 'leila'], sitting);
  if (!keeper) {
    console.log('  Steering group skipped: everyone who could keep it sits on it.');
    return { meetings: 0, signed: 0 };
  }
  const committee = await call<{ id: string }>('POST', '/committees', {
    code: 'security_steering',
    name: en('Information security steering group'),
    memberRoleId: roleIds.steering_member,
    chairRoleId: roleIds.steering_chair,
    frequency: 'monthly',
    quorum: 3,
  }, keeper.cookie);
  const chair = p.samir;
  const members = sitting.filter((m) => m.id !== chair.id);
  const preparer = other(p, ['tomas', 'leila'], [chair]);
  if (!preparer) {
    console.log('  Steering group made, without meetings: its chair is the only one who could prepare them.');
    return { meetings: 0, signed: 0 };
  }
  const incident = story.scriptIncident ?? 'the payment page incident';
  const investigation = story.investigation ?? 'its investigation';
  const meeting = async (dueIn: number, place: string, absent: Person[], items: Item[]) => {
    let m = await call<Meeting>('POST', `/committees/${committee.id}/meetings`, { meetingOn: shiftDay(today, dueIn), place: en(place) }, preparer.cookie);
    if (dueIn <= 0) {
      m = await call('PUT', `/committees/meetings/${m.id}/attendees`, {
        attendees: [chair, ...members].map((x) => ({ userId: x.id, status: absent.some((a) => a.id === x.id) ? 'apologies' : 'present' })),
        inAttendance: sitting.some((s) => s.id === p.jonas.id) ? [] : [{ userId: p.jonas.id }],
        revision: m.revision,
      }, preparer.cookie);
    }
    for (const item of items) {
      m = await call('POST', `/committees/meetings/${m.id}/items`, { title: en(item.title), discussion: en(item.discussion), decision: item.decision ? en(item.decision) : null, revision: m.revision }, preparer.cookie);
      if (item.actions) {
        m = await call('PUT', `/committees/meetings/${m.id}/items/${m.items[m.items.length - 1].id}/actions`, {
          actions: item.actions.map((a) => ({ title: en(a.title), ownerId: p[a.owner].id, dueOn: shiftDay(today, a.dueIn), strength: a.strength })),
          revision: m.revision,
        }, preparer.cookie);
      }
    }
    return m;
  };

  // Two days ago: the monthly meeting, brought forward after the incident.
  let held = await meeting(-2, 'Meeting room 3A and video call', [p.nour], [
    {
      title: `Payment page incident (${incident})`,
      discussion: `The Information Security Officer reported on the changed third-party script on the redemption page: contained within two hours of the alert, the acquirer and the card brands told the same day, the forensic investigator engaged. ${investigation} is open; its first findings are that the script was outside change management and the script inventory, and that the weekly tamper check was too slow.`,
      decision: 'Top-ups stay switched off until every script on the payment page is served from our own servers with an integrity check. The steering group is told of each external notice still pending at its next meeting.',
      actions: [{ title: 'Report to the steering group on the notices still pending and the forensic investigator\'s first findings', owner: 'leila', dueIn: 26, strength: 'intermediate' }],
    },
    {
      title: 'Compliance calendar: overdue checks',
      discussion: 'Two checks are overdue: the six-monthly access review of the cardholder data environment, which was run yearly until now, and the quarterly wireless scan, which fell due during the incident. Each has an action with a date. The vulnerability scans and the payment page script review were done with issues, signed with their remediation.',
      decision: 'The access review is completed within ten days, bastion hosts and the card-linked data store first. No other check moves for the incident.',
    },
    {
      title: 'Service providers: the processor\'s attestation of compliance',
      discussion: 'The payment processor\'s AOC ran out and the new one has not arrived after two requests. The cloud host\'s AOC runs out next month; its yearly review is due just after. The content network and the hosted helpdesk were never assessed.',
      decision: 'The chief executive writes to the processor\'s account director. The cloud host\'s new AOC is asked for now, ahead of its review.',
      actions: [
        { title: 'Write to the payment processor\'s account director for its current attestation of compliance', owner: 'samir', dueIn: 7, strength: 'weaker' },
        { title: 'Obtain the cloud host\'s new attestation of compliance before the current one runs out', owner: 'farah', dueIn: 33, strength: 'intermediate' },
      ],
    },
    {
      title: 'Annual assessment: readiness',
      discussion: 'The QSA\'s fieldwork is booked ahead of the assessment\'s due day. Evidence is read in Trustline: the PCI DSS evidence view lists records under every requirement; the documents still in draft are the gap.',
      decision: 'Each department head confirms the owners of the draft documents in their area before the next meeting.',
    },
  ]);
  let signed = 0;
  held = await call<Meeting>('POST', `/committees/meetings/${held.id}/send`, { chairId: chair.id, revision: held.revision }, preparer.cookie);
  await call('POST', `/committees/meetings/${held.id}/sign`, { password: chair.password, contentHash: held.contentHash }, chair.cookie);
  signed += 1;

  // The next one, planned, with its agenda.
  await meeting(26, 'Meeting room 3A and video call', [], [
    { title: `Payment page incident (${incident}): notices pending and forensic findings`, discussion: 'Report by the Information Security Officer.' },
    { title: 'Service providers: attestations of compliance received', discussion: 'The processor\'s and the cloud host\'s.' },
    { title: 'Annual assessment: evidence and draft documents', discussion: 'Owners of the draft documents, by department.' },
  ]);
  return { meetings: 2, signed };
}

/**
 * The incident response team's classroom session: the starter course on
 * incident response roles and the tabletop exercise (12.10.4), published,
 * with a session in twelve days, ahead of the check of the team's training
 * in the compliance calendar. The security officer leads it; the team is
 * on its list.
 */
export async function incidentResponseSession({ call, p, at }: Ctx) {
  const source = INFOSEC_STARTER_COURSES.find((c) => c.code === 'incident_response')!;
  const trainer = p.leila;
  const made = await call<{ id: string; revision: number }>('POST', '/training/courses', {
    code: 'IR-TABLETOP',
    name: en(source.name.en),
    delivery: 'classroom',
    ownerId: trainer.id,
    ownerUnitId: null,
    durationMinutes: 120,
    renewalMonths: source.renewalMonths,
    locales: ['en'],
    references: pci(source.requirements),
  }, trainer.cookie);
  const draft = await call<{ revision: number }>('PUT', `/training/courses/${made.id}/versions/draft`, { content: [{ heading: null, text: en(source.description.en) }], revision: made.revision }, trainer.cookie);
  await call('POST', `/training/courses/${made.id}/versions/draft/publish`, { retrainingNeeded: false, password: trainer.password, revision: draft.revision }, trainer.cookie);
  const session = await call<{ id: string; revision: number }>('POST', '/training/sessions', {
    courseId: made.id,
    orgUnitId: null,
    // In twelve days, mid-morning for the company.
    startsAt: at(-12, 8),
    endsAt: at(-12, 10),
    place: en('Meeting room 3A'),
    locale: 'en',
    trainerIds: [trainer.id],
    capacity: 12,
  }, trainer.cookie);
  const team = once((['tomas', 'jonas', 'farah', 'priya', 'samir', 'nour'] as const).map((k) => p[k])).filter((x) => x.id !== trainer.id);
  if (team.length > 0) await call('PUT', `/training/sessions/${session.id}/people`, { add: team.map((x) => x.id), remove: [], fromAssignments: false, revision: session.revision }, trainer.cookie);
  return 1;
}

/**
 * The risk reviews recorded after the payment page incident, each by the
 * risk's owner: the rating confirmed, what changed said, and the next
 * review brought nearer than the rating's interval gives. The first has
 * its note attached.
 */
export async function riskReviews({ call, upload, p, today, story }: Ctx) {
  const ids = story.riskIds ?? [];
  const incident = story.scriptIncident ?? 'the payment page incident';
  // By its place in the story's list (seed-fintech-story.ts): the risk, its owner, its rating, the next review in days, what was found.
  const reviews: [number, StoryKey, [number, number], number, string][] = [
    [3, 'priya', [3, 5], 14, `Reviewed after ${incident}, in which this risk happened: a third-party script on the redemption page was changed at its source. The script is off the page and top-ups are off. The rating stays where it is until every script is served from our own servers with an integrity check and the tamper detection runs hourly; reviewed again in two weeks.`],
    [4, 'tomas', [3, 4], 35, 'Reviewed after the steering group: the processor\'s attestation of compliance has run out and is being chased by the chief executive; the cloud host\'s runs out within weeks; the content network was reviewed as not compliant after the incident. Rating unchanged; reviewed again when the two attestations are due in.'],
    [5, 'farah', [2, 4], 21, 'Reviewed after log forwarding stopped overnight when a certificate ran out: the certificate is replaced and in the inventory with its end date, and an alert on a silent log source is being added. Rating unchanged until that alert is in place.'],
  ];
  let made = 0;
  for (const [at, owner, current, nextIn, comment] of reviews) {
    if (!ids[at]) continue;
    const risk = await call<{ revision: number; reference: string; title: { en: string } }>('GET', `/risks/${ids[at]}`, undefined, p[owner].cookie);
    const reviewed = await call<{ reviews: { id: string }[] }>('POST', `/risks/${ids[at]}/reviews`, {
      revision: risk.revision,
      outcome: 'no_change',
      comment,
      current: { likelihood: current[0], impact: current[1] },
      nextReviewOn: shiftDay(today, nextIn),
    }, p[owner].cookie);
    if (made === 0) {
      await upload('risk_review', reviewed.reviews[0].id, 'evidence', pdfFile(`Risk review note ${risk.reference}`, [
        ['Risk', risk.title.en],
        ['Reviewed on', today],
        ['Outcome', 'Rating confirmed'],
        ['What was looked at', comment],
        ['Next review', shiftDay(today, nextIn)],
      ]), p[owner].cookie);
    }
    made += 1;
  }
  return made;
}

/**
 * What the calendar shows a security officer for the next 60 days, and
 * what is overdue from the last 30, by kind: for the run's last lines.
 */
export async function calendarSummary({ call, today }: Ctx, reader: Person) {
  type Items = { items: { kind: string; state: string }[] };
  const ahead = await call<Items>('GET', `/calendar?from=${today}&to=${shiftDay(today, 60)}&scope=all`, undefined, reader.cookie);
  const behind = await call<Items>('GET', `/calendar?from=${shiftDay(today, -30)}&to=${shiftDay(today, -1)}&scope=all`, undefined, reader.cookie);
  const byKind: Record<string, number> = {};
  for (const item of ahead.items) byKind[item.kind] = (byKind[item.kind] ?? 0) + 1;
  return { ahead: ahead.items.length, byKind, overdue: behind.items.filter((i) => i.state === 'overdue').length };
}
