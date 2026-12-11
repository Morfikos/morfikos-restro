import { createPrismaClient } from "@morfikos/database";
import { buildBill, buildKot, buildTestPage, sendToNetworkPrinter } from "@morfikos/printer";
import QRCode from "qrcode";

import { getBillView } from "../billing/service.js";
import { getOrderDetail } from "../orders/service.js";

import { OrderItemStatus, OrderStatus } from "../orders/constants.js";
import { type PosSettings, readPosSettings } from "./settings.js";

const prisma = createPrismaClient();

/** How far back bestsellers are counted. */
const BESTSELLER_DAYS = 30;

/** At most this many dishes are flagged as bestsellers. */
const BESTSELLER_LIMIT = 12;

/** Who is calling: their organization and the branches they can open. */
export interface PosActor {
  organizationId: string;
  branchIds: string[];
}

/**
 * Finds an active branch of the organization that the user can access.
 *
 * @param actor - The authenticated user.
 * @param branchId - The branch ID.
 * @returns The branch's settings JSON, or null if not found or not accessible.
 */
async function findBranch(actor: PosActor, branchId: string) {
  if (!actor.branchIds.includes(branchId)) {
    return null;
  }

  return prisma.branch.findFirst({
    where: { id: branchId, organizationId: actor.organizationId, status: "active" },
    select: { id: true, settings: true },
  });
}

/**
 * The branch's POS counter settings, with defaults for anything not set.
 *
 * @param actor - The authenticated user.
 * @param branchId - The branch ID.
 * @returns The settings, or null if the branch isn't found or accessible.
 */
export async function getPosSettings(actor: PosActor, branchId: string): Promise<PosSettings | null> {
  const branch = await findBranch(actor, branchId);

  return branch ? readPosSettings(branch.settings) : null;
}

/**
 * Changes some of the branch's POS settings. Other branch settings in the
 * same JSON (approval limits and so on) are kept.
 *
 * @param actor - The authenticated user (owner or manager).
 * @param branchId - The branch ID.
 * @param changes - The settings to change.
 * @returns The complete updated settings, or null if the branch isn't found.
 */
export async function updatePosSettings(
  actor: PosActor,
  branchId: string,
  changes: Partial<PosSettings>,
): Promise<PosSettings | null> {
  const branch = await findBranch(actor, branchId);

  if (!branch) {
    return null;
  }

  const current = readPosSettings(branch.settings);
  const next = { ...current, ...changes };
  const others =
    typeof branch.settings === "object" && branch.settings !== null && !Array.isArray(branch.settings)
      ? (branch.settings as Record<string, unknown>)
      : {};

  await prisma.branch.update({
    where: { id: branch.id },
    data: { settings: { ...others, pos: next } },
  });

  return next;
}

/**
 * The branch's best-selling dishes over the last 30 days, by quantity sold
 * (cancelled orders and voided lines don't count).
 *
 * @param actor - The authenticated user.
 * @param branchId - The branch ID.
 * @returns The dishes with the quantity sold, best first, or null if the
 * branch isn't found or accessible.
 */
export async function getBestsellers(actor: PosActor, branchId: string) {
  const branch = await findBranch(actor, branchId);

  if (!branch) {
    return null;
  }

  const since = new Date(Date.now() - BESTSELLER_DAYS * 24 * 60 * 60 * 1000);

  const rows = await prisma.orderItem.groupBy({
    by: ["menuItemId"],
    where: {
      menuItemId: { not: null },
      status: { not: OrderItemStatus.VOID },
      order: { branchId: branch.id, createdAt: { gte: since }, status: { not: OrderStatus.CANCELLED } },
    },
    _sum: { quantity: true },
    orderBy: { _sum: { quantity: "desc" } },
    take: BESTSELLER_LIMIT,
  });

  return {
    days: BESTSELLER_DAYS,
    items: rows
      .filter((row): row is typeof row & { menuItemId: string } => row.menuItemId !== null)
      .map((row) => ({ menuItemId: row.menuItemId, quantity: row._sum.quantity ?? 0 })),
  };
}

// ─── Printing ──────────────────────────────────────────────────────────

/** Why a POS request (printing, UPI QR) failed, in words for the cashier. */
export class PosServiceError extends Error {
  constructor(
    public readonly code: "PRINTER_NOT_SET" | "PRINTER_UNREACHABLE" | "ORDER_NOT_FOUND" | "NOTHING_TO_PRINT" | "UPI_NOT_SET",
    message: string,
  ) {
    super(message);
    this.name = "PosServiceError";
  }
}

const ORDER_TYPE_LABEL: Record<string, string> = { DINE_IN: "Dine-in", TAKEAWAY: "Takeaway", DELIVERY: "Delivery" };

/**
 * Sends a test page to a printer address (before it is saved).
 *
 * @param actor - The authenticated user.
 * @param branchId - The branch ID.
 * @param printer - The printer's address, name and paper width.
 * @returns True, or null if the branch isn't found or accessible.
 * @throws PosServiceError When the printer can't be reached.
 */
export async function printTestPage(
  actor: PosActor,
  branchId: string,
  printer: { host: string; port: number; name: string; width: 48 | 32 },
): Promise<true | null> {
  const branch = await findBranch(actor, branchId);

  if (!branch) {
    return null;
  }

  try {
    await sendToNetworkPrinter(printer, buildTestPage(printer.name, printer.width));
  } catch (error: unknown) {
    throw new PosServiceError("PRINTER_UNREACHABLE", error instanceof Error ? error.message : "The printer can't be reached");
  }

  return true;
}

/**
 * Prints an order's KOT or bill on the branch's network bill printer.
 *
 * @param actor - The authenticated user.
 * @param branchId - The branch ID.
 * @param input - What to print: the order, "kot" (latest or a given KOT number) or "bill", and who prints it.
 * @returns The printer's name, or null if the branch isn't found or accessible.
 * @throws PosServiceError When there's no printer, nothing to print, or it can't be reached.
 */
export async function printOrderDocument(
  actor: PosActor,
  branchId: string,
  input: { orderId: string; kind: "kot" | "bill"; kotNumber?: number; userId: string },
): Promise<{ printer: string } | null> {
  const branch = await findBranch(actor, branchId);

  if (!branch) {
    return null;
  }

  const settings = readPosSettings(branch.settings);
  const printer = settings.printers.find((entry) => entry.id === settings.billPrinter);

  if (!printer) {
    throw new PosServiceError("PRINTER_NOT_SET", "No network printer is selected in POS settings");
  }

  const exists = await prisma.order.findFirst({
    where: { id: input.orderId, branchId: branch.id, organizationId: actor.organizationId },
    select: { id: true },
  });

  if (!exists) {
    throw new PosServiceError("ORDER_NOT_FOUND", "Order not found");
  }

  const order = await getOrderDetail(prisma, exists.id);
  const where = order.table ? `Table ${order.table.name}` : (ORDER_TYPE_LABEL[order.orderType] ?? order.orderType);
  let data: Buffer;
  let copies = 1;

  if (input.kind === "kot") {
    const kot = input.kotNumber ? order.kots.find((entry) => entry.kotNumber === input.kotNumber) : order.kots[order.kots.length - 1];

    if (!kot) {
      throw new PosServiceError("NOTHING_TO_PRINT", "This order hasn't been sent to the kitchen yet");
    }

    data = buildKot(
      {
        kotNumber: kot.kotNumber,
        orderNumber: order.orderNumber,
        where: order.customerName && !order.table ? `${where} - ${order.customerName}` : where,
        printedAt: new Date(),
        by: (await prisma.user.findUnique({ where: { id: input.userId }, select: { name: true } }))?.name ?? "",
        items: order.items
          .filter((item) => item.kotNumber === kot.kotNumber && item.status !== "VOID")
          .map((item) => ({ quantity: item.quantity, name: item.name, detail: item.variantName, note: item.note })),
        orderNote: order.note,
        allergyNote: order.allergyNote,
      },
      printer.width,
    );
  } else {
    if (!order.billRef) {
      throw new PosServiceError("NOTHING_TO_PRINT", "This order has no bill yet");
    }

    const bill = await getBillView(prisma, order.billRef.id);
    copies = settings.printCustomerCopy ? 2 : 1;
    const breakdown = Array.isArray(bill.taxBreakdown) ? (bill.taxBreakdown as { rate: number; cgstPaise: number; sgstPaise: number }[]) : [];

    const document = (customerCopy: boolean) =>
      buildBill(
        {
          restaurant: {
            name: order.branch.name,
            address: [order.branch.address, order.branch.city].filter(Boolean).join(", "),
            phone: order.branch.phone,
            gstin: order.branch.gstin,
            fssaiNo: order.branch.fssaiNo,
          },
          title: bill.invoice ? `Tax invoice ${bill.invoice.invoiceNumber}` : `Bill #${bill.billNumber}`,
          where,
          orderNumber: order.orderNumber,
          customerName: order.customerName,
          printedAt: new Date(),
          items: order.items
            .filter((item) => item.status !== "VOID")
            .map((item) => ({ quantity: item.quantity, name: item.variantName ? `${item.name} (${item.variantName})` : item.name, amountPaise: Math.round(item.lineSubtotal * 100) })),
          subtotalPaise: bill.subtotalPaise,
          discountPaise: bill.discountPaise,
          serviceCharge: bill.serviceChargeRate ? { rate: bill.serviceChargeRate, amountPaise: bill.serviceChargePaise } : null,
          taxes: breakdown.map((entry) => ({ rate: entry.rate, cgstPaise: entry.cgstPaise, sgstPaise: entry.sgstPaise })),
          taxPaise: bill.taxPaise,
          roundOffPaise: bill.roundOffPaise,
          totalPaise: bill.totalPaise,
          payments: bill.payments.map((payment) => ({ method: payment.method, amountPaise: payment.amountPaise, changePaise: payment.changePaise })),
          balanceDuePaise: bill.remainingPaise,
          customerCopy,
        },
        printer.width,
      );

    data = copies > 1 ? Buffer.concat([document(false), document(true)]) : document(false);
  }

  try {
    await sendToNetworkPrinter(printer, data);
  } catch (error: unknown) {
    throw new PosServiceError("PRINTER_UNREACHABLE", error instanceof Error ? error.message : "The printer can't be reached");
  }

  return { printer: printer.name };
}

// ─── UPI QR at the counter ───────────────────────────────────────────

/**
 * A UPI QR for an amount, made from the branch's UPI settings, shown at the
 * counter as soon as the cashier picks UPI (before the bill exists).
 *
 * @param actor - The authenticated user.
 * @param branchId - The branch ID.
 * @param amountPaise - The amount to collect.
 * @returns The UPI ID, payee, link and QR image, or null if the branch isn't found.
 * @throws PosServiceError When the branch has no UPI ID set up.
 */
export async function getCounterUpiQr(actor: PosActor, branchId: string, amountPaise: number) {
  const branch = await findBranch(actor, branchId);

  if (!branch) {
    return null;
  }

  const settings = await prisma.paymentSettings.findUnique({
    where: { branchId: branch.id },
    select: { upiEnabled: true, upiVpa: true, payeeName: true },
  });

  if (!settings?.upiVpa) {
    throw new PosServiceError("UPI_NOT_SET", "Add the café's UPI ID in payment settings to show a QR");
  }

  const params = new URLSearchParams({
    pa: settings.upiVpa,
    pn: settings.payeeName ?? "Restaurant",
    am: (amountPaise / 100).toFixed(2),
    cu: "INR",
    tn: "Bill payment",
  });
  // URLSearchParams encodes spaces as "+", which some UPI apps show literally.
  const upiUri = `upi://pay?${params.toString().replace(/\+/g, "%20")}`;

  return {
    vpa: settings.upiVpa,
    payeeName: settings.payeeName,
    amountPaise,
    upiUri,
    qrDataUrl: await QRCode.toDataURL(upiUri, { margin: 1, width: 360, errorCorrectionLevel: "M" }),
  };
}
