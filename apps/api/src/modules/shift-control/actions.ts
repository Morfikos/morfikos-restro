import { prisma, type Prisma } from "@morfikos/database";
import type { CloseDayInput, SendStaffMessageInput, SetSectionInput } from "@morfikos/validation";
import { publishTicketUpdated } from "../kitchen/service.js";
import { getLiveBoard } from "../live-orders/service.js";
import { updateServiceRequest } from "../qr/service.js";
import { calculateShiftCash, closeShift } from "../shifts/service.js";
import { invalidateStaffAccess, logStaffActivity, staffCan } from "../staff/access.js";
import { AttendanceError, endBreak, startBreak } from "../staff/attendance.js";
import { assertShiftManager, firstName, loadBranch, rupees, ShiftControlError, type ShiftControlActor } from "./common.js";

const MINUTE = 60_000;

/** Throws unless the order is active at this outlet. */
async function activeOrder(actor: ShiftControlActor, branchId: string, orderId: string) {
  const order = await prisma.order.findFirst({
    where: { id: orderId, branchId, organizationId: actor.organizationId, status: { in: ["OPEN", "BILLED"] } },
    select: { id: true, orderNumber: true, rushedAt: true, createdById: true, tableId: true, table: { select: { name: true, waiterId: true } }, items: { where: { status: { not: "VOID" } }, select: { name: true, quantity: true } } },
  });
  if (!order) throw new ShiftControlError("ORDER_NOT_FOUND", "This order is no longer active", 404);
  return order;
}

/**
 * Rush: the order goes to the top of the kitchen screen.
 */
export async function rushOrder(actor: ShiftControlActor, branchId: string, orderId: string) {
  assertShiftManager(actor);
  await loadBranch(actor, branchId);
  const order = await activeOrder(actor, branchId, orderId);
  if (!order.rushedAt) {
    await prisma.order.update({ where: { id: order.id }, data: { rushedAt: new Date(), rushedById: actor.userId } });
  }
  const tickets = await prisma.kitchenTicket.findMany({ where: { orderId: order.id, status: { in: ["OPEN", "IN_PROGRESS"] } }, select: { id: true } });
  await Promise.all(tickets.map((ticket) => publishTicketUpdated(ticket.id).catch(() => undefined)));
  return { orderId: order.id, number: order.orderNumber };
}

/**
 * Sends a message (or "go to this table") to one staff member's app.
 * A guest call it answers is marked as being handled.
 */
export async function sendStaffMessage(actor: ShiftControlActor, branchId: string, input: SendStaffMessageInput & { serviceRequestId?: string }) {
  assertShiftManager(actor);
  await loadBranch(actor, branchId);
  const member = await prisma.membership.findFirst({
    where: { organizationId: actor.organizationId, userId: input.toUserId, status: "active" },
    select: { user: { select: { name: true } } },
  });
  if (!member) throw new ShiftControlError("STAFF_NOT_FOUND", "This person isn’t on the team", 404);

  const message = await prisma.staffMessage.create({
    data: {
      organizationId: actor.organizationId,
      branchId,
      fromId: actor.userId,
      toUserId: input.toUserId,
      kind: input.kind,
      text: input.text,
      orderId: input.orderId ?? null,
      tableId: input.tableId ?? null,
    },
  });

  if (input.serviceRequestId) {
    await updateServiceRequest(actor, input.serviceRequestId, false).catch(() => undefined);
  }

  return { id: message.id, to: member.user.name };
}

/**
 * "Call waiter" on an order card: tells the table's waiter (or whoever
 * took the order) to go to it.
 */
export async function callWaiterForOrder(actor: ShiftControlActor, branchId: string, orderId: string) {
  assertShiftManager(actor);
  await loadBranch(actor, branchId);
  const order = await activeOrder(actor, branchId, orderId);
  const waiterId = order.table?.waiterId ?? order.createdById;
  if (!waiterId) throw new ShiftControlError("NO_WAITER", "No waiter is assigned to this order", 409);

  const items = order.items.slice(0, 3).map((item) => `${item.quantity}× ${item.name}`).join(", ");
  return sendStaffMessage(actor, branchId, {
    toUserId: waiterId,
    kind: "call",
    text: `${order.table ? `Go to ${order.table.name}` : "Check"} · ${order.orderNumber}${items ? ` (${items})` : ""}`,
    orderId: order.id,
    ...(order.tableId && { tableId: order.tableId }),
  });
}

/** Floors (sections) of an outlet. */
async function sectionFloors(branchId: string) {
  return prisma.floor.findMany({ where: { branchId, isActive: true }, select: { id: true, name: true } });
}

/**
 * Puts a waiter on a section: every table on that floor (or every floor)
 * becomes theirs in the waiter app.
 */
export async function setWaiterSection(actor: ShiftControlActor, branchId: string, input: SetSectionInput) {
  assertShiftManager(actor);
  await loadBranch(actor, branchId);
  const floors = await sectionFloors(branchId);
  const floor = input.section === "all" ? null : floors.find((entry) => entry.id === input.section);
  if (input.section !== "all" && !floor) throw new ShiftControlError("SECTION_NOT_FOUND", "That section isn’t on this outlet", 404);

  const person = await prisma.user.findFirst({ where: { id: input.userId, memberships: { some: { organizationId: actor.organizationId, status: "active" } } }, select: { name: true } });
  if (!person) throw new ShiftControlError("STAFF_NOT_FOUND", "This person isn’t on the team", 404);

  const result = await prisma.diningTable.updateMany({
    where: { branchId, isActive: true, ...(floor ? { floorId: floor.id } : {}) },
    data: { waiterId: input.userId },
  });
  invalidateStaffAccess(actor.organizationId);
  await logStaffActivity({ organizationId: actor.organizationId, actorId: actor.userId, kind: "staff", targetUserId: input.userId, branchId, message: `Put ${person.name} on ${floor ? floor.name : "every section"} (${result.count} tables)` });

  return { section: floor?.name ?? "All", tables: result.count, name: person.name };
}

/**
 * Covers for a late or absent waiter: their tables move to another waiter.
 */
export async function coverWaiter(actor: ShiftControlActor, branchId: string, fromUserId: string, toUserId: string) {
  assertShiftManager(actor);
  await loadBranch(actor, branchId);
  const [from, to] = await Promise.all([
    prisma.user.findUnique({ where: { id: fromUserId }, select: { name: true } }),
    prisma.user.findFirst({ where: { id: toUserId, memberships: { some: { organizationId: actor.organizationId, status: "active" } } }, select: { name: true } }),
  ]);
  if (!from || !to) throw new ShiftControlError("STAFF_NOT_FOUND", "This person isn’t on the team", 404);

  const result = await prisma.diningTable.updateMany({ where: { branchId, waiterId: fromUserId }, data: { waiterId: toUserId } });
  await prisma.staffMessage.create({
    data: { organizationId: actor.organizationId, branchId, fromId: actor.userId, toUserId, kind: "message", text: `Please cover ${firstName(from.name)}’s ${result.count} tables until they arrive.` },
  });
  await logStaffActivity({ organizationId: actor.organizationId, actorId: actor.userId, kind: "staff", targetUserId: toUserId, branchId, message: `${to.name} covers ${from.name}’s tables (${result.count})` });
  return { tables: result.count, from: from.name, to: to.name };
}

/**
 * Starts or ends a break for someone on shift.
 */
export async function setStaffBreak(actor: ShiftControlActor, branchId: string, userId: string, action: "start" | "end") {
  assertShiftManager(actor);
  await loadBranch(actor, branchId);
  const member = await prisma.membership.findFirst({ where: { organizationId: actor.organizationId, userId, status: "active" }, select: { user: { select: { name: true, role: true } } } });
  if (!member) throw new ShiftControlError("STAFF_NOT_FOUND", "This person isn’t on the team", 404);

  const target = { userId, role: member.user.role, organizationId: actor.organizationId, branchIds: [branchId] };
  try {
    if (action === "start") await startBreak(target);
    else await endBreak(target);
  } catch (error: unknown) {
    if (error instanceof AttendanceError) throw new ShiftControlError(error.code, error.message.replace(/^You're/, `${firstName(member.user.name)} is`).replace(/^You’re/, `${firstName(member.user.name)} is`), 409);
    throw error;
  }
  return { name: member.user.name, action };
}

/** Expected cash across the outlet's open drawers. */
async function openDrawers(branchId: string) {
  const shifts = await prisma.shift.findMany({ where: { branchId, status: "OPEN" }, orderBy: { openedAt: "asc" }, select: { id: true, shiftNumber: true, openingCashPaise: true } });
  return Promise.all(shifts.map(async (shift) => ({ ...shift, expectedPaise: (await calculateShiftCash(prisma, shift.id, shift.openingCashPaise)).expectedCashPaise })));
}

/**
 * Records a mid-shift count of the cash drawer(s) against what's expected.
 */
export async function recordCashCount(actor: ShiftControlActor, branchId: string, countedPaise: number) {
  assertShiftManager(actor);
  await loadBranch(actor, branchId);
  const drawers = await openDrawers(branchId);
  if (drawers.length === 0) throw new ShiftControlError("NO_OPEN_DRAWER", "No cash drawer is open. Open a shift on the POS first.", 409);

  const expectedPaise = drawers.reduce((sum, drawer) => sum + drawer.expectedPaise, 0);
  const count = await prisma.cashCount.create({
    data: {
      organizationId: actor.organizationId,
      branchId,
      shiftId: drawers.length === 1 ? drawers[0]!.id : null,
      countedPaise,
      expectedPaise,
      differencePaise: countedPaise - expectedPaise,
      createdById: actor.userId,
    },
  });
  return { countedPaise, expectedPaise, differencePaise: count.differencePaise };
}

/** Adds a handover note. */
export async function addHandoverNote(actor: ShiftControlActor, branchId: string, text: string) {
  assertShiftManager(actor);
  await loadBranch(actor, branchId);
  const note = await prisma.handoverNote.create({ data: { organizationId: actor.organizationId, branchId, text, createdById: actor.userId } });
  return { id: note.id };
}

/** Removes a handover note. */
export async function removeHandoverNote(actor: ShiftControlActor, branchId: string, noteId: string) {
  assertShiftManager(actor);
  await loadBranch(actor, branchId);
  const result = await prisma.handoverNote.updateMany({ where: { id: noteId, branchId, removedAt: null }, data: { removedAt: new Date(), removedById: actor.userId } });
  if (result.count === 0) throw new ShiftControlError("NOTE_NOT_FOUND", "This note was already removed", 404);
  return { id: noteId };
}

/** Sets the outlet's daily sales target. */
export async function setSalesTarget(actor: ShiftControlActor, branchId: string, targetPaise: number) {
  assertShiftManager(actor);
  const branch = await loadBranch(actor, branchId);
  await prisma.branch.update({ where: { id: branchId }, data: { settings: { ...branch.settings, salesTargetPaise: targetPaise || null } as Prisma.InputJsonValue } });
  return { targetPaise };
}

/** Today's day-close row (made on first use). */
async function todayClose(actor: ShiftControlActor, branchId: string, businessDate: string) {
  return prisma.dayClose.upsert({
    where: { branchId_businessDate: { branchId, businessDate } },
    create: { organizationId: actor.organizationId, branchId, businessDate },
    update: {},
  });
}

/** Ticks "Stock count done" on the close-day checklist. */
export async function markStockCounted(actor: ShiftControlActor, branchId: string) {
  assertShiftManager(actor);
  const branch = await loadBranch(actor, branchId);
  await todayClose(actor, branchId, branch.businessDate);
  await prisma.dayClose.update({ where: { branchId_businessDate: { branchId, businessDate: branch.businessDate } }, data: { stockCountedAt: new Date(), stockCountedById: actor.userId } });
  return { stockCounted: true };
}

/**
 * The day report: sales, payments, discounts, voids, refunds, cash and
 * staff hours.
 */
async function buildDayReport(organizationId: string, branchId: string, businessDate: string, dayStart: Date, cash: { expectedPaise: number; countedPaise: number }) {
  const [orders, payments, bills, voids, refunds, attendance, approvals, notes] = await Promise.all([
    prisma.order.aggregate({ where: { branchId, businessDate, status: { not: "CANCELLED" } }, _sum: { totalAmount: true }, _count: { _all: true } }),
    prisma.billPayment.groupBy({ by: ["method"], where: { branchId, paidAt: { gte: dayStart } }, _sum: { amountPaise: true } }),
    prisma.bill.aggregate({ where: { branchId, businessDate, status: "SETTLED" }, _sum: { discountPaise: true, taxPaise: true }, _count: { _all: true } }),
    prisma.orderItem.count({ where: { voidedAt: { gte: dayStart }, order: { branchId } } }),
    prisma.creditNote.aggregate({ where: { branchId, createdAt: { gte: dayStart } }, _sum: { creditAmountPaise: true }, _count: { _all: true } }),
    prisma.staffAttendance.findMany({ where: { branchId, businessDate }, select: { userId: true, clockInAt: true, clockOutAt: true, breakMinutes: true } }),
    prisma.approvalRequest.groupBy({ by: ["status"], where: { branchId, createdAt: { gte: dayStart } }, _count: { _all: true } }),
    prisma.handoverNote.findMany({ where: { branchId, removedAt: null, createdAt: { gte: dayStart } }, select: { text: true } }),
  ]);

  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(attendance.map((entry) => entry.userId))] } }, select: { id: true, name: true } });
  const now = Date.now();
  const hours = attendance.map((entry) => ({
    name: users.find((user) => user.id === entry.userId)?.name ?? "Staff",
    minutes: Math.max(0, Math.round(((entry.clockOutAt?.getTime() ?? now) - entry.clockInAt.getTime()) / MINUTE) - entry.breakMinutes),
  }));
  const salesPaise = Math.round(Number(orders._sum.totalAmount ?? 0) * 100);

  return {
    businessDate,
    salesPaise,
    orders: orders._count._all,
    averagePaise: orders._count._all ? Math.round(salesPaise / orders._count._all) : 0,
    settledBills: bills._count._all,
    discountsPaise: bills._sum.discountPaise ?? 0,
    taxPaise: bills._sum.taxPaise ?? 0,
    payments: Object.fromEntries(payments.map((entry) => [entry.method.toLowerCase(), entry._sum?.amountPaise ?? 0])),
    voids,
    refunds: { count: refunds._count._all, amountPaise: refunds._sum.creditAmountPaise ?? 0 },
    cash: { expectedPaise: cash.expectedPaise, countedPaise: cash.countedPaise, differencePaise: cash.countedPaise - cash.expectedPaise },
    staffHours: hours,
    approvals: Object.fromEntries(approvals.map((entry) => [entry.status, entry._count._all])),
    notes: notes.map((note) => note.text),
  };
}

/**
 * Closes the day: the checklist must be clear (no open bills, every order
 * handed over, stock counted, a final count for every open drawer). Then
 * every open drawer is closed with its count and the day report is saved.
 */
export async function closeDay(actor: ShiftControlActor, branchId: string, input: CloseDayInput) {
  assertShiftManager(actor);
  const branch = await loadBranch(actor, branchId);
  if (!(await staffCan(actor, "staff.shift.close"))) throw new ShiftControlError("FORBIDDEN", "Your role can’t close the day", 403);

  const existing = await todayClose(actor, branchId, branch.businessDate);
  if (existing.closedAt) throw new ShiftControlError("ALREADY_CLOSED", "Today is already closed", 409);

  const [openBills, live, drawers] = await Promise.all([
    prisma.bill.count({ where: { branchId, status: "OPEN" } }),
    getLiveBoard(actor, branchId),
    openDrawers(branchId),
  ]);
  const unhanded = live?.cards.filter((card) => card.kind === "order").length ?? 0;
  const missingCounts = drawers.filter((drawer) => !input.counts.some((count) => count.shiftId === drawer.id));

  const blockers = [
    openBills ? `${openBills} ${openBills === 1 ? "bill" : "bills"} still open` : null,
    unhanded ? `${unhanded} ${unhanded === 1 ? "order" : "orders"} not handed over` : null,
    existing.stockCountedAt ? null : "stock count not done",
    missingCounts.length ? "cash not counted" : null,
  ].filter((entry): entry is string => Boolean(entry));
  if (blockers.length) throw new ShiftControlError("NOT_READY", `Still to do: ${blockers.join(", ")}.`, 409);

  const shiftActor = { userId: actor.userId, role: actor.role, organizationId: actor.organizationId, branchIds: actor.branchIds };
  for (const drawer of drawers) {
    const count = input.counts.find((entry) => entry.shiftId === drawer.id)!;
    await closeShift(shiftActor, drawer.id, { countedCash: count.countedPaise / 100, expenses: [], note: input.note ?? "Closed from Shift control" });
  }

  const expectedPaise = drawers.reduce((sum, drawer) => sum + drawer.expectedPaise, 0);
  const countedPaise = input.counts.filter((count) => drawers.some((drawer) => drawer.id === count.shiftId)).reduce((sum, count) => sum + count.countedPaise, 0);
  const report = await buildDayReport(actor.organizationId, branchId, branch.businessDate, branch.dayStart, { expectedPaise, countedPaise });

  await prisma.dayClose.update({
    where: { id: existing.id },
    data: {
      closedAt: new Date(),
      closedById: actor.userId,
      finalCashPaise: countedPaise,
      expectedCashPaise: expectedPaise,
      variancePaise: countedPaise - expectedPaise,
      note: input.note ?? null,
      report: report as Prisma.InputJsonValue,
    },
  });
  await logStaffActivity({
    organizationId: actor.organizationId,
    actorId: actor.userId,
    kind: "cash",
    branchId,
    message: `Closed the day · sales ${rupees(report.salesPaise)} · cash ${countedPaise === expectedPaise ? "matched" : `${countedPaise > expectedPaise ? "over" : "short"} by ${rupees(Math.abs(countedPaise - expectedPaise))}`}`,
  });

  return report;
}

// ─── Staff app inbox ────────────────────────────────────────────────────

/** The signed-in staff member's messages (latest 30) and unread count. */
export async function getMyMessages(userId: string) {
  const [messages, unread] = await Promise.all([
    prisma.staffMessage.findMany({ where: { toUserId: userId, createdAt: { gte: new Date(Date.now() - 2 * 24 * 60 * MINUTE) } }, orderBy: { createdAt: "desc" }, take: 30 }),
    prisma.staffMessage.count({ where: { toUserId: userId, readAt: null } }),
  ]);
  const senders = await prisma.user.findMany({ where: { id: { in: [...new Set(messages.map((message) => message.fromId))] } }, select: { id: true, name: true } });
  return {
    unread,
    messages: messages.map((message) => ({
      id: message.id,
      kind: message.kind,
      text: message.text,
      from: senders.find((sender) => sender.id === message.fromId)?.name ?? "Manager",
      createdAt: message.createdAt.toISOString(),
      read: Boolean(message.readAt),
      orderId: message.orderId,
      tableId: message.tableId,
    })),
  };
}

/** Marks messages read (all when no IDs). */
export async function markMyMessagesRead(userId: string, ids?: string[]) {
  const result = await prisma.staffMessage.updateMany({ where: { toUserId: userId, readAt: null, ...(ids?.length ? { id: { in: ids } } : {}) }, data: { readAt: new Date() } });
  return { marked: result.count };
}
