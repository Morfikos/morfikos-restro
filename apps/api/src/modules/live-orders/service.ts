import { createPrismaClient } from "@morfikos/database";

import { getBusinessDate } from "../../utils/branch-time.js";
import { KITCHEN_STATION_LABELS, KitchenTicketStatus } from "../kitchen/constants.js";
import { bumpKitchenTicket } from "../kitchen/service.js";
import { OrderItemStatus, OrderStatus } from "../orders/constants.js";
import { type ChannelGroup, LIVE_WINDOW_MS, type LiveOrderSettings, readLiveOrderSettings } from "./constants.js";

const prisma = createPrismaClient();

const MS_PER_MINUTE = 60_000;

/** Kitchen ticket states that keep an order on the board. */
const ON_BOARD = [KitchenTicketStatus.OPEN, KitchenTicketStatus.IN_PROGRESS, KitchenTicketStatus.READY];
const COOKING = [KitchenTicketStatus.OPEN, KitchenTicketStatus.IN_PROGRESS];

/** Who is calling: their organization and the branches they can open. */
export interface LiveActor {
  organizationId: string;
  branchIds: string[];
}

/** Why a live board action failed. */
export class LiveOrderError extends Error {
  constructor(
    public readonly code: "BRANCH_NOT_FOUND" | "ORDER_NOT_FOUND" | "NOTHING_TO_DO",
    message: string,
  ) {
    super(message);
    this.name = "LiveOrderError";
  }
}

/** Column of the board. */
export type LiveStage = "new" | "cooking" | "ready";

/** How an order came in, shown as the badge on its card. */
export type LiveChannel = "qr" | "waiter" | "counter" | "pickup" | "delivery";

/** One card on the board. */
export interface LiveCard {
  /** Order ID, or the QR round ID for orders waiting to be accepted. */
  id: string;
  kind: "order" | "qr";
  stage: LiveStage;
  /** Short number for the card, e.g. "#1042" or "T5". */
  number: string;
  orderNumber: string | null;
  channel: LiveChannel;
  channelGroup: ChannelGroup;
  tableName: string | null;
  guestName: string | null;
  staffName: string | null;
  placedAt: string;
  /** Minutes allowed for this channel (accept window for new QR orders). */
  targetMinutes: number;
  late: boolean;
  /** Minutes past the target, when late. */
  lateByMinutes: number;
  items: { quantity: number; name: string }[];
  note: string | null;
  allergyNote: string | null;
  total: number;
  paid: boolean;
}

/**
 * Finds an active branch the user can open.
 *
 * @param actor - The authenticated user.
 * @param branchId - The branch ID.
 * @returns The branch, or null.
 */
async function findBranch(actor: LiveActor, branchId: string) {
  if (!actor.branchIds.includes(branchId)) return null;

  return prisma.branch.findFirst({
    where: { id: branchId, organizationId: actor.organizationId, status: "active" },
    select: { id: true, timezone: true, businessDayCutoff: true, settings: true },
  });
}

/**
 * The channel group (board filter) of an order type.
 *
 * @param orderType - DINE_IN, TAKEAWAY or DELIVERY.
 * @returns tables, pickup or delivery.
 */
function groupOf(orderType: string): ChannelGroup {
  return orderType === "TAKEAWAY" ? "pickup" : orderType === "DELIVERY" ? "delivery" : "tables";
}

/**
 * The short number shown on a card: the last part of the order number.
 *
 * @param orderNumber - e.g. "SMB-261211-042".
 * @returns e.g. "#042".
 */
function shortNumber(orderNumber: string): string {
  return `#${orderNumber.split("-").pop() ?? orderNumber}`;
}

/**
 * Lateness of a card against its target.
 *
 * @param placedAt - When it was placed.
 * @param targetMinutes - Minutes allowed.
 * @param now - The current time in ms.
 * @returns Whether it's late and by how many minutes.
 */
function lateness(placedAt: Date, targetMinutes: number, now: number) {
  const ageMinutes = Math.floor((now - placedAt.getTime()) / MS_PER_MINUTE);
  const lateBy = ageMinutes - targetMinutes;

  return { late: lateBy > 0, lateByMinutes: Math.max(lateBy, 0) };
}

/**
 * Milliseconds since local midnight in the branch's time zone.
 *
 * @param timezone - The branch's time zone.
 * @param now - The current time.
 * @returns The time since midnight in ms.
 */
function msSinceLocalMidnight(timezone: string, now: Date): number {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(now);
    const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((entry) => entry.type === type)?.value ?? 0);
    return ((part("hour") * 60 + part("minute")) * 60 + part("second")) * 1000;
  } catch {
    return now.getHours() * 3_600_000 + now.getMinutes() * 60_000;
  }
}

/**
 * The live orders board of a branch: orders waiting to be accepted (QR),
 * cooking and ready, with the numbers around them (active, late, oldest,
 * average ticket time, open value, kitchen load, per channel and today).
 *
 * @param actor - The authenticated user.
 * @param branchId - The branch ID.
 * @returns The board, or null if the branch isn't found or accessible.
 */
export async function getLiveBoard(actor: LiveActor, branchId: string) {
  const branch = await findBranch(actor, branchId);

  if (!branch) {
    return null;
  }

  const settings: LiveOrderSettings = readLiveOrderSettings(branch.settings);
  const nowDate = new Date();
  const now = nowDate.getTime();
  const since = new Date(now - LIVE_WINDOW_MS);
  const businessDate = getBusinessDate(branch.timezone, branch.businessDayCutoff, nowDate);
  const startOfDay = new Date(now - msSinceLocalMidnight(branch.timezone, nowDate));

  const [pendingRounds, boardOrders, todayOrders, openValue, rejectedToday, cancelledToday, stationItems] = await Promise.all([
    prisma.qrOrder.findMany({
      where: { branchId: branch.id, organizationId: actor.organizationId, status: "PENDING" },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        roundNumber: true,
        items: true,
        estimatedTotal: true,
        note: true,
        allergyNote: true,
        createdAt: true,
        session: { select: { guestName: true, table: { select: { name: true } } } },
      },
    }),
    prisma.order.findMany({
      where: {
        branchId: branch.id,
        organizationId: actor.organizationId,
        status: { not: OrderStatus.CANCELLED },
        createdAt: { gte: since },
        kitchenTickets: { some: { status: { in: ON_BOARD } } },
      },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        orderNumber: true,
        orderType: true,
        source: true,
        paymentStatus: true,
        customerName: true,
        note: true,
        allergyNote: true,
        totalAmount: true,
        createdAt: true,
        table: { select: { name: true } },
        createdBy: { select: { name: true } },
        items: {
          where: { status: { not: OrderItemStatus.VOID } },
          orderBy: { lineNumber: "asc" },
          select: { name: true, variantName: true, quantity: true },
        },
        kitchenTickets: { select: { status: true } },
      },
    }),
    // Orders of today that went through the kitchen: for "handed over" and the average ticket time.
    prisma.order.findMany({
      where: {
        branchId: branch.id,
        organizationId: actor.organizationId,
        businessDate,
        status: { not: OrderStatus.CANCELLED },
        kitchenTickets: { some: { status: KitchenTicketStatus.SERVED }, none: { status: { in: ON_BOARD } } },
      },
      select: { createdAt: true, kitchenTickets: { select: { bumpedAt: true } } },
    }),
    prisma.order.aggregate({
      where: { branchId: branch.id, organizationId: actor.organizationId, status: OrderStatus.OPEN, createdAt: { gte: since } },
      _sum: { totalAmount: true },
    }),
    prisma.qrOrder.count({ where: { branchId: branch.id, status: "REJECTED", decidedAt: { gte: startOfDay } } }),
    prisma.order.count({ where: { branchId: branch.id, businessDate, status: OrderStatus.CANCELLED, mergedIntoId: null } }),
    prisma.orderItem.groupBy({
      by: ["kitchenStation"],
      where: { status: { not: OrderItemStatus.VOID }, kitchenTicket: { branchId: branch.id, status: { in: COOKING } } },
      _sum: { quantity: true },
    }),
  ]);

  // ── Cards ──────────────────────────────────────────────────────────
  const cards: LiveCard[] = [];

  for (const round of pendingRounds) {
    const lines = Array.isArray(round.items) ? (round.items as { name?: string; quantity?: number; variantName?: string | null }[]) : [];
    cards.push({
      id: round.id,
      kind: "qr",
      stage: "new",
      number: round.session.table.name,
      orderNumber: null,
      channel: "qr",
      channelGroup: "tables",
      tableName: round.session.table.name,
      guestName: round.session.guestName,
      staffName: null,
      placedAt: round.createdAt.toISOString(),
      targetMinutes: settings.acceptWithinMinutes,
      ...lateness(round.createdAt, settings.acceptWithinMinutes, now),
      items: lines.map((line) => ({ quantity: line.quantity ?? 1, name: line.variantName ? `${line.name ?? "Item"} (${line.variantName})` : (line.name ?? "Item") })),
      note: round.note,
      allergyNote: round.allergyNote,
      total: round.estimatedTotal.toNumber(),
      paid: false,
    });
  }

  for (const order of boardOrders) {
    const live = order.kitchenTickets.filter((ticket) => ticket.status !== KitchenTicketStatus.CANCELLED);
    const stage: LiveStage = live.some((ticket) => COOKING.includes(ticket.status as KitchenTicketStatus)) ? "cooking" : "ready";
    const group = groupOf(order.orderType);
    const target = settings.targets[group];
    const channel: LiveChannel =
      order.source === "QR" ? "qr" : group === "pickup" ? "pickup" : group === "delivery" ? "delivery" : order.table ? "waiter" : "counter";
    const timing = lateness(order.createdAt, target, now);

    cards.push({
      id: order.id,
      kind: "order",
      stage,
      number: shortNumber(order.orderNumber),
      orderNumber: order.orderNumber,
      channel,
      channelGroup: group,
      tableName: order.table?.name ?? null,
      guestName: order.customerName,
      staffName: order.source === "QR" ? null : (order.createdBy?.name ?? null),
      placedAt: order.createdAt.toISOString(),
      targetMinutes: target,
      // Ready orders are no longer racing the kitchen clock.
      late: stage === "cooking" && timing.late,
      lateByMinutes: stage === "cooking" ? timing.lateByMinutes : 0,
      items: order.items.map((item) => ({ quantity: item.quantity, name: item.variantName ? `${item.name} (${item.variantName})` : item.name })),
      note: order.note,
      allergyNote: order.allergyNote,
      total: order.totalAmount.toNumber(),
      paid: order.paymentStatus === "PAID",
    });
  }

  // Late orders first in Cooking; otherwise oldest first.
  cards.sort((a, b) => (a.stage === "cooking" && b.stage === "cooking" && a.late !== b.late ? (a.late ? -1 : 1) : a.placedAt.localeCompare(b.placedAt)));

  // ── Numbers ────────────────────────────────────────────────────────
  const oldest = cards.reduce<LiveCard | null>((first, card) => (!first || card.placedAt < first.placedAt ? card : first), null);
  const handOverMinutes = todayOrders
    .map((order) => {
      const handedAt = Math.max(...order.kitchenTickets.map((ticket) => ticket.bumpedAt?.getTime() ?? 0));
      return handedAt > 0 ? (handedAt - order.createdAt.getTime()) / MS_PER_MINUTE : null;
    })
    .filter((value): value is number => value !== null && value >= 0);

  const channelGroups: ChannelGroup[] = ["tables", "pickup", "delivery"];

  return {
    generatedAt: nowDate.toISOString(),
    settings,
    cards,
    stats: {
      activeOrders: cards.length,
      waitingToAccept: cards.filter((card) => card.stage === "new").length,
      lateNow: cards.filter((card) => card.late).length,
      oldestOpen: oldest
        ? {
            minutes: Math.floor((now - new Date(oldest.placedAt).getTime()) / MS_PER_MINUTE),
            number: oldest.number,
            tableName: oldest.tableName,
            guestName: oldest.guestName,
          }
        : null,
      avgTicketMinutes: handOverMinutes.length > 0 ? Math.round(handOverMinutes.reduce((sum, value) => sum + value, 0) / handOverMinutes.length) : null,
      openValue: openValue._sum.totalAmount?.toNumber() ?? 0,
      handedOverToday: todayOrders.length,
    },
    channels: channelGroups.map((group) => ({
      group,
      open: cards.filter((card) => card.channelGroup === group).length,
      late: cards.filter((card) => card.channelGroup === group && card.late).length,
      targetMinutes: settings.targets[group],
    })),
    kitchenLoad: [
      // Items without a station (e.g. custom items) cook in the hot kitchen.
      ...stationItems
        .reduce((byStation, entry) => {
          const station = entry.kitchenStation ?? "hot_kitchen";
          byStation.set(station, (byStation.get(station) ?? 0) + (entry._sum.quantity ?? 0));
          return byStation;
        }, new Map<string, number>())
        .entries(),
    ]
      .map(([station, items]) => ({ station, name: KITCHEN_STATION_LABELS[station] ?? station, items, capacity: settings.stationCapacity }))
      .filter((entry) => entry.items > 0)
      .sort((a, b) => b.items - a.items),
    today: {
      handedOver: todayOrders.length,
      rejected: rejectedToday,
      cancelled: cancelledToday,
      allergyOpen: cards.filter((card) => Boolean(card.allergyNote?.trim())).length,
    },
  };
}

/**
 * Moves an order along the board: "ready" marks every dish still cooking
 * as ready; "handed_over" marks ready tickets as served (the order leaves
 * the board). Uses the kitchen's bump, so the kitchen screen updates too.
 *
 * @param actor - The authenticated user.
 * @param branchId - The branch ID.
 * @param orderId - The order.
 * @param to - "ready" or "handed_over".
 * @returns The number of kitchen tickets moved.
 * @throws LiveOrderError If the order isn't found or there's nothing to move.
 */
export async function moveLiveOrder(actor: LiveActor, branchId: string, orderId: string, to: "ready" | "handed_over") {
  const branch = await findBranch(actor, branchId);

  if (!branch) {
    throw new LiveOrderError("BRANCH_NOT_FOUND", "Branch not found");
  }

  const order = await prisma.order.findFirst({
    where: { id: orderId, branchId: branch.id, organizationId: actor.organizationId },
    select: { id: true, kitchenTickets: { select: { id: true, status: true } } },
  });

  if (!order) {
    throw new LiveOrderError("ORDER_NOT_FOUND", "Order not found");
  }

  const wanted = to === "ready" ? COOKING : [KitchenTicketStatus.READY];
  const tickets = order.kitchenTickets.filter((ticket) => wanted.includes(ticket.status as KitchenTicketStatus));

  if (tickets.length === 0) {
    throw new LiveOrderError("NOTHING_TO_DO", to === "ready" ? "Nothing is cooking on this order" : "Nothing on this order is ready to hand over");
  }

  for (const ticket of tickets) {
    // A bump moves one step: open → cooking → ready → served.
    const steps = to === "handed_over" ? 1 : ticket.status === KitchenTicketStatus.OPEN ? 2 : 1;

    for (let step = 0; step < steps; step += 1) {
      await bumpKitchenTicket(ticket.id, actor.organizationId, actor.branchIds, {});
    }
  }

  return { moved: tickets.length };
}
