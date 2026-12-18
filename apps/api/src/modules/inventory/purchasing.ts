import ExcelJS from "exceljs";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { InventoryServiceErrorCode } from "@morfikos/auth";
import { prisma, type Prisma } from "@morfikos/database";
import type { CreatePurchaseOrderInput, MarkPaidInput, ReceivePurchaseOrderInput, StandingOrderInput } from "@morfikos/validation";
import { localClock, startOfLocalDay } from "../staff/time.js";
import { getRecipesStockBoard } from "./board.js";
import { createPurchase, InventoryServiceError, type InventoryActor } from "./service.js";

const DAY = 24 * 60 * 60 * 1000;
const MANAGER_ROLES = new Set(["owner", "manager", "admin"]);
const UNIT_LABEL: Record<string, string> = { KG: "kg", G: "g", L: "L", ML: "ml", PCS: "pcs" };
const OPEN = ["sent", "partial"];
const num = (value: unknown) => Number(value ?? 0);
const round2 = (value: number) => Math.round(value * 100) / 100;
const rupees = (value: number) => `₹${Math.round(value).toLocaleString("en-IN")}`;

/** Throws unless an owner/manager can use this outlet. */
async function managerBranch(actor: InventoryActor, branchId: string) {
  if (!MANAGER_ROLES.has(actor.role)) throw new InventoryServiceError(InventoryServiceErrorCode.BRANCH_ACCESS_DENIED, "Only owners and managers can manage purchasing");
  if (!actor.branchIds.includes(branchId)) throw new InventoryServiceError(InventoryServiceErrorCode.BRANCH_ACCESS_DENIED, "Access denied for this branch");
  const branch = await prisma.branch.findFirst({ where: { id: branchId, organizationId: actor.organizationId, status: "active" }, select: { id: true, name: true, timezone: true, address: true, phone: true, gstin: true } });
  if (!branch) throw new InventoryServiceError(InventoryServiceErrorCode.BRANCH_NOT_FOUND, "Branch not found");
  return branch;
}

/** Days to pay from the payment terms ("Credit 7 days" → 7, "Cash on delivery" → 0). */
export function termDays(terms: string | null | undefined): number {
  const match = terms?.match(/(\d+)\s*day/i);
  return match ? Number(match[1]) : 0;
}

/** Indian mobile → wa.me digits. */
function whatsappDigits(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 12 && digits.startsWith("91")) return digits;
  return digits.length >= 8 ? digits : null;
}

const waLink = (phone: string | null | undefined, text: string) => {
  const digits = whatsappDigits(phone);
  return `https://wa.me/${digits ?? ""}?text=${encodeURIComponent(text)}`;
};

const orderSelect = {
  id: true,
  poNumber: true,
  status: true,
  source: true,
  supplierId: true,
  expectedAt: true,
  paymentTerms: true,
  notes: true,
  totalCost: true,
  gstPercent: true,
  sentAt: true,
  sentVia: true,
  receivedAt: true,
  cancelledAt: true,
  payDueAt: true,
  paidAt: true,
  paidMethod: true,
  paidRef: true,
  billUrl: true,
  createdAt: true,
  supplier: { select: { id: true, name: true, phone: true } },
  lines: {
    orderBy: { id: "asc" as const },
    select: { id: true, inventoryItemId: true, orderedQuantity: true, receivedQuantity: true, unitCost: true, billedUnitCost: true, issue: true, inventoryItem: { select: { name: true, unit: true } } },
  },
} satisfies Prisma.PurchaseOrderSelect;
type OrderRow = Prisma.PurchaseOrderGetPayload<{ select: typeof orderSelect }>;

/** A purchase order as the page shows it (late is worked out from the delivery time). */
function orderView(order: OrderRow, now = Date.now()) {
  const subtotal = order.lines.reduce((sum, line) => sum + num(line.orderedQuantity) * num(line.unitCost), 0);
  const gst = (subtotal * num(order.gstPercent)) / 100;
  const ordered = order.lines.reduce((sum, line) => sum + num(line.orderedQuantity), 0);
  const received = order.lines.reduce((sum, line) => sum + Math.min(num(line.receivedQuantity), num(line.orderedQuantity)), 0);
  const late = OPEN.includes(order.status) && order.expectedAt !== null && order.expectedAt.getTime() < now;
  const owes = !order.paidAt && order.status !== "cancelled" && order.status !== "draft" && (order.status === "received" || order.status === "partial" || termDays(order.paymentTerms) === 0);
  return {
    id: order.id,
    poNumber: order.poNumber,
    number: `PO-${order.poNumber}`,
    status: late ? "late" : order.status,
    storedStatus: order.status,
    source: order.source,
    supplier: order.supplier,
    expectedAt: order.expectedAt?.toISOString() ?? null,
    paymentTerms: order.paymentTerms,
    notes: order.notes,
    gstPercent: num(order.gstPercent),
    subtotal: round2(subtotal),
    gst: round2(gst),
    total: round2(subtotal + gst),
    fill: ordered ? Math.round((received / ordered) * 100) : 0,
    sentAt: order.sentAt?.toISOString() ?? null,
    sentVia: order.sentVia,
    receivedAt: order.receivedAt?.toISOString() ?? null,
    cancelledAt: order.cancelledAt?.toISOString() ?? null,
    payDueAt: order.payDueAt?.toISOString() ?? null,
    paidAt: order.paidAt?.toISOString() ?? null,
    paidMethod: order.paidMethod,
    paidRef: order.paidRef,
    owes,
    overdue: owes && order.payDueAt !== null && order.payDueAt.getTime() < now,
    billUrl: order.billUrl,
    createdAt: order.createdAt.toISOString(),
    lines: order.lines.map((line) => ({
      id: line.id,
      inventoryItemId: line.inventoryItemId,
      name: line.inventoryItem.name,
      unit: UNIT_LABEL[line.inventoryItem.unit] ?? line.inventoryItem.unit.toLowerCase(),
      ordered: num(line.orderedQuantity),
      received: num(line.receivedQuantity),
      unitCost: num(line.unitCost),
      billedUnitCost: line.billedUnitCost === null ? null : num(line.billedUnitCost),
      issue: line.issue,
    })),
  };
}
export type PurchaseOrderView = ReturnType<typeof orderView>;

/** The order as a WhatsApp message for the supplier. */
async function orderText(order: PurchaseOrderView, organizationId: string, branchName: string, kind: "order" | "remind" | "cancel" | "issues") {
  const organization = await prisma.organization.findUnique({ where: { id: organizationId }, select: { name: true } });
  const from = `${organization?.name ?? "us"} (${branchName})`;
  const when = order.expectedAt ? new Date(order.expectedAt).toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }) : null;
  const items = order.lines.map((line) => `• ${line.name}: ${Math.round(line.ordered * 1000) / 1000} ${line.unit}`);
  if (kind === "remind") return [`Hi ${order.supplier?.name ?? ""}, ${order.number} from ${from} was due${when ? ` ${when}` : ""} and hasn’t arrived yet. When can you deliver?`, "", ...items].join("\n");
  if (kind === "cancel") return `Hi ${order.supplier?.name ?? ""}, please cancel ${order.number} from ${from}. Sorry for the change.`;
  if (kind === "issues") {
    const problems = order.lines.filter((line) => line.issue).map((line) => `• ${line.name}: ${line.issue!.replace("_", " ")}${line.received < line.ordered ? ` (got ${line.received} of ${line.ordered} ${line.unit})` : ""}`);
    return [`Hi ${order.supplier?.name ?? ""}, about ${order.number} from ${from}:`, "", ...problems, "", "Please send the rest or adjust the bill."].join("\n");
  }
  return [
    `Purchase order ${order.number} from ${from}`,
    "",
    ...items,
    "",
    `Approx. total ${rupees(order.total)} incl. GST.`,
    when ? `Please deliver by ${when}.` : "Please confirm the delivery time.",
    order.paymentTerms ? `Payment: ${order.paymentTerms}.` : "",
    order.notes ? `Note: ${order.notes}` : "",
  ]
    .filter((line, index, list) => line !== "" || list[index - 1] !== "")
    .join("\n")
    .trim();
}

async function loadOrder(actor: InventoryActor, branchId: string, orderId: string) {
  const order = await prisma.purchaseOrder.findFirst({ where: { id: orderId, branchId, organizationId: actor.organizationId }, select: orderSelect });
  if (!order) throw new InventoryServiceError(InventoryServiceErrorCode.PURCHASE_NOT_FOUND, "Purchase order not found");
  return order;
}

/** Validates the supplier and ingredients of an order. */
async function checkLines(actor: InventoryActor, input: CreatePurchaseOrderInput) {
  const [supplier, items] = await Promise.all([
    prisma.supplier.findFirst({ where: { id: input.supplierId, organizationId: actor.organizationId }, select: { id: true, name: true, phone: true, paymentTerms: true } }),
    prisma.inventoryItem.findMany({ where: { id: { in: input.lines.map((line) => line.inventoryItemId) }, organizationId: actor.organizationId }, select: { id: true } }),
  ]);
  if (!supplier) throw new InventoryServiceError(InventoryServiceErrorCode.SUPPLIER_NOT_FOUND, "Supplier not found");
  if (items.length !== new Set(input.lines.map((line) => line.inventoryItemId)).size) {
    throw new InventoryServiceError(InventoryServiceErrorCode.INVENTORY_ITEM_NOT_FOUND, "One of the ingredients wasn’t found");
  }
  return supplier;
}

/** Result of creating / sending: the order and its WhatsApp link. */
async function withLink(actor: InventoryActor, branchName: string, order: OrderRow, sendVia: "whatsapp" | "none") {
  const view = orderView(order);
  const text = await orderText(view, actor.organizationId, branchName, "order");
  return {
    ...view,
    id: view.id,
    poNumber: view.poNumber,
    supplierName: view.supplier?.name ?? "",
    whatsappUrl: sendVia === "whatsapp" && view.storedStatus !== "draft" ? waLink(view.supplier?.phone, text) : null,
    supplierHasPhone: Boolean(whatsappDigits(view.supplier?.phone)),
  };
}

/**
 * Creates a purchase order: sent now (with a WhatsApp link for the
 * supplier) or saved as a draft.
 */
export async function createPurchaseOrder(actor: InventoryActor, branchId: string, input: CreatePurchaseOrderInput) {
  const branch = await managerBranch(actor, branchId);
  const supplier = await checkLines(actor, input);
  const subtotal = input.lines.reduce((sum, line) => sum + line.quantity * line.unitCost, 0);
  const terms = input.paymentTerms ?? supplier.paymentTerms ?? "Credit 2 days";
  const send = input.status !== "draft";

  const order = await prisma.$transaction(async (tx) => {
    const last = await tx.purchaseOrder.findFirst({ where: { branchId }, orderBy: { poNumber: "desc" }, select: { poNumber: true } });
    return tx.purchaseOrder.create({
      data: {
        organizationId: actor.organizationId,
        branchId,
        poNumber: (last?.poNumber ?? 0) + 1,
        supplierId: supplier.id,
        status: send ? "sent" : "draft",
        source: input.source,
        sentAt: send ? new Date() : null,
        sentVia: send ? (input.sendVia === "whatsapp" ? "whatsapp" : "other") : null,
        expectedAt: input.expectedAt ? new Date(input.expectedAt) : null,
        paymentTerms: terms,
        gstPercent: input.gstPercent,
        totalCost: round2(subtotal),
        notes: input.notes || null,
        payDueAt: send && termDays(terms) === 0 && /upi on order/i.test(terms) ? new Date() : null,
        createdById: actor.userId,
        lines: { create: input.lines.map((line) => ({ inventoryItemId: line.inventoryItemId, orderedQuantity: line.quantity, unitCost: line.unitCost })) },
      },
      select: orderSelect,
    });
  });

  const result = await withLink(actor, branch.name, order, input.sendVia);
  return { ...result, supplier: result.supplierName };
}

/** Edits a draft (lines, supplier, delivery, terms); sending it is optional. */
export async function updateDraftOrder(actor: InventoryActor, branchId: string, orderId: string, input: CreatePurchaseOrderInput) {
  const branch = await managerBranch(actor, branchId);
  const existing = await loadOrder(actor, branchId, orderId);
  if (existing.status !== "draft") throw new InventoryServiceError(InventoryServiceErrorCode.INVALID_RECIPE, "Only drafts can be edited. Duplicate it to change a sent order.");
  const supplier = await checkLines(actor, input);
  const send = input.status !== "draft";
  const terms = input.paymentTerms ?? supplier.paymentTerms ?? existing.paymentTerms ?? "Credit 2 days";

  const order = await prisma.$transaction(async (tx) => {
    await tx.purchaseOrderLine.deleteMany({ where: { purchaseOrderId: existing.id } });
    return tx.purchaseOrder.update({
      where: { id: existing.id },
      data: {
        supplierId: supplier.id,
        status: send ? "sent" : "draft",
        sentAt: send ? new Date() : null,
        sentVia: send ? (input.sendVia === "whatsapp" ? "whatsapp" : "other") : null,
        expectedAt: input.expectedAt ? new Date(input.expectedAt) : null,
        paymentTerms: terms,
        gstPercent: input.gstPercent,
        notes: input.notes || null,
        totalCost: round2(input.lines.reduce((sum, line) => sum + line.quantity * line.unitCost, 0)),
        lines: { create: input.lines.map((line) => ({ inventoryItemId: line.inventoryItemId, orderedQuantity: line.quantity, unitCost: line.unitCost })) },
      },
      select: orderSelect,
    });
  });
  return withLink(actor, branch.name, order, input.sendVia);
}

/** Sends a draft (e.g. a standing order made last evening). */
export async function sendDraftOrder(actor: InventoryActor, branchId: string, orderId: string) {
  const branch = await managerBranch(actor, branchId);
  const existing = await loadOrder(actor, branchId, orderId);
  if (existing.status !== "draft") throw new InventoryServiceError(InventoryServiceErrorCode.INVALID_RECIPE, "This order was already sent");
  const order = await prisma.purchaseOrder.update({ where: { id: existing.id }, data: { status: "sent", sentAt: new Date(), sentVia: "whatsapp" }, select: orderSelect });
  return withLink(actor, branch.name, order, "whatsapp");
}

/** WhatsApp link for an order: the order, a "late" reminder, a cancellation or receiving issues. */
export async function shareOrder(actor: InventoryActor, branchId: string, orderId: string, kind: "order" | "remind" | "cancel" | "issues") {
  const branch = await managerBranch(actor, branchId);
  const view = orderView(await loadOrder(actor, branchId, orderId));
  const text = await orderText(view, actor.organizationId, branch.name, kind);
  return { url: waLink(view.supplier?.phone, text), hasPhone: Boolean(whatsappDigits(view.supplier?.phone)), text };
}

/**
 * Receives goods against an order: received quantities go into stock at
 * the billed price (a goods receipt), issues are noted, and the order
 * becomes partly or fully received. Payment falls due by the terms.
 */
export async function receivePurchaseOrder(actor: InventoryActor, branchId: string, orderId: string, input: ReceivePurchaseOrderInput) {
  const branch = await managerBranch(actor, branchId);
  const order = await loadOrder(actor, branchId, orderId);
  if (!OPEN.includes(order.status)) throw new InventoryServiceError(InventoryServiceErrorCode.INVALID_RECIPE, "Only sent or partly received orders can be received");

  const byLine = new Map(order.lines.map((line) => [line.id, line]));
  const arriving = input.lines.filter((entry) => byLine.has(entry.lineId) && entry.quantity > 0);
  const hasIssue = input.lines.some((entry) => entry.issue);
  if (!arriving.length && !hasIssue) throw new InventoryServiceError(InventoryServiceErrorCode.INVALID_RECIPE, "Enter what arrived");

  let purchaseId: string | null = null;
  if (arriving.length) {
    const purchase = await createPurchase(actor, branchId, {
      supplierId: order.supplierId ?? undefined,
      items: arriving.map((entry) => {
        const line = byLine.get(entry.lineId)!;
        return { inventoryItemId: line.inventoryItemId, quantity: Math.round(entry.quantity * 1000) / 1000, unitCost: Math.round((entry.billedUnitCost ?? num(line.unitCost)) * 10000) / 10000 };
      }),
      notes: `Received against PO-${order.poNumber}`,
    });
    purchaseId = purchase.id;
  }

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    if (purchaseId) await tx.purchase.update({ where: { id: purchaseId }, data: { purchaseOrderId: order.id } });
    for (const entry of input.lines) {
      const line = byLine.get(entry.lineId);
      if (!line) continue;
      await tx.purchaseOrderLine.update({
        where: { id: line.id },
        data: {
          receivedQuantity: { increment: Math.max(0, entry.quantity) },
          ...(entry.billedUnitCost !== undefined && { billedUnitCost: entry.billedUnitCost }),
          ...(entry.issue !== undefined && { issue: entry.issue }),
        },
      });
    }
    const lines = await tx.purchaseOrderLine.findMany({ where: { purchaseOrderId: order.id }, select: { orderedQuantity: true, receivedQuantity: true } });
    const all = lines.every((line) => num(line.receivedQuantity) >= num(line.orderedQuantity));
    const any = lines.some((line) => num(line.receivedQuantity) > 0);
    await tx.purchaseOrder.update({
      where: { id: order.id },
      data: {
        status: all ? "received" : any ? "partial" : order.status,
        ...(all && { receivedAt: now }),
        ...(!order.payDueAt && any && { payDueAt: new Date(now.getTime() + termDays(order.paymentTerms) * DAY) }),
        ...(input.billUrl && { billUrl: input.billUrl }),
      },
    });
  });

  const updated = orderView(await loadOrder(actor, branchId, orderId));
  const issues = hasIssue ? await orderText(updated, actor.organizationId, branch.name, "issues") : null;
  return { order: updated, received: arriving.length, issuesUrl: issues ? waLink(updated.supplier?.phone, issues) : null };
}

/** Attaches the supplier bill (photo or PDF already uploaded). */
export async function attachBill(actor: InventoryActor, branchId: string, orderId: string, url: string) {
  await managerBranch(actor, branchId);
  const order = await loadOrder(actor, branchId, orderId);
  await prisma.purchaseOrder.update({ where: { id: order.id }, data: { billUrl: url } });
  return { billUrl: url };
}

/** Cancels a sent order (drafts are deleted). Anything received stays in stock. */
export async function cancelPurchaseOrder(actor: InventoryActor, branchId: string, orderId: string) {
  const branch = await managerBranch(actor, branchId);
  const order = await loadOrder(actor, branchId, orderId);
  if (order.status === "draft") {
    await prisma.purchaseOrder.delete({ where: { id: order.id } });
    return { deleted: true, whatsappUrl: null };
  }
  if (!OPEN.includes(order.status)) throw new InventoryServiceError(InventoryServiceErrorCode.INVALID_RECIPE, "Only open orders can be cancelled");
  const updated = await prisma.purchaseOrder.update({ where: { id: order.id }, data: { status: "cancelled", cancelledAt: new Date() }, select: orderSelect });
  const view = orderView(updated);
  const text = await orderText(view, actor.organizationId, branch.name, "cancel");
  return { deleted: false, whatsappUrl: waLink(view.supplier?.phone, text) };
}

/** "Mark as paid". */
export async function markOrderPaid(actor: InventoryActor, branchId: string, orderId: string, input: MarkPaidInput) {
  await managerBranch(actor, branchId);
  const order = await loadOrder(actor, branchId, orderId);
  if (order.status === "draft" || order.status === "cancelled") throw new InventoryServiceError(InventoryServiceErrorCode.INVALID_RECIPE, "This order has nothing to pay");
  const updated = await prisma.purchaseOrder.update({ where: { id: order.id }, data: { paidAt: new Date(), paidMethod: input.method, paidRef: input.ref || null }, select: orderSelect });
  return orderView(updated);
}

// ─── PDF ────────────────────────────────────────────────────────────────

/** pdf-lib's standard fonts can't draw ₹ and some symbols. */
const safe = (text: string) => text.replace(/₹/g, "Rs ").replace(/[^\x20-\x7E]/g, (char) => ({ "·": "-", "—": "-", "–": "-", "’": "'", "“": '"', "”": '"', "×": "x" })[char] ?? "");

/** The purchase order as a PDF. */
export async function purchaseOrderPdf(actor: InventoryActor, branchId: string, orderId: string) {
  const branch = await managerBranch(actor, branchId);
  const view = orderView(await loadOrder(actor, branchId, orderId));
  const organization = await prisma.organization.findUnique({ where: { id: actor.organizationId }, select: { name: true, gstin: true } });

  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.12, 0.11, 0.17);
  const muted = rgb(0.42, 0.4, 0.45);
  let y = 790;
  const text = (value: string, x: number, size = 10, options: { font?: typeof font; color?: ReturnType<typeof rgb>; right?: boolean } = {}) => {
    const clean = safe(value);
    const width = (options.font ?? font).widthOfTextAtSize(clean, size);
    page.drawText(clean, { x: options.right ? x - width : x, y, size, font: options.font ?? font, color: options.color ?? ink });
  };

  text(organization?.name ?? "", 50, 18, { font: bold });
  text(`PURCHASE ORDER`, 545, 12, { font: bold, right: true });
  y -= 18;
  text(branch.name + (branch.address ? `, ${branch.address}` : ""), 50, 9, { color: muted });
  text(view.number, 545, 16, { font: bold, right: true });
  y -= 14;
  if (branch.phone) text(`Phone ${branch.phone}`, 50, 9, { color: muted });
  text(`Date ${new Date(view.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}`, 545, 9, { color: muted, right: true });
  y -= 14;
  if (branch.gstin || organization?.gstin) text(`GSTIN ${branch.gstin || organization?.gstin}`, 50, 9, { color: muted });
  y -= 30;

  text("Supplier", 50, 9, { color: muted });
  text("Deliver by", 260, 9, { color: muted });
  text("Payment", 420, 9, { color: muted });
  y -= 14;
  text(view.supplier?.name ?? "-", 50, 11, { font: bold });
  text(view.expectedAt ? new Date(view.expectedAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "-", 260, 11);
  text(view.paymentTerms ?? "-", 420, 11);
  y -= 12;
  if (view.supplier?.phone) text(view.supplier.phone, 50, 9, { color: muted });
  y -= 28;

  page.drawRectangle({ x: 45, y: y - 6, width: 505, height: 22, color: rgb(0.95, 0.94, 0.92) });
  y += 1;
  text("Item", 52, 9, { font: bold });
  text("Quantity", 330, 9, { font: bold, right: true });
  text("Price / unit", 440, 9, { font: bold, right: true });
  text("Amount", 543, 9, { font: bold, right: true });
  y -= 26;
  for (const line of view.lines) {
    text(line.name, 52, 10);
    text(`${Math.round(line.ordered * 1000) / 1000} ${line.unit}`, 330, 10, { right: true });
    text(`Rs ${line.unitCost.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`, 440, 10, { right: true });
    text(`Rs ${round2(line.ordered * line.unitCost).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`, 543, 10, { right: true });
    y -= 8;
    page.drawLine({ start: { x: 45, y }, end: { x: 550, y }, thickness: 0.5, color: rgb(0.9, 0.89, 0.87) });
    y -= 14;
    if (y < 120) break;
  }
  y -= 6;
  for (const [label, value, strong] of [
    ["Subtotal", view.subtotal, false],
    [`GST ${view.gstPercent}%`, view.gst, false],
    ["Total", view.total, true],
  ] as [string, number, boolean][]) {
    text(label, 440, strong ? 11 : 10, { right: true, font: strong ? bold : font });
    text(`Rs ${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`, 543, strong ? 11 : 10, { right: true, font: strong ? bold : font });
    y -= 16;
  }
  if (view.notes) {
    y -= 14;
    text("Notes", 50, 9, { color: muted });
    y -= 13;
    text(view.notes.slice(0, 110), 50, 10);
  }
  y = 60;
  text("Generated by Morfikos", 50, 8, { color: muted });
  return { fileName: `${view.number}.pdf`, bytes: Buffer.from(await pdf.save()) };
}

// ─── Board ──────────────────────────────────────────────────────────────

/** Suggested top-up: 3 days of use plus the minimum, minus what's there. */
function suggestQuantity(item: { usePerDay: number; min: number; stock: number; unit: string }) {
  const need = item.usePerDay * 3 + item.min - item.stock;
  if (need <= 0) return 0;
  return item.unit === "pcs" ? Math.ceil(need) : Math.ceil(need * 2) / 2;
}

/**
 * Everything "Purchasing & suppliers" shows: orders (with late worked
 * out), today's arrivals, suggested orders from low stock, supplier cards
 * with on-time rate and price changes, supplier comparison, what you owe,
 * price increases and standing orders.
 */
export async function getPurchasingBoard(actor: InventoryActor, branchId: string) {
  const branch = await managerBranch(actor, branchId);
  const now = Date.now();
  const dayStart = startOfLocalDay(branch.timezone, new Date(now));
  const dayEnd = new Date(dayStart.getTime() + DAY);
  const clock = localClock(branch.timezone, new Date(now));
  const monthStart = new Date(dayStart.getTime() - (Number(clock.date.slice(8, 10)) - 1) * DAY);
  const lastMonthStart = new Date(monthStart.getTime() - 31 * DAY);
  const lastMonthSameDay = new Date(now - 30 * DAY);
  const weekAgo = new Date(now - 7 * DAY);
  const twoWeeksAgo = new Date(now - 14 * DAY);

  const [orders, stock, suppliers, spendThisMonth, spendLastMonth, priceLines, standing, recipeLines] = await Promise.all([
    prisma.purchaseOrder.findMany({ where: { branchId, createdAt: { gte: new Date(now - 180 * DAY) } }, orderBy: { poNumber: "desc" }, select: orderSelect }),
    getRecipesStockBoard(actor, branchId),
    prisma.supplier.findMany({ where: { organizationId: actor.organizationId, isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true, phone: true, itemsNote: true, paymentTerms: true, deliveryNote: true } }),
    prisma.purchase.aggregate({ where: { branchId, createdAt: { gte: monthStart } }, _sum: { totalCost: true } }),
    prisma.purchase.aggregate({ where: { branchId, createdAt: { gte: lastMonthStart, lt: lastMonthSameDay } }, _sum: { totalCost: true } }),
    prisma.purchaseLine.findMany({
      where: { purchase: { branchId } },
      orderBy: { purchase: { createdAt: "desc" } },
      take: 3000,
      select: { inventoryItemId: true, unitCost: true, purchase: { select: { createdAt: true, supplierId: true } }, inventoryItem: { select: { name: true, unit: true } } },
    }),
    prisma.standingOrder.findMany({ where: { branchId }, orderBy: { createdAt: "asc" }, select: { id: true, quantity: true, repeat: true, active: true, lastRunFor: true, supplier: { select: { id: true, name: true } }, inventoryItem: { select: { id: true, name: true, unit: true } } } }),
    prisma.recipeLine.findMany({ where: { variantId: null, addonId: null, menuItem: { organizationId: actor.organizationId, isActive: true } }, select: { inventoryItemId: true, menuItem: { select: { name: true } } } }),
  ]);

  const views = orders.map((order) => orderView(order, now));
  const open = views.filter((order) => OPEN.includes(order.storedStatus));
  const arrivingToday = open.filter((order) => order.status === "late" || (order.expectedAt && new Date(order.expectedAt) < dayEnd));
  const openedThisWeek = views.filter((order) => order.storedStatus !== "draft" && new Date(order.createdAt) >= weekAgo).length;
  const openedLastWeek = views.filter((order) => order.storedStatus !== "draft" && new Date(order.createdAt) >= twoWeeksAgo && new Date(order.createdAt) < weekAgo).length;

  // Price history per item and per item+supplier (newest first in priceLines).
  const itemPrices = new Map<string, { name: string; unit: string; prices: { cost: number; at: Date; supplierId: string | null }[] }>();
  for (const line of priceLines) {
    const entry = itemPrices.get(line.inventoryItemId) ?? { name: line.inventoryItem.name, unit: UNIT_LABEL[line.inventoryItem.unit] ?? "", prices: [] };
    entry.prices.push({ cost: num(line.unitCost), at: line.purchase.createdAt, supplierId: line.purchase.supplierId });
    itemPrices.set(line.inventoryItemId, entry);
  }
  const dishesUsing = (itemId: string) => [...new Set(recipeLines.filter((line) => line.inventoryItemId === itemId).map((line) => line.menuItem.name))];
  const supplierName = (id: string | null) => suppliers.find((supplier) => supplier.id === id)?.name ?? "Supplier";

  const rises = [...itemPrices.entries()]
    .map(([itemId, entry]) => {
      const last3 = entry.prices.slice(0, 3).reverse();
      if (last3.length < 2 || entry.prices[0]!.at < monthStart) return null;
      const first = last3[0]!.cost;
      const latest = last3.at(-1)!.cost;
      if (!first || latest <= first * 1.03) return null;
      return { inventoryItemId: itemId, name: entry.name, unit: entry.unit, supplier: supplierName(entry.prices[0]!.supplierId), prices: last3.map((price) => price.cost), percent: Math.round((latest / first - 1) * 100), dishes: dishesUsing(itemId) };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
    .sort((a, b) => b.percent - a.percent);

  // Suggested orders: low items not already on an open order, by usual supplier.
  const onOrder = new Set(open.flatMap((order) => order.lines.filter((line) => line.received < line.ordered).map((line) => line.inventoryItemId)));
  const lastPrice = (itemId: string, fallback: number) => itemPrices.get(itemId)?.prices[0]?.cost ?? fallback;
  const suggestions = new Map<string, { inventoryItemId: string; name: string; unit: string; quantity: number; unitCost: number }[]>();
  for (const item of stock.ingredients) {
    if (item.isInHouse || !item.supplier || onOrder.has(item.id)) continue;
    const low = item.stock < item.min || (item.daysLeft !== null && item.daysLeft < 2);
    const quantity = suggestQuantity(item);
    if (!low || quantity <= 0) continue;
    const list = suggestions.get(item.supplier.id) ?? [];
    list.push({ inventoryItemId: item.id, name: item.name, unit: item.unit, quantity, unitCost: lastPrice(item.id, item.cost) });
    suggestions.set(item.supplier.id, list);
  }

  // Supplier cards.
  const supplierCards = suppliers.map((supplier) => {
    const mine = views.filter((order) => order.supplier?.id === supplier.id);
    const delivered = mine.filter((order) => order.receivedAt && order.expectedAt);
    const onTime = delivered.length ? Math.round((delivered.filter((order) => new Date(order.receivedAt!).getTime() <= new Date(order.expectedAt!).getTime() + 60 * 60 * 1000).length / delivered.length) * 100) : null;
    const changes = [...itemPrices.values()]
      .map((entry) => entry.prices.filter((price) => price.supplierId === supplier.id).slice(0, 3))
      .filter((prices) => prices.length >= 2)
      .map((prices) => prices[0]!.cost / prices.at(-1)!.cost - 1);
    const last = mine.find((order) => order.storedStatus !== "cancelled" && order.storedStatus !== "draft");
    return {
      id: supplier.id,
      name: supplier.name,
      phone: supplier.phone,
      itemsNote: supplier.itemsNote,
      paymentTerms: supplier.paymentTerms,
      deliveryNote: supplier.deliveryNote,
      items: stock.ingredients.filter((item) => item.supplier?.id === supplier.id).length,
      onTime,
      spendThisMonth: round2(mine.filter((order) => order.storedStatus !== "cancelled" && order.storedStatus !== "draft" && new Date(order.createdAt) >= monthStart).reduce((sum, order) => sum + order.total, 0)),
      priceChange: changes.length ? Math.round((changes.reduce((sum, value) => sum + value, 0) / changes.length) * 1000) / 10 : 0,
      lastOrderId: last?.id ?? null,
    };
  });

  // Compare: items bought from more than one supplier (last price each).
  const compare = [...itemPrices.entries()]
    .map(([itemId, entry]) => {
      const bySupplier = new Map<string, number>();
      for (const price of entry.prices) if (price.supplierId && !bySupplier.has(price.supplierId)) bySupplier.set(price.supplierId, price.cost);
      if (bySupplier.size < 2) return null;
      return {
        inventoryItemId: itemId,
        name: entry.name,
        unit: entry.unit,
        options: [...bySupplier.entries()].map(([supplierId, cost]) => ({ supplierId, supplier: supplierName(supplierId), price: cost, delivery: suppliers.find((supplier) => supplier.id === supplierId)?.deliveryNote ?? "—" })).sort((a, b) => a.price - b.price),
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
    .slice(0, 8);

  const owed = views.filter((order) => order.owes).sort((a, b) => (a.payDueAt ?? "9").localeCompare(b.payDueAt ?? "9"));
  const weekEnd = now + 7 * DAY;

  return {
    generatedAt: new Date(now).toISOString(),
    orders: views,
    today: arrivingToday,
    drafts: views.filter((order) => order.storedStatus === "draft" && order.source === "standing"),
    suggested: [...suggestions.entries()].map(([supplierId, items]) => ({ supplierId, supplier: supplierName(supplierId), items, total: round2(items.reduce((sum, item) => sum + item.quantity * item.unitCost, 0) * 1.05) })),
    stats: {
      openCount: open.length,
      openValue: round2(open.reduce((sum, order) => sum + order.total, 0)),
      openedThisWeek,
      openedLastWeek,
      arrivingToday: arrivingToday.length,
      late: open.filter((order) => order.status === "late").length,
      spentThisMonth: num(spendThisMonth._sum.totalCost),
      spentLastMonthSoFar: num(spendLastMonth._sum.totalCost),
      priceIncreases: rises.length,
    },
    rises,
    suppliers: supplierCards,
    compare,
    payments: {
      owed,
      owedTotal: round2(owed.reduce((sum, order) => sum + order.total, 0)),
      overdueTotal: round2(owed.filter((order) => order.overdue).reduce((sum, order) => sum + order.total, 0)),
      dueThisWeek: owed.filter((order) => !order.overdue && order.payDueAt && new Date(order.payDueAt).getTime() <= weekEnd),
    },
    standing: standing.map((entry) => ({
      id: entry.id,
      supplier: entry.supplier,
      item: { id: entry.inventoryItem.id, name: entry.inventoryItem.name, unit: UNIT_LABEL[entry.inventoryItem.unit] ?? "" },
      quantity: num(entry.quantity),
      repeat: entry.repeat,
      active: entry.active,
      lastRunFor: entry.lastRunFor,
      amount: round2(num(entry.quantity) * lastPrice(entry.inventoryItem.id, stock.ingredients.find((item) => item.id === entry.inventoryItem.id)?.cost ?? 0)),
    })),
    ingredients: stock.ingredients.map((item) => ({ id: item.id, name: item.name, unit: item.unit, supplierId: item.supplier?.id ?? null, lastPrice: lastPrice(item.id, item.cost), suggest: suggestQuantity(item), isInHouse: item.isInHouse })),
  };
}

// ─── Standing orders ────────────────────────────────────────────────────

export async function createStandingOrder(actor: InventoryActor, branchId: string, input: StandingOrderInput) {
  await managerBranch(actor, branchId);
  const [supplier, item] = await Promise.all([
    prisma.supplier.findFirst({ where: { id: input.supplierId, organizationId: actor.organizationId }, select: { id: true } }),
    prisma.inventoryItem.findFirst({ where: { id: input.inventoryItemId, organizationId: actor.organizationId }, select: { id: true } }),
  ]);
  if (!supplier) throw new InventoryServiceError(InventoryServiceErrorCode.SUPPLIER_NOT_FOUND, "Supplier not found");
  if (!item) throw new InventoryServiceError(InventoryServiceErrorCode.INVENTORY_ITEM_NOT_FOUND, "Ingredient not found");
  return prisma.standingOrder.create({
    data: { organizationId: actor.organizationId, branchId, supplierId: supplier.id, inventoryItemId: item.id, quantity: input.quantity, repeat: input.repeat, createdById: actor.userId },
    select: { id: true },
  });
}

export async function setStandingActive(actor: InventoryActor, branchId: string, standingId: string, active: boolean) {
  await managerBranch(actor, branchId);
  const result = await prisma.standingOrder.updateMany({ where: { id: standingId, branchId }, data: { active } });
  if (!result.count) throw new InventoryServiceError(InventoryServiceErrorCode.PURCHASE_NOT_FOUND, "Standing order not found");
  return { active };
}

export async function deleteStandingOrder(actor: InventoryActor, branchId: string, standingId: string) {
  await managerBranch(actor, branchId);
  const result = await prisma.standingOrder.deleteMany({ where: { id: standingId, branchId } });
  if (!result.count) throw new InventoryServiceError(InventoryServiceErrorCode.PURCHASE_NOT_FOUND, "Standing order not found");
  return { deleted: true };
}

/** Does a standing order repeat on this weekday (0 = Sunday)? */
function repeatsOn(repeat: string, weekday: number): boolean {
  if (repeat === "weekdays") return weekday >= 1 && weekday <= 5;
  if (repeat === "mwf") return weekday === 1 || weekday === 3 || weekday === 5;
  if (repeat === "saturday") return weekday === 6;
  return true;
}

/** Hour (local) from which tomorrow's standing orders are made. */
const STANDING_HOUR = 18;

/**
 * Makes tomorrow's purchase orders from standing orders, once per day per
 * outlet, from 6 pm local time. One draft PO per supplier, delivery 7 am,
 * ready to send with one tap.
 */
export async function runStandingOrders(now = new Date()): Promise<number> {
  const due = await prisma.standingOrder.findMany({
    where: { active: true },
    select: { id: true, organizationId: true, branchId: true, supplierId: true, inventoryItemId: true, quantity: true, repeat: true, lastRunFor: true, createdById: true, supplier: { select: { paymentTerms: true } } },
  });
  if (!due.length) return 0;

  const branches = await prisma.branch.findMany({ where: { id: { in: [...new Set(due.map((entry) => entry.branchId))] }, status: "active" }, select: { id: true, timezone: true } });
  let created = 0;

  for (const branch of branches) {
    const clock = localClock(branch.timezone, now);
    if (clock.minutes < STANDING_HOUR * 60) continue;
    const tomorrowStart = new Date(startOfLocalDay(branch.timezone, now).getTime() + DAY);
    const tomorrow = localClock(branch.timezone, new Date(tomorrowStart.getTime() + 12 * 60 * 60 * 1000));
    const forDate = tomorrow.date;
    const weekday = new Date(`${forDate}T12:00:00Z`).getUTCDay();
    const todo = due.filter((entry) => entry.branchId === branch.id && entry.lastRunFor !== forDate && repeatsOn(entry.repeat, weekday));
    if (!todo.length) continue;

    const bySupplier = new Map<string, typeof todo>();
    for (const entry of todo) bySupplier.set(entry.supplierId, [...(bySupplier.get(entry.supplierId) ?? []), entry]);

    for (const [supplierId, entries] of bySupplier) {
      const costs = await prisma.branchStock.findMany({ where: { branchId: branch.id, inventoryItemId: { in: entries.map((entry) => entry.inventoryItemId) } }, select: { inventoryItemId: true, avgUnitCost: true } });
      const first = entries[0]!;
      await prisma.$transaction(async (tx) => {
        // Re-check inside the transaction so two API instances don't both make it.
        const fresh = await tx.standingOrder.findMany({ where: { id: { in: entries.map((entry) => entry.id) }, lastRunFor: { not: forDate } }, select: { id: true } });
        const freshIds = new Set(fresh.map((entry) => entry.id));
        const lines = entries.filter((entry) => freshIds.has(entry.id));
        if (!lines.length) return;
        const last = await tx.purchaseOrder.findFirst({ where: { branchId: branch.id }, orderBy: { poNumber: "desc" }, select: { poNumber: true } });
        const total = lines.reduce((sum, entry) => sum + num(entry.quantity) * num(costs.find((cost) => cost.inventoryItemId === entry.inventoryItemId)?.avgUnitCost), 0);
        await tx.purchaseOrder.create({
          data: {
            organizationId: first.organizationId,
            branchId: branch.id,
            poNumber: (last?.poNumber ?? 0) + 1,
            supplierId,
            status: "draft",
            source: "standing",
            expectedAt: new Date(tomorrowStart.getTime() + 7 * 60 * 60 * 1000),
            paymentTerms: first.supplier.paymentTerms ?? "Credit 2 days",
            totalCost: round2(total),
            notes: "Standing order",
            createdById: first.createdById,
            lines: {
              create: lines.map((entry) => ({
                inventoryItemId: entry.inventoryItemId,
                orderedQuantity: entry.quantity,
                unitCost: num(costs.find((cost) => cost.inventoryItemId === entry.inventoryItemId)?.avgUnitCost),
              })),
            },
          },
        });
        await tx.standingOrder.updateMany({ where: { id: { in: lines.map((entry) => entry.id) } }, data: { lastRunFor: forDate } });
        created += 1;
      });
    }
  }
  return created;
}

let standingTimer: NodeJS.Timeout | null = null;

/** Checks standing orders every 10 minutes (and once at start). */
export function startStandingOrderScheduler(log: { error: (data: unknown, message: string) => void }) {
  if (standingTimer) return;
  const tick = () => void runStandingOrders().catch((error: unknown) => log.error({ err: error }, "Standing orders run failed"));
  setTimeout(tick, 15_000).unref();
  standingTimer = setInterval(tick, 10 * 60 * 1000);
  standingTimer.unref();
}

// ─── Supplier import ────────────────────────────────────────────────────

const SUPPLIER_COLUMNS = [
  { header: "name", key: "name", width: 24 },
  { header: "phone", key: "phone", width: 16 },
  { header: "items", key: "items", width: 30 },
  { header: "payment terms", key: "terms", width: 18 },
  { header: "delivery days", key: "delivery", width: 18 },
];

export async function supplierTemplate() {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Suppliers");
  sheet.columns = SUPPLIER_COLUMNS;
  sheet.addRow({ name: "Fresh Farms", phone: "98450 11223", items: "Vegetables, paneer, chicken", terms: "Credit 2 days", delivery: "Same day" });
  sheet.addRow({ name: "Nandini Dairy", phone: "98860 44120", items: "Milk, curd", terms: "Cash on delivery", delivery: "Daily 7 am" });
  sheet.getRow(1).font = { bold: true };
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

/** Imports suppliers (name, phone, items, payment terms, delivery days) from Excel or CSV. */
export async function importSuppliers(actor: InventoryActor, branchId: string, file: Buffer, fileName: string, dryRun = false) {
  await managerBranch(actor, branchId);
  let rows: Record<string, string>[] = [];
  if (/\.csv$/i.test(fileName)) {
    const lines = file.toString("utf8").replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim());
    const split = (line: string) => line.match(/("([^"]|"")*"|[^,]*)(,|$)/g)?.map((cell) => cell.replace(/,$/, "").replace(/^"|"$/g, "").replace(/""/g, '"').trim()) ?? [];
    const headers = split(lines[0] ?? "").map((header) => header.toLowerCase());
    rows = lines.slice(1).map((line) => Object.fromEntries(split(line).map((cell, index) => [headers[index] ?? "", cell])));
  } else {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(file as unknown as ArrayBuffer);
    const sheet = workbook.worksheets[0];
    const headers: string[] = [];
    sheet?.getRow(1).eachCell((cell, column) => (headers[column] = String(cell.text).trim().toLowerCase()));
    sheet?.eachRow((row, index) => {
      if (index === 1) return;
      const entry: Record<string, string> = {};
      row.eachCell((cell, column) => headers[column] && (entry[headers[column]!] = String(cell.text).trim()));
      rows.push(entry);
    });
  }

  if (dryRun) {
    const names = rows.map((row) => (row.name ?? "").trim()).filter(Boolean);
    const existing = await prisma.supplier.findMany({ where: { organizationId: actor.organizationId, name: { in: names, mode: "insensitive" } }, select: { name: true } });
    const known = new Set(existing.map((entry) => entry.name.toLowerCase()));
    return {
      added: 0,
      updated: 0,
      preview: rows
        .filter((row) => (row.name ?? "").trim())
        .map((row) => ({
          name: row.name!.trim(),
          phone: row.phone ?? "",
          items: row.items ?? "",
          terms: row["payment terms"] ?? row.terms ?? "",
          delivery: row["delivery days"] ?? row.delivery ?? "",
          exists: known.has(row.name!.trim().toLowerCase()),
        })),
    };
  }

  let added = 0;
  let updated = 0;
  for (const row of rows) {
    const name = (row.name ?? "").trim();
    if (!name) continue;
    const data = {
      ...(row.phone && { phone: row.phone.slice(0, 20) }),
      ...(row.items && { itemsNote: row.items.slice(0, 200) }),
      ...((row["payment terms"] ?? row.terms) && { paymentTerms: (row["payment terms"] ?? row.terms)!.slice(0, 60) }),
      ...((row["delivery days"] ?? row.delivery) && { deliveryNote: (row["delivery days"] ?? row.delivery)!.slice(0, 60) }),
    };
    const existing = await prisma.supplier.findFirst({ where: { organizationId: actor.organizationId, name: { equals: name, mode: "insensitive" } }, select: { id: true } });
    if (existing) {
      await prisma.supplier.update({ where: { id: existing.id }, data: { ...data, isActive: true } });
      updated += 1;
    } else {
      await prisma.supplier.create({ data: { organizationId: actor.organizationId, name, ...data } });
      added += 1;
    }
  }
  return { added, updated, preview: [] as { name: string; phone: string; items: string; terms: string; delivery: string; exists: boolean }[] };
}
