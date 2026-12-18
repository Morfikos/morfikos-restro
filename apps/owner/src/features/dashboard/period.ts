/**
 * Dashboard periods (Today / This week / This month / Custom) and the
 * earlier period each one is compared with.
 */

export type PeriodKey = "today" | "week" | "month" | "custom";

/** A business-date range, YYYY-MM-DD, inclusive. */
export interface DateRange {
    from: string;
    to: string;
}

export interface PeriodRanges {
    current: DateRange;
    compare: DateRange;
    /** Shown next to the comparison, e.g. "vs last Monday". */
    compareLabel: string;
}

const DAY_MS = 86_400_000;

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/**
 * Parses YYYY-MM-DD as a UTC date (no timezone surprises).
 *
 * @param date - The date.
 * @returns The Date at 00:00 UTC.
 */
function parse(date: string): Date {
    return new Date(`${date}T00:00:00Z`);
}

/**
 * Formats a Date (UTC) as YYYY-MM-DD.
 *
 * @param date - The date.
 * @returns The text.
 */
function format(date: Date): string {
    return date.toISOString().slice(0, 10);
}

/**
 * Moves a date by a number of days.
 *
 * @param date - YYYY-MM-DD.
 * @param days - Days to add (negative to go back).
 * @returns The new date.
 */
export function addDays(date: string, days: number): string {
    return format(new Date(parse(date).getTime() + days * DAY_MS));
}

/**
 * Today's date in the browser's timezone, as YYYY-MM-DD.
 *
 * @returns The date.
 */
export function localToday(): string {
    const now = new Date();
    const offset = now.getTimezoneOffset() * 60_000;

    return new Date(now.getTime() - offset).toISOString().slice(0, 10);
}

/**
 * Works out the date ranges for a period and its comparison:
 * today vs the same weekday last week, this week (Mon→today) vs the same
 * days last week, this month (1st→today) vs the same days last month, and a
 * custom range vs the equal span just before it.
 *
 * @param period - The selected period.
 * @param today - The branch's current business day.
 * @param custom - The custom range, when period is "custom".
 * @returns The ranges and the comparison label.
 */
export function getPeriodRanges(period: PeriodKey, today: string, custom?: DateRange): PeriodRanges {
    switch (period) {
        case "week": {
            const weekday = (parse(today).getUTCDay() + 6) % 7; // Monday = 0
            const from = addDays(today, -weekday);

            return {
                current: { from, to: today },
                compare: { from: addDays(from, -7), to: addDays(today, -7) },
                compareLabel: "vs same days last week",
            };
        }

        case "month": {
            const from = `${today.slice(0, 8)}01`;
            const day = Number(today.slice(8, 10));
            const previousMonthStart = format(new Date(Date.UTC(parse(today).getUTCFullYear(), parse(today).getUTCMonth() - 1, 1)));
            const previousMonthEnd = addDays(from, -1);
            const compareTo = Number(previousMonthEnd.slice(8, 10)) < day ? previousMonthEnd : `${previousMonthStart.slice(0, 8)}${String(day).padStart(2, "0")}`;

            return {
                current: { from, to: today },
                compare: { from: previousMonthStart, to: compareTo },
                compareLabel: "vs same days last month",
            };
        }

        case "custom": {
            const range = custom ?? { from: today, to: today };
            const span = Math.round((parse(range.to).getTime() - parse(range.from).getTime()) / DAY_MS) + 1;

            return {
                current: range,
                compare: { from: addDays(range.from, -span), to: addDays(range.from, -1) },
                compareLabel: `vs previous ${span} day${span === 1 ? "" : "s"}`,
            };
        }

        default:
            return {
                current: { from: today, to: today },
                compare: { from: addDays(today, -7), to: addDays(today, -7) },
                compareLabel: `vs last ${WEEKDAYS[parse(today).getUTCDay()]}`,
            };
    }
}

/**
 * Formats a business date for the header: "Monday, 23 November".
 *
 * @param date - YYYY-MM-DD.
 * @returns The text.
 */
export function formatLongDate(date: string): string {
    return parse(date).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
}
