import { prisma, type Prisma } from "@morfikos/database";
import type { UserRole } from "@morfikos/auth";
import { addDays, localClock } from "../staff/time.js";

/** The signed-in user working the Reservations page. */
export interface ReservationActor {
  userId: string;
  role: UserRole;
  organizationId: string;
  branchIds: string[];
}

/** Expected, client-facing errors. */
export class ReservationError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "ReservationError";
  }
}

export const MANAGER_ROLES = new Set(["owner", "manager", "admin"]);
/** Bookings that hold a table. */
export const ACTIVE_STATUSES = ["pending", "booked", "arrived", "seated"];
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Settings JSON as an object. */
export function settingsOf(value: Prisma.JsonValue | null | undefined): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/**
 * The outlet, with its local date and time now.
 *
 * @throws ReservationError When the outlet isn't found or not allowed.
 */
export async function loadBranch(actor: ReservationActor, branchId: string, managerOnly = false) {
  if (!actor.branchIds.includes(branchId)) throw new ReservationError("BRANCH_ACCESS_DENIED", "You can't open this outlet", 403);
  if (managerOnly && !MANAGER_ROLES.has(actor.role)) throw new ReservationError("FORBIDDEN", "Only owners and managers can change this", 403);

  const branch = await prisma.branch.findFirst({
    where: { id: branchId, organizationId: actor.organizationId, status: "active" },
    select: { id: true, name: true, timezone: true, settings: true, phone: true, organization: { select: { name: true } } },
  });
  if (!branch) throw new ReservationError("BRANCH_NOT_FOUND", "Outlet not found", 404);

  const clock = localClock(branch.timezone);
  return { ...branch, restaurant: branch.organization.name, settings: settingsOf(branch.settings), today: clock.date, nowMinutes: clock.minutes };
}

/** Whole days from date a to date b (YYYY-MM-DD). */
export function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/**
 * A local date + minutes in a timezone → the instant.
 *
 * @param timezone - IANA timezone.
 * @param date - YYYY-MM-DD.
 * @param minutes - Minutes since local midnight.
 */
export function localToUtc(timezone: string, date: string, minutes: number): Date {
  let at = Date.parse(`${date}T00:00:00Z`) + minutes * 60_000;
  for (let pass = 0; pass < 2; pass += 1) {
    const clock = localClock(timezone, new Date(at));
    const drift = dayDiff(date, clock.date) * 1440 + clock.minutes - minutes;
    if (drift === 0) break;
    at -= drift * 60_000;
  }
  return new Date(at);
}

/** The instant → local date and minutes. */
export function utcToLocal(timezone: string, at: Date): { date: string; minutes: number } {
  const clock = localClock(timezone, at);
  return { date: clock.date, minutes: clock.minutes };
}

/** 1170 → "7:30 pm". */
export function timeLabel(minutes: number): string {
  const hours = Math.floor(minutes / 60) % 24;
  const mins = minutes % 60;
  return `${hours % 12 || 12}:${String(mins).padStart(2, "0")} ${hours < 12 ? "am" : "pm"}`;
}

/** "today" / "tomorrow" / "Sat 7 Nov". */
export function dayLabel(date: string, today: string): string {
  const diff = dayDiff(today, date);
  if (diff === 0) return "today";
  if (diff === 1) return "tomorrow";
  const value = new Date(`${date}T12:00:00Z`);
  return `${DAY_NAMES[value.getUTCDay()]} ${value.getUTCDate()} ${MONTHS[value.getUTCMonth()]}`;
}

export { addDays };

/** Indian mobile → "+91XXXXXXXXXX" (as Guests stores it); other numbers kept as digits. */
export function normalizePhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith("91")) return `+${digits}`;
  return digits.length >= 7 ? `+${digits}` : null;
}

/** A wa.me link with the message ready. No phone: WhatsApp asks who to send it to. */
export function waLink(phone: string | null | undefined, text: string): string {
  const digits = (phone ?? "").replace(/\D/g, "");
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

/** "Farah Khan" → "Farah". */
export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

// ─── Settings ──────────────────────────────────────────────────────────

export const DEFAULT_RESERVATION_SETTINGS = {
  onlineBooking: true,
  maxOnlineParty: 6,
  windowDays: 30,
  lunchSlot: "12:00-16:00",
  eveningSlot: "18:00-23:00",
  defaultDuration: 90,
  reminder: "2h",
  noShowRule: "deposit_after_2",
} as const;

export const DEFAULT_ENQUIRY_FORM = { fields: ["Name", "Phone", "Date", "Guests", "Budget", "Notes"], places: ["Café page", "Instagram link", "Google"], replyTargetMinutes: 120 };

/** Set menus for quotes (rupees per head). */
export const DEFAULT_SET_MENUS = [
  { name: "Snack box", perHead: 180 },
  { name: "Lunch set", perHead: 450 },
  { name: "Party set", perHead: 650 },
  { name: "Breakfast", perHead: 320 },
];

export function reservationSettings(settings: Record<string, unknown>) {
  return { ...DEFAULT_RESERVATION_SETTINGS, ...settingsOf(settings.reservations as Prisma.JsonValue) };
}

export function enquiryFormSettings(settings: Record<string, unknown>) {
  return { ...DEFAULT_ENQUIRY_FORM, ...settingsOf(settings.enquiryForm as Prisma.JsonValue) } as typeof DEFAULT_ENQUIRY_FORM;
}

export function setMenus(settings: Record<string, unknown>): { name: string; perHead: number }[] {
  const saved = settings.enquirySetMenus;
  return Array.isArray(saved) && saved.length ? (saved as { name: string; perHead: number }[]) : DEFAULT_SET_MENUS;
}

/** Default set menu for an event type (as in the design). */
export function defaultMenuFor(type: string): string {
  if (type === "Catering") return "Snack box";
  if (type === "Corporate") return "Lunch set";
  return "Party set";
}

/** Saves one key of the branch settings JSON. */
export async function saveBranchSetting(branchId: string, settings: Record<string, unknown>, key: string, value: unknown) {
  await prisma.branch.update({ where: { id: branchId }, data: { settings: { ...settings, [key]: value } as Prisma.InputJsonValue } });
}
