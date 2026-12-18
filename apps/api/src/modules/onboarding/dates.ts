/** Trials and reminders run on Indian time. */
const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Length of the free trial, counting the first day. */
export const TRIAL_DAYS = 14;
/** Days the POS and kitchen keep working after the trial ends. */
export const GRACE_DAYS = 3;

/**
 * The last moment (23:59:59.999 IST) of a day, some days after a date.
 *
 * @param date - The starting moment.
 * @param addDays - Days to add (0 = the same IST day).
 * @returns That end of day, as a UTC Date.
 */
export function endOfIstDay(date: Date, addDays = 0): Date {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  const end = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + addDays, 23, 59, 59, 999);
  return new Date(end - IST_OFFSET_MS);
}

/**
 * Whole IST calendar days from one moment's day to another's.
 *
 * @param from - The earlier moment.
 * @param to - The later moment.
 * @returns Days between their IST dates (0 = same day).
 */
export function istDaysBetween(from: Date, to: Date): number {
  const day = (value: Date) => Math.floor((value.getTime() + IST_OFFSET_MS) / DAY_MS);
  return day(to) - day(from);
}

/**
 * The end of a free trial that starts now.
 *
 * @param start - When the trial starts.
 * @returns 23:59 IST on day 14.
 */
export function trialEndFor(start: Date): Date {
  return endOfIstDay(start, TRIAL_DAYS - 1);
}
