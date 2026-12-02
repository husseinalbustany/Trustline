import { notificationKind } from '../database/schema.js';
import { CHANNELS } from './channels.js';
import { IMMEDIATE, WEEKLY } from './kinds.js';

/**
 * Every notification kind is either emailed (at once, or with the weekly
 * emails), listed in the morning digest, or deliberately in-app only, with
 * the reason (.branch-backups/contracts/notification-kinds.md).
 */
describe('notification channels', () => {
  it('decides every kind, as kinds.ts sends it', () => {
    for (const kind of notificationKind.enumValues) {
      const { channel, to, why } = CHANNELS[kind];
      expect(to.length, kind).toBeGreaterThan(0);
      const immediate = IMMEDIATE[kind];
      const expected =
        immediate === 'always'
          ? 'immediate'
          : immediate === 'serious'
            ? 'immediate_if_serious'
            : immediate === 'extreme'
              ? 'immediate_if_extreme'
              : WEEKLY.includes(kind)
                ? 'weekly'
                : null;
      if (expected) expect(channel, kind).toBe(expected);
      else expect(['daily_digest', 'in_app'], kind).toContain(channel);
      // A kind that is not emailed says why.
      if (channel === 'daily_digest' || channel === 'in_app') expect(why, kind).toBeTruthy();
    }
    expect(Object.keys(CHANNELS).sort()).toEqual([...notificationKind.enumValues].sort());
  });
});
