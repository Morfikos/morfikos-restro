import { createHash, randomBytes, randomUUID } from "node:crypto";

import { createPrismaClient } from "@morfikos/database";
import { hashPassword, type UserRole } from "@morfikos/auth";
import {
  STAFF_FEATURES,
  STAFF_PERMISSIONS,
  type CreateStaffInput,
  type CreateStaffRoleInput,
  type StaffFeature,
  type StaffPermission,
  type UpdateStaffInput,
  type UpdateStaffRoleLimitsInput,
} from "@morfikos/validation";

import { MANAGEABLE_ROLES } from "../users/constants.js";
import {
  accessAllows,
  BUILT_IN_ROLES,
  defaultFeaturesForRole,
  ensureStaffRoles,
  getStaffAccess,
  invalidateStaffAccess,
  logStaffActivity,
  PERMISSION_LABEL,
} from "./access.js";
import { buildHoursWorkbook, closeOpenAttendance, getHoursGrid, serializeAttendance, workedMinutes } from "./attendance.js";
import { localClock, startOfLocalDay, timeToMinutes } from "./time.js";

const prisma = createPrismaClient();

/** The owner or manager using the Staff page. */
export interface StaffActor {
  userId: string;
  role: UserRole;
  organizationId: string;
  branchIds: string[];
}

export type StaffErrorCode =
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "ROLE_NOT_FOUND"
  | "ROLE_NOT_ASSIGNABLE"
  | "BRANCH_ACCESS_DENIED"
  | "PHONE_TAKEN"
  | "CANNOT_MANAGE_SELF"
  | "ROLE_IN_USE"
  | "ROLE_NAME_TAKEN"
  | "INVITE_INVALID";

/** Errors from the staff service, mapped to HTTP statuses by the controller. */
export class StaffServiceError extends Error {
  constructor(
    public readonly code: StaffErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "StaffServiceError";
  }
}

const forbidden = (message: string) => new StaffServiceError("FORBIDDEN", message);

/** Where invite links open (the staff app). */
function staffAppUrl(path: string): string {
  const base = (process.env.STAFF_APP_URL ?? "http://localhost:5175").replace(/\/$/, "");
  return `${base}${path}`;
}

const INVITE_DAYS = 7;

/** A new invite token: the raw value for the link and its hash for the database. */
function newInviteToken() {
  const token = randomBytes(24).toString("base64url");
  return { token, hash: createHash("sha256").update(token).digest("hex"), expiresAt: new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000) };
}

/** Hash of an invite token from a link. */
export function hashInviteToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * The invite link and a WhatsApp share link for it.
 *
 * @param token - The raw invite token.
 * @param person - Name and phone.
 * @param roleName - Their role.
 * @param restaurant - Restaurant name.
 */
function inviteLinks(token: string, person: { name: string; phone: string | null }, roleName: string, restaurant: string) {
  const url = staffAppUrl(`/invite/${token}`);
  const firstName = person.name.split(" ")[0];
  const text = `Hi ${firstName}, you've been added to ${restaurant} on Morfikos as ${roleName}. Set your login PIN here (valid ${INVITE_DAYS} days): ${url}`;
  const digits = (person.phone ?? "").replace(/\D/g, "");
  return { inviteUrl: url, whatsappUrl: `https://wa.me/${digits}?text=${encodeURIComponent(text)}` };
}

// ─── Who may do what on the Staff page ──────────────────────────────────

/**
 * Throws unless the actor manages staff: owners, or managers with the
 * "Manage staff & attendance" feature.
 */
async function assertStaffManager(actor: StaffActor) {
  if (actor.role === "owner" || actor.role === "admin") return getStaffAccess(actor);
  if (actor.role !== "manager") throw forbidden("Only owners and managers can manage staff");
  const access = await getStaffAccess(actor);
  if (!access.features.has("staff_manage")) throw forbidden("You don't have the 'Manage staff & attendance' right");
  return access;
}

/** Whether the actor may see and set salaries. */
async function canSeeSalary(actor: StaffActor): Promise<boolean> {
  if (actor.role === "owner" || actor.role === "admin") return true;
  return (await getStaffAccess(actor)).features.has("payroll");
}

// ─── Loading people ─────────────────────────────────────────────────────

const memberSelect = {
  id: true,
  userId: true,
  status: true,
  phone: true,
  pinHash: true,
  invitedAt: true,
  inviteExpiresAt: true,
  inviteTokenHash: true,
  staffRoleId: true,
  features: true,
  featuresCustom: true,
  shiftPreset: true,
  shiftStart: true,
  shiftEnd: true,
  expectedHours: true,
  workDays: true,
  salaryType: true,
  salaryPaise: true,
  overtimeRule: true,
  payMethod: true,
  deactivatedAt: true,
  createdAt: true,
  user: { select: { id: true, name: true, email: true, role: true, lastLoginAt: true } },
  staffRole: { select: { id: true, name: true, key: true, baseRole: true, permissions: { select: { permissionCode: true } } } },
  branchRoles: { select: { branchId: true, branch: { select: { id: true, name: true, timezone: true, status: true } } } },
} as const;

type Member = Awaited<ReturnType<typeof loadMembers>>[number];

/**
 * Loads the organization's staff (not owners) the actor can see. Managers
 * see staff of their outlets.
 */
async function loadMembers(actor: StaffActor, where: Record<string, unknown> = {}) {
  return prisma.membership.findMany({
    where: {
      organizationId: actor.organizationId,
      user: { role: { notIn: ["owner", "admin"] } },
      ...(actor.role === "manager" && { branchRoles: { some: { OR: [{ branchId: null }, { branchId: { in: actor.branchIds } }] } } }),
      ...where,
    },
    orderBy: [{ staffRole: { sortOrder: "asc" } }, { user: { name: "asc" } }],
    select: memberSelect,
  });
}

/** Outlets a member works at (all active outlets for an organization-wide assignment). */
function memberBranches(member: Member, allBranches: { id: string; name: string; timezone: string }[]) {
  if (member.branchRoles.some((assignment) => assignment.branchId === null)) return allBranches;
  return member.branchRoles.flatMap((assignment) => (assignment.branch && assignment.branch.status === "active" ? [{ id: assignment.branch.id, name: assignment.branch.name, timezone: assignment.branch.timezone }] : []));
}

/** Features a member has (their own, or the role's defaults). */
function memberFeatures(member: Member): StaffFeature[] {
  if (member.featuresCustom) return member.features.filter((feature): feature is StaffFeature => (STAFF_FEATURES as readonly string[]).includes(feature));
  if (!member.staffRole) return [];
  return defaultFeaturesForRole({ key: member.staffRole.key, baseRole: member.staffRole.baseRole, permissions: member.staffRole.permissions.map((entry) => entry.permissionCode) });
}

/** Status right now, for the People table. */
type StatusNow =
  | { code: "deactivated" }
  | { code: "invite_sent"; expired: boolean }
  | { code: "on_shift"; since: Date }
  | { code: "on_break"; breakMinutes: number; clockedInAt: Date }
  | { code: "clocked_out"; clockedInAt: Date; clockedOutAt: Date }
  | { code: "late"; due: string }
  | { code: "not_started"; due: string }
  | { code: "absent"; due: string; end: string }
  | { code: "off_today"; nextDay: number | null }
  | { code: "no_shift" };

/**
 * Works out where someone is right now from their clock-ins and schedule.
 * Late = 10 minutes past their start without clocking in.
 */
function statusNow(member: Member, today: { open: AttendanceLite | null; closed: AttendanceLite | null }, timezone: string, now: Date): StatusNow {
  if (member.status !== "active") return { code: "deactivated" };
  if (today.open) {
    if (today.open.breakStartedAt) {
      return { code: "on_break", breakMinutes: Math.round((now.getTime() - today.open.breakStartedAt.getTime()) / 60000), clockedInAt: today.open.clockInAt };
    }
    return { code: "on_shift", since: today.open.clockInAt };
  }
  if (!member.pinHash && member.invitedAt) return { code: "invite_sent", expired: !!member.inviteExpiresAt && member.inviteExpiresAt < now };
  if (today.closed?.clockOutAt) return { code: "clocked_out", clockedInAt: today.closed.clockInAt, clockedOutAt: today.closed.clockOutAt };
  if (!member.shiftStart || !member.shiftEnd) return { code: "no_shift" };

  const clock = localClock(timezone, now);
  const workDays = member.workDays.length > 0 ? member.workDays : [1, 2, 3, 4, 5, 6, 7];
  if (!workDays.includes(clock.weekday)) {
    const nextDay = [1, 2, 3, 4, 5, 6, 7].map((offset) => ((clock.weekday - 1 + offset) % 7) + 1).find((day) => workDays.includes(day)) ?? null;
    return { code: "off_today", nextDay };
  }
  const start = timeToMinutes(member.shiftStart);
  let end = timeToMinutes(member.shiftEnd);
  if (end <= start) end += 24 * 60;
  if (clock.minutes < start) return { code: "not_started", due: member.shiftStart };
  if (clock.minutes < start + 10) return { code: "not_started", due: member.shiftStart };
  if (clock.minutes < end) return { code: "late", due: member.shiftStart };
  return { code: "absent", due: member.shiftStart, end: member.shiftEnd };
}

interface AttendanceLite {
  id: string;
  userId: string;
  branchId: string;
  businessDate: string;
  clockInAt: Date;
  clockOutAt: Date | null;
  breakMinutes: number;
  breakStartedAt: Date | null;
  breaks: unknown;
  branch: { name: string };
}

/** Recent clock-ins for people: open ones and ones from the last 36 hours. */
async function recentAttendance(userIds: string[]) {
  const since = new Date(Date.now() - 36 * 60 * 60 * 1000);
  return prisma.staffAttendance.findMany({
    where: { userId: { in: userIds }, OR: [{ clockOutAt: null }, { clockInAt: { gte: since } }] },
    orderBy: { clockInAt: "desc" },
    select: { id: true, userId: true, branchId: true, businessDate: true, clockInAt: true, clockOutAt: true, breakMinutes: true, breakStartedAt: true, breaks: true, branch: { select: { name: true } } },
  });
}

/** Today's open and last closed clock-in for a person. */
function todayAttendance(rows: AttendanceLite[], userId: string, timezone: string, now: Date) {
  const today = localClock(timezone, now).date;
  const mine = rows.filter((row) => row.userId === userId);
  return {
    open: mine.find((row) => row.clockOutAt === null) ?? null,
    closed: mine.find((row) => row.clockOutAt !== null && localClock(timezone, row.clockInAt).date === today) ?? null,
    all: mine.filter((row) => row.clockOutAt === null || localClock(timezone, row.clockInAt).date === today),
  };
}

/**
 * Today's numbers per person: sales and orders taken (waiters), money
 * collected (cashiers) and kitchen tickets bumped (kitchen).
 */
async function todayStats(organizationId: string, userIds: string[], dayStart: Date, branchId?: string) {
  const branchFilter = branchId ? { branchId } : {};
  const [orders, payments, tickets] = await Promise.all([
    prisma.order.groupBy({
      by: ["createdById"],
      where: { organizationId, createdById: { in: userIds }, createdAt: { gte: dayStart }, status: { not: "CANCELLED" }, ...branchFilter },
      _count: { _all: true },
      _sum: { totalAmount: true },
    }),
    prisma.billPayment.groupBy({
      by: ["receivedById"],
      where: { receivedById: { in: userIds }, paidAt: { gte: dayStart }, ...branchFilter },
      _count: { _all: true },
      _sum: { amountPaise: true },
    }),
    prisma.kitchenTicket.groupBy({
      by: ["bumpedById"],
      where: { bumpedById: { in: userIds }, bumpedAt: { gte: dayStart }, ...branchFilter },
      _count: { _all: true },
    }),
  ]);
  return (userId: string, roleKey: string | null) => {
    const order = orders.find((row) => row.createdById === userId);
    const payment = payments.find((row) => row.receivedById === userId);
    const ticket = tickets.find((row) => row.bumpedById === userId);
    const collected = payment ? (payment._sum.amountPaise ?? 0) / 100 : 0;
    const sales = order ? Number(order._sum.totalAmount ?? 0) : 0;
    return {
      // Cashiers: money they collected. Everyone else: orders they took.
      amount: roleKey === "cashier" ? collected || sales : sales || collected,
      orders: roleKey === "cashier" ? (payment?._count._all ?? order?._count._all ?? 0) : (order?._count._all ?? 0),
      tickets: ticket?._count._all ?? 0,
    };
  };
}

/** Active outlets of the organization the actor can see. */
async function visibleBranches(actor: StaffActor) {
  return prisma.branch.findMany({
    where: { organizationId: actor.organizationId, status: "active", ...(actor.role !== "owner" && actor.role !== "admin" && { id: { in: actor.branchIds } }) },
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true, timezone: true, businessDayCutoff: true },
  });
}

/** Serializes one person for the People table and profile. */
function serializePerson(
  member: Member,
  branches: { id: string; name: string; timezone: string }[],
  status: StatusNow,
  tables: { id: string; name: string; branchId: string }[],
  today: { amount: number; orders: number; tickets: number },
  showSalary: boolean,
) {
  return {
    userId: member.userId,
    name: member.user.name,
    phone: member.phone,
    email: member.user.email.endsWith("@staff.morfikos.local") ? null : member.user.email,
    loginRole: member.user.role,
    role: member.staffRole ? { id: member.staffRole.id, name: member.staffRole.name, key: member.staffRole.key } : null,
    status: member.status,
    branches: branches.map(({ id, name }) => ({ id, name })),
    tables,
    features: memberFeatures(member),
    featuresCustom: member.featuresCustom,
    shift: {
      preset: member.shiftPreset,
      start: member.shiftStart,
      end: member.shiftEnd,
      expectedHours: member.expectedHours,
      workDays: member.workDays,
    },
    salary: showSalary
      ? { type: member.salaryType, amount: member.salaryPaise === null ? null : member.salaryPaise / 100, overtimeRule: member.overtimeRule, payMethod: member.payMethod }
      : null,
    hasPin: member.pinHash !== null,
    invitePending: member.pinHash === null && member.invitedAt !== null,
    lastLoginAt: member.user.lastLoginAt,
    joinedAt: member.createdAt,
    deactivatedAt: member.deactivatedAt,
    statusNow: status,
    today,
  };
}

// ─── People ─────────────────────────────────────────────────────────────

/**
 * Everything the People tab needs: each person with their status now,
 * shift, last login and today's numbers, plus the four summary cards.
 *
 * @param actor - Owner or manager.
 * @param branchId - Outlet filter.
 */
export async function getStaffBoard(actor: StaffActor, branchId?: string) {
  await assertStaffManager(actor);
  await ensureStaffRoles(actor.organizationId);
  if (branchId && !actor.branchIds.includes(branchId)) throw new StaffServiceError("BRANCH_ACCESS_DENIED", "You can't see this outlet");

  const [branches, roles, showSalary] = await Promise.all([visibleBranches(actor), listStaffRoles(actor, false), canSeeSalary(actor)]);
  const members = await loadMembers(actor, branchId ? { branchRoles: { some: { OR: [{ branchId: null }, { branchId }] } } } : {});
  const userIds = members.map((member) => member.userId);
  const timezone = branches.find((branch) => branch.id === branchId)?.timezone ?? branches[0]?.timezone ?? "Asia/Kolkata";
  const now = new Date();

  const [attendance, stats, tables] = await Promise.all([
    recentAttendance(userIds),
    todayStats(actor.organizationId, userIds, startOfLocalDay(timezone, now), branchId),
    prisma.diningTable.findMany({
      where: { branch: { organizationId: actor.organizationId, status: "active" }, ...(branchId ? { branchId } : { branchId: { in: branches.map((branch) => branch.id) } }) },
      orderBy: [{ name: "asc" }],
      select: { id: true, name: true, branchId: true, waiterId: true, floor: { select: { id: true, name: true } } },
    }),
  ]);

  const people = members.map((member) => {
    const memberBranchList = memberBranches(member, branches);
    const tz = memberBranchList[0]?.timezone ?? timezone;
    const today = todayAttendance(attendance, member.userId, tz, now);
    return serializePerson(
      member,
      memberBranchList,
      statusNow(member, today, tz, now),
      tables.filter((table) => table.waiterId === member.userId).map(({ id, name, branchId: tableBranch }) => ({ id, name, branchId: tableBranch })),
      stats(member.userId, member.staffRole?.key ?? null),
      showSalary,
    );
  });

  const active = people.filter((person) => person.status === "active");
  const onBreak = active.filter((person) => person.statusNow.code === "on_break");
  const late = active.filter((person) => person.statusNow.code === "late" || person.statusNow.code === "absent");

  return {
    branches: branches.map(({ id, name }) => ({ id, name })),
    roles,
    tables: tables.map((table) => ({ id: table.id, name: table.name, branchId: table.branchId, floor: table.floor, waiterId: table.waiterId, waiterName: members.find((member) => member.userId === table.waiterId)?.user.name ?? null })),
    people,
    canSeeSalary: showSalary,
    isOwner: actor.role === "owner" || actor.role === "admin",
    summary: {
      onShift: active.filter((person) => person.statusNow.code === "on_shift").length,
      onBreak: onBreak.map((person) => ({ name: person.name, minutes: person.statusNow.code === "on_break" ? person.statusNow.breakMinutes : 0 })),
      lateOrAbsent: late.map((person) => person.name),
      invitesPending: active.filter((person) => person.invitePending).length,
    },
  };
}

/**
 * A person's profile: details, weekly schedule, today's clock log, what
 * they can do, their limits and recent activity.
 *
 * @param actor - Owner or manager.
 * @param userId - The person.
 */
export async function getStaffProfile(actor: StaffActor, userId: string) {
  await assertStaffManager(actor);
  const [member] = await loadMembers(actor, { userId });
  if (!member) return null;

  const [branches, showSalary] = await Promise.all([visibleBranches(actor), canSeeSalary(actor)]);
  const memberBranchList = memberBranches(member, branches);
  const timezone = memberBranchList[0]?.timezone ?? "Asia/Kolkata";
  const now = new Date();
  const dayStart = startOfLocalDay(timezone, now);

  const [attendance, stats, tables, access, activity, ordersToday, transfers, credits] = await Promise.all([
    recentAttendance([userId]),
    todayStats(actor.organizationId, [userId], dayStart),
    prisma.diningTable.findMany({ where: { waiterId: userId }, select: { id: true, name: true, branchId: true } }),
    getStaffAccess({ userId, role: member.user.role, organizationId: actor.organizationId }),
    prisma.staffActivity.findMany({
      where: { organizationId: actor.organizationId, OR: [{ actorId: userId }, { targetUserId: userId }] },
      orderBy: { createdAt: "desc" },
      take: 8,
      select: { id: true, message: true, kind: true, actorName: true, createdAt: true },
    }),
    prisma.order.findMany({ where: { createdById: userId, createdAt: { gte: dayStart }, status: { not: "CANCELLED" } }, select: { table: { select: { name: true } } } }),
    prisma.tableTransfer.findMany({
      where: { createdById: userId, createdAt: { gte: dayStart } },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: { id: true, type: true, createdAt: true, fromTableName: true, toTableName: true },
    }),
    prisma.creditNote.findMany({
      where: { createdById: userId, createdAt: { gte: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000) } },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: { id: true, creditAmountPaise: true, creditNoteNumber: true, createdAt: true },
    }),
  ]);

  const today = todayAttendance(attendance, userId, timezone, now);

  // Clock log today: clock-ins, breaks and clock-outs in time order.
  const clockLog = today.all
    .slice()
    .reverse()
    .flatMap((row) => {
      const view = serializeAttendance(row, now);
      return [
        { at: view.clockInAt, label: "Clocked in" },
        ...view.breaks.flatMap((entry) => [{ at: new Date(entry.start), label: "Break started" }, ...(entry.end ? [{ at: new Date(entry.end), label: "Break ended" }] : [])]),
        ...(view.clockOutAt ? [{ at: view.clockOutAt, label: "Clocked out" }] : []),
      ];
    });

  const tableNames = [...new Set(ordersToday.flatMap((order) => (order.table ? [order.table.name] : [])))];
  const recent = [
    ...(ordersToday.length > 0 ? [{ id: "orders-today", label: `Took ${ordersToday.length} ${ordersToday.length === 1 ? "order" : "orders"}${tableNames.length ? ` · ${tableNames.slice(0, 6).join(", ")}` : ""}`, at: null as Date | null }] : []),
    ...transfers.map((transfer) => ({
      id: transfer.id,
      label: `${transfer.type === "MERGE" ? "Merged" : "Moved"} ${transfer.fromTableName ?? "order"} ${transfer.type === "MERGE" ? "into" : "to"} ${transfer.toTableName ?? "another table"}`,
      at: transfer.createdAt as Date | null,
    })),
    ...credits.map((credit) => ({ id: credit.id, label: `Approved refund ₹ ${(credit.creditAmountPaise / 100).toLocaleString("en-IN")} · ${credit.creditNoteNumber}`, at: credit.createdAt as Date | null })),
    ...activity.map((entry) => ({ id: entry.id, label: entry.message, at: entry.createdAt as Date | null })),
  ]
    .sort((a, b) => (b.at?.getTime() ?? Number.MAX_SAFE_INTEGER) - (a.at?.getTime() ?? Number.MAX_SAFE_INTEGER))
    .slice(0, 8);

  return {
    person: serializePerson(member, memberBranchList, statusNow(member, today, timezone, now), tables, stats(userId, member.staffRole?.key ?? null), showSalary),
    clockLog,
    workedMinutesToday: Math.round(today.all.reduce((sum, row) => sum + workedMinutes(row, now), 0)),
    canDo: STAFF_PERMISSIONS.filter((permission) => accessAllows(access, permission)),
    limits: {
      discountLimit: access.limits.discountLimitPaise === null ? null : access.limits.discountLimitPaise / 100,
      refundLimit: access.limits.refundLimitPaise === null ? null : access.limits.refundLimitPaise / 100,
      voidsPerShift: access.limits.voidsPerShift,
      drawerOpensPerShift: access.limits.drawerOpensPerShift,
    },
    recent,
  };
}

/** Loads one person the actor may change (not themselves, not above their level). */
async function loadManageable(actor: StaffActor, userId: string) {
  if (userId === actor.userId) throw new StaffServiceError("CANNOT_MANAGE_SELF", "You can't change your own access here");
  const [member] = await loadMembers(actor, { userId });
  if (!member) return null;
  if (!MANAGEABLE_ROLES[actor.role].includes(member.user.role)) {
    throw new StaffServiceError("FORBIDDEN", actor.role === "manager" ? "Managers can only manage cashiers, waiters and kitchen staff" : "You can't manage this person");
  }
  if (actor.role === "manager" && member.branchRoles.some((assignment) => assignment.branchId === null || !actor.branchIds.includes(assignment.branchId))) {
    throw new StaffServiceError("FORBIDDEN", "This person also works at outlets you don't manage");
  }
  return member;
}

/** Loads a staff role of the organization. */
async function loadRole(organizationId: string, roleId: string) {
  const role = await prisma.role.findFirst({
    where: { id: roleId, organizationId },
    select: { id: true, name: true, key: true, baseRole: true, permissions: { select: { permissionCode: true } } },
  });
  if (!role || !role.baseRole) throw new StaffServiceError("ROLE_NOT_FOUND", "Role not found");
  return { ...role, baseRole: role.baseRole };
}

/** Throws unless the actor may give people this role. */
function assertAssignable(actor: StaffActor, baseRole: UserRole, roleName: string) {
  if (!MANAGEABLE_ROLES[actor.role].includes(baseRole)) {
    throw new StaffServiceError("ROLE_NOT_ASSIGNABLE", actor.role === "manager" ? `Only an owner can make someone a ${roleName}` : `You can't give the ${roleName} role`);
  }
}

/** Checks the outlets are the actor's and active. */
async function resolveBranches(actor: StaffActor, branchIds: string[]) {
  if (branchIds.some((id) => !actor.branchIds.includes(id))) throw new StaffServiceError("BRANCH_ACCESS_DENIED", "You can only add staff to your own outlets");
  const branches = await prisma.branch.findMany({ where: { id: { in: branchIds }, organizationId: actor.organizationId, status: "active" }, select: { id: true, name: true } });
  if (branches.length !== new Set(branchIds).size) throw new StaffServiceError("BRANCH_ACCESS_DENIED", "One of the outlets wasn't found");
  return branches;
}

/** The global system role row for a login role (used by branch access). */
async function systemRoleId(role: UserRole): Promise<string> {
  const systemRole = await prisma.role.findFirst({ where: { name: role, organizationId: null, isSystem: true }, select: { id: true } });
  if (!systemRole) throw new StaffServiceError("ROLE_NOT_FOUND", "System roles are missing. Run the database seed.");
  return systemRole.id;
}

/** Throws if another active person in the organization has this phone. */
async function assertPhoneFree(organizationId: string, phone: string, exceptUserId?: string) {
  const existing = await prisma.membership.findFirst({ where: { organizationId, phone, status: "active", ...(exceptUserId && { userId: { not: exceptUserId } }) }, select: { user: { select: { name: true } } } });
  if (existing) throw new StaffServiceError("PHONE_TAKEN", `${existing.user.name} already uses this phone number`);
}

/** Features to store: null/same as role defaults → not custom. */
function featuresToStore(features: StaffFeature[] | null | undefined, role: { key: string | null; baseRole: UserRole; permissions: { permissionCode: string }[] }) {
  if (!features) return { features: [] as string[], featuresCustom: false };
  const defaults = defaultFeaturesForRole({ key: role.key, baseRole: role.baseRole, permissions: role.permissions.map((entry) => entry.permissionCode) });
  const same = defaults.length === features.length && defaults.every((feature) => features.includes(feature));
  return same ? { features: [] as string[], featuresCustom: false } : { features: [...new Set(features)], featuresCustom: true };
}

/** Points the given tables at a waiter (tables of the actor's outlets only). */
async function assignTables(actor: StaffActor, userId: string, tableIds: string[], branchIds: string[]) {
  const allowed = branchIds.filter((id) => actor.branchIds.includes(id));
  await prisma.diningTable.updateMany({ where: { waiterId: userId, branchId: { in: actor.branchIds }, id: { notIn: tableIds } }, data: { waiterId: null } });
  if (tableIds.length > 0) await prisma.diningTable.updateMany({ where: { id: { in: tableIds }, branchId: { in: allowed } }, data: { waiterId: userId } });
}

/**
 * Adds a staff member. They sign in with their phone and a PIN: either
 * set now, or by themselves from an invite link (shared on WhatsApp).
 *
 * @param actor - Owner or manager.
 * @param input - The Add staff form.
 * @returns The person and, for invites, the invite and WhatsApp links.
 */
export async function createStaff(actor: StaffActor, input: CreateStaffInput) {
  await assertStaffManager(actor);
  await ensureStaffRoles(actor.organizationId);
  const role = await loadRole(actor.organizationId, input.roleId);
  assertAssignable(actor, role.baseRole, role.name);
  const branches = await resolveBranches(actor, input.branchIds);
  await assertPhoneFree(actor.organizationId, input.phone);
  const showSalary = await canSeeSalary(actor);

  const [passwordHash, pinHash, branchRoleId, organization] = await Promise.all([
    hashPassword(randomBytes(24).toString("hex")),
    input.pinMode === "pin" && input.pin ? hashPassword(input.pin) : Promise.resolve(null),
    systemRoleId(role.baseRole),
    prisma.organization.findUniqueOrThrow({ where: { id: actor.organizationId }, select: { name: true } }),
  ]);
  const invite = input.pinMode === "invite" ? newInviteToken() : null;

  const user = await prisma.user.create({
    data: {
      name: input.name,
      // Staff sign in with phone + PIN; the email is an internal placeholder.
      email: `staff-${randomUUID()}@staff.morfikos.local`,
      passwordHash,
      role: role.baseRole,
      status: "active",
      memberships: {
        create: {
          organizationId: actor.organizationId,
          phone: input.phone,
          pinHash,
          staffRoleId: role.id,
          ...featuresToStore(input.features, role),
          shiftPreset: input.shiftPreset,
          shiftStart: input.shiftStart,
          shiftEnd: input.shiftEnd,
          expectedHours: input.expectedHours,
          workDays: [...new Set(input.workDays)].sort(),
          ...(showSalary && {
            salaryType: input.salaryType,
            salaryPaise: input.salary === null ? null : Math.round(input.salary * 100),
            overtimeRule: input.overtimeRule,
            payMethod: input.payMethod,
          }),
          ...(invite && { inviteTokenHash: invite.hash, inviteExpiresAt: invite.expiresAt, invitedAt: new Date() }),
          branchRoles: { create: branches.map((branch) => ({ branchId: branch.id, roleId: branchRoleId })) },
        },
      },
    },
    select: { id: true },
  });

  await assignTables(actor, user.id, input.tableIds, input.branchIds);
  invalidateStaffAccess(actor.organizationId);
  await logStaffActivity({
    organizationId: actor.organizationId,
    actorId: actor.userId,
    kind: "staff",
    targetUserId: user.id,
    branchId: branches[0]?.id,
    message: invite ? `Invited ${input.name} as ${role.name}` : `Added ${input.name} as ${role.name}`,
  });

  return {
    userId: user.id,
    ...(invite ? inviteLinks(invite.token, { name: input.name, phone: input.phone }, role.name, organization.name) : { inviteUrl: null, whatsappUrl: null }),
  };
}

/**
 * Changes a person's job role (and the login role it signs in with).
 */
async function applyRoleChange(actor: StaffActor, member: Member, roleId: string) {
  const role = await loadRole(actor.organizationId, roleId);
  if (member.staffRoleId === role.id) return null;
  assertAssignable(actor, role.baseRole, role.name);

  if (member.user.role !== role.baseRole) {
    const branchRoleId = await systemRoleId(role.baseRole);
    await prisma.user.update({ where: { id: member.userId }, data: { role: role.baseRole } });
    await prisma.membershipBranchRole.updateMany({ where: { membershipId: member.id }, data: { roleId: branchRoleId } });
    // Sign them in again so the new role applies.
    await prisma.refreshToken.updateMany({ where: { userId: member.userId, revokedAt: null }, data: { revokedAt: new Date() } });
  }
  await prisma.membership.update({ where: { id: member.id }, data: { staffRoleId: role.id } });
  return role;
}

/**
 * Edits a person: details, role, outlets, tables, features, shift, salary, PIN.
 *
 * @param actor - Owner or manager.
 * @param userId - The person.
 * @param input - Changed fields.
 */
export async function updateStaff(actor: StaffActor, userId: string, input: UpdateStaffInput) {
  await assertStaffManager(actor);
  const member = await loadManageable(actor, userId);
  if (!member) return null;
  const showSalary = await canSeeSalary(actor);
  const changes: string[] = [];

  if (input.phone !== undefined && input.phone !== member.phone) await assertPhoneFree(actor.organizationId, input.phone, userId);

  if (input.roleId) {
    const role = await applyRoleChange(actor, member, input.roleId);
    if (role) changes.push(`role → ${role.name}`);
  }

  if (input.branchIds) {
    const branches = await resolveBranches(actor, input.branchIds);
    const before = member.branchRoles.map((assignment) => assignment.branchId).sort().join(",");
    if (before !== input.branchIds.slice().sort().join(",")) {
      const role = await loadRole(actor.organizationId, input.roleId ?? member.staffRoleId ?? "");
      const branchRoleId = await systemRoleId(role.baseRole);
      await prisma.membershipBranchRole.deleteMany({ where: { membershipId: member.id } });
      await prisma.membershipBranchRole.createMany({ data: branches.map((branch) => ({ membershipId: member.id, branchId: branch.id, roleId: branchRoleId })) });
      await logStaffActivity({ organizationId: actor.organizationId, actorId: actor.userId, kind: "staff", targetUserId: userId, message: `${member.user.name} moved to ${branches.map((branch) => branch.name).join(", ")}` });
    }
  }

  if (input.name && input.name !== member.user.name) {
    await prisma.user.update({ where: { id: userId }, data: { name: input.name } });
    changes.push("name");
  }

  const roleForFeatures = input.roleId || input.features !== undefined ? await loadRole(actor.organizationId, input.roleId ?? member.staffRoleId ?? "") : null;

  await prisma.membership.update({
    where: { id: member.id },
    data: {
      ...(input.phone !== undefined && { phone: input.phone }),
      ...(input.features !== undefined && roleForFeatures && featuresToStore(input.features, roleForFeatures)),
      ...(input.shiftPreset !== undefined && { shiftPreset: input.shiftPreset }),
      ...(input.shiftStart !== undefined && { shiftStart: input.shiftStart }),
      ...(input.shiftEnd !== undefined && { shiftEnd: input.shiftEnd }),
      ...(input.expectedHours !== undefined && { expectedHours: input.expectedHours }),
      ...(input.workDays !== undefined && { workDays: [...new Set(input.workDays)].sort() }),
      ...(showSalary && input.salaryType !== undefined && { salaryType: input.salaryType }),
      ...(showSalary && input.salary !== undefined && { salaryPaise: input.salary === null ? null : Math.round(input.salary * 100) }),
      ...(showSalary && input.overtimeRule !== undefined && { overtimeRule: input.overtimeRule }),
      ...(showSalary && input.payMethod !== undefined && { payMethod: input.payMethod }),
      ...(input.pin && { pinHash: await hashPassword(input.pin), inviteTokenHash: null, inviteExpiresAt: null }),
    },
  });

  if (input.features !== undefined) changes.push("feature access");
  if (input.pin) {
    await logStaffActivity({ organizationId: actor.organizationId, actorId: actor.userId, kind: "security", targetUserId: userId, message: `Set a new PIN for ${member.user.name}` });
  }
  if (input.tableIds) {
    await assignTables(actor, userId, input.tableIds, input.branchIds ?? member.branchRoles.flatMap((assignment) => (assignment.branchId ? [assignment.branchId] : actor.branchIds)));
    changes.push("tables");
  }

  invalidateStaffAccess(actor.organizationId);
  if (changes.length > 0) {
    await logStaffActivity({ organizationId: actor.organizationId, actorId: actor.userId, kind: "staff", targetUserId: userId, message: `Updated ${member.user.name}: ${changes.join(", ")}` });
  }
  return getStaffProfile(actor, userId);
}

/**
 * Gives a person another job role.
 *
 * @param actor - Owner or manager.
 * @param userId - The person.
 * @param roleId - The new role.
 */
export async function changeStaffRole(actor: StaffActor, userId: string, roleId: string) {
  await assertStaffManager(actor);
  const member = await loadManageable(actor, userId);
  if (!member) return null;
  const role = await applyRoleChange(actor, member, roleId);
  invalidateStaffAccess(actor.organizationId);
  if (role) {
    await logStaffActivity({ organizationId: actor.organizationId, actorId: actor.userId, kind: "staff", targetUserId: userId, message: `${member.user.name} is now ${role.name}` });
  }
  return getStaffProfile(actor, userId);
}

/**
 * Resets a person's PIN: the old one stops working and they get a new
 * invite link to set their own.
 *
 * @param actor - Owner or manager.
 * @param userId - The person.
 */
export async function resetStaffPin(actor: StaffActor, userId: string) {
  await assertStaffManager(actor);
  const member = await loadManageable(actor, userId);
  if (!member) return null;
  const invite = newInviteToken();
  await prisma.membership.update({ where: { id: member.id }, data: { pinHash: null, inviteTokenHash: invite.hash, inviteExpiresAt: invite.expiresAt, invitedAt: new Date() } });
  await prisma.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  await logStaffActivity({ organizationId: actor.organizationId, actorId: actor.userId, kind: "security", targetUserId: userId, message: `Reset PIN for ${member.user.name}` });
  const organization = await prisma.organization.findUniqueOrThrow({ where: { id: actor.organizationId }, select: { name: true } });
  return inviteLinks(invite.token, { name: member.user.name, phone: member.phone }, member.staffRole?.name ?? "staff", organization.name);
}

/**
 * Makes a fresh invite link for someone who hasn't set their PIN yet.
 */
export async function resendStaffInvite(actor: StaffActor, userId: string) {
  return resetStaffPin(actor, userId);
}

/**
 * Deactivates a person: they can't sign in, their open clock-in is closed
 * and their tables are freed. History stays.
 *
 * @param actor - Owner or manager.
 * @param userId - The person.
 * @param reason - Optional reason.
 */
export async function deactivateStaff(actor: StaffActor, userId: string, reason?: string) {
  await assertStaffManager(actor);
  const member = await loadManageable(actor, userId);
  if (!member) return null;
  await prisma.membership.update({ where: { id: member.id }, data: { status: "inactive", deactivatedAt: new Date(), deactivationReason: reason ?? null, inviteTokenHash: null } });
  await prisma.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  await prisma.diningTable.updateMany({ where: { waiterId: userId }, data: { waiterId: null } });
  await closeOpenAttendance(userId);
  invalidateStaffAccess(actor.organizationId);
  await logStaffActivity({ organizationId: actor.organizationId, actorId: actor.userId, kind: "staff", targetUserId: userId, message: `Deactivated ${member.user.name}${reason ? ` · ${reason}` : ""}` });
  return { userId };
}

/** Lets a deactivated person sign in again. */
export async function activateStaff(actor: StaffActor, userId: string) {
  await assertStaffManager(actor);
  const member = await loadManageable(actor, userId);
  if (!member) return null;
  await prisma.membership.update({ where: { id: member.id }, data: { status: "active", deactivatedAt: null, deactivationReason: null } });
  invalidateStaffAccess(actor.organizationId);
  await logStaffActivity({ organizationId: actor.organizationId, actorId: actor.userId, kind: "staff", targetUserId: userId, message: `Reactivated ${member.user.name}` });
  return { userId };
}

// ─── Roles & limits ─────────────────────────────────────────────────────

/**
 * The organization's staff roles with their permissions, limits and how
 * many people have each.
 *
 * @param actor - Owner or manager.
 * @param check - Check the actor may manage staff.
 */
export async function listStaffRoles(actor: StaffActor, check = true) {
  if (check) await assertStaffManager(actor);
  await ensureStaffRoles(actor.organizationId);
  const roles = await prisma.role.findMany({
    where: { organizationId: actor.organizationId, baseRole: { not: null } },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      name: true,
      key: true,
      baseRole: true,
      description: true,
      discountLimitPaise: true,
      refundLimitPaise: true,
      voidsPerShift: true,
      drawerOpensPerShift: true,
      permissions: { select: { permissionCode: true } },
      _count: { select: { staffMembers: { where: { status: "active" } } } },
    },
  });
  return roles.map((role) => ({
    id: role.id,
    name: role.name,
    key: role.key,
    isCustom: role.key === null,
    baseRole: role.baseRole,
    description: role.description,
    people: role._count.staffMembers,
    permissions: role.permissions.map((entry) => entry.permissionCode).filter((code) => (STAFF_PERMISSIONS as readonly string[]).includes(code)),
    defaultFeatures: defaultFeaturesForRole({ key: role.key, baseRole: role.baseRole, permissions: role.permissions.map((entry) => entry.permissionCode) }),
    limits: {
      discountLimit: role.discountLimitPaise === null ? null : role.discountLimitPaise / 100,
      refundLimit: role.refundLimitPaise === null ? null : role.refundLimitPaise / 100,
      voidsPerShift: role.voidsPerShift,
      drawerOpensPerShift: role.drawerOpensPerShift,
    },
    // Managers can't change the Manager role or roles that sign in as managers.
    editable: actor.role === "owner" || actor.role === "admin" || role.baseRole !== "manager",
  }));
}

/** Loads a role the actor may change. */
async function loadEditableRole(actor: StaffActor, roleId: string) {
  await assertStaffManager(actor);
  const role = await prisma.role.findFirst({ where: { id: roleId, organizationId: actor.organizationId, baseRole: { not: null } }, select: { id: true, name: true, key: true, baseRole: true, discountLimitPaise: true, refundLimitPaise: true, voidsPerShift: true, drawerOpensPerShift: true } });
  if (!role) throw new StaffServiceError("ROLE_NOT_FOUND", "Role not found");
  if (actor.role === "manager" && role.baseRole === "manager") throw forbidden("Only an owner can change the Manager role");
  return role;
}

/**
 * Creates a custom role as a copy of another (permissions, limits and
 * login role).
 *
 * @param actor - Owner or manager.
 * @param input - Name and the role to copy.
 */
export async function createStaffRole(actor: StaffActor, input: CreateStaffRoleInput) {
  await assertStaffManager(actor);
  const source = await prisma.role.findFirst({
    where: { id: input.copyFromRoleId, organizationId: actor.organizationId, baseRole: { not: null } },
    select: { baseRole: true, description: true, discountLimitPaise: true, refundLimitPaise: true, voidsPerShift: true, drawerOpensPerShift: true, permissions: { select: { permissionCode: true } }, name: true },
  });
  if (!source?.baseRole) throw new StaffServiceError("ROLE_NOT_FOUND", "Role to copy wasn't found");
  if (actor.role === "manager" && source.baseRole === "manager") throw forbidden("Only an owner can copy the Manager role");
  const clash = await prisma.role.findFirst({ where: { organizationId: actor.organizationId, name: { equals: input.name, mode: "insensitive" } }, select: { id: true } });
  if (clash) throw new StaffServiceError("ROLE_NAME_TAKEN", `There's already a role called ${input.name}`);

  const count = await prisma.role.count({ where: { organizationId: actor.organizationId } });
  const role = await prisma.role.create({
    data: {
      organizationId: actor.organizationId,
      name: input.name,
      key: null,
      baseRole: source.baseRole,
      description: `Based on ${source.name}`,
      sortOrder: 10 + count,
      discountLimitPaise: source.discountLimitPaise,
      refundLimitPaise: source.refundLimitPaise,
      voidsPerShift: source.voidsPerShift,
      drawerOpensPerShift: source.drawerOpensPerShift,
      permissions: { create: source.permissions.map((entry) => ({ permissionCode: entry.permissionCode })) },
    },
    select: { id: true },
  });
  await logStaffActivity({ organizationId: actor.organizationId, actorId: actor.userId, kind: "role", message: `Created role ${input.name} (copy of ${source.name})` });
  return role;
}

/**
 * Ticks or unticks one permission for a role.
 *
 * @param actor - Owner or manager.
 * @param roleId - The role.
 * @param permission - The permission.
 * @param allowed - On or off.
 */
export async function setStaffRolePermission(actor: StaffActor, roleId: string, permission: StaffPermission, allowed: boolean) {
  const role = await loadEditableRole(actor, roleId);
  if (allowed) {
    await prisma.rolePermission.upsert({ where: { roleId_permissionCode: { roleId, permissionCode: permission } }, create: { roleId, permissionCode: permission }, update: {} });
  } else {
    await prisma.rolePermission.deleteMany({ where: { roleId, permissionCode: permission } });
  }
  invalidateStaffAccess(actor.organizationId);
  await logStaffActivity({
    organizationId: actor.organizationId,
    actorId: actor.userId,
    kind: "permission",
    message: `${role.name} can ${allowed ? "now" : "no longer"} ${PERMISSION_LABEL[permission]}`,
    meta: { roleId, permission, allowed },
  });
  return listStaffRoles(actor, false);
}

const LIMIT_LABEL = { discountLimit: "discount limit", refundLimit: "refund limit", voidsPerShift: "voids per shift", drawerOpensPerShift: "drawer opens per shift" } as const;

/**
 * Changes a role's limits. Above them a manager's PIN is needed.
 *
 * @param actor - Owner or manager.
 * @param roleId - The role.
 * @param input - Limits (rupees / counts; null = no limit).
 */
export async function setStaffRoleLimits(actor: StaffActor, roleId: string, input: UpdateStaffRoleLimitsInput) {
  const role = await loadEditableRole(actor, roleId);
  await prisma.role.update({
    where: { id: roleId },
    data: {
      ...(input.discountLimit !== undefined && { discountLimitPaise: input.discountLimit === null ? null : Math.round(input.discountLimit * 100) }),
      ...(input.refundLimit !== undefined && { refundLimitPaise: input.refundLimit === null ? null : Math.round(input.refundLimit * 100) }),
      ...(input.voidsPerShift !== undefined && { voidsPerShift: input.voidsPerShift }),
      ...(input.drawerOpensPerShift !== undefined && { drawerOpensPerShift: input.drawerOpensPerShift }),
    },
  });
  invalidateStaffAccess(actor.organizationId);
  for (const [field, value] of Object.entries(input) as [keyof typeof LIMIT_LABEL, number | null][]) {
    const money = field === "discountLimit" || field === "refundLimit";
    const text = value === null ? "no limit" : money ? `₹ ${value.toLocaleString("en-IN")}` : String(value);
    await logStaffActivity({ organizationId: actor.organizationId, actorId: actor.userId, kind: "limit", message: `${role.name} ${LIMIT_LABEL[field]} set to ${text}`, meta: { roleId, field, value } });
  }
  return listStaffRoles(actor, false);
}

/** Renames a custom role. */
export async function renameStaffRole(actor: StaffActor, roleId: string, name: string) {
  const role = await loadEditableRole(actor, roleId);
  await prisma.role.update({ where: { id: roleId }, data: { name } });
  await logStaffActivity({ organizationId: actor.organizationId, actorId: actor.userId, kind: "role", message: `Renamed role ${role.name} to ${name}` });
  return listStaffRoles(actor, false);
}

/** Deletes a custom role nobody has. */
export async function deleteStaffRole(actor: StaffActor, roleId: string) {
  const role = await loadEditableRole(actor, roleId);
  if (role.key) throw forbidden("Built-in roles can't be deleted");
  const inUse = await prisma.membership.count({ where: { staffRoleId: roleId } });
  if (inUse > 0) throw new StaffServiceError("ROLE_IN_USE", `${inUse} ${inUse === 1 ? "person has" : "people have"} this role. Change their role first.`);
  await prisma.role.delete({ where: { id: roleId } });
  await logStaffActivity({ organizationId: actor.organizationId, actorId: actor.userId, kind: "role", message: `Deleted role ${role.name}` });
  return listStaffRoles(actor, false);
}

// ─── Activity ───────────────────────────────────────────────────────────

/**
 * The staff activity log, newest first.
 *
 * @param actor - Owner or manager.
 * @param limit - How many entries.
 * @param kind - Only this kind.
 */
export async function listStaffActivity(actor: StaffActor, limit: number, kind?: string) {
  await assertStaffManager(actor);
  const entries = await prisma.staffActivity.findMany({
    where: { organizationId: actor.organizationId, ...(kind && { kind }), ...(actor.role === "manager" && { OR: [{ branchId: null }, { branchId: { in: actor.branchIds } }] }) },
    orderBy: { createdAt: "desc" },
    take: limit,
    select: { id: true, kind: true, message: true, actorName: true, createdAt: true, targetUserId: true },
  });
  return entries;
}

// ─── Invites (public) ───────────────────────────────────────────────────

/** Loads the membership an invite link belongs to, if still valid. */
async function loadInvite(token: string) {
  const membership = await prisma.membership.findUnique({
    where: { inviteTokenHash: hashInviteToken(token) },
    select: { id: true, organizationId: true, userId: true, status: true, phone: true, inviteExpiresAt: true, user: { select: { name: true } }, organization: { select: { name: true } }, staffRole: { select: { name: true } } },
  });
  if (!membership || membership.status !== "active" || !membership.inviteExpiresAt || membership.inviteExpiresAt < new Date()) {
    throw new StaffServiceError("INVITE_INVALID", "This invite link has expired or was already used. Ask your manager for a new one.");
  }
  return membership;
}

/**
 * What the invite page shows: name, restaurant and role.
 *
 * @param token - Token from the link.
 */
export async function getStaffInvite(token: string) {
  const membership = await loadInvite(token);
  const phone = membership.phone ?? "";
  return {
    name: membership.user.name,
    restaurant: membership.organization.name,
    role: membership.staffRole?.name ?? "Staff",
    phone,
    phoneHint: phone ? `${phone.slice(0, 3)} ••••• ${phone.slice(-4)}` : null,
  };
}

/**
 * Sets the PIN from an invite link. The link stops working after.
 *
 * @param token - Token from the link.
 * @param pin - The new PIN.
 */
export async function acceptStaffInvite(token: string, pin: string) {
  const membership = await loadInvite(token);
  await prisma.membership.update({ where: { id: membership.id }, data: { pinHash: await hashPassword(pin), inviteTokenHash: null, inviteExpiresAt: null } });
  await logStaffActivity({ organizationId: membership.organizationId, actorId: membership.userId, kind: "security", targetUserId: membership.userId, message: `${membership.user.name} set their PIN` });
  return { phone: membership.phone, name: membership.user.name };
}

/** All known permission codes and features (for the apps). */
export const STAFF_CATALOGUE = { permissions: STAFF_PERMISSIONS, features: STAFF_FEATURES, builtIn: Object.keys(BUILT_IN_ROLES) };

// ─── Hours ──────────────────────────────────────────────────────────────

/**
 * Hours per person per day for a week, from clock-ins.
 *
 * @param actor - Owner or manager.
 * @param branchId - Outlet filter.
 * @param weekStart - Monday (YYYY-MM-DD); this week when missing.
 */
export async function getStaffHours(actor: StaffActor, branchId?: string, weekStart?: string) {
  await assertStaffManager(actor);
  if (branchId && !actor.branchIds.includes(branchId)) throw new StaffServiceError("BRANCH_ACCESS_DENIED", "You can't see this outlet");
  const [branches, showSalary] = await Promise.all([visibleBranches(actor), canSeeSalary(actor)]);
  const members = await loadMembers(actor, branchId ? { branchRoles: { some: { OR: [{ branchId: null }, { branchId }] } } } : {});
  const timezone = branches.find((branch) => branch.id === branchId)?.timezone ?? branches[0]?.timezone ?? "Asia/Kolkata";
  const people = members
    .filter((member) => member.status === "active" || member.deactivatedAt)
    .map((member) => ({
      userId: member.userId,
      name: member.user.name,
      roleName: member.staffRole?.name ?? "Staff",
      phone: member.phone,
      expectedHours: member.expectedHours,
      salary: showSalary ? { type: member.salaryType, amount: member.salaryPaise === null ? null : member.salaryPaise / 100, overtimeRule: member.overtimeRule, payMethod: member.payMethod } : null,
    }));
  const grid = await getHoursGrid(actor.organizationId, people, weekStart, timezone, branchId);
  // Deactivated people only show when they worked that week.
  grid.staff = grid.staff.filter((person) => members.find((member) => member.userId === person.userId)?.status === "active" || person.total > 0);
  return { ...grid, canSeeSalary: showSalary };
}

/**
 * The payroll hours file (Excel) for a week.
 */
export async function exportStaffHours(actor: StaffActor, branchId?: string, weekStart?: string) {
  const grid = await getStaffHours(actor, branchId, weekStart);
  const organization = await prisma.organization.findUniqueOrThrow({ where: { id: actor.organizationId }, select: { name: true } });
  return { buffer: await buildHoursWorkbook(grid, organization.name, grid.canSeeSalary), weekStart: grid.weekStart, people: grid.staff.length };
}
