import { createPrismaClient, type Prisma } from "@morfikos/database";
import type { CreateOrderViewInput, HistoryChannel, HistoryStatus, ListOrderHistoryQuery, OrderHistoryFilters } from "@morfikos/validation";

import { getBillView } from "../billing/service.js";
import { getOrderDetail } from "../orders/service.js";

const prisma = createPrismaClient();

/** Who is calling. */
export interface HistoryActor {
  userId: string;
  organizationId: string;
  branchIds: string[];
}

/** Why an Order history request failed. */
export class OrderHistoryError extends Error {
  constructor(
    public readonly code: "BRANCH_NOT_FOUND" | "ORDER_NOT_FOUND" | "VIEW_NOT_FOUND",
    message: string,
  ) {
    super(message);
    this.name = "OrderHistoryError";
  }
}

/** Channel labels, as on the design. */
export const CHANNEL_LABELS: Record<HistoryChannel, string> = {
  pos_dine_in: "POS · Dine-in",
  pos_parcel: "POS · Parcel",
  pos_delivery: "POS · Delivery",
  qr_table: "QR · Table",
  waiter_app: "Waiter app",
};

export const STATUS_LABELS: Record<HistoryStatus, string> = {
  in_progress: "In progress",
  billed: "Bill printed",
  completed: "Completed",
  cancelled: "Cancelled",
  refunded: "Refunded",
};

/**
 * Throws unless the branch is one of the user's active branches.
 *
 * @param actor - The user.
 * @param branchId - The branch.
 */
async function assertBranch(actor: HistoryActor, branchId: string): Promise<void> {
  const branch = actor.branchIds.includes(branchId)
    ? await prisma.branch.findFirst({ where: { id: branchId, organizationId: actor.organizationId }, select: { id: true } })
    : null;

  if (!branch) {
    throw new OrderHistoryError("BRANCH_NOT_FOUND", "Branch not found");
  }
}

/**
 * Bill IDs paid with more than one payment (split payments).
 *
 * @param branchId - The branch.
 * @returns The bill IDs.
 */
async function splitBillIds(branchId: string): Promise<string[]> {
  const rows = await prisma.billPayment.groupBy({ by: ["billId"], where: { branchId }, _count: { _all: true } });
  return rows.filter((row) => row._count._all > 1).map((row) => row.billId);
}

/**
 * Turns the page filters into a database filter.
 *
 * @param actor - The user.
 * @param branchId - The branch.
 * @param filters - The filters.
 * @returns The Prisma where clause.
 */
async function buildWhere(actor: HistoryActor, branchId: string, filters: OrderHistoryFilters): Promise<Prisma.OrderWhereInput> {
  const and: Prisma.OrderWhereInput[] = [];

  switch (filters.status) {
    case "in_progress":
      and.push({ status: "OPEN" });
      break;
    case "billed":
      and.push({ status: "BILLED" });
      break;
    case "completed":
      and.push({ status: "COMPLETED", NOT: { bill: { invoice: { creditedPaise: { gt: 0 } } } } });
      break;
    case "refunded":
      and.push({ status: "COMPLETED", bill: { invoice: { creditedPaise: { gt: 0 } } } });
      break;
    case "cancelled":
      and.push({ status: "CANCELLED" });
      break;
  }

  switch (filters.channel) {
    case "qr_table":
      and.push({ source: "QR" });
      break;
    case "pos_parcel":
      and.push({ source: "POS", orderType: "TAKEAWAY" });
      break;
    case "pos_delivery":
      and.push({ orderType: "DELIVERY" });
      break;
    case "waiter_app":
      and.push({ source: "POS", orderType: "DINE_IN", createdBy: { role: "waiter" } });
      break;
    case "pos_dine_in":
      and.push({ source: "POS", orderType: "DINE_IN", NOT: { createdBy: { role: "waiter" } } });
      break;
  }

  switch (filters.payment) {
    case "cash":
    case "upi":
    case "card":
      and.push({ bill: { payments: { some: { method: filters.payment.toUpperCase() as "CASH" | "UPI" | "CARD" } } } });
      break;
    case "unpaid":
      and.push({ paymentStatus: { not: "PAID" }, status: { not: "CANCELLED" } });
      break;
    case "split":
      and.push({ billId: { in: await splitBillIds(branchId) } });
      break;
  }

  if (filters.hasNote) {
    and.push({ OR: [{ note: { not: null } }, { allergyNote: { not: null } }, { items: { some: { voidReason: { not: null } } } }, { cancelReason: { not: null } }] });
  }

  if (filters.search) {
    const digits = filters.search.replace(/\D/g, "");
    and.push({
      OR: [
        { orderNumber: { contains: filters.search, mode: "insensitive" } },
        { invoiceNumber: { contains: filters.search, mode: "insensitive" } },
        { customerName: { contains: filters.search, mode: "insensitive" } },
        ...(digits.length >= 3 ? [{ customerPhone: { contains: digits } }] : []),
        { items: { some: { name: { contains: filters.search, mode: "insensitive" } } } },
        { table: { name: { equals: filters.search.replace(/^table\s*/i, ""), mode: "insensitive" } } },
      ],
    });
  }

  return {
    branchId,
    organizationId: actor.organizationId,
    // Orders merged into another are shown as part of that order.
    mergedIntoId: null,
    ...((filters.from || filters.to) && { businessDate: { ...(filters.from && { gte: filters.from }), ...(filters.to && { lte: filters.to }) } }),
    ...(filters.staffId && { createdById: filters.staffId }),
    ...(filters.tableId && { tableId: filters.tableId }),
    ...((filters.minAmount !== undefined || filters.maxAmount !== undefined) && {
      totalAmount: { ...(filters.minAmount !== undefined && { gte: filters.minAmount }), ...(filters.maxAmount !== undefined && { lte: filters.maxAmount }) },
    }),
    ...(and.length > 0 && { AND: and }),
  };
}

/** Fields for one row. */
const rowSelect = {
  id: true,
  orderNumber: true,
  invoiceNumber: true,
  businessDate: true,
  orderType: true,
  source: true,
  status: true,
  paymentStatus: true,
  customerName: true,
  customerPhone: true,
  note: true,
  allergyNote: true,
  cancelReason: true,
  totalAmount: true,
  createdAt: true,
  paidAt: true,
  reviewedAt: true,
  table: { select: { id: true, name: true } },
  createdBy: { select: { id: true, name: true, role: true } },
  bill: { select: { id: true, totalPaise: true, payments: { select: { method: true } }, invoice: { select: { creditedPaise: true } } } },
  items: { where: { status: { not: "VOID" } }, orderBy: { lineNumber: "asc" }, select: { name: true, quantity: true, voidReason: true } },
} satisfies Prisma.OrderSelect;

type RowRecord = Prisma.OrderGetPayload<{ select: typeof rowSelect }>;

/**
 * The display status of an order.
 *
 * @param order - The order.
 * @returns The status key.
 */
function statusOf(order: { status: string; bill: { invoice: { creditedPaise: number } | null } | null }): HistoryStatus {
  if (order.status === "CANCELLED") return "cancelled";
  if (order.status === "OPEN") return "in_progress";
  if (order.status === "BILLED") return "billed";
  return (order.bill?.invoice?.creditedPaise ?? 0) > 0 ? "refunded" : "completed";
}

/**
 * The channel of an order.
 *
 * @param order - The order.
 * @returns The channel key.
 */
function channelOf(order: { source: string; orderType: string; createdBy: { role: string } | null }): HistoryChannel {
  if (order.source === "QR") return "qr_table";
  if (order.orderType === "TAKEAWAY") return "pos_parcel";
  if (order.orderType === "DELIVERY") return "pos_delivery";
  return order.createdBy?.role === "waiter" ? "waiter_app" : "pos_dine_in";
}

/**
 * One order as a list row.
 *
 * @param order - The order record.
 * @returns The row.
 */
function serializeRow(order: RowRecord) {
  const methods = [...new Set(order.bill?.payments.map((payment) => payment.method.toLowerCase()) ?? [])];
  const status = statusOf(order);
  const channel = channelOf(order);

  return {
    id: order.id,
    number: `#${order.orderNumber.split("-").pop() ?? order.orderNumber}`,
    orderNumber: order.orderNumber,
    invoiceNumber: order.invoiceNumber,
    businessDate: order.businessDate,
    createdAt: order.createdAt,
    paidAt: order.paidAt,
    customerName: order.customerName,
    customerPhone: order.customerPhone,
    channel,
    channelLabel: CHANNEL_LABELS[channel],
    status,
    statusLabel: STATUS_LABELS[status],
    /** The bill's final total once billed, else the order total. */
    amount: order.bill ? order.bill.totalPaise / 100 : order.totalAmount.toNumber(),
    refunded: (order.bill?.invoice?.creditedPaise ?? 0) / 100,
    payment: methods.length === 0 ? "unpaid" : methods.length > 1 ? "split" : methods[0],
    paymentMethods: methods,
    table: order.table,
    staff: order.createdBy,
    itemCount: order.items.reduce((sum, item) => sum + item.quantity, 0),
    items: order.items.map((item) => ({ name: item.name, quantity: item.quantity })),
    hasNote: Boolean(order.note || order.allergyNote || order.cancelReason || order.items.some((item) => item.voidReason)),
    reviewedAt: order.reviewedAt,
  };
}

const SORT_FIELDS: Record<ListOrderHistoryQuery["sort"], (dir: "asc" | "desc") => Prisma.OrderOrderByWithRelationInput> = {
  number: (dir) => ({ orderNumber: dir }),
  time: (dir) => ({ createdAt: dir }),
  customer: (dir) => ({ customerName: { sort: dir, nulls: "last" } }),
  channel: (dir) => ({ orderType: dir }),
  amount: (dir) => ({ totalAmount: dir }),
  status: (dir) => ({ status: dir }),
};

/**
 * The Order history list: filtered, sorted and paged.
 *
 * @param actor - The user.
 * @param branchId - The branch.
 * @param query - Filters, sort and page.
 * @returns The rows and the total.
 */
export async function listOrderHistory(actor: HistoryActor, branchId: string, query: ListOrderHistoryQuery) {
  await assertBranch(actor, branchId);
  const where = await buildWhere(actor, branchId, query);

  const [orders, total] = await Promise.all([
    prisma.order.findMany({
      where,
      orderBy: [SORT_FIELDS[query.sort](query.dir), { createdAt: "desc" }],
      take: query.limit,
      skip: query.offset,
      select: rowSelect,
    }),
    prisma.order.count({ where }),
  ]);

  return { total, limit: query.limit, offset: query.offset, orders: orders.map(serializeRow) };
}

/**
 * All matching rows (for export), newest first, at most 5,000.
 *
 * @param actor - The user.
 * @param branchId - The branch.
 * @param filters - The filters.
 * @param ids - Only these orders (the selected rows), if given.
 * @returns The rows.
 */
export async function exportOrderHistory(actor: HistoryActor, branchId: string, filters: OrderHistoryFilters, ids?: string[]) {
  await assertBranch(actor, branchId);
  const where = ids?.length ? { branchId, organizationId: actor.organizationId, id: { in: ids } } : await buildWhere(actor, branchId, filters);
  const orders = await prisma.order.findMany({ where, orderBy: { createdAt: "desc" }, take: 5000, select: rowSelect });

  return orders.map(serializeRow);
}

/**
 * The five numbers at the top of Order history for a date range.
 *
 * @param actor - The user.
 * @param branchId - The branch.
 * @param range - The business dates (inclusive).
 * @returns Orders, in progress, net revenue, average bill, completed, cancelled and refunded.
 */
export async function getOrderHistorySummary(actor: HistoryActor, branchId: string, range: { from?: string; to?: string }) {
  await assertBranch(actor, branchId);
  const dates = range.from || range.to ? { ...(range.from && { gte: range.from }), ...(range.to && { lte: range.to }) } : undefined;
  const base = { branchId, organizationId: actor.organizationId, mergedIntoId: null, ...(dates && { businessDate: dates }) };

  const [byStatus, invoices, refunds] = await Promise.all([
    prisma.order.groupBy({ by: ["status"], where: base, _count: { _all: true } }),
    prisma.invoice.aggregate({ where: { branchId, ...(dates && { businessDate: dates }) }, _sum: { totalPaise: true }, _count: { _all: true } }),
    prisma.creditNote.aggregate({ where: { branchId, ...(dates && { businessDate: dates }) }, _sum: { creditAmountPaise: true }, _count: { _all: true } }),
  ]);

  const count = (status: string) => byStatus.find((entry) => entry.status === status)?._count._all ?? 0;
  const orders = byStatus.reduce((sum, entry) => sum + entry._count._all, 0);
  const completed = count("COMPLETED");
  const grossPaise = invoices._sum.totalPaise ?? 0;
  const refundedPaise = refunds._sum.creditAmountPaise ?? 0;

  return {
    orders,
    inProgress: count("OPEN") + count("BILLED"),
    netRevenue: (grossPaise - refundedPaise) / 100,
    avgBill: invoices._count._all > 0 ? Math.round(grossPaise / invoices._count._all) / 100 : 0,
    completed,
    completedShare: orders > 0 ? Math.round((completed / orders) * 100) : 0,
    cancelled: count("CANCELLED"),
    refunded: refunds._count._all,
    refundedAmount: refundedPaise / 100,
  };
}

/**
 * One order in full for the side panel: details, items, bill and the
 * timeline (placed, accepted, sent to the kitchen, ready, handed over,
 * billed, paid, refunded, cancelled, reviewed).
 *
 * @param actor - The user.
 * @param branchId - The branch.
 * @param orderId - The order.
 * @returns The order.
 */
export async function getOrderHistoryDetail(actor: HistoryActor, branchId: string, orderId: string) {
  await assertBranch(actor, branchId);

  const extra = await prisma.order.findFirst({
    where: { id: orderId, branchId, organizationId: actor.organizationId },
    select: {
      ...rowSelect,
      billedAt: true,
      cancelledAt: true,
      cancelledBy: { select: { name: true } },
      reviewedBy: { select: { name: true } },
      kots: { orderBy: { kotNumber: "asc" }, select: { kotNumber: true, createdAt: true, createdBy: { select: { name: true } } } },
      kitchenTickets: { select: { readyAt: true, bumpedAt: true, status: true } },
      bill: {
        select: {
          id: true,
          totalPaise: true,
          payments: { orderBy: { paidAt: "asc" }, select: { method: true, amountPaise: true, paidAt: true, receivedBy: { select: { name: true } } } },
          invoice: { select: { id: true, invoiceNumber: true, creditedPaise: true, totalPaise: true, creditNotes: { orderBy: { createdAt: "asc" }, select: { creditNoteNumber: true, creditAmountPaise: true, reasonCode: true, createdAt: true, createdBy: { select: { name: true } } } } } },
        },
      },
    },
  });

  if (!extra) {
    throw new OrderHistoryError("ORDER_NOT_FOUND", "Order not found");
  }

  const qrRound = extra.source === "QR" ? await prisma.qrOrder.findFirst({ where: { orderId: extra.id }, orderBy: { createdAt: "asc" }, select: { createdAt: true, decidedAt: true, decidedBy: { select: { name: true } } } }) : null;
  const [order, bill] = await Promise.all([getOrderDetail(prisma, extra.id), extra.bill ? getBillView(prisma, extra.bill.id) : Promise.resolve(null)]);
  const row = serializeRow(extra);
  const channelLabel = CHANNEL_LABELS[row.channel];

  type Event = { at: Date; title: string; detail: string; tone: "done" | "warning" | "danger" };
  const timeline: Event[] = [];
  const by = (name: string | null | undefined, fallback: string) => name ?? fallback;

  timeline.push({ at: qrRound?.createdAt ?? extra.createdAt, title: `Placed on ${channelLabel}`, detail: extra.source === "QR" ? "Guest" : by(extra.createdBy?.name, "Staff"), tone: "done" });
  if (qrRound?.decidedAt) timeline.push({ at: qrRound.decidedAt, title: "Accepted", detail: by(qrRound.decidedBy?.name, "Staff"), tone: "done" });
  for (const kot of extra.kots) timeline.push({ at: kot.createdAt, title: `Sent to kitchen · KOT ${kot.kotNumber}`, detail: by(kot.createdBy?.name, "Staff"), tone: "done" });

  const readyTimes = extra.kitchenTickets.map((ticket) => ticket.readyAt?.getTime() ?? 0).filter(Boolean);
  if (readyTimes.length > 0 && extra.kitchenTickets.every((ticket) => ticket.readyAt || ticket.status === "CANCELLED")) {
    timeline.push({ at: new Date(Math.max(...readyTimes)), title: "Ready", detail: "Kitchen", tone: "done" });
  }
  const handed = extra.kitchenTickets.map((ticket) => ticket.bumpedAt?.getTime() ?? 0).filter(Boolean);
  if (handed.length > 0 && extra.kitchenTickets.every((ticket) => ticket.status === "SERVED" || ticket.status === "CANCELLED")) {
    timeline.push({ at: new Date(Math.max(...handed)), title: "Handed over", detail: extra.table ? `Table ${extra.table.name}` : "Counter", tone: "done" });
  }
  if (extra.billedAt) timeline.push({ at: extra.billedAt, title: "Bill printed", detail: bill ? `Bill #${bill.billNumber}` : "", tone: "done" });
  for (const payment of extra.bill?.payments ?? []) {
    timeline.push({ at: payment.paidAt, title: `Paid · ${payment.method === "UPI" ? "UPI" : payment.method[0] + payment.method.slice(1).toLowerCase()}`, detail: `${by(payment.receivedBy?.name, "Staff")} · ₹${(payment.amountPaise / 100).toLocaleString("en-IN")}`, tone: "done" });
  }
  for (const note of extra.bill?.invoice?.creditNotes ?? []) {
    timeline.push({ at: note.createdAt, title: `Refunded · ₹${(note.creditAmountPaise / 100).toLocaleString("en-IN")}`, detail: `${by(note.createdBy?.name, "Manager")} · ${note.reasonCode.toLowerCase().replace(/_/g, " ")}`, tone: "warning" });
  }
  if (extra.cancelledAt) timeline.push({ at: extra.cancelledAt, title: "Cancelled", detail: `${by(extra.cancelledBy?.name, "Manager")}${extra.cancelReason ? ` · ${extra.cancelReason}` : ""}`, tone: "danger" });
  if (extra.reviewedAt) timeline.push({ at: extra.reviewedAt, title: "Reviewed", detail: by(extra.reviewedBy?.name, "Manager"), tone: "done" });

  timeline.sort((a, b) => a.at.getTime() - b.at.getTime());

  return {
    ...row,
    takenBy: extra.source === "QR" ? "Guest (QR)" : (extra.createdBy?.name ?? null),
    note: extra.note,
    allergyNote: extra.allergyNote,
    cancelReason: extra.cancelReason,
    order,
    bill,
    invoice: extra.bill?.invoice ? { id: extra.bill.invoice.id, invoiceNumber: extra.bill.invoice.invoiceNumber, totalPaise: extra.bill.invoice.totalPaise, creditedPaise: extra.bill.invoice.creditedPaise } : null,
    timeline: timeline.map((event) => ({ ...event, at: event.at.toISOString() })),
  };
}

/**
 * Marks orders as reviewed by the user.
 *
 * @param actor - The user.
 * @param branchId - The branch.
 * @param orderIds - The orders.
 * @returns How many were marked.
 */
export async function markOrdersReviewed(actor: HistoryActor, branchId: string, orderIds: string[]) {
  await assertBranch(actor, branchId);
  const result = await prisma.order.updateMany({
    where: { id: { in: orderIds }, branchId, organizationId: actor.organizationId },
    data: { reviewedAt: new Date(), reviewedById: actor.userId },
  });

  return { reviewed: result.count };
}

/** The user's saved views. */
export async function listOrderViews(actor: HistoryActor) {
  const views = await prisma.savedOrderView.findMany({
    where: { userId: actor.userId, organizationId: actor.organizationId },
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true, filters: true, createdAt: true },
  });

  return { views };
}

/** Saves the current filters as a named view. */
export async function createOrderView(actor: HistoryActor, input: CreateOrderViewInput) {
  return prisma.savedOrderView.create({
    data: { userId: actor.userId, organizationId: actor.organizationId, name: input.name, filters: input.filters },
    select: { id: true, name: true, filters: true, createdAt: true },
  });
}

/** Deletes one of the user's saved views. */
export async function deleteOrderView(actor: HistoryActor, viewId: string) {
  const result = await prisma.savedOrderView.deleteMany({ where: { id: viewId, userId: actor.userId, organizationId: actor.organizationId } });

  if (result.count === 0) {
    throw new OrderHistoryError("VIEW_NOT_FOUND", "View not found");
  }

  return { deleted: true };
}
