// Writes .branch-backups/contracts/notification-kinds.md from src/email/channels.ts:
//   pnpm --filter api exec tsx scripts/notification-kinds-doc.ts
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { notificationKind } from '../src/database/schema.js';
import { CHANNELS, type Channel } from '../src/email/channels.js';
import { NOTIFICATION_MODULE } from '../src/incidents/notifier.js';

const words: Record<Channel, string> = {
  immediate: 'email at once',
  immediate_if_serious: 'email at once if serious',
  immediate_if_extreme: 'email at once if Extreme',
  weekly: 'weekly email',
  daily_digest: 'in-app, and in the morning digest',
  in_app: 'in-app only',
};
const kinds = [...notificationKind.enumValues];
const count = (c: Channel) => kinds.filter((k) => CHANNELS[k].channel === c).length;
const lines = [
  '# Notification kinds: how each reaches its people',
  '',
  'Made from `apps/api/src/email/channels.ts` (a `Record` over every kind: a new kind does not compile',
  'until its channel is decided); `channels.spec.ts` holds it to `email/kinds.ts`. Regenerate with',
  '`pnpm --filter api exec tsx scripts/notification-kinds-doc.ts`.',
  '',
  '- **Email at once** (`IMMEDIATE`): under the person’s immediate switch, some not to be switched off.',
  '- **Weekly email** (`WEEKLY`): under the digest switch.',
  '- **In-app, and in the morning digest:** the notification stays in the app; what it is about is listed',
  '  in the person’s morning digest (references and counts), under the digest switch.',
  '- **In-app only:** deliberately, for the reason given.',
  '- Every email is held for a module the client lacks; while suspended, only safety work is sent',
  '  (`SAFETY_WHILE_SUSPENDED`).',
  '',
  `${kinds.length} kinds: ${count('immediate') + count('immediate_if_serious') + count('immediate_if_extreme')} at once, ${count('weekly')} weekly, ${count('daily_digest')} through the morning digest, ${count('in_app')} in-app only.`,
  '',
  '| Kind | Module | Channel | Who receives it | Why not emailed |',
  '|---|---|---|---|---|',
  ...kinds.map((k) => {
    const c = CHANNELS[k];
    return `| \`${k}\` | ${NOTIFICATION_MODULE[k]} | ${words[c.channel]} | ${c.to} | ${c.why ?? ''} |`;
  }),
  '',
  '## Gaps against the specs',
  '',
  '- None known. The training digest sections (expiring, sessions in the next 7 days, sessions to sign',
  '  off, people out of attempts, revised procedures) are built. The "revised procedure" section counts',
  '  courses whose linked document published a version after the course’s own; the spec’s decision',
  '  (retrain, or no change with a reason) is not built yet, so a course stays listed until it publishes',
  '  a new version.',
  '- Fixed earlier: `committee_meeting_scheduled`, `committee_meeting_tomorrow` and',
  '  `committee_minutes_signed` are emailed at once (docs/specs/committees.md, item 9).',
  '',
];
writeFileSync(join(import.meta.dirname, '../../../.branch-backups/contracts/notification-kinds.md'), lines.join('\n'));
console.log(`${kinds.length} kinds written`);
