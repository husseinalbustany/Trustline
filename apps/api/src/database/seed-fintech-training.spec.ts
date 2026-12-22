import { containsCardNumber } from '../security/card-numbers.js';
import { draftSchema } from '../training/input.js';
import { quizSchema } from '../training/quizzes-input.js';
import { STORY_KEYS } from './seed-fintech-client.js';
import { contentOf, COURSE_TEXTS, quizOf, type CourseCode } from './seed-fintech-courses.js';
import { ROUND_CLOSED } from './seed-fintech-hr.js';
import { DEVELOPERS, employeeNumber, JUNE_ROUND, MANAGERS, RESPONDERS } from './seed-fintech-training.js';

const codes = Object.keys(COURSE_TEXTS) as CourseCode[];

/** The fintech demonstration client's training: courses the API takes, and a June 2026 round that leaves nobody out. */
describe('the fintech seed’s training', () => {
  it.each(codes)('%s: its text and quiz are what the API takes, with no card number', (code) => {
    const content = contentOf(code);
    expect(draftSchema.safeParse({ content, revision: 1 }).success).toBe(true);
    const quiz = quizOf(code, 1);
    // Only the course taught in a session has no quiz.
    expect(quiz === null).toBe(code === 'incident_response');
    if (quiz) {
      expect(quizSchema.safeParse(quiz).success).toBe(true);
      for (const q of quiz.questions) {
        expect(q.options).toHaveLength(4);
        expect(q.options.filter((o) => o.correct)).toHaveLength(1);
        expect(new Set(q.options.map((o) => o.label.en)).size).toBe(4);
      }
    }
    expect(containsCardNumber(JSON.stringify([content, quiz]))).toBe(false);
  });

  it('has everyone take the round on a working day of June 2026, before it was closed', () => {
    expect(Object.keys(JUNE_ROUND).sort()).toEqual([...STORY_KEYS].sort());
    for (const day of Object.values(JUNE_ROUND)) {
      expect(day).toMatch(/^2026-06-(0[1-9]|1[0-5])$/);
      expect([1, 2, 3, 4, 5]).toContain(new Date(`${day}T00:00:00Z`).getUTCDay());
      expect(day <= ROUND_CLOSED).toBe(true);
    }
  });

  it('gives each person a number of their own, and names people of the story in each group', () => {
    expect(new Set(STORY_KEYS.map((k) => employeeNumber('JPT', k))).size).toBe(STORY_KEYS.length);
    for (const group of [DEVELOPERS, MANAGERS, RESPONDERS]) for (const key of group) expect(STORY_KEYS).toContain(key);
  });
});
