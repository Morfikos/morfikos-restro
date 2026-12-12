import type { LiveStatus, LiveTable } from "./api";

/**
 * Minutes as "42 min" or "1 h 25".
 *
 * @param minutes - Whole minutes.
 * @returns The text.
 */
export function duration(minutes: number): string {
    if (minutes < 60) return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest ? `${hours} h ${rest}` : `${hours} h`;
}

/**
 * A time as "7:30 pm".
 *
 * @param iso - The instant.
 * @returns The local time.
 */
export function clockTime(iso: string): string {
    return new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true }).toLowerCase();
}

/**
 * Rupees as "₹ 2,140".
 *
 * @param value - Amount.
 * @returns The text.
 */
export function rupees(value: number): string {
    return `₹ ${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

/**
 * "Today", "Yesterday", "3 days ago" or "Never".
 *
 * @param iso - The instant, or null.
 * @returns The text.
 */
export function daysAgo(iso: string | null): string {
    if (!iso) return "Never";
    const start = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
    const days = Math.round((start(new Date()) - start(new Date(iso))) / 86_400_000);
    if (days <= 0) return "Today";
    if (days === 1) return "Yesterday";
    return `${days} days ago`;
}

/** Legend names, as in the design. */
export const STATUS_LABEL: Record<LiveStatus, string> = {
    free: "Free",
    eating: "Eating",
    bill_asked: "Bill asked",
    reserved: "Reserved",
    out_of_service: "Out of service",
};

/** Card badge names, as in the design's Cards view. */
export const CARD_STATUS_LABEL: Record<LiveStatus, string> = {
    free: "Available",
    eating: "Running",
    bill_asked: "Bill ready",
    reserved: "Reserved",
    out_of_service: "Disabled",
};

export const STATUS_TONE: Record<LiveStatus, "success" | "primary" | "warning" | "neutral"> = {
    free: "success",
    eating: "primary",
    bill_asked: "warning",
    reserved: "neutral",
    out_of_service: "neutral",
};

/**
 * The short line under a table's name on the map: "5/6 · 1 h 25",
 * "Clean", "7:30 pm" or "4 seats".
 *
 * @param table - The table.
 * @returns The text.
 */
export function mapSubtitle(table: LiveTable): string {
    if (table.order) {
        const guests = table.order.guestCount ? `${table.order.guestCount}/${table.seats} · ` : "";
        return `${guests}${duration(table.order.seatedMinutes)}`;
    }
    if (table.status === "reserved" && table.reservation) return clockTime(table.reservation.reservedFor);
    if (table.needsCleaning && table.status === "free") return "Clean";
    return `${table.seats} seats`;
}

/**
 * The note under a table card / list row: "Long stay · 1 h 25",
 * "Bill waiting 14 min", "Booked next 8:30 pm", "Needs cleaning"…
 *
 * @param table - The table.
 * @param longStayMinutes - Threshold for "Long stay".
 * @returns The note and its tone, or null.
 */
export function tableNote(table: LiveTable, longStayMinutes: number): { text: string; tone: "danger" | "warning" | "neutral" } | null {
    if (table.status === "bill_asked" && table.order?.billWaitingMinutes) return { text: `Bill waiting ${duration(table.order.billWaitingMinutes)}`, tone: "warning" };
    if (table.status === "eating" && table.order && table.order.seatedMinutes >= longStayMinutes) return { text: `Long stay · ${duration(table.order.seatedMinutes)}`, tone: "danger" };
    if (table.order && table.nextReservation) return { text: `Booked next ${clockTime(table.nextReservation.reservedFor)}`, tone: "warning" };
    if (table.status === "reserved" && table.reservation) return { text: `Reserved ${clockTime(table.reservation.reservedFor)} · ${table.reservation.guestName}`, tone: "neutral" };
    if (table.needsCleaning && table.status === "free") return { text: "Needs cleaning", tone: "warning" };
    if (table.status === "free" && table.nextReservation) return { text: `Booked ${clockTime(table.nextReservation.reservedFor)}`, tone: "neutral" };
    if (table.status === "out_of_service") return { text: "Out of service", tone: "neutral" };
    return null;
}
