import { prisma } from "@morfikos/database";
import { getLiveBoard, type LiveCard } from "../live-orders/service.js";
import { calculateShiftCash } from "../shifts/service.js";
import { getStaffBoard } from "../staff/service.js";
import { addDays } from "../staff/time.js";
import { assertShiftManager, ShiftControlError, firstName, loadBranch, rupees, settingsOf, todayAt, type ShiftControlActor } from "./common.js";

const MINUTE = 60_000;
/** A table that's been seated this long shows up in "Needs attention". */
const LONG_SEATED_MINUTES = 90;
/** A booking this soon on a seated table makes a long stay urgent. */
const NEXT_BOOKING_WINDOW_MINUTES = 60;
/** Guest calls unanswered this long show up. */
const GUEST_CALL_MINUTES = 2;
/** Kitchen tickets older than this count as slow. */
const SLOW_TICKET_MINUTES = 15;

/** One action button on an alert. The page runs it. */
export type AlertAction =
  | { label: string; variant: "primary" | "secondary" | "ghost"; type: "rush"; orderId: string }
  | { label: string; variant: "primary" | "secondary" | "ghost"; type: "message"; toUserId: string; text: string; kind: "message" | "call"; tableId?: string; orderId?: string; serviceRequestId?: string }
  | { label: string; variant: "primary" | "secondary" | "ghost"; type: "cover"; fromUserId: string; toUserId: string }
  | { label: string; variant: "primary" | "secondary" | "ghost"; type: "tel"; phone: string }
  | { label: string; variant: "primary" | "secondary" | "ghost"; type: "link"; href: string };

export interface AttentionItem {
  id: string;
  tone: "danger" | "warning";
  title: string;
  detail: string;
  actions: AlertAction[];
}

/** "1 h 25" / "45 min". */
function duration(minutes: number): string {
  const whole = Math.max(0, Math.floor(minutes));
  return whole >= 60 ? `${Math.floor(whole / 60)} h ${String(whole % 60).padStart(2, "0")}` : `${whole} min`;
}

/** "7:30 pm" in the outlet's time zone. */
function clock(at: Date, timezone: string): string {
  return at.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: timezone }).replace(/\s?([AP]M)$/i, (_, suffix: string) => ` ${suffix.toLowerCase()}`);
}

/**
 * Everything "Run tonight's shift" shows for one outlet, live.
 *
 * @param actor - Manager or owner.
 * @param branchId - The outlet.
 */
export async function getShiftBoard(actor: ShiftControlActor, branchId: string) {
  assertShiftManager(actor);
  const branch = await loadBranch(actor, branchId);
  const { now, dayStart, timezone, businessDate } = branch;
  const nowMs = now.getTime();
  const dayEnd = new Date(dayStart.getTime() + 24 * 60 * MINUTE);
  const lastWeekDate = addDays(businessDate, -7);

  const [
    me,
    live,
    staffBoard,
    salesToday,
    salesLastWeek,
    activeOrders,
    tables,
    tickets,
    readyToday,
    soldOut,
    calls,
    stockAlerts,
    approvals,
    openShifts,
    lastCount,
    drawerOpens,
    reservations,
    notes,
    dayClose,
    openBills,
  ] = await Promise.all([
    prisma.user.findUnique({ where: { id: actor.userId }, select: { name: true } }),
    getLiveBoard(actor, branchId),
    getStaffBoard(actor, branchId),
    prisma.order.aggregate({ where: { branchId, businessDate, status: { not: "CANCELLED" } }, _sum: { totalAmount: true }, _count: { _all: true } }),
    prisma.order.aggregate({ where: { branchId, businessDate: lastWeekDate, status: { not: "CANCELLED" } }, _sum: { totalAmount: true } }),
    prisma.order.findMany({
      where: { branchId, status: { in: ["OPEN", "BILLED"] } },
      select: { id: true, orderNumber: true, tableId: true, guestCount: true, totalAmount: true, createdAt: true, rushedAt: true, createdById: true, table: { select: { id: true, name: true, waiterId: true } } },
    }),
    prisma.diningTable.findMany({ where: { branchId, isActive: true }, select: { id: true, name: true, waiterId: true, floorId: true, floor: { select: { id: true, name: true } } } }),
    prisma.kitchenTicket.findMany({ where: { branchId, status: { in: ["OPEN", "IN_PROGRESS"] } }, select: { createdAt: true } }),
    prisma.kitchenTicket.findMany({ where: { branchId, readyAt: { gte: dayStart } }, select: { createdAt: true, readyAt: true } }),
    prisma.branchMenuItem.findMany({ where: { branchId, isAvailable: false, menuItem: { isActive: true } }, orderBy: { updatedAt: "asc" }, select: { menuItemId: true, updatedAt: true, autoUnavailableAt: true, menuItem: { select: { name: true } } }, take: 20 }),
    prisma.serviceRequest.findMany({ where: { branchId, status: "OPEN" }, orderBy: { createdAt: "asc" }, select: { id: true, type: true, createdAt: true, tableId: true } }),
    prisma.stockAlert.findMany({
      where: { branchId, status: "ACTIVE" },
      orderBy: { createdAt: "asc" },
      take: 5,
      select: { id: true, type: true, quantity: true, inventoryItemId: true, inventoryItem: { select: { name: true, unit: true } } },
    }),
    prisma.approvalRequest.findMany({ where: { branchId, status: "pending" }, orderBy: { createdAt: "asc" }, take: 20 }),
    prisma.shift.findMany({ where: { branchId, status: "OPEN" }, orderBy: { openedAt: "asc" }, select: { id: true, shiftNumber: true, openedAt: true, openingCashPaise: true, staff: { select: { name: true } }, openedBy: { select: { name: true } } } }),
    prisma.cashCount.findFirst({ where: { branchId, createdAt: { gte: dayStart } }, orderBy: { createdAt: "desc" } }),
    prisma.staffActivity.findMany({ where: { branchId, kind: "cash", createdAt: { gte: dayStart } }, orderBy: { createdAt: "desc" }, select: { actorName: true, createdAt: true } }),
    prisma.tableReservation.findMany({
      where: { branchId, reservedFor: { gte: new Date(nowMs - 30 * MINUTE), lt: dayEnd }, status: { in: ["pending", "booked", "arrived", "seated"] } },
      orderBy: { reservedFor: "asc" },
      take: 12,
      select: { id: true, guestName: true, guests: true, reservedFor: true, status: true, note: true, tableId: true, table: { select: { name: true } } },
    }),
    prisma.handoverNote.findMany({ where: { branchId, removedAt: null, createdAt: { gte: new Date(nowMs - 3 * 24 * 60 * MINUTE) } }, orderBy: { createdAt: "asc" }, take: 30 }),
    prisma.dayClose.findUnique({ where: { branchId_businessDate: { branchId, businessDate } } }),
    prisma.bill.findMany({ where: { branchId, status: "OPEN" }, select: { id: true, totalPaise: true, paidPaise: true, table: { select: { name: true } }, orders: { select: { id: true, orderNumber: true }, take: 1 } } }),
  ]);

  if (!live) throw new ShiftControlError("BRANCH_NOT_FOUND", "Outlet not found", 404);
  const names = new Map<string, string>();
  for (const person of staffBoard.people) names.set(person.userId, person.name);
  const missingIds = [...new Set([...approvals.map((entry) => entry.requestedById), ...notes.map((note) => note.createdById)].filter((id) => !names.has(id)))];
  if (missingIds.length) {
    for (const user of await prisma.user.findMany({ where: { id: { in: missingIds } }, select: { id: true, name: true } })) names.set(user.id, user.name);
  }
  const nameOf = (id: string | null | undefined) => (id ? (names.get(id) ?? "Someone") : "Someone");

  // ── Staff on shift ─────────────────────────────────────────────────
  const floors = [...new Map(tables.filter((table) => table.floor).map((table) => [table.floor!.id, table.floor!.name])).entries()].map(([id, name]) => ({ id, name }));
  const tablesOf = (userId: string) => tables.filter((table) => table.waiterId === userId);
  const relevant = staffBoard.people.filter((person) => person.status === "active" && ["on_shift", "on_break", "late", "not_started", "clocked_out", "absent"].includes(person.statusNow.code));
  const staff = relevant.map((person) => {
    const status = person.statusNow;
    const isWaiter = person.role?.key === "waiter" || person.loginRole === "waiter";
    const mine = tablesOf(person.userId);
    const myFloors = [...new Set(mine.map((table) => table.floorId).filter(Boolean))];
    const section = mine.length === 0 ? null : floors.length > 1 && myFloors.length === floors.length ? "all" : (myFloors[0] ?? null);
    let line: string;
    let tone: "muted" | "warning" | "success" = "muted";
    switch (status.code) {
      case "on_shift":
        line = `On shift since ${clock(new Date(status.since), timezone)}`;
        break;
      case "on_break":
        line = `On break · ${status.breakMinutes} min`;
        tone = "warning";
        break;
      case "late":
        line = `Late · not clocked in (due ${status.due})`;
        tone = "warning";
        break;
      case "absent":
        line = `Didn’t come in (due ${status.due})`;
        tone = "warning";
        break;
      case "not_started":
        line = `Starts at ${status.due}`;
        break;
      default:
        line = "Clocked out";
    }
    return {
      userId: person.userId,
      name: person.name,
      phone: person.phone,
      role: person.role?.name ?? "Staff",
      isWaiter,
      code: status.code,
      line: `${person.role?.name ?? "Staff"} · ${line}`,
      tone,
      section,
      tables: mine.map((table) => table.name),
      canBreak: status.code === "on_shift" || status.code === "on_break",
      onBreak: status.code === "on_break",
    };
  });
  staff.sort((a, b) => {
    const rank = (code: string) => ["on_shift", "on_break", "late", "absent", "not_started", "clocked_out"].indexOf(code);
    return rank(a.code) - rank(b.code) || a.name.localeCompare(b.name);
  });
  const expectedIn = staff.filter((person) => ["on_shift", "on_break", "late", "absent"].includes(person.code));
  const inNow = staff.filter((person) => person.code === "on_shift" || person.code === "on_break");
  const notIn = expectedIn.filter((person) => person.code === "late" || person.code === "absent");
  const onFloorWaiters = staff.filter((person) => person.isWaiter && person.code === "on_shift");

  /** The waiter to send to a table: its own waiter if on shift, else anyone on the floor. */
  const waiterFor = (tableWaiterId: string | null | undefined) => {
    const own = tableWaiterId ? staff.find((person) => person.userId === tableWaiterId && person.code === "on_shift") : null;
    return own ?? onFloorWaiters[0] ?? null;
  };

  // ── Orders to watch ────────────────────────────────────────────────
  const rushed = new Map(activeOrders.map((order) => [order.id, Boolean(order.rushedAt)]));
  const orderCards = live.cards.filter((card) => card.kind === "order");
  const ageOf = (card: LiveCard) => (nowMs - new Date(card.placedAt).getTime()) / MINUTE;
  const watch = orderCards
    .filter((card) => card.stage !== "ready" && (card.late || ageOf(card) >= card.targetMinutes * 0.75))
    .sort((a, b) => b.lateByMinutes - a.lateByMinutes || ageOf(b) - ageOf(a))
    .slice(0, 6)
    .map((card) => {
      const order = activeOrders.find((entry) => entry.id === card.id);
      const waiter = waiterFor(order?.table?.waiterId ?? order?.createdById);
      return {
        orderId: card.id,
        number: card.number,
        meta: [card.tableName ? `Table ${card.tableName.replace(/^T/i, "")}` : card.channel === "delivery" ? "Delivery" : card.channel === "pickup" ? "Pickup" : "Counter", card.staffName ?? card.guestName].filter(Boolean).join(" · "),
        items: card.items.map((item) => `${item.quantity}× ${item.name}`).join(", "),
        minutes: Math.floor(ageOf(card)),
        targetMinutes: card.targetMinutes,
        late: card.late,
        lateBy: card.lateByMinutes,
        rushed: rushed.get(card.id) ?? false,
        waiter: waiter ? { userId: waiter.userId, name: waiter.name } : null,
        tableName: card.tableName,
      };
    });
  const lateOrders = orderCards.filter((card) => card.late && !rushed.get(card.id));

  // ── Needs attention ────────────────────────────────────────────────
  const attention: AttentionItem[] = [];

  for (const card of lateOrders.slice(0, 3)) {
    attention.push({
      id: `late-${card.id}`,
      tone: "danger",
      title: `${card.number} is ${card.lateByMinutes} min over target`,
      detail: [card.tableName ? `Table ${card.tableName.replace(/^T/i, "")}` : null, card.items.slice(0, 2).map((item) => item.name.toLowerCase()).join(" and ")].filter(Boolean).join(" · "),
      actions: [{ label: "Rush", variant: "secondary", type: "rush", orderId: card.id }],
    });
  }

  const bookingsByTable = new Map<string, Date>();
  for (const booking of reservations) {
    if (booking.tableId && ["pending", "booked", "arrived"].includes(booking.status) && !bookingsByTable.has(booking.tableId)) bookingsByTable.set(booking.tableId, booking.reservedFor);
  }
  for (const order of activeOrders) {
    if (!order.table) continue;
    const seated = (nowMs - order.createdAt.getTime()) / MINUTE;
    const next = bookingsByTable.get(order.table.id);
    const nextSoon = next && next.getTime() - nowMs < NEXT_BOOKING_WINDOW_MINUTES * MINUTE;
    if (seated < LONG_SEATED_MINUTES && !(nextSoon && seated > 45)) continue;
    const waiter = waiterFor(order.table.waiterId);
    attention.push({
      id: `stay-${order.id}`,
      tone: nextSoon ? "danger" : "warning",
      title: `${order.table.name} seated for ${duration(seated)}`,
      detail: [order.guestCount ? `${order.guestCount} guests` : null, next ? `next booking on ${order.table.name} at ${clock(next, timezone)}` : "no booking after"].filter(Boolean).join(" · "),
      actions: waiter
        ? [{ label: "Ask for bill", variant: "secondary", type: "message", kind: "call", toUserId: waiter.userId, tableId: order.table.id, orderId: order.id, text: `${order.table.name}: please offer the bill${next ? ` (booking at ${clock(next, timezone)})` : ""}` }]
        : [],
    });
  }

  const tableById = new Map(tables.map((table) => [table.id, table]));
  for (const call of calls) {
    const table = tableById.get(call.tableId);
    const waiting = (nowMs - call.createdAt.getTime()) / MINUTE;
    if (waiting < GUEST_CALL_MINUTES) continue;
    const waiter = waiterFor(table?.waiterId);
    const what = call.type === "BILL" ? "Bill request" : call.type === "WATER" ? "Water request" : "Guest call";
    attention.push({
      id: `call-${call.id}`,
      tone: waiting > 5 ? "danger" : "warning",
      title: `${what} from ${table?.name ?? "a table"} · ${duration(waiting)}`,
      detail: "Nobody has answered yet",
      actions: waiter
        ? [{ label: `Send ${firstName(waiter.name)}`, variant: "secondary", type: "message", kind: "call", toUserId: waiter.userId, tableId: call.tableId, serviceRequestId: call.id, text: `${table?.name ?? "A table"}: ${what.toLowerCase()} waiting ${duration(waiting)}` }]
        : [],
    });
  }

  for (const person of notIn) {
    const cover = person.isWaiter && person.tables.length ? onFloorWaiters.find((other) => other.userId !== person.userId) : null;
    const actions: AlertAction[] = [];
    if (person.phone) actions.push({ label: "Call", variant: "ghost", type: "tel", phone: person.phone });
    if (cover) actions.push({ label: `Cover with ${firstName(cover.name)}`, variant: "secondary", type: "cover", fromUserId: person.userId, toUserId: cover.userId });
    attention.push({
      id: `staff-${person.userId}`,
      tone: "warning",
      title: `${firstName(person.name)} hasn’t clocked in`,
      detail: `${person.line.split(" · ").slice(1).join(" · ")}${person.tables.length ? ` · ${person.tables.length} tables` : ""}`,
      actions,
    });
  }

  if (stockAlerts.length) {
    const lines = await prisma.purchaseLine.findMany({
      where: { inventoryItemId: { in: stockAlerts.map((alert) => alert.inventoryItemId) }, purchase: { branchId } },
      orderBy: { purchase: { createdAt: "desc" } },
      select: { inventoryItemId: true, purchase: { select: { supplier: { select: { name: true, phone: true } } } } },
    }).catch(() => []);
    for (const alert of stockAlerts) {
      const supplier = lines.find((line) => line.inventoryItemId === alert.inventoryItemId)?.purchase.supplier;
      const out = alert.type === "OUT_OF_STOCK";
      attention.push({
        id: `stock-${alert.id}`,
        tone: out ? "danger" : "warning",
        title: out ? `${alert.inventoryItem.name} has run out` : `${alert.inventoryItem.name} is running low`,
        detail: `${Number(alert.quantity)} ${String(alert.inventoryItem.unit).toLowerCase()} left${supplier ? ` · supplier ${supplier.name}` : ""}`,
        actions: [
          ...(supplier?.phone ? [{ label: "Call supplier", variant: "ghost" as const, type: "tel" as const, phone: supplier.phone }] : []),
          { label: "Open stock", variant: "secondary", type: "link", href: "/recipes-stock" },
        ],
      });
    }
  }

  attention.sort((a, b) => (a.tone === b.tone ? 0 : a.tone === "danger" ? -1 : 1));

  // ── Tiles ──────────────────────────────────────────────────────────
  const salesPaise = Math.round(Number(salesToday._sum.totalAmount ?? 0) * 100);
  const lastWeekPaise = Math.round(Number(salesLastWeek._sum.totalAmount ?? 0) * 100);
  const targetPaise = typeof branch.settings.salesTargetPaise === "number" ? branch.settings.salesTargetPaise : null;
  const diningTables = tables.filter((table) => table.name !== "Takeaway");
  const busyTables = activeOrders.filter((order) => order.tableId);
  const busyTableIds = new Set(busyTables.map((order) => order.tableId));

  // ── Cash & drawer ──────────────────────────────────────────────────
  const drawers = await Promise.all(
    openShifts.map(async (shift) => {
      const cash = await calculateShiftCash(prisma, shift.id, shift.openingCashPaise);
      return {
        shiftId: shift.id,
        name: `Drawer ${shift.shiftNumber}`,
        staffName: shift.staff?.name ?? shift.openedBy?.name ?? "",
        openedAt: shift.openedAt.toISOString(),
        openedAtLabel: clock(shift.openedAt, timezone),
        openingPaise: shift.openingCashPaise,
        expectedPaise: cash.expectedCashPaise,
      };
    }),
  );
  const expectedCashPaise = drawers.reduce((sum, drawer) => sum + drawer.expectedPaise, 0);

  // ── Kitchen ────────────────────────────────────────────────────────
  const prepMinutes = readyToday.map((ticket) => (ticket.readyAt!.getTime() - ticket.createdAt.getTime()) / MINUTE).filter((value) => value >= 0 && value < 180);
  const avgPrep = prepMinutes.length ? Math.round(prepMinutes.reduce((sum, value) => sum + value, 0) / prepMinutes.length) : null;

  // ── Timeline ───────────────────────────────────────────────────────
  type Event = { at: Date; title: string; detail: string };
  const events: Event[] = [{ at: todayAt(dayStart, branch.opensAt), title: "Opens", detail: `${branch.name} opens` }];
  for (const shift of await prisma.shift.findMany({ where: { branchId, openedAt: { gte: dayStart } }, select: { openedAt: true, closedAt: true, openingCashPaise: true, shiftNumber: true, openedBy: { select: { name: true } } } })) {
    events.push({ at: shift.openedAt, title: `Drawer ${shift.shiftNumber} opened`, detail: `${firstName(shift.openedBy?.name ?? "")} · cash ${rupees(shift.openingCashPaise)}` });
    if (shift.closedAt) events.push({ at: shift.closedAt, title: `Drawer ${shift.shiftNumber} closed`, detail: "Cash counted" });
  }
  const attendance = await prisma.staffAttendance.findMany({ where: { branchId, clockInAt: { gte: dayStart } }, select: { userId: true, clockInAt: true, clockOutAt: true, breaks: true } });
  for (const entry of attendance) {
    const who = firstName(nameOf(entry.userId));
    events.push({ at: entry.clockInAt, title: `${who} clocked in`, detail: "Signed in on the staff app" });
    for (const brk of (entry.breaks as { start: string; end: string | null }[] | null) ?? []) {
      const start = new Date(brk.start);
      const minutes = Math.round(((brk.end ? new Date(brk.end).getTime() : nowMs) - start.getTime()) / MINUTE);
      events.push({ at: start, title: `${who} on break`, detail: brk.end ? `${minutes} min` : `${minutes} min so far` });
    }
    if (entry.clockOutAt) events.push({ at: entry.clockOutAt, title: `${who} clocked out`, detail: "Shift over" });
  }
  for (const person of staff.filter((entry) => entry.code === "not_started")) {
    const due = person.line.match(/Starts at (\d{1,2}:\d{2})/)?.[1];
    if (due) events.push({ at: todayAt(dayStart, due.padStart(5, "0")), title: `${firstName(person.name)}’s shift starts`, detail: person.role });
  }
  for (const booking of reservations.filter((entry) => entry.reservedFor.getTime() > nowMs)) {
    events.push({ at: booking.reservedFor, title: `Booking · ${booking.guestName}`, detail: `${booking.guests} guests${booking.table ? ` · ${booking.table.name}` : ""}` });
  }
  events.push({ at: todayAt(dayStart, branch.closesAt), title: "Close", detail: "Cash count and handover" });
  events.sort((a, b) => a.at.getTime() - b.at.getTime());
  const nextIndex = events.findIndex((event) => event.at.getTime() > nowMs);
  const timeline = events.slice(-14).map((event) => ({
    at: event.at.toISOString(),
    label: clock(event.at, timezone),
    title: event.title,
    detail: event.detail,
    done: event.at.getTime() <= nowMs,
    next: nextIndex >= 0 && event === events[nextIndex],
  }));

  // ── Close-day checklist ────────────────────────────────────────────
  const notHandedOver = live.cards
    .filter((card) => card.kind === "order")
    .map((card) => ({ orderId: card.id, number: card.number, label: `${card.number} · ${card.tableName ?? card.channel}`, stage: card.stage }));

  return {
    generatedAt: now.toISOString(),
    branch: { id: branch.id, name: branch.name, opensAt: branch.opensAt, closesAt: branch.closesAt, businessDate },
    manager: me?.name ?? "",
    attention,
    approvals: approvals.map((entry) => ({
      id: entry.id,
      kind: entry.kind,
      title: entry.title,
      reason: entry.reason,
      amountPaise: entry.amountPaise,
      requestedBy: nameOf(entry.requestedById),
      createdAt: entry.createdAt.toISOString(),
    })),
    tiles: {
      salesPaise,
      targetPaise,
      lastWeekPaise,
      orders: salesToday._count._all,
      openTables: busyTableIds.size,
      totalTables: diningTables.length,
      guests: busyTables.reduce((sum, order) => sum + (order.guestCount ?? 0), 0),
      runningPaise: Math.round(busyTables.reduce((sum, order) => sum + Number(order.totalAmount), 0) * 100),
      lateOrders: lateOrders.length,
      staffIn: inNow.length,
      staffExpected: expectedIn.length,
      notIn: notIn.map((person) => firstName(person.name)),
      expectedCashPaise,
      drawerOpens: drawerOpens.length,
    },
    orders: watch,
    kitchen: {
      inQueue: tickets.length,
      avgPrepMinutes: avgPrep,
      slow: tickets.filter((ticket) => nowMs - ticket.createdAt.getTime() > SLOW_TICKET_MINUTES * MINUTE).length,
      soldOut: soldOut.map((entry) => ({
        menuItemId: entry.menuItemId,
        name: entry.menuItem.name,
        since: `since ${clock(entry.autoUnavailableAt ?? entry.updatedAt, timezone)}`,
        auto: Boolean(entry.autoUnavailableAt),
      })),
    },
    timeline,
    staff,
    sections: floors,
    cash: {
      drawers,
      expectedPaise: expectedCashPaise,
      lastCount: lastCount
        ? { countedPaise: lastCount.countedPaise, differencePaise: lastCount.differencePaise, at: clock(lastCount.createdAt, timezone), by: nameOf(lastCount.createdById) }
        : null,
      drawerOpens: { count: drawerOpens.length, last: drawerOpens[0] ? `${firstName(drawerOpens[0].actorName)} ${clock(drawerOpens[0].createdAt, timezone)}` : null },
    },
    reservations: reservations.map((booking) => {
      const occupied = booking.status === "booked" && booking.tableId !== null && busyTableIds.has(booking.tableId);
      return {
        id: booking.id,
        at: clock(booking.reservedFor, timezone),
        name: `${booking.guestName} · ${booking.guests}`,
        detail: [booking.table ? `Table ${booking.table.name.replace(/^T/i, "")}` : "No table yet", occupied ? "still occupied" : booking.note].filter(Boolean).join(" · "),
        status: booking.status === "seated" ? "Seated" : occupied ? "Pending" : "Confirmed",
        tone: booking.status === "seated" ? "success" : occupied ? "warning" : "primary",
      };
    }),
    notes: notes.map((note) => ({ id: note.id, text: note.text, by: `${firstName(nameOf(note.createdById))} · ${clock(note.createdAt, timezone)}`, mine: note.createdById === actor.userId })),
    close: {
      closed: dayClose?.closedAt ? { at: clock(dayClose.closedAt, timezone), by: nameOf(dayClose.closedById), report: dayClose.report } : null,
      openBills: openBills.map((bill) => ({ billId: bill.id, orderId: bill.orders[0]?.id ?? null, label: `${bill.table?.name ?? bill.orders[0]?.orderNumber ?? "Bill"} · ${rupees(bill.totalPaise - bill.paidPaise)} due` })),
      notHandedOver,
      stockCounted: Boolean(dayClose?.stockCountedAt),
      drawers,
    },
  };
}

export type ShiftBoard = Awaited<ReturnType<typeof getShiftBoard>>;
export { settingsOf };
