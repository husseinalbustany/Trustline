import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { canonicalTimeZone } from '../i18n/time-zones.js';
import { line } from '../i18n/text.js';
import { SYSTEM_ROLES } from '../identity/permissions.js';

/**
 * Who the fintech demonstration seed (seed-fintech.ts) builds a client for:
 * the built-in fictional client, or one read from a people file kept
 * outside the repository (`--fintech-client <path.json>`). The story is the
 * same either way; the file says the company's name, its people, and which
 * part of the story each of them plays.
 */

/** The parts of the story: each is played by exactly one person. */
export const STORY_KEYS = ['admin', 'samir', 'leila', 'tomas', 'jonas', 'priya', 'marco', 'farah', 'nour', 'elena'] as const;
export type StoryKey = (typeof STORY_KEYS)[number];

/** The company's root unit and its four departments, by their place in the story. */
export type UnitKey = 'root' | 'ENG' | 'OPS' | 'SEC' | 'SUP';

/**
 * What each part is: where they sit and the roles it takes. Someone who
 * plays several parts holds every role of each (the union).
 */
export const STORY: Record<StoryKey, { home: UnitKey | null; grants: [string, UnitKey | null][] }> = {
  admin: { home: null, grants: [['administrator', null]] },
  samir: { home: 'root', grants: [['approving_authority', null], ['reporter', null]] },
  leila: { home: 'SEC', grants: [['quality_officer', null]] },
  tomas: { home: 'SEC', grants: [['quality_officer', null]] },
  jonas: { home: 'SEC', grants: [['reporter', null]] },
  priya: { home: 'ENG', grants: [['department_manager', 'ENG']] },
  marco: { home: 'ENG', grants: [['reporter', null]] },
  farah: { home: 'OPS', grants: [['department_manager', 'OPS']] },
  nour: { home: 'SUP', grants: [['department_manager', 'SUP']] },
  elena: { home: 'SUP', grants: [['reporter', null]] },
};

export type SignIn = 'password' | 'invite';

export type ClientPerson = {
  key: string;
  name: string;
  email: string;
  jobTitle: string | null;
  plays: StoryKey[];
  /** Built-in roles held besides those of the parts played, for the whole organization, by code. */
  roles: string[];
  signIn: SignIn;
};

export type FintechClient = {
  slug: string;
  /** The company's name, as the app stores names: English only. */
  company: { en: string };
  /** What the company is called in running text and its root unit. */
  shortName: string;
  /** The prefix of its units' codes. */
  codePrefix: string;
  domain: string;
  timeZone: string;
  people: ClientPerson[];
  /** Built from a people file: real people, so no mail, no printed secrets, sign-ins handed back. */
  fromFile: boolean;
};

export const FINTECH_SLUG = 'fintech-demo';
const DEMO_DOMAIN = 'fintech-demo.invalid';

/** The built-in fictional client: invented company, invented people. */
export const DEFAULT_CLIENT: FintechClient = {
  slug: FINTECH_SLUG,
  company: { en: 'Juniper Points (demonstration company)' },
  shortName: 'Juniper Points',
  codePrefix: 'JPT',
  domain: DEMO_DOMAIN,
  timeZone: 'Asia/Beirut',
  fromFile: false,
  people: (
    [
      ['admin', 'Dana Whitfield', null],
      ['samir', 'Samir Okafor', 'Chief executive'],
      ['leila', 'Leila Brandt', 'Information security officer'],
      ['tomas', 'Tomas Ferreira', 'PCI compliance manager'],
      ['jonas', 'Jonas Abara', 'Security operations engineer'],
      ['priya', 'Priya Nakamura', 'Head of engineering'],
      ['marco', 'Marco Lindqvist', 'Software developer'],
      ['farah', 'Farah Delacroix', 'IT and cloud operations lead'],
      ['nour', 'Nour Castellan', 'Customer support lead'],
      ['elena', 'Elena Voss', 'Support agent'],
    ] as const
  ).map(([key, name, jobTitle]) => ({ key, name, email: `${key}@${DEMO_DOMAIN}`, jobTitle, plays: [key], roles: [], signIn: 'password' as const })),
};

/** Clients this seed never builds from a file: the other demonstration clients, and the built-in one. */
const RESERVED_SLUGS = new Set([FINTECH_SLUG, 'demo-jci', 'demo-cbahi', 'demo-fr', 'showcase']);

/**
 * The built-in roles a person may be given in the file, by code or by
 * English name, as the app shows them (`quality_officer` is "Information
 * security officer" on this profile). Not the external reviewer, whose
 * account is made through its access, never here.
 */
const GRANTABLE = new Map<string, string>(
  SYSTEM_ROLES.filter((r) => r.code !== 'external_reviewer').flatMap((r) => [
    [r.code, r.code],
    [r.name.en.toLowerCase(), r.code],
    ...(r.code === 'quality_officer' ? [['information security officer', r.code] as [string, string]] : []),
  ]),
);
export const roleCodeOf = (value: string) => GRANTABLE.get(value.trim().toLowerCase()) ?? null;

const HOSTNAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/**
 * The people file (an example: fintech-client.example.json). Strict: an
 * unknown field is refused. Names and job titles are one line each, in
 * English: the client works in English only.
 */
const fileSchema = z
  .strictObject({
    // As the admin portal takes a slug.
    slug: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/, 'must be 3 to 40 lowercase letters, digits or hyphens'),
    company: z.strictObject({ en: line(1, 200) }),
    domain: z.string().regex(HOSTNAME, 'must be a lowercase domain name such as example.com'),
    timeZone: z
      .string()
      .max(64)
      .refine((v) => canonicalTimeZone(v) !== null, 'must be an IANA time zone such as Europe/London')
      .optional(),
    // English only, for now.
    languages: z.tuple([z.literal('en')], { error: 'only ["en"] is supported' }).optional(),
    people: z
      .array(
        z.strictObject({
          key: z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/, 'must be a short lowercase key'),
          name: line(1, 200),
          email: z.email().max(320),
          jobTitle: line(1, 200),
          plays: z.array(z.enum(STORY_KEYS)).max(STORY_KEYS.length),
          // Roles besides those of the parts played (the union of both).
          roles: z
            .array(z.string().max(100).refine((v) => roleCodeOf(v) !== null, `is not a built-in role; one of: ${[...new Set(GRANTABLE.values())].join(', ')}`))
            .max(10)
            .optional(),
          signIn: z.enum(['password', 'invite']),
        }),
      )
      .min(2)
      .max(200),
  })
  .superRefine((file, ctx) => {
    if (RESERVED_SLUGS.has(file.slug)) {
      ctx.addIssue({ code: 'custom', path: ['slug'], message: 'is one of the built-in demonstration clients; choose another' });
    }
    const keys = new Map<string, number>();
    const emails = new Map<string, number>();
    const playedBy = new Map<StoryKey, number>();
    file.people.forEach((person, i) => {
      const seenKey = keys.get(person.key);
      if (seenKey !== undefined) ctx.addIssue({ code: 'custom', path: ['people', i, 'key'], message: `is also the key of people[${seenKey}]` });
      keys.set(person.key, i);
      const email = person.email.toLowerCase();
      const seenEmail = emails.get(email);
      if (seenEmail !== undefined) ctx.addIssue({ code: 'custom', path: ['people', i, 'email'], message: `is also the email of people[${seenEmail}]` });
      emails.set(email, i);
      if (!email.endsWith(`@${file.domain}`)) ctx.addIssue({ code: 'custom', path: ['people', i, 'email'], message: 'is not at the client\'s domain' });
      person.plays.forEach((story, j) => {
        const other = playedBy.get(story);
        if (other !== undefined) {
          ctx.addIssue({ code: 'custom', path: ['people', i, 'plays', j], message: `"${story}" is also played by people[${other}]` });
        }
        playedBy.set(story, i);
      });
    });
    for (const story of STORY_KEYS) {
      if (!playedBy.has(story)) ctx.addIssue({ code: 'custom', path: ['people'], message: `nobody plays "${story}": every story key is played by exactly one person` });
    }
  });

/** An issue's place in the file, as `people[3].email`. */
const fieldOf = (path: PropertyKey[]) =>
  path.reduce<string>((at, part) => (typeof part === 'number' ? `${at}[${part}]` : at ? `${at}.${String(part)}` : String(part)), '') || '(the file)';

/** The repository this seed is in: git's own answer, or four folders up from this file. */
function repositoryRoot() {
  const guess = fileURLToPath(new URL('../../../..', import.meta.url));
  try {
    return { root: resolve(execFileSync('git', ['-C', guess, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()), git: true };
  } catch {
    return { root: resolve(guess), git: false };
  }
}

/**
 * Refuses a people file or a passwords file inside the repository, where it
 * could be committed, unless git ignores it (`*.client.json`,
 * `*client-passwords*`). Without git to ask, any path inside the
 * repository is refused. The path as it really is: links followed.
 */
export function assertOutsideRepository(path: string, what: string) {
  const full = resolve(path);
  let real: string;
  try {
    real = realpathSync(full);
  } catch {
    // Not there yet (a passwords file): its folder, which must be.
    try {
      real = resolve(realpathSync(dirname(full)), basename(full));
    } catch {
      throw new Error(`The folder of the ${what} ${full} does not exist.`);
    }
  }
  const { root, git } = repositoryRoot();
  const fold = (v: string) => (process.platform === 'win32' ? v.toLowerCase() : v);
  const inside = (() => {
    const rel = relative(fold(realpathOr(root)), fold(real));
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
  })();
  if (!inside) return;
  if (!git) throw new Error(`The ${what} ${real} is inside the repository, and git is not there to say it is ignored: keep it outside the repository.`);
  try {
    // Exit 0: ignored. 1: not ignored. Anything else: git could not say.
    execFileSync('git', ['-C', root, 'check-ignore', '-q', '--', real], { stdio: 'ignore' });
  } catch {
    throw new Error(`The ${what} ${real} is inside the repository and git does not ignore it: keep it outside the repository, or name it *.client.json (people file) or *client-passwords* (passwords file).`);
  }
}

function realpathOr(path: string) {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/**
 * Reads and checks a people file. A file that does not hold is refused with
 * every problem, each by its field; a value from the file is never repeated
 * in a message.
 */
export function readClientFile(path: string): FintechClient {
  assertOutsideRepository(path, 'client file');
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch {
    throw new Error(`The client file ${path} cannot be read.`);
  }
  let json: unknown;
  try {
    json = JSON.parse(raw.replace(/^﻿/, ''));
  } catch {
    // JSON.parse's own message quotes the text around the fault.
    throw new Error(`The client file ${path} is not valid JSON.`);
  }
  const parsed = fileSchema.safeParse(json);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((issue) => `  ${fieldOf(issue.path)}: ${issue.message}`);
    throw new Error(`The client file ${path} is refused:\n${[...new Set(lines)].join('\n')}`);
  }
  const file = parsed.data;
  const prefix = file.slug.replace(/[^a-z0-9]/g, '').toUpperCase().slice(0, 4) || 'CLT';
  return {
    slug: file.slug,
    company: { en: file.company.en },
    shortName: file.company.en,
    codePrefix: /^[A-Z0-9]{2,}$/.test(prefix) ? prefix : `C${prefix}`,
    domain: file.domain,
    timeZone: file.timeZone ? canonicalTimeZone(file.timeZone)! : 'UTC',
    fromFile: true,
    people: file.people.map((p) => ({ key: p.key, name: p.name, email: p.email.toLowerCase(), jobTitle: p.jobTitle, plays: [...new Set(p.plays)], roles: [...new Set((p.roles ?? []).map((r) => roleCodeOf(r)!))], signIn: p.signIn })),
  };
}
