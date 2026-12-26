import { describe, expect, it } from 'vitest';

import { parseResetTime } from './limitReset.js';

const NY = 'America/New_York';
/** 1:20 PM in New York, 6:20 PM UTC. */
const NOW = new Date('2026-12-25T18:20:00.000Z');
const read = (text: string, now = NOW, zone = NY): string | null => parseResetTime(text, now, zone)?.toISOString() ?? null;

describe('parseResetTime', () => {
  it.each([
    ['5:50pm (America/New_York)', '2026-12-25T22:50:00.000Z'],
    ['4:00 PM', '2026-12-25T21:00:00.000Z'],
    ['5:50 p.m.', '2026-12-25T22:50:00.000Z'],
    ['5:50 p.m. (America/New_York)', '2026-12-25T22:50:00.000Z'],
    ['2 a.m. UTC', '2026-12-26T02:00:00.000Z'],
    ['4pm', '2026-12-25T21:00:00.000Z'],
    ['16:00', '2026-12-25T21:00:00.000Z'],
    ['9pm (Europe/London)', '2026-12-25T21:00:00.000Z'],
    ['8:30 PM UTC', '2026-12-25T20:30:00.000Z'],
    ['Dec 29, 5pm (America/New_York)', '2026-12-29T22:00:00.000Z'],
    ['Dec 29th, 2026 4:00 PM', '2026-12-29T21:00:00.000Z'],
    ['January 2 at 9:15 am', '2027-01-02T14:15:00.000Z'],
    ['2 hours', '2026-12-25T20:20:00.000Z'],
    ['in 3h 5m', '2026-12-25T21:25:00.000Z'],
    ['1 day, 2 hours and 30 minutes', '2026-12-26T20:50:00.000Z'],
    ['2026-12-25T21:00:00Z', '2026-12-25T21:00:00.000Z'],
  ])('reads %s', (text, expected) => {
    expect(read(text)).toBe(expected);
  });

  it('reads a time after midnight as tomorrow in the provider’s zone', () => {
    expect(read('2am (America/New_York)', new Date('2026-12-26T03:00:00.000Z'), 'Asia/Tokyo')).toBe('2026-12-26T07:00:00.000Z');
  });

  it('keeps the wall clock across a daylight saving change', () => {
    // Clocks go back at 2 AM on 1 November 2026, so 9 AM is one hour further off than the wall clock suggests.
    expect(read('Nov 1, 9am (America/New_York)', new Date('2026-11-01T03:00:00.000Z'))).toBe('2026-11-01T14:00:00.000Z');
    // Clocks skip 2:30 AM on 14 March 2027.
    expect(read('Mar 14, 2:30am (America/New_York)', new Date('2027-03-14T03:00:00.000Z'))).toBeNull();
  });

  it.each([
    ['a clock time that just passed', '1:15 PM'],
    ['a date in the past', 'Dec 20, 2026 5pm'],
    ['a time with no am or pm', '4:00'],
    ['a bare number', '4'],
    ['a weekday', 'Monday'],
    ['a zone nobody knows', '4pm (Mars/Olympus)'],
    ['an abbreviated zone', '4pm PST'],
    ['a date that does not exist', 'Feb 30, 5pm'],
    ['an hour that does not exist', '14pm'],
    ['a month too far off', 'Mar 25, 5pm'],
    ['nothing', ''],
    ['other words', 'soon'],
    ['no wait at all', '0 minutes'],
  ])('is unknown for %s', (_what, text) => {
    expect(read(text)).toBeNull();
  });
});
