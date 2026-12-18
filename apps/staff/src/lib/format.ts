/**
 * Formatting helpers for Indian rupee amounts, percentages and dates.
 */

/**
 * Formats rupees compactly, as on the dashboard cards: ₹48.6k, ₹1.2L, ₹950.
 *
 * @param rupees - The amount in rupees.
 * @returns The formatted amount.
 */
export function formatRupeesCompact(rupees: number): string {
    const sign = rupees < 0 ? "-" : "";
    const value = Math.abs(rupees);

    if (value >= 10_000_000) return `${sign}₹${trim(value / 10_000_000)}Cr`;
    if (value >= 100_000) return `${sign}₹${trim(value / 100_000)}L`;
    if (value >= 1_000) return `${sign}₹${trim(value / 1_000)}k`;

    return `${sign}₹${Math.round(value).toLocaleString("en-IN")}`;
}

/**
 * Formats rupees in full with Indian grouping: ₹30,240.
 *
 * @param rupees - The amount in rupees.
 * @returns The formatted amount.
 */
export function formatRupees(rupees: number): string {
    return `₹${Math.round(rupees).toLocaleString("en-IN")}`;
}

/**
 * Keeps one decimal place unless it's zero (48.6, 45).
 *
 * @param value - The number.
 * @returns The trimmed text.
 */
function trim(value: number): string {
    return value.toFixed(1).replace(/\.0$/, "");
}

/**
 * Formats a percentage with at most one decimal place.
 *
 * @param value - The percentage.
 * @returns e.g. "62%" or "4.5%".
 */
export function formatPercent(value: number): string {
    return `${trim(value)}%`;
}

/**
 * Works out the % change from a previous value.
 *
 * @param current - This period's value.
 * @param previous - The comparison value.
 * @returns The change in %, or null when there's nothing to compare with.
 */
export function percentChange(current: number, previous: number): number | null {
    return previous > 0 ? ((current - previous) / previous) * 100 : null;
}

/**
 * Formats a change as a signed badge text: "+8%", "-2 pts".
 *
 * @param value - The change.
 * @param unit - "%" for relative change, "pts" for percentage points.
 * @returns The badge text.
 */
export function formatChange(value: number, unit: "%" | "pts" = "%"): string {
    const rounded = Math.round(value);
    const sign = rounded > 0 ? "+" : "";

    return unit === "%" ? `${sign}${rounded}%` : `${sign}${rounded} pts`;
}

/**
 * Formats an hour of the day as a short label: 9a, 1p, 12p.
 *
 * @param hour - The hour (0–23).
 * @returns The label.
 */
export function formatHour(hour: number): string {
    const suffix = hour < 12 ? "a" : "p";
    const twelve = hour % 12 === 0 ? 12 : hour % 12;

    return `${twelve}${suffix}`;
}

/**
 * Formats an hour range for suggestions: "3–5 pm".
 *
 * @param from - The start hour.
 * @param to - The end hour (exclusive).
 * @returns The range text.
 */
export function formatHourRange(from: number, to: number): string {
    const label = (hour: number) => `${hour % 12 === 0 ? 12 : hour % 12}`;
    const suffix = (hour: number) => (hour < 12 || hour === 24 ? "am" : "pm");

    return suffix(from) === suffix(to) ? `${label(from)}–${label(to)} ${suffix(to)}` : `${label(from)} ${suffix(from)}–${label(to)} ${suffix(to)}`;
}

/**
 * Formats rupees with paise, as on bills: ₹1,240.50 (whole amounts drop the paise).
 *
 * @param rupees - The amount in rupees.
 * @returns The formatted amount.
 */
export function formatAmount(rupees: number): string {
    const whole = Number.isInteger(Math.round(rupees * 100) / 100);

    return `₹${rupees.toLocaleString("en-IN", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })}`;
}

/**
 * Minutes since a time, as "4 min" or "1 h 12 min".
 *
 * @param since - The start time (ISO string).
 * @param now - The current time in ms.
 * @returns The elapsed time.
 */
export function formatElapsed(since: string, now: number = Date.now()): string {
    const minutes = Math.max(0, Math.floor((now - new Date(since).getTime()) / 60_000));

    return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/**
 * Clock time of day, e.g. "12:41".
 *
 * @param iso - The time (ISO string).
 * @returns The time in 24-hour format.
 */
export function formatClock(iso: string): string {
    return new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false });
}
