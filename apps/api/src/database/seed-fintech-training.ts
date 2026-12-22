import { INFOSEC_STARTER_COURSES } from '../identity/infosec-content.js';
import { STORY_KEYS, type StoryKey } from './seed-fintech-client.js';
import { contentOf, quizOf, type CourseCode } from './seed-fintech-courses.js';
import { pci } from './seed-fintech-documents.js';
import { en, once, other, type Ctx, type Person } from './seed-fintech-pci.js';

/**
 * The fintech demonstration client's training (seed-fintech.ts): the
 * courses of seed-fintech-courses.ts, who must take them, and the yearly
 * round of 1 to 15 June 2026.
 *
 * The company's people took that round before it used Trustline and signed
 * for it on paper. Its records come in as Trustline brings in any
 * organization's past training: imported, each with its day, marked
 * `imported` and signed by the compliance manager who read the forms. The
 * forms themselves are on the HR check of seed-fintech-hr.ts. No signature
 * made in Trustline is given an earlier day.
 *
 * **Only for the built-in client, whose people are invented.** A client
 * from a people file has real ones: nobody's training is recorded for
 * them. They find the courses assigned, and sign for themselves.
 */

/** The day of June 2026 each part of the story took the awareness round and signed for it: working days, nobody left out. */
export const JUNE_ROUND: Record<StoryKey, string> = {
  leila: '2026-06-01',
  tomas: '2026-06-01',
  samir: '2026-06-02',
  admin: '2026-06-02',
  jonas: '2026-06-03',
  priya: '2026-06-04',
  marco: '2026-06-04',
  farah: '2026-06-05',
  nour: '2026-06-08',
  elena: '2026-06-09',
};
/** The day the round's other courses were taken: by developers, by people managers, by the incident response team. */
export const JUNE_CODING = '2026-06-10';
export const JUNE_MANAGERS = '2026-06-11';
export const JUNE_RESPONDERS = '2026-06-15';
/** The sheets those groups signed, one per course; everyone's awareness form is their own. */
export const SHEETS = { coding: 'TA-2026-06/SC', managers: 'TA-2026-06/PM', responders: 'TA-2026-06/IR' };

export const DEVELOPERS: StoryKey[] = ['priya', 'marco'];
export const MANAGERS: StoryKey[] = ['priya', 'farah', 'nour'];
export const RESPONDERS: StoryKey[] = ['tomas', 'jonas', 'farah', 'priya', 'samir', 'nour'];

/** A person's number in the built-in client's staff list, and on their forms. */
export const employeeNumber = (codePrefix: string, key: StoryKey) => `${codePrefix}-${String(STORY_KEYS.indexOf(key) + 1).padStart(3, '0')}`;

/** Makes a starter course with its text and quiz, and publishes it. */
export async function publishCourse({ call }: Ctx, code: CourseCode, owner: Person, fields: { delivery: 'online' | 'classroom'; durationMinutes: number; also?: string[] }) {
  const source = INFOSEC_STARTER_COURSES.find((c) => c.code === code)!;
  const made = await call<{ id: string; revision: number }>('POST', '/training/courses', {
    code: source.catalogueCode,
    name: en(source.name.en),
    description: en(source.description.en),
    delivery: fields.delivery,
    ownerId: owner.id,
    ownerUnitId: null,
    durationMinutes: fields.durationMinutes,
    renewalMonths: source.renewalMonths,
    locales: ['en'],
    references: pci([...source.requirements, ...(fields.also ?? [])]),
  }, owner.cookie);
  const path = `/training/courses/${made.id}`;
  let { revision } = await call<{ revision: number }>('PUT', `${path}/versions/draft`, { content: contentOf(code), revision: made.revision }, owner.cookie);
  const quiz = quizOf(code, revision);
  if (quiz) {
    await call('PUT', `${path}/quiz`, quiz, owner.cookie);
    ({ revision } = await call<{ revision: number }>('GET', path, undefined, owner.cookie));
  }
  await call('POST', `${path}/versions/draft/publish`, { retrainingNeeded: false, password: owner.password, revision }, owner.cookie);
  return { id: made.id, code: source.catalogueCode };
}

/** Past training brought in from the paper forms: checked, then imported and signed, by someone other than its person. */
export async function importRecords({ call, p, client }: Ctx, rows: { who: StoryKey; course: string; on: string; sheet?: string }[]) {
  const importers = [p.tomas, p.leila];
  for (const importer of importers) {
    const theirs = rows.filter((r) => (other(p, ['tomas', 'leila'], [p[r.who]]) ?? p.tomas).id === importer.id);
    if (theirs.length === 0) continue;
    const csv = ['employee_number,course_code,completed_on,reference', ...theirs.map((r) => {
      const number = employeeNumber(client.codePrefix, r.who);
      return `${number},${r.course},${r.on},HR ${r.sheet ? `sign-off sheet ${r.sheet}` : `form TA-2026-06/${number}`}`;
    })].join('\n');
    const checked = await call<{ listHash: string; problems: number; rows: { problems: string[] }[] }>('POST', '/training/records/imports/check', { csv }, importer.cookie);
    if (checked.problems > 0) throw new Error(`Training records of June 2026: ${JSON.stringify(checked.rows.filter((r) => r.problems.length > 0))}`);
    await call('POST', '/training/records/imports', { csv, listHash: checked.listHash, password: importer.password }, importer.cookie);
  }
  return rows.length;
}

/** A job role and the people who hold it, for the training matrix. */
async function jobRole({ call, p }: Ctx, code: string, name: string, holders: StoryKey[]) {
  const made = await call<{ id: string }>('POST', '/job-roles', { code, name: en(name) }, p.admin.cookie);
  for (const person of once(holders.map((k) => p[k]))) {
    // Nobody changes their own (the API refuses it): an administrator who plays one of these parts goes without.
    if (person.id === p.admin.id) continue;
    const held = await call<{ items: { id: string }[] }>('GET', `/users/${person.id}/job-roles`, undefined, p.admin.cookie);
    await call('PUT', `/users/${person.id}/job-roles`, { jobRoleIds: [...held.items.map((r) => r.id), made.id] }, p.admin.cookie);
  }
  return made.id;
}

export async function training(ctx: Ctx, assignRequired: () => Promise<unknown>) {
  const { call, p, units, client, at } = ctx;
  const owner = p.leila;
  const awareness = await publishCourse(ctx, 'security_awareness', owner, { delivery: 'online', durationMinutes: 30, also: ['12.2.1'] });
  const phishing = await publishCourse(ctx, 'phishing', owner, { delivery: 'online', durationMinutes: 20, also: ['5.4.1'] });
  const coding = await publishCourse(ctx, 'secure_coding', owner, { delivery: 'online', durationMinutes: 60 });
  const managing = await publishCourse(ctx, 'manager_responsibilities', owner, { delivery: 'online', durationMinutes: 25, also: ['12.7.1'] });
  // The matrix: awareness and phishing of everyone, secure coding of Engineering, the managers' course of people managers.
  const managers = await jobRole(ctx, 'people_manager', 'People manager', MANAGERS);
  for (const [course, orgUnitId, jobRoleId, dueDays] of [
    [awareness, null, null, 14],
    [phishing, null, null, 14],
    [coding, units.ENG, null, 30],
    [managing, null, managers, 30],
  ] as const) {
    await call('POST', '/training/requirements', { courseId: course.id, orgUnitId, jobRoleId, kind: 'mandatory', dueDays }, owner.cookie);
  }
  if (client.fromFile) {
    await assignRequired();
    return 0;
  }

  for (const key of STORY_KEYS) await call('PATCH', `/users/${p[key].id}`, { employeeNumber: employeeNumber(client.codePrefix, key) }, p.admin.cookie);
  const imported = await importRecords(ctx, [
    ...STORY_KEYS.flatMap((who) => [awareness, phishing].map((course) => ({ who, course: course.code, on: JUNE_ROUND[who] }))),
    ...DEVELOPERS.map((who) => ({ who, course: coding.code, on: JUNE_CODING, sheet: SHEETS.coding })),
    ...MANAGERS.map((who) => ({ who, course: managing.code, on: JUNE_MANAGERS, sheet: SHEETS.managers })),
  ]);
  await assignRequired();

  // The developer caught by a phishing email (seed-fintech-story.ts) takes that course again: assigned, the quiz passed, signed today.
  await call('POST', '/training/assignments', { courseId: phishing.id, userIds: [p.marco.id], dueOn: at(-7, 0).slice(0, 10), reason: 'Caught by a phishing email: the course is taken again.' }, owner.cookie);
  const quiz = await call<{ published: { questions: { id: string; options: { key: string; correct: boolean }[] }[] } }>('GET', `/training/courses/${phishing.id}/quiz`, undefined, owner.cookie);
  const attempt = await call<{ id: string }>('POST', `/training/courses/${phishing.id}/attempts`, {}, p.marco.cookie);
  await call('POST', `/training/attempts/${attempt.id}/submit`, {
    answers: Object.fromEntries(quiz.published.questions.map((q) => [q.id, q.options.filter((o) => o.correct).map((o) => o.key)])),
  }, p.marco.cookie);
  await call('POST', `/training/courses/${phishing.id}/complete`, { password: p.marco.password }, p.marco.cookie);
  return imported + 1;
}

/** The incident response team's course: asked of the team, with its round of June 2026 for the built-in client. */
export async function responders(ctx: Ctx, course: { id: string; code: string }) {
  const team = await jobRole(ctx, 'incident_responder', 'Incident response team', RESPONDERS);
  const imported = ctx.client.fromFile ? 0 : await importRecords(ctx, RESPONDERS.map((who) => ({ who, course: course.code, on: JUNE_RESPONDERS, sheet: SHEETS.responders })));
  await ctx.call('POST', '/training/requirements', { courseId: course.id, orgUnitId: null, jobRoleId: team, kind: 'mandatory', dueDays: 30 }, ctx.p.leila.cookie);
  return imported;
}
