import { prisma, type Prisma } from "@morfikos/database";
import type { UserRole } from "@morfikos/auth";
import type { CreateApprovalInput, StaffPermission } from "@morfikos/validation";
import { applyBillDiscount, createCreditNote } from "../billing/service.js";
import { removeOrderItem } from "../orders/service.js";
import { staffCan } from "../staff/access.js";
import { assertShiftManager, rupees, ShiftControlError, type ShiftControlActor } from "./common.js";

/** Permission a manager needs to approve each kind. */
const KIND_PERMISSION: Record<string, StaffPermission> = {
  discount: "staff.money.discount",
  refund: "staff.money.refund",
  void: "staff.orders.void_after_kot",
  comp: "staff.orders.void_after_kot",
};

const KIND_LABEL: Record<string, string> = { discount: "Discount", refund: "Refund", void: "Void", comp: "Comp" };

/** Anyone signed in who can ask. */
export interface RequesterActor {
  userId: string;
  role: UserRole;
  organizationId: string;
  branchIds: string[];
}

/** What gets stored to apply later. */
type Payload =
  | { kind: "discount"; billId: string; discount: { type: "percentage" | "flat"; value: number; reasonCode?: string } }
  | { kind: "refund"; invoiceId: string; amountPaise: number }
  | { kind: "void" | "comp"; orderId: string; itemId: string };

/** The request as the POS / Shift page sees it. */
function view(request: { id: string; kind: string; status: string; title: string; reason: string | null; amountPaise: number | null; error: string | null; createdAt: Date; decidedAt: Date | null }, decidedBy?: string | null) {
  return {
    id: request.id,
    kind: request.kind,
    status: request.status,
    title: request.title,
    reason: request.reason,
    amountPaise: request.amountPaise,
    error: request.error,
    createdAt: request.createdAt.toISOString(),
    decidedAt: request.decidedAt?.toISOString() ?? null,
    decidedBy: decidedBy ?? null,
  };
}

/** Short name for where it happened: "T6" or "#1042". */
function placeOf(order: { orderNumber: string; table: { name: string } | null } | null | undefined): string {
  return order?.table?.name ?? (order ? `#${order.orderNumber.replace(/^#/, "")}` : "the bill");
}

/**
 * "Ask manager": a cashier or waiter over their limit sends the request to
 * the manager on duty (Shift control → Approvals).
 *
 * @param actor - The person asking.
 * @param input - What to approve and why.
 * @returns The pending request.
 */
export async function createApproval(actor: RequesterActor, input: CreateApprovalInput) {
  if (!actor.branchIds.includes(input.branchId)) throw new ShiftControlError("BRANCH_ACCESS_DENIED", "You can’t work at this outlet", 403);

  let title: string;
  let amountPaise: number | null = null;
  let payload: Payload;

  if (input.kind === "discount") {
    const bill = await prisma.bill.findFirst({
      where: { id: input.billId, branchId: input.branchId, organizationId: actor.organizationId, status: "OPEN" },
      select: { subtotalPaise: true, table: { select: { name: true } }, orders: { select: { orderNumber: true, table: { select: { name: true } } }, take: 1 } },
    });
    if (!bill) throw new ShiftControlError("BILL_NOT_FOUND", "This bill is no longer open", 404);
    amountPaise = input.discount.type === "flat" ? Math.round(input.discount.value) : Math.round((bill.subtotalPaise * input.discount.value) / 100);
    title = `Discount ${rupees(amountPaise)} on ${bill.table?.name ?? placeOf(bill.orders[0])}`;
    payload = { kind: "discount", billId: input.billId, discount: input.discount };
  } else if (input.kind === "refund") {
    const invoice = await prisma.invoice.findFirst({ where: { id: input.invoiceId, branchId: input.branchId, organizationId: actor.organizationId }, select: { invoiceNumber: true } });
    if (!invoice) throw new ShiftControlError("INVOICE_NOT_FOUND", "Invoice not found", 404);
    amountPaise = input.amountPaise;
    title = `Refund ${rupees(amountPaise)} on ${invoice.invoiceNumber}`;
    payload = { kind: "refund", invoiceId: input.invoiceId, amountPaise: input.amountPaise };
  } else {
    const item = await prisma.orderItem.findFirst({
      where: { id: input.itemId, orderId: input.orderId, status: { not: "VOID" }, order: { branchId: input.branchId, organizationId: actor.organizationId, status: "OPEN" } },
      select: { name: true, quantity: true, lineSubtotal: true, order: { select: { orderNumber: true, table: { select: { name: true } } } } },
    });
    if (!item) throw new ShiftControlError("ITEM_NOT_FOUND", "This item can’t be changed any more", 404);
    amountPaise = Math.round(Number(item.lineSubtotal) * 100);
    title = `${KIND_LABEL[input.kind]} ${item.quantity}× ${item.name} ${input.kind === "comp" ? "for" : "on"} ${placeOf(item.order)}`;
    payload = { kind: input.kind, orderId: input.orderId, itemId: input.itemId };
  }

  // One open request per thing: a new ask replaces the old one.
  await prisma.approvalRequest.updateMany({
    where: { requestedById: actor.userId, status: "pending", kind: input.kind, title },
    data: { status: "cancelled" },
  });

  const request = await prisma.approvalRequest.create({
    data: {
      organizationId: actor.organizationId,
      branchId: input.branchId,
      kind: input.kind,
      title,
      reason: input.reason,
      amountPaise,
      payload: payload as Prisma.InputJsonValue,
      requestedById: actor.userId,
    },
  });

  return view(request);
}

/** One request, for the person who asked (to wait for the answer) or a manager. */
export async function getApproval(actor: RequesterActor, approvalId: string) {
  const request = await prisma.approvalRequest.findFirst({ where: { id: approvalId, organizationId: actor.organizationId } });
  if (!request || (request.requestedById !== actor.userId && !["owner", "manager", "admin"].includes(actor.role))) {
    throw new ShiftControlError("APPROVAL_NOT_FOUND", "Request not found", 404);
  }
  const decider = request.decidedById ? await prisma.user.findUnique({ where: { id: request.decidedById }, select: { name: true } }) : null;
  return view(request, decider?.name);
}

/** The person who asked takes the request back. */
export async function cancelApproval(actor: RequesterActor, approvalId: string) {
  const result = await prisma.approvalRequest.updateMany({ where: { id: approvalId, requestedById: actor.userId, status: "pending" }, data: { status: "cancelled" } });
  if (result.count === 0) throw new ShiftControlError("NOT_PENDING", "This request was already answered", 409);
  return { id: approvalId, status: "cancelled" };
}

/**
 * Approves (and applies) or rejects a request. Approving runs the real
 * discount / refund / void with the manager as approver; the person who
 * asked is told in the staff app either way.
 *
 * @param actor - The manager deciding.
 * @param approvalId - The request.
 * @param approve - true to approve.
 * @returns The answered request.
 * @throws ShiftControlError When not allowed, already answered, or it can't be applied any more.
 */
export async function decideApproval(actor: ShiftControlActor, approvalId: string, approve: boolean) {
  assertShiftManager(actor);
  const request = await prisma.approvalRequest.findFirst({ where: { id: approvalId, organizationId: actor.organizationId, branchId: { in: actor.branchIds } } });
  if (!request) throw new ShiftControlError("APPROVAL_NOT_FOUND", "Request not found", 404);
  if (request.status !== "pending") throw new ShiftControlError("NOT_PENDING", "This request was already answered", 409);
  if (request.requestedById === actor.userId) throw new ShiftControlError("OWN_REQUEST", "Someone else has to approve your own request", 403);

  const permission = KIND_PERMISSION[request.kind];
  if (approve && permission && !(await staffCan(actor, permission))) {
    throw new ShiftControlError("FORBIDDEN", `Your role can’t approve a ${request.kind}`, 403);
  }

  // Claim it so two managers can't both answer.
  const claimed = await prisma.approvalRequest.updateMany({ where: { id: request.id, status: "pending" }, data: { status: approve ? "approving" : "rejected", decidedById: actor.userId, decidedAt: new Date() } });
  if (claimed.count === 0) throw new ShiftControlError("NOT_PENDING", "This request was already answered", 409);

  const requester = await prisma.user.findUnique({ where: { id: request.requestedById }, select: { role: true } });
  const notify = (text: string) =>
    prisma.staffMessage.create({ data: { organizationId: request.organizationId, branchId: request.branchId, fromId: actor.userId, toUserId: request.requestedById, kind: "message", text } }).catch(() => undefined);

  if (!approve) {
    await notify(`${KIND_LABEL[request.kind]} not approved: ${request.title}`);
    return getApproval(actor, request.id);
  }

  const payload = request.payload as Payload;
  const asker = { userId: request.requestedById, role: requester?.role ?? "staff", organizationId: request.organizationId, branchIds: [request.branchId] } as RequesterActor;

  try {
    if (payload.kind === "discount") {
      const done = await applyBillDiscount(asker, request.branchId, payload.billId, {
        type: payload.discount.type,
        value: payload.discount.value,
        ...(payload.discount.reasonCode && { reasonCode: payload.discount.reasonCode }),
        preApprovedById: actor.userId,
      });
      if (!done) throw new Error("The bill is no longer open");
    } else if (payload.kind === "refund") {
      const done = await createCreditNote(asker, request.branchId, payload.invoiceId, {
        amountPaise: payload.amountPaise,
        reasonCode: (request.reason ?? "Refund").slice(0, 50).padEnd(2, "."),
        managerPin: "0000",
        preApprovedById: actor.userId,
      });
      if (!done) throw new Error("Invoice not found");
    } else {
      await removeOrderItem(asker, payload.orderId, payload.itemId, {
        reason: (payload.kind === "comp" ? `Comp · ${request.reason ?? ""}` : (request.reason ?? "Approved void")).slice(0, 300).padEnd(3, "."),
        preApprovedById: actor.userId,
      });
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "It couldn’t be applied";
    await prisma.approvalRequest.update({ where: { id: request.id }, data: { status: "failed", error: message } });
    await notify(`${KIND_LABEL[request.kind]} approved but couldn’t be applied: ${message}`);
    throw new ShiftControlError("APPLY_FAILED", `Couldn’t apply it: ${message}`, 409);
  }

  await prisma.approvalRequest.update({ where: { id: request.id }, data: { status: "approved" } });
  await notify(`${KIND_LABEL[request.kind]} approved: ${request.title}`);
  return getApproval(actor, request.id);
}
