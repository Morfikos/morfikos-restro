import { prisma, type Prisma } from "@morfikos/database";
import type { UserRole } from "@morfikos/auth";
import { getBusinessDate } from "../../utils/branch-time.js";
import { localClock } from "../staff/time.js";

/** The owner or manager looking at the numbers. */
export interface AnalyticsActor {
  userId: string;
  role: UserRole;
  organizationId: string;
  branchIds: string[];
}

/** Expected, client-facing errors. */
export class AnalyticsError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "AnalyticsError";
  }
}

const MANAGER_ROLES = new Set(["owner", "manager", "admin"]);
export const DAY_MS = 86_400_000;

/** Throws unless the actor runs outlets (owner / manager). */
export function assertManager(actor: AnalyticsActor) {
  if (!MANAGER_ROLES.has(actor.role)) throw new AnalyticsError("FORBIDDEN", "Only owners and managers can see sales", 403);
}

/** Settings JSON as an object. */
export function settingsOf(value: Prisma.JsonValue | null | undefined): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** The outlets you can open, in name order. */
export async function myBranches(actor: AnalyticsActor) {
  return prisma.branch.findMany({
    where: { organizationId: actor.organizationId, status: "active", id: { in: actor.branchIds } },
    orderBy: { name: "asc" },
    select: { id: true, name: true, timezone: true, businessDayCutoff: true, settings: true },
  });
}

/**
 * One outlet, or every outlet ("all").
 *
 * @throws AnalyticsError When the outlet isn't yours.
 */
export async function branchScope(actor: AnalyticsActor, branch: string) {
  assertManager(actor);
  const all = await myBranches(actor);
  if (!all.length) throw new AnalyticsError("BRANCH_NOT_FOUND", "No outlet found", 404);
  const picked = branch === "all" ? all : all.filter((entry) => entry.id === branch);
  if (!picked.length) throw new AnalyticsError("BRANCH_ACCESS_DENIED", "You can't open this outlet", 403);
  const first = picked[0]!;
  return { all, picked, ids: picked.map((entry) => entry.id), timezone: first.timezone, today: getBusinessDate(first.timezone, first.businessDayCutoff), settings: settingsOf(first.settings) };
}

// ─── Dates ─────────────────────────────────────────────────────────────

export function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
}

/** Every date from a to b. */
export function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) out.push(date);
  return out;
}

/** 0 = Mon … 6 = Sun. */
export function weekdayOf(date: string): number {
  return (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** "26 Oct". */
export function shortDate(date: string): string {
  const [, month, day] = date.split("-").map(Number);
  return `${day} ${MON[(month ?? 1) - 1]}`;
}

/** "Mon 26". */
export function dowDate(date: string): string {
  return `${DOW[weekdayOf(date)]} ${Number(date.slice(8))}`;
}

/** Local hour of an instant in a timezone. */
export function localHour(timezone: string, at: Date): number {
  return Math.floor(localClock(timezone, at).minutes / 60);
}

// ─── Settings ──────────────────────────────────────────────────────────

export const DEFAULT_COMMISSION = { swiggy: 22, zomato: 24, own: 0 };

/** Commission % per delivery app and the accountant's email (outlet settings). */
export function salesSettings(settings: Record<string, unknown>) {
  const saved = settingsOf(settings.sales as Prisma.JsonValue);
  const commission = { ...DEFAULT_COMMISSION, ...settingsOf(saved.commission as Prisma.JsonValue) } as typeof DEFAULT_COMMISSION;
  return { commission, accountantEmail: typeof saved.accountantEmail === "string" ? saved.accountantEmail : null };
}

/** Which Sales channel an order belongs to. */
export function channelOf(order: { orderType: string; source: string; deliveryApp: string | null } | undefined): string {
  if (!order) return "Dine-in";
  if (order.orderType === "DELIVERY") return order.deliveryApp === "swiggy" ? "Swiggy" : order.deliveryApp === "zomato" ? "Zomato" : "Own delivery";
  if (order.orderType === "TAKEAWAY" || order.source === "QR") return "Pickup & QR";
  return "Dine-in";
}

/** Commission rate (0–1) for a channel. */
export function commissionRate(channel: string, commission: typeof DEFAULT_COMMISSION): number {
  if (channel === "Swiggy") return commission.swiggy / 100;
  if (channel === "Zomato") return commission.zomato / 100;
  if (channel === "Own delivery") return commission.own / 100;
  return 0;
}

export const isAppChannel = (channel: string) => channel === "Swiggy" || channel === "Zomato";
