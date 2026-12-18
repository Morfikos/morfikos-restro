import ExcelJS from "exceljs";
import { createPrismaClient } from "@morfikos/database";
import type { UserRole } from "@morfikos/auth";

import { getBusinessDate } from "../../utils/branch-time.js";
import { addDays, localClock, mondayOf } from "./time.js";

const prisma = createPrismaClient();

/** The signed-in person clocking in or out. */
export interface AttendanceActor {
  userId: string;
  role: UserRole;
  organizationId: string;
  branchIds: string[];
}

/** Errors from clocking in and out. */
export class AttendanceError extends Error {
  constructor(
    public readonly code: "BRANCH_ACCESS_DENIED" | "ALREADY_CLOCKED_IN" | "NOT_CLOCKED_IN" | "ON_BREAK" | "NOT_ON_BREAK",
    message: string,
  ) {
    super(message);
    this.name = "AttendanceError";
  }
}

/** One break during a clock-in. */
interface BreakEntry {
  start: string;
  end: string | null;
}

const attendanceSelect = {
  id: true,
  branchId: true,
  businessDate: true,
  clockInAt: true,
  clockOutAt: true,
  breakMinutes: true,
  breakStartedAt: true,
  breaks: true,
  branch: { select: { name: true } },
} as const;

type AttendanceRow = {
  id: string;
  branchId: string;
  businessDate: string;
  clockInAt: Date;
  clockOutAt: Date | null;
  breakMinutes: number;
  breakStartedAt: Date | null;
  breaks: unknown;
  branch: { name: string };
};

/**
 * Minutes worked in a clock-in: from clock-in to clock-out (or now),
 * minus breaks (including a break still running).
 *
 * @param row - The attendance row.
 * @param now - The current time.
 */
export function workedMinutes(row: Pick<AttendanceRow, "clockInAt" | "clockOutAt" | "breakMinutes" | "breakStartedAt">, now: Date = new Date()): number {
  const end = row.clockOutAt ?? now;
  const runningBreak = row.breakStartedAt && !row.clockOutAt ? (now.getTime() - row.breakStartedAt.getTime()) / 60000 : 0;
  return Math.max(0, (end.getTime() - row.clockInAt.getTime()) / 60000 - row.breakMinutes - runningBreak);
}

/** Serializes a clock-in for the apps. */
export function serializeAttendance(row: AttendanceRow, now: Date = new Date()) {
  return {
    id: row.id,
    branchId: row.branchId,
    branchName: row.branch.name,
    businessDate: row.businessDate,
    clockInAt: row.clockInAt,
    clockOutAt: row.clockOutAt,
    onBreak: row.breakStartedAt !== null && row.clockOutAt === null,
    breakStartedAt: row.breakStartedAt,
    breakMinutes: Math.round(row.breakMinutes + (row.breakStartedAt && !row.clockOutAt ? (now.getTime() - row.breakStartedAt.getTime()) / 60000 : 0)),
    breaks: (Array.isArray(row.breaks) ? (row.breaks as BreakEntry[]) : []).map((entry) => ({ start: entry.start, end: entry.end })),
    workedMinutes: Math.round(workedMinutes(row, now)),
  };
}

/**
 * The person's open clock-in (if any) and today's finished ones.
 *
 * @param actor - The signed-in person.
 */
export async function getMyAttendance(actor: AttendanceActor) {
  const since = new Date(Date.now() - 36 * 60 * 60 * 1000);
  const rows = await prisma.staffAttendance.findMany({
    where: { userId: actor.userId, organizationId: actor.organizationId, OR: [{ clockOutAt: null }, { clockInAt: { gte: since } }] },
    orderBy: { clockInAt: "desc" },
    take: 10,
    select: attendanceSelect,
  });
  const open = rows.find((row) => row.clockOutAt === null) ?? null;
  return { open: open ? serializeAttendance(open) : null, recent: rows.map((row) => serializeAttendance(row)) };
}

/**
 * Clocks the person in at a branch.
 *
 * @param actor - The signed-in person.
 * @param branchId - Where they are working.
 */
export async function clockIn(actor: AttendanceActor, branchId: string) {
  if (!actor.branchIds.includes(branchId)) throw new AttendanceError("BRANCH_ACCESS_DENIED", "You don't work at this outlet");

  const open = await prisma.staffAttendance.findFirst({ where: { userId: actor.userId, clockOutAt: null }, select: { id: true } });
  if (open) throw new AttendanceError("ALREADY_CLOCKED_IN", "You're already clocked in");

  const branch = await prisma.branch.findFirstOrThrow({ where: { id: branchId }, select: { timezone: true, businessDayCutoff: true } });
  await prisma.staffAttendance.create({
    data: {
      organizationId: actor.organizationId,
      branchId,
      userId: actor.userId,
      businessDate: getBusinessDate(branch.timezone, branch.businessDayCutoff),
    },
  });
  return getMyAttendance(actor);
}

/**
 * Clocks in quietly after a PIN sign-in (no error if already clocked in).
 *
 * @param actor - The person who just signed in.
 */
export async function clockInOnSignIn(actor: AttendanceActor): Promise<void> {
  const branchId = actor.branchIds[0];
  if (!branchId) return;
  try {
    await clockIn(actor, branchId);
  } catch {
    // Already clocked in, or no outlet.
  }
}

/** Loads the person's open clock-in or throws. */
async function requireOpen(actor: AttendanceActor) {
  const open = await prisma.staffAttendance.findFirst({ where: { userId: actor.userId, organizationId: actor.organizationId, clockOutAt: null }, orderBy: { clockInAt: "desc" }, select: attendanceSelect });
  if (!open) throw new AttendanceError("NOT_CLOCKED_IN", "You're not clocked in");
  return open;
}

/** Starts a break. */
export async function startBreak(actor: AttendanceActor) {
  const open = await requireOpen(actor);
  if (open.breakStartedAt) throw new AttendanceError("ON_BREAK", "You're already on a break");
  const now = new Date();
  const breaks = [...((open.breaks as BreakEntry[] | null) ?? []), { start: now.toISOString(), end: null }];
  await prisma.staffAttendance.update({ where: { id: open.id }, data: { breakStartedAt: now, breaks: breaks as never } });
  return getMyAttendance(actor);
}

/** Ends the running break. */
export async function endBreak(actor: AttendanceActor) {
  const open = await requireOpen(actor);
  if (!open.breakStartedAt) throw new AttendanceError("NOT_ON_BREAK", "You're not on a break");
  await finishBreak(open.id, open);
  return getMyAttendance(actor);
}

/** Closes a running break on a row and adds its minutes. */
async function finishBreak(id: string, row: Pick<AttendanceRow, "breakStartedAt" | "breakMinutes" | "breaks">, at: Date = new Date()) {
  if (!row.breakStartedAt) return;
  const minutes = Math.max(0, Math.round((at.getTime() - row.breakStartedAt.getTime()) / 60000));
  const breaks = ((row.breaks as BreakEntry[] | null) ?? []).map((entry) => (entry.end === null ? { ...entry, end: at.toISOString() } : entry));
  await prisma.staffAttendance.update({ where: { id }, data: { breakStartedAt: null, breakMinutes: row.breakMinutes + minutes, breaks: breaks as never } });
}

/** Clocks the person out (ending any break). */
export async function clockOut(actor: AttendanceActor) {
  const open = await requireOpen(actor);
  const now = new Date();
  if (open.breakStartedAt) await finishBreak(open.id, open, now);
  await prisma.staffAttendance.update({ where: { id: open.id }, data: { clockOutAt: now } });
  return getMyAttendance(actor);
}

/**
 * Clocks out everyone still clocked in for a user (used when deactivating).
 *
 * @param userId - The person.
 */
export async function closeOpenAttendance(userId: string): Promise<void> {
  const open = await prisma.staffAttendance.findMany({ where: { userId, clockOutAt: null }, select: { id: true, breakStartedAt: true, breakMinutes: true, breaks: true } });
  for (const row of open) {
    await finishBreak(row.id, row);
    await prisma.staffAttendance.update({ where: { id: row.id }, data: { clockOutAt: new Date() } });
  }
}

/** Overtime counts above this many hours a week (Indian 48-hour week). */
export const WEEKLY_HOURS_BEFORE_OVERTIME = 48;

/** A person on the hours grid. */
export interface HoursPerson {
  userId: string;
  name: string;
  roleName: string;
  phone: string | null;
  expectedHours: number | null;
  salary: { type: string | null; amount: number | null; overtimeRule: string | null; payMethod: string | null } | null;
}

/**
 * Hours worked per day for a week (Mon–Sun), from clock-in and clock-out.
 *
 * @param organizationId - The organization.
 * @param people - Who to include.
 * @param weekStart - Monday (YYYY-MM-DD); this week when missing.
 * @param timezone - Timezone for "this week".
 * @param branchId - Only clock-ins at this outlet, when given.
 */
export async function getHoursGrid(organizationId: string, people: HoursPerson[], weekStart: string | undefined, timezone: string, branchId?: string) {
  const monday = weekStart ? mondayOf(weekStart) : mondayOf(localClock(timezone).date);
  const days = Array.from({ length: 7 }, (_, index) => addDays(monday, index));
  const rows = await prisma.staffAttendance.findMany({
    where: { organizationId, userId: { in: people.map((person) => person.userId) }, businessDate: { gte: days[0], lte: days[6] }, ...(branchId && { branchId }) },
    select: { userId: true, businessDate: true, clockInAt: true, clockOutAt: true, breakMinutes: true, breakStartedAt: true },
  });

  const now = new Date();
  const staff = people.map((person) => {
    const perDay = days.map((day) => {
      const minutes = rows.filter((row) => row.userId === person.userId && row.businessDate === day).reduce((sum, row) => sum + workedMinutes(row, now), 0);
      return minutes > 0 ? Math.round((minutes / 60) * 10) / 10 : null;
    });
    const total = Math.round(perDay.reduce<number>((sum, hours) => sum + (hours ?? 0), 0) * 10) / 10;
    const overtime = Math.max(0, Math.round((total - WEEKLY_HOURS_BEFORE_OVERTIME) * 10) / 10);
    return { ...person, days: perDay, total, overtime };
  });

  return { weekStart: monday, weekEnd: days[6], days, staff };
}

const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/**
 * Builds the payroll hours workbook (Excel) for a week.
 *
 * @param grid - The hours grid.
 * @param restaurantName - Shown in the title row.
 * @param includeSalary - Add salary columns (owners and payroll right only).
 */
export async function buildHoursWorkbook(grid: Awaited<ReturnType<typeof getHoursGrid>>, restaurantName: string, includeSalary: boolean): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Morfikos";
  const sheet = workbook.addWorksheet("Hours");

  sheet.addRow([`${restaurantName} · Hours ${grid.weekStart} to ${grid.weekEnd}`]).font = { bold: true, size: 13 };
  sheet.addRow([`From clock-in and clock-out. Overtime is hours above ${WEEKLY_HOURS_BEFORE_OVERTIME} in the week.`]);
  sheet.addRow([]);

  const headers = ["Staff", "Role", "Phone", ...grid.days.map((day, index) => `${DAY_NAMES[index]} ${day.slice(8)}`), "Total hours", "Overtime hours"];
  if (includeSalary) headers.push("Pay schedule", "Salary (₹)", "Overtime pay", "Paid by");
  const header = sheet.addRow(headers);
  header.font = { bold: true };

  for (const person of grid.staff) {
    const values: (string | number | null)[] = [person.name, person.roleName, person.phone ?? "", ...person.days.map((hours) => hours ?? ""), person.total, person.overtime || ""];
    if (includeSalary) values.push(person.salary?.type ?? "", person.salary?.amount ?? "", person.salary?.overtimeRule ?? "", person.salary?.payMethod ?? "");
    sheet.addRow(values);
  }

  sheet.columns.forEach((column, index) => {
    column.width = index === 0 ? 24 : index === 2 ? 16 : 12;
  });

  return Buffer.from(await workbook.xlsx.writeBuffer());
}
