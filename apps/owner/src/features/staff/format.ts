import type { IconName } from "@morfikos/design-system";
import type { ShiftPreset, StaffFeature, StaffPermission, StaffPerson, StatusNow } from "./api";

/** Permissions on the Roles & limits table, in groups (from the design). */
export const PERMISSION_GROUPS: { title: string; items: { code: StaffPermission; label: string; hint: string; risky?: boolean }[] }[] = [
    {
        title: "Orders",
        items: [
            { code: "staff.orders.take", label: "Take orders", hint: "POS and waiter app" },
            { code: "staff.orders.void_after_kot", label: "Void items after KOT", hint: "Removes sent items from the bill", risky: true },
            { code: "staff.tables.move_merge", label: "Move or merge tables", hint: "Live floor and POS" },
        ],
    },
    {
        title: "Money",
        items: [
            { code: "staff.money.discount", label: "Give discounts", hint: "Up to the role's limit" },
            { code: "staff.money.refund", label: "Issue refunds", hint: "Up to the role's limit", risky: true },
            { code: "staff.cash.drawer_open", label: "Open cash drawer without a sale", hint: "Every opening is logged", risky: true },
            { code: "staff.shift.close", label: "Close the shift or day", hint: "Cash count and handover" },
        ],
    },
    {
        title: "Menu",
        items: [
            { code: "staff.menu.edit", label: "Edit menu and prices", hint: "Changes show everywhere", risky: true },
            { code: "staff.menu.sold_out", label: "Mark items sold out", hint: "POS, QR and delivery apps" },
        ],
    },
    {
        title: "Reports",
        items: [
            { code: "staff.reports.view", label: "See sales reports", hint: "Daily and weekly numbers" },
            { code: "staff.data.export", label: "Export data", hint: "Excel and PDF downloads" },
        ],
    },
];

export const PERMISSION_LABEL = Object.fromEntries(PERMISSION_GROUPS.flatMap((group) => group.items.map((item) => [item.code, item.label]))) as Record<StaffPermission, string>;

/** Feature permissions on the Add staff form (from the design). */
export const FEATURES: { code: StaffFeature; label: string; icon: IconName; managerRight?: boolean }[] = [
    { code: "pos_billing", label: "POS counter & billing", icon: "receipt" },
    { code: "live_orders", label: "Live orders management", icon: "inbox" },
    { code: "void_fired", label: "Void fired orders / items", icon: "refresh", managerRight: true },
    { code: "kds", label: "Kitchen KDS display", icon: "layout" },
    { code: "kitchen_tasks", label: "Kitchen tasks & HACCP SOPs", icon: "file-text" },
    { code: "guest_calls", label: "Answer guest calls", icon: "bell" },
    { code: "tables_qr", label: "Tables & QR management", icon: "link" },
    { code: "menu_edit", label: "Edit menu & dish availability", icon: "edit" },
    { code: "stock", label: "Manage stock & inventory", icon: "package" },
    { code: "reports", label: "Daily sales & payment reports", icon: "pie-chart" },
    { code: "staff_manage", label: "Manage staff & attendance", icon: "users", managerRight: true },
    { code: "payroll", label: "Process payroll & view salaries", icon: "percent", managerRight: true },
];

/** Shift presets (start, end). */
export const SHIFT_PRESETS: { value: ShiftPreset; label: string; start: string | null; end: string | null }[] = [
    { value: "morning", label: "Morning", start: "09:00", end: "21:00" },
    { value: "evening", label: "Evening", start: "12:00", end: "00:00" },
    { value: "night", label: "Night", start: "20:00", end: "08:00" },
    { value: "full_day", label: "Full day", start: "10:00", end: "22:00" },
    { value: "custom", label: "Custom", start: null, end: null },
];

export const DAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** "09:30" → "9:30 am"; "21:00" → "9 pm". */
export function timeLabel(value: string | null | undefined): string {
    if (!value) return "—";
    const [hours, minutes] = value.split(":").map(Number);
    const suffix = hours >= 12 ? "pm" : "am";
    const hour = hours % 12 === 0 ? 12 : hours % 12;
    return minutes ? `${hour}:${String(minutes).padStart(2, "0")} ${suffix}` : `${hour} ${suffix}`;
}

/** Every half hour of the day as options for shift start / end. */
export const TIME_OPTIONS = Array.from({ length: 48 }, (_, index) => {
    const value = `${String(Math.floor(index / 2)).padStart(2, "0")}:${index % 2 ? "30" : "00"}`;
    return { value, label: timeLabel(value) };
});

/** Hours between start and end (overnight wraps). */
export function shiftHours(start: string | null, end: string | null): number | null {
    if (!start || !end) return null;
    const toMinutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
    let length = toMinutes(end) - toMinutes(start);
    if (length <= 0) length += 24 * 60;
    return Math.round((length / 60) * 10) / 10;
}

/** "10 am – 10 pm" or "—". */
export function shiftLabel(shift: StaffPerson["shift"]): string {
    return shift.start && shift.end ? `${timeLabel(shift.start)} – ${timeLabel(shift.end)}` : "—";
}

/** A clock time like "9:52 am". */
export function clock(iso: string | Date): string {
    return new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true }).toLowerCase();
}

/** "Today 9:52 am", "Yesterday 11:03 pm", "Sun 11:20 pm", "12 Nov 4:10 pm", or "Never". */
export function whenLabel(iso: string | null): string {
    if (!iso) return "Never";
    const date = new Date(iso);
    const now = new Date();
    const startOf = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
    const days = Math.round((startOf(now) - startOf(date)) / 86_400_000);
    const time = clock(date);
    if (days === 0) return `Today ${time}`;
    if (days === 1) return `Yesterday ${time}`;
    if (days > 1 && days < 7) return `${date.toLocaleDateString("en-IN", { weekday: "short" })} ${time}`;
    return `${date.toLocaleDateString("en-IN", { day: "numeric", month: "short" })} ${time}`;
}

/** ₹ 28,420 */
export function rupees(value: number): string {
    return `₹ ${value.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
}

/** Initials for an avatar. */
export function initials(name: string): string {
    return name
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase())
        .join("");
}

/** Status pill and the line under it, for the People table. */
export function statusText(status: StatusNow): { label: string; tone: "success" | "warning" | "danger" | "neutral" | "primary"; detail: string } {
    switch (status.code) {
        case "on_shift":
            return { label: "On shift", tone: "success", detail: `Since ${clock(status.since)}` };
        case "on_break":
            return { label: "On break", tone: "warning", detail: `${status.breakMinutes} min · clocked in ${clock(status.clockedInAt)}` };
        case "late":
            return { label: "Late", tone: "danger", detail: `Not clocked in · due ${timeLabel(status.due)}` };
        case "absent":
            return { label: "Absent", tone: "danger", detail: `Didn't clock in · ${timeLabel(status.due)} – ${timeLabel(status.end)}` };
        case "not_started":
            return { label: "Starts later", tone: "neutral", detail: `Due ${timeLabel(status.due)}` };
        case "clocked_out":
            return { label: "Clocked out", tone: "neutral", detail: `${clock(status.clockedInAt)} – ${clock(status.clockedOutAt)}` };
        case "off_today":
            return { label: "Off today", tone: "neutral", detail: status.nextDay ? `Next: ${DAY_SHORT[status.nextDay - 1]}` : "No work days set" };
        case "invite_sent":
            return { label: status.expired ? "Invite expired" : "Invite sent", tone: status.expired ? "warning" : "primary", detail: status.expired ? "Send a new invite" : "Waiting to set PIN" };
        case "deactivated":
            return { label: "Deactivated", tone: "neutral", detail: "Can't sign in" };
        case "no_shift":
        default:
            return { label: "Not clocked in", tone: "neutral", detail: "No shift set" };
    }
}

/** Status filter options (People table). */
export const STATUS_FILTERS: { value: string; label: string; match: (person: StaffPerson) => boolean }[] = [
    { value: "on_shift", label: "On shift", match: (person) => person.statusNow.code === "on_shift" },
    { value: "on_break", label: "On break", match: (person) => person.statusNow.code === "on_break" },
    { value: "late", label: "Late or absent", match: (person) => person.statusNow.code === "late" || person.statusNow.code === "absent" },
    { value: "invite", label: "Invite pending", match: (person) => person.invitePending && person.status === "active" },
    { value: "off", label: "Off or not in", match: (person) => ["off_today", "not_started", "clocked_out", "no_shift"].includes(person.statusNow.code) },
    { value: "deactivated", label: "Deactivated", match: (person) => person.status !== "active" },
];

/** Activity kind → badge label and tone. */
export const ACTIVITY_KIND: Record<string, { label: string; tone: "warning" | "primary" | "neutral" | "danger" | "success" }> = {
    limit: { label: "Limit", tone: "warning" },
    staff: { label: "Staff", tone: "primary" },
    permission: { label: "Permission", tone: "neutral" },
    security: { label: "Security", tone: "neutral" },
    role: { label: "Role", tone: "primary" },
    cash: { label: "Cash", tone: "warning" },
};
