/* When a usage limit resets, read from the provider's own words ("5:50pm (America/New_York)", "Dec 29, 5pm", "2 hours 5 minutes"). */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** A clock time with no date that is further off than this has more likely just passed, or belongs to another day. */
const CLOCK_ONLY_AHEAD_MS = 12 * HOUR;
/** No provider's window is longer than about a month. */
const MAX_AHEAD_MS = 32 * DAY;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const UNIT_MS: Record<string, number> = { d: DAY, h: HOUR, m: MINUTE, s: 1000 };

const RELATIVE = /^(?:in\s+)?((?:\d+\s*(?:days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\b[\s,]*(?:and\s+)?)+)$/;
const CLOCK = /^(?:([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?(?:\s*,|\s+at)?\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/;

interface Wall {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

/** The wall clock in a zone at an instant, as if it were UTC. Throws for a zone the runtime does not know. */
function wallAsUtc(at: number, zone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(at);
  const read = (type: string): number => Number(parts.find((part) => part.type === type)?.value);
  return Date.UTC(read('year'), read('month') - 1, read('day'), read('hour'), read('minute'), read('second'));
}

/** The instant a zone's clock shows this time, or null when that date does not exist or a clock change skips it. */
function instantOf(wall: Wall, zone: string): number | null {
  const wanted = Date.UTC(wall.year, wall.month, wall.day, wall.hour, wall.minute);
  if (new Date(wanted).getUTCDate() !== new Date(Date.UTC(wall.year, wall.month, wall.day)).getUTCDate() || new Date(wanted).getUTCMonth() !== wall.month) return null;
  let at = wanted;
  // The first pass may land on the other side of a clock change; the second settles it.
  for (let pass = 0; pass < 2; pass += 1) at += wanted - wallAsUtc(at, zone);
  return wallAsUtc(at, zone) === wanted ? at : null;
}

/**
 * The time a limit resets, or null for anything doubtful: no time, a time already past, an unknown zone, a clock
 * time without am or pm, a weekday. `localZone` is the zone a time without one is in.
 */
export function parseResetTime(text: string, now: Date, localZone = Intl.DateTimeFormat().resolvedOptions().timeZone): Date | null {
  const from = now.getTime();
  const usable = (at: number | null, limit = MAX_AHEAD_MS): Date | null => (at !== null && Number.isFinite(at) && at > from && at - from <= limit ? new Date(at) : null);
  const trimmed = text.trim();
  if (/^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) return usable(Date.parse(trimmed));

  const zoned = /^(.*?)\s*(?:\(([A-Za-z0-9_+\-/]+)\)|\b(UTC|GMT))$/i.exec(trimmed);
  const words = (zoned?.[1] ?? trimmed).trim().toLowerCase().replace(/(\d\s*)([ap])\.\s?m\b\.?/, '$1$2m');
  const relative = RELATIVE.exec(words)?.[1];
  if (relative !== undefined) {
    let total = 0;
    for (const [, count, unit] of relative.matchAll(/(\d+)\s*([dhms])/g)) total += Number(count) * (UNIT_MS[unit ?? ''] ?? NaN);
    return usable(from + total);
  }

  const clock = CLOCK.exec(words);
  if (clock === null) return null;
  const [, monthName, day, year, hourText, minuteText, half] = clock;
  const rawHour = Number(hourText);
  const minute = Number(minuteText ?? 0);
  if (minute > 59) return null;
  // "4:00" could be either half of the day. "16:00" could not.
  if (half === undefined ? rawHour < 13 || rawHour > 23 || minuteText === undefined : rawHour < 1 || rawHour > 12) return null;
  const hour = half === undefined ? rawHour : (rawHour % 12) + (half === 'pm' ? 12 : 0);
  const zone = zoned?.[2] ?? zoned?.[3] ?? localZone;
  try {
    const today = new Date(wallAsUtc(from, zone));
    if (monthName === undefined) {
      const onDay = (offset: number): number | null => {
        const date = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + offset));
        return instantOf({ year: date.getUTCFullYear(), month: date.getUTCMonth(), day: date.getUTCDate(), hour, minute }, zone);
      };
      return usable(onDay(0), CLOCK_ONLY_AHEAD_MS) ?? usable(onDay(1), CLOCK_ONLY_AHEAD_MS);
    }
    const month = MONTHS.indexOf(monthName.slice(0, 3));
    if (month < 0) return null;
    const inYear = (value: number): number | null => instantOf({ year: value, month, day: Number(day), hour, minute }, zone);
    if (year !== undefined) return usable(inYear(Number(year)));
    return usable(inYear(today.getUTCFullYear())) ?? usable(inYear(today.getUTCFullYear() + 1));
  } catch {
    // A zone the runtime does not know, such as "PST8".
    return null;
  }
}
