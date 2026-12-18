import { prisma, type Prisma } from "@morfikos/database";
import type { UserRole } from "@morfikos/auth";
import { getBusinessDate } from "../../utils/branch-time.js";
import { startOfLocalDay } from "../staff/time.js";

/** The manager (or owner) running Shift control. */
export interface ShiftControlActor {
  userId: string;
  role: UserRole;
  organizationId: string;
  branchIds: string[];
}

/** Expected, client-facing errors. */
export class ShiftControlError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "ShiftControlError";
  }
}

/** Login roles that run a shift. */
const SHIFT_ROLES = new Set(["owner", "manager", "admin"]);

/** Throws unless the actor manages shifts. */
export function assertShiftManager(actor: ShiftControlActor) {
  if (!SHIFT_ROLES.has(actor.role)) {
    throw new ShiftControlError("FORBIDDEN", "Only managers and owners can run Shift control", 403);
  }
}

/** Settings JSON as an object. */
export function settingsOf(value: Prisma.JsonValue | null | undefined): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/**
 * The outlet with today's business date and the start of the local day.
 *
 * @throws ShiftControlError When the outlet isn't found or not allowed.
 */
export async function loadBranch(actor: ShiftControlActor, branchId: string) {
  if (!actor.branchIds.includes(branchId)) {
    throw new ShiftControlError("BRANCH_ACCESS_DENIED", "You can't open this outlet", 403);
  }

  const branch = await prisma.branch.findFirst({
    where: { id: branchId, organizationId: actor.organizationId, status: "active" },
    select: { id: true, name: true, timezone: true, businessDayCutoff: true, settings: true },
  });
  if (!branch) throw new ShiftControlError("BRANCH_NOT_FOUND", "Outlet not found", 404);

  const now = new Date();
  const settings = settingsOf(branch.settings);
  const hours = settingsOf(settings.businessHours as Prisma.JsonValue);

  return {
    ...branch,
    settings,
    now,
    businessDate: getBusinessDate(branch.timezone, branch.businessDayCutoff, now),
    dayStart: startOfLocalDay(branch.timezone, now),
    opensAt: typeof hours.open === "string" ? hours.open : "10:00",
    closesAt: typeof hours.close === "string" ? hours.close : "23:00",
  };
}

/** Local "HH:mm" today → a Date. */
export function todayAt(dayStart: Date, hhmm: string): Date {
  const [hours = 0, minutes = 0] = hhmm.split(":").map(Number);
  return new Date(dayStart.getTime() + (hours * 60 + minutes) * 60_000);
}

/** "₹ 1,250" from paise. */
export function rupees(paise: number): string {
  return `₹ ${Math.round(paise / 100).toLocaleString("en-IN")}`;
}

/** First name. */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}
