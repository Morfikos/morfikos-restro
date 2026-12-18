import { createPrismaClient } from "@morfikos/database";
import type { AddTablesInput, CreateReservationInput, LiveTableStatus, QrDesign, UpdateLiveTableInput, UpdateReservationInput } from "@morfikos/validation";

import { getBusinessDate } from "../../utils/branch-time.js";

/**
 * Live floor: the floor map with each table's status (free, eating, bill
 * asked, reserved, out of service), who's sitting there and for how long,
 * the running bill, reservations, QR scans, and the numbers and "needs
 * attention" list from the design. Also the table actions, adding tables,
 * reservations and the saved QR design.
 */

const prisma = createPrismaClient();

/** Orders still running at a table. */
const ACTIVE_ORDER_STATUSES = ["OPEN", "BILLED"] as const;

/** A stay longer than this is flagged "Long stay". */
const LONG_STAY_MINUTES = 75;
/** A bill waiting longer than this is flagged. */
const BILL_WAIT_MINUTES = 10;
/** A table shows as reserved from this long before the booking… */
const RESERVED_BEFORE_MINUTES = 60;
/** …until this long after (guest late). */
const RESERVED_AFTER_MINUTES = 30;
/** "Booked next" shows for bookings within this many hours. */
const BOOKED_NEXT_HOURS = 3;
/** QR scans are counted over this many days. */
const SCAN_WINDOW_DAYS = 30;

/** Roles that can be assigned tables. */
const WAITER_ROLES = ["owner", "manager", "waiter"] as const;

/** The design's default QR look. */
export const DEFAULT_QR_DESIGN: QrDesign = {
  dotStyle: "square",
  eyeFrame: "sharp",
  eyeBall: "sharp",
  qrColor: "#1f1d2b",
  eyeColor: "#4433aa",
  background: "#ffffff",
  quietZone: "standard",
  showInitial: true,
};

/** The signed-in user, as the live floor needs it. */
export interface LiveFloorActor {
  userId: string;
  organizationId: string;
  branchIds: string[];
}

export const LiveFloorErrorCode = {
  BRANCH_NOT_FOUND: "BRANCH_NOT_FOUND",
  TABLE_NOT_FOUND: "TABLE_NOT_FOUND",
  TABLE_NAME_CONFLICT: "TABLE_NAME_CONFLICT",
  TABLE_BUSY: "TABLE_BUSY",
  FLOOR_NOT_FOUND: "FLOOR_NOT_FOUND",
  WAITER_NOT_FOUND: "WAITER_NOT_FOUND",
  RESERVATION_NOT_FOUND: "RESERVATION_NOT_FOUND",
} as const;

/** A known live floor error with a message for the owner. */
export class LiveFloorError extends Error {
  constructor(
    public readonly code: (typeof LiveFloorErrorCode)[keyof typeof LiveFloorErrorCode],
    message: string,
  ) {
    super(message);
    this.name = "LiveFloorError";
  }
}

/**
 * The branch, if the user can see it.
 *
 * @param actor - The user.
 * @param branchId - The branch.
 * @returns The branch.
 * @throws LiveFloorError If not found or not allowed.
 */
async function loadBranch(actor: LiveFloorActor, branchId: string) {
  const branch = actor.branchIds.includes(branchId)
    ? await prisma.branch.findFirst({
        where: { id: branchId, organizationId: actor.organizationId, status: "active" },
        select: { id: true, name: true, timezone: true, businessDayCutoff: true, settings: true, organization: { select: { name: true } } },
      })
    : null;

  if (!branch) {
    throw new LiveFloorError(LiveFloorErrorCode.BRANCH_NOT_FOUND, "Branch not found");
  }

  return branch;
}

/**
 * A table of the branch.
 *
 * @param branchId - The branch.
 * @param tableId - The table.
 * @returns The table.
 * @throws LiveFloorError If not found.
 */
async function loadTable(branchId: string, tableId: string) {
  const table = await prisma.diningTable.findFirst({ where: { id: tableId, branchId, isActive: true }, select: { id: true, name: true } });

  if (!table) {
    throw new LiveFloorError(LiveFloorErrorCode.TABLE_NOT_FOUND, "Table not found");
  }

  return table;
}

/**
 * Minutes between two instants.
 *
 * @param from - Earlier.
 * @param to - Later.
 * @returns Whole minutes.
 */
const minutesBetween = (from: Date, to: Date) => Math.max(0, Math.floor((to.getTime() - from.getTime()) / 60_000));

/**
 * Builds the guest link a table QR (or the main QR) opens.
 *
 * @param path - "/t/<code>" or "/m/<branchId>".
 * @returns The absolute link.
 */
export function guestLink(path: string): string {
  // The guest app (QR menu). GUEST_APP_URL in production, e.g. https://menu.example.com.
  return `${process.env.GUEST_APP_URL ?? process.env.WEB_APP_URL ?? "http://localhost:5176"}${path}`;
}

/**
 * Everything the Live floor tab shows for a branch.
 *
 * @param actor - The user.
 * @param branchId - The branch.
 * @returns Floors, tables with live status, objects, stats, attention list, waiters.
 */
export async function getLiveFloor(actor: LiveFloorActor, branchId: string) {
  const branch = await loadBranch(actor, branchId);
  const now = new Date();
  const businessDate = getBusinessDate(branch.timezone, branch.businessDayCutoff, now);
  const scanSince = new Date(now.getTime() - SCAN_WINDOW_DAYS * 86_400_000);
  const dayStart = new Date(now.getTime() - 12 * 3_600_000);
  const dayEnd = new Date(now.getTime() + 24 * 3_600_000);

  const [floors, tables, reservations, scanCounts, lastScans, sessions, sales, waiters] = await Promise.all([
    prisma.floor.findMany({
      where: { branchId, isActive: true },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        width: true,
        height: true,
        backgroundImageUrl: true,
        objects: { select: { id: true, type: true, label: true, positionX: true, positionY: true, width: true, height: true, rotation: true } },
      },
    }),
    prisma.diningTable.findMany({
      where: { branchId, isActive: true },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        seats: true,
        shape: true,
        floorId: true,
        positionX: true,
        positionY: true,
        width: true,
        height: true,
        rotation: true,
        qrCode: true,
        outOfService: true,
        cleaningNeededAt: true,
        waiter: { select: { id: true, name: true } },
        orders: {
          where: { status: { in: [...ACTIVE_ORDER_STATUSES] }, mergedIntoId: null },
          orderBy: { createdAt: "desc" },
          take: 1,
          select: {
            id: true,
            orderNumber: true,
            status: true,
            guestCount: true,
            totalAmount: true,
            createdAt: true,
            createdBy: { select: { name: true } },
            bill: { select: { id: true, createdAt: true, status: true } },
            items: {
              where: { voidedAt: null },
              orderBy: { lineNumber: "asc" },
              select: { name: true, variantName: true, quantity: true, lineSubtotal: true },
            },
          },
        },
      },
    }),
    prisma.tableReservation.findMany({
      where: { branchId, status: { in: ["pending", "booked", "arrived"] }, reservedFor: { gte: dayStart, lte: dayEnd } },
      orderBy: { reservedFor: "asc" },
      select: { id: true, tableId: true, guestName: true, guestPhone: true, guests: true, reservedFor: true, durationMinutes: true, note: true },
    }),
    prisma.qrScan.groupBy({ by: ["tableId"], where: { branchId, scannedAt: { gte: scanSince } }, _count: { _all: true } }),
    prisma.qrScan.groupBy({ by: ["tableId"], where: { branchId }, _max: { scannedAt: true } }),
    prisma.tableSession.findMany({ where: { branchId, status: "OPEN", billRequestedAt: { not: null } }, select: { tableId: true, billRequestedAt: true } }),
    prisma.invoice.aggregate({ where: { branchId, businessDate }, _sum: { totalPaise: true } }),
    prisma.user.findMany({
      where: {
        role: { in: [...WAITER_ROLES] },
        memberships: {
          some: {
            organizationId: actor.organizationId,
            status: "active",
            branchRoles: { some: { OR: [{ branchId: null }, { branchId }] } },
          },
        },
      },
      orderBy: { name: "asc" },
      select: { id: true, name: true, role: true },
    }),
  ]);

  const scansByTable = new Map(scanCounts.map((row) => [row.tableId, row._count._all]));
  const lastScanByTable = new Map(lastScans.map((row) => [row.tableId, row._max.scannedAt]));
  const billAskedByTable = new Map(sessions.map((session) => [session.tableId, session.billRequestedAt!]));

  const liveTables = tables.map((table) => {
    const order = table.orders[0] ?? null;
    const tableReservations = reservations.filter((reservation) => reservation.tableId === table.id);
    // The booking this table is held for now (an hour before to 30 min after).
    const current = tableReservations.find((reservation) => {
      const offset = (reservation.reservedFor.getTime() - now.getTime()) / 60_000;
      return offset <= RESERVED_BEFORE_MINUTES && offset >= -RESERVED_AFTER_MINUTES;
    });
    const next = tableReservations.find((reservation) => reservation.reservedFor > now && reservation.id !== current?.id) ?? null;

    const billAskedAt = order ? (order.status === "BILLED" ? (order.bill?.createdAt ?? null) : (billAskedByTable.get(table.id) ?? null)) : null;

    let status: LiveTableStatus = "free";
    if (table.outOfService) status = "out_of_service";
    else if (order) status = billAskedAt ? "bill_asked" : "eating";
    else if (current) status = "reserved";

    const seatedMinutes = order ? minutesBetween(order.createdAt, now) : null;

    return {
      id: table.id,
      name: table.name,
      seats: table.seats,
      shape: table.shape,
      floorId: table.floorId,
      positionX: table.positionX,
      positionY: table.positionY,
      width: table.width,
      height: table.height,
      rotation: table.rotation,
      waiter: table.waiter,
      status,
      needsCleaning: Boolean(table.cleaningNeededAt) && !order,
      cleaningSince: table.cleaningNeededAt,
      order: order
        ? {
            id: order.id,
            orderNumber: order.orderNumber,
            number: `#${order.orderNumber.split("-").pop()}`,
            status: order.status,
            guestCount: order.guestCount,
            amount: order.totalAmount.toNumber(),
            seatedAt: order.createdAt,
            seatedMinutes,
            takenBy: order.createdBy?.name ?? null,
            billId: order.bill?.id ?? null,
            billAskedAt,
            billWaitingMinutes: billAskedAt ? minutesBetween(billAskedAt, now) : null,
            items: order.items.map((item) => ({
              name: item.variantName ? `${item.name} (${item.variantName})` : item.name,
              quantity: item.quantity,
              amount: Number(item.lineSubtotal),
            })),
          }
        : null,
      reservation: current ?? null,
      nextReservation: next,
      qr: {
        code: table.qrCode,
        url: guestLink(`/t/${encodeURIComponent(table.qrCode)}`),
        scans30d: scansByTable.get(table.id) ?? 0,
        lastScannedAt: lastScanByTable.get(table.id) ?? null,
      },
    };
  });

  // Needs attention, most urgent first.
  const attention: { tableId: string; tableName: string; kind: string; label: string; minutes: number | null }[] = [];
  for (const table of liveTables) {
    if (table.status === "eating" && (table.order?.seatedMinutes ?? 0) >= LONG_STAY_MINUTES) {
      attention.push({ tableId: table.id, tableName: table.name, kind: "long_stay", label: "Long stay", minutes: table.order!.seatedMinutes });
    }
    if (table.status === "bill_asked" && (table.order?.billWaitingMinutes ?? 0) >= BILL_WAIT_MINUTES) {
      attention.push({ tableId: table.id, tableName: table.name, kind: "bill_waiting", label: "Bill waiting", minutes: table.order!.billWaitingMinutes });
    }
    if (table.status === "reserved" && table.reservation && table.reservation.reservedFor.getTime() + 15 * 60_000 < now.getTime()) {
      attention.push({ tableId: table.id, tableName: table.name, kind: "guest_late", label: "Guest late", minutes: minutesBetween(table.reservation.reservedFor, now) });
    }
    if (table.order && table.nextReservation && table.nextReservation.reservedFor.getTime() - now.getTime() <= BOOKED_NEXT_HOURS * 3_600_000) {
      attention.push({ tableId: table.id, tableName: table.name, kind: "booked_next", label: "Booked next", minutes: null });
    }
    if (table.needsCleaning && table.status === "free") {
      attention.push({ tableId: table.id, tableName: table.name, kind: "needs_cleaning", label: "Needs cleaning", minutes: null });
    }
  }

  return {
    branch: { id: branch.id, name: branch.name, restaurant: branch.organization.name },
    now,
    floors: floors.map((floor) => ({ ...floor, tableCount: liveTables.filter((table) => table.floorId === floor.id).length })),
    tables: liveTables,
    waiters,
    attention,
    salesToday: (sales._sum.totalPaise ?? 0) / 100,
    mainQr: { url: guestLink(`/m/${branch.id}`), scans30d: scansByTable.get(null) ?? 0 },
    thresholds: { longStayMinutes: LONG_STAY_MINUTES, billWaitMinutes: BILL_WAIT_MINUTES },
  };
}

/**
 * The table panel's changes: assign a waiter, block / unblock, mark cleaned.
 *
 * @param actor - The user.
 * @param branchId - The branch.
 * @param tableId - The table.
 * @param input - What to change.
 * @returns The table's new state.
 */
export async function updateLiveTable(actor: LiveFloorActor, branchId: string, tableId: string, input: UpdateLiveTableInput) {
  await loadBranch(actor, branchId);
  const table = await loadTable(branchId, tableId);

  if (input.waiterId) {
    const waiter = await prisma.user.findFirst({
      where: { id: input.waiterId, memberships: { some: { organizationId: actor.organizationId, status: "active" } } },
      select: { id: true },
    });
    if (!waiter) {
      throw new LiveFloorError(LiveFloorErrorCode.WAITER_NOT_FOUND, "Staff member not found");
    }
  }

  if (input.outOfService === true) {
    const running = await prisma.order.count({ where: { tableId: table.id, status: { in: [...ACTIVE_ORDER_STATUSES] } } });
    if (running > 0) {
      throw new LiveFloorError(LiveFloorErrorCode.TABLE_BUSY, `${table.name} has guests. Settle or move the bill first.`);
    }
  }

  return prisma.diningTable.update({
    where: { id: table.id },
    data: {
      ...(input.waiterId !== undefined && { waiterId: input.waiterId }),
      ...(input.outOfService !== undefined && { outOfService: input.outOfService }),
      ...(input.cleaned && { cleaningNeededAt: null }),
    },
    select: { id: true, name: true, waiterId: true, outOfService: true, cleaningNeededAt: true },
  });
}

/**
 * "Add tables": one, or several numbered ones. Each gets its own QR code.
 *
 * @param actor - The user.
 * @param branchId - The branch.
 * @param input - One table or a numbered range.
 * @returns The new tables.
 */
export async function addTables(actor: LiveFloorActor, branchId: string, input: AddTablesInput) {
  await loadBranch(actor, branchId);

  if (input.floorId) {
    const floor = await prisma.floor.findFirst({ where: { id: input.floorId, branchId, isActive: true }, select: { id: true } });
    if (!floor) {
      throw new LiveFloorError(LiveFloorErrorCode.FLOOR_NOT_FOUND, "Floor not found");
    }
  }

  const names =
    input.mode === "one" ? [input.name] : Array.from({ length: input.count }, (_, index) => `${input.prefix}${input.startNumber + index}`);

  const taken = await prisma.diningTable.findMany({ where: { branchId, name: { in: names, mode: "insensitive" } }, select: { name: true } });
  if (taken.length > 0) {
    throw new LiveFloorError(LiveFloorErrorCode.TABLE_NAME_CONFLICT, `${taken.map((table) => table.name).join(", ")} already exist${taken.length === 1 ? "s" : ""}`);
  }

  const last = await prisma.diningTable.aggregate({ where: { branchId }, _max: { sortOrder: true } });
  const size = input.shape === "RECTANGLE" ? { width: 140, height: 80 } : { width: 90, height: 90 };

  const created = await prisma.$transaction(
    names.map((name, index) =>
      prisma.diningTable.create({
        data: {
          branchId,
          name,
          seats: input.seats,
          shape: input.shape,
          floorId: input.floorId,
          sortOrder: (last._max.sortOrder ?? 0) + index + 1,
          ...size,
        },
        select: { id: true, name: true, seats: true, qrCode: true },
      }),
    ),
  );

  return { tables: created };
}

/**
 * The branch's reservations for a day.
 *
 * @param actor - The user.
 * @param branchId - The branch.
 * @param date - YYYY-MM-DD (default today).
 * @returns Reservations, earliest first.
 */
export async function listReservations(actor: LiveFloorActor, branchId: string, date?: string) {
  const branch = await loadBranch(actor, branchId);
  const day = date ?? getBusinessDate(branch.timezone, branch.businessDayCutoff);
  // A wide window around the day covers any timezone.
  const from = new Date(`${day}T00:00:00Z`);
  const start = new Date(from.getTime() - 14 * 3_600_000);
  const end = new Date(from.getTime() + 38 * 3_600_000);

  const reservations = await prisma.tableReservation.findMany({
    where: { branchId, reservedFor: { gte: start, lte: end } },
    orderBy: { reservedFor: "asc" },
    select: {
      id: true,
      guestName: true,
      guestPhone: true,
      guests: true,
      reservedFor: true,
      durationMinutes: true,
      status: true,
      note: true,
      seatedAt: true,
      table: { select: { id: true, name: true } },
    },
  });

  return { reservations };
}

/**
 * Reserves a table (or books without a table yet).
 *
 * @param actor - The user.
 * @param branchId - The branch.
 * @param input - Who, when, how many.
 * @returns The reservation.
 */
export async function createReservation(actor: LiveFloorActor, branchId: string, input: CreateReservationInput) {
  await loadBranch(actor, branchId);
  if (input.tableId) await loadTable(branchId, input.tableId);

  return prisma.tableReservation.create({
    data: {
      organizationId: actor.organizationId,
      branchId,
      tableId: input.tableId ?? null,
      guestName: input.guestName,
      guestPhone: input.guestPhone ?? null,
      guests: input.guests,
      reservedFor: new Date(input.reservedFor),
      durationMinutes: input.durationMinutes,
      note: input.note ?? null,
      createdById: actor.userId,
    },
    select: { id: true, guestName: true, guests: true, reservedFor: true, tableId: true, status: true },
  });
}

/**
 * Changes a reservation: seat (guests arrived), cancel, no-show, move or edit.
 *
 * @param actor - The user.
 * @param branchId - The branch.
 * @param reservationId - The reservation.
 * @param input - What to change.
 * @returns The reservation.
 */
export async function updateReservation(actor: LiveFloorActor, branchId: string, reservationId: string, input: UpdateReservationInput) {
  await loadBranch(actor, branchId);
  const existing = await prisma.tableReservation.findFirst({ where: { id: reservationId, branchId }, select: { id: true } });

  if (!existing) {
    throw new LiveFloorError(LiveFloorErrorCode.RESERVATION_NOT_FOUND, "Reservation not found");
  }
  if (input.tableId) await loadTable(branchId, input.tableId);

  return prisma.tableReservation.update({
    where: { id: existing.id },
    data: {
      ...(input.tableId !== undefined && { tableId: input.tableId }),
      ...(input.guestName !== undefined && { guestName: input.guestName }),
      ...(input.guestPhone !== undefined && { guestPhone: input.guestPhone }),
      ...(input.guests !== undefined && { guests: input.guests }),
      ...(input.reservedFor !== undefined && { reservedFor: new Date(input.reservedFor) }),
      ...(input.durationMinutes !== undefined && { durationMinutes: input.durationMinutes }),
      ...(input.note !== undefined && { note: input.note }),
      ...(input.status !== undefined && { status: input.status, ...(input.status === "seated" && { seatedAt: new Date() }) }),
    },
    select: { id: true, guestName: true, guests: true, reservedFor: true, tableId: true, status: true },
  });
}

/**
 * The branch's saved QR design (defaults to the brand look).
 *
 * @param actor - The user.
 * @param branchId - The branch.
 * @returns The design, the restaurant name and the main menu link.
 */
export async function getQrDesign(actor: LiveFloorActor, branchId: string) {
  const branch = await loadBranch(actor, branchId);
  const settings = (branch.settings ?? {}) as Record<string, unknown>;
  const saved = (settings.qrDesign ?? null) as Partial<QrDesign> | null;

  return {
    design: { ...DEFAULT_QR_DESIGN, ...(saved ?? {}) },
    isDefault: !saved,
    restaurant: branch.organization.name,
    mainMenuUrl: guestLink(`/m/${branch.id}`),
  };
}

/**
 * Saves the QR design for every QR of the branch.
 *
 * @param actor - The user.
 * @param branchId - The branch.
 * @param design - The design; null resets to the brand look.
 * @returns The saved design.
 */
export async function saveQrDesign(actor: LiveFloorActor, branchId: string, design: QrDesign | null) {
  const branch = await loadBranch(actor, branchId);
  const settings = { ...((branch.settings ?? {}) as Record<string, unknown>) };

  if (design) settings.qrDesign = design;
  else delete settings.qrDesign;

  await prisma.branch.update({ where: { id: branch.id }, data: { settings: settings as object } });
  return getQrDesign(actor, branchId);
}

/**
 * Records a QR scan (best effort: never blocks or fails the guest).
 *
 * @param branchId - The branch.
 * @param tableId - The table, or null for the main menu QR.
 */
export function recordQrScan(branchId: string, tableId: string | null): void {
  void prisma.qrScan.create({ data: { branchId, tableId } }).catch(() => undefined);
}
