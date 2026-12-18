/** Local clock in a branch timezone: date, weekday (1 = Mon … 7 = Sun) and minutes since midnight. */
export interface LocalClock {
  date: string;
  weekday: number;
  minutes: number;
}

const WEEKDAY: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

/**
 * Reads the local date, weekday and time of an instant in a timezone.
 *
 * @param timezone - IANA timezone (falls back to Asia/Kolkata).
 * @param at - The instant.
 */
export function localClock(timezone: string, at: Date = new Date()): LocalClock {
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-US", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  } catch {
    return localClock("Asia/Kolkata", at);
  }
  const parts = Object.fromEntries(formatter.formatToParts(at).map((part) => [part.type, part.value]));
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    weekday: WEEKDAY[parts.weekday] ?? 1,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

/**
 * The instant local midnight began for an instant in a timezone.
 *
 * @param timezone - IANA timezone.
 * @param at - The instant.
 */
export function startOfLocalDay(timezone: string, at: Date = new Date()): Date {
  const clock = localClock(timezone, at);
  const seconds = at.getUTCSeconds();
  return new Date(at.getTime() - (clock.minutes * 60 + seconds) * 1000 - at.getUTCMilliseconds());
}

/** "HH:mm" → minutes since midnight. */
export function timeToMinutes(value: string): number {
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
}

/**
 * Adds days to a YYYY-MM-DD date.
 *
 * @param date - The date.
 * @param days - Days to add (may be negative).
 */
export function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/**
 * Monday of the week a date falls in.
 *
 * @param date - YYYY-MM-DD.
 */
export function mondayOf(date: string): string {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay(); // 0 = Sun
  return addDays(date, day === 0 ? -6 : 1 - day);
}

/** Minutes in a shift from start to end (overnight shifts wrap). */
export function shiftLengthMinutes(start: string, end: string): number {
  const length = timeToMinutes(end) - timeToMinutes(start);
  return length <= 0 ? length + 24 * 60 : length;
}
