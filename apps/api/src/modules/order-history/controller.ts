import type { FastifyReply, FastifyRequest } from "fastify";

import type { UserRole } from "@morfikos/auth";
import {
  createOrderViewSchema,
  exportOrderHistoryQuerySchema,
  listOrderHistoryQuerySchema,
  orderHistoryFiltersSchema,
  orderHistoryOrderParamsSchema,
  orderHistoryParamsSchema,
  orderHistoryViewParamsSchema,
  reviewOrdersSchema,
} from "@morfikos/validation";

import {
  createOrderView,
  deleteOrderView,
  exportOrderHistory,
  getOrderHistoryDetail,
  getOrderHistorySummary,
  type HistoryActor,
  listOrderHistory,
  listOrderViews,
  markOrdersReviewed,
  OrderHistoryError,
} from "./service.js";

import { getAuthContext, getOrganizationId, hasRole } from "../../utils/auth-helpers.js";
import { toCsv, type CsvColumn } from "../../utils/csv.js";
import { ErrorCode } from "../../utils/error-codes.js";
import { sendError, sendSuccess } from "../../utils/response.js";

type Request = FastifyRequest<{ Params: Record<string, string>; Querystring: Record<string, string> }>;

/** Order history is for owners and managers. */
const HISTORY_ROLES: UserRole[] = ["owner", "manager"];

const ERROR_STATUS: Record<OrderHistoryError["code"], number> = { BRANCH_NOT_FOUND: 404, ORDER_NOT_FOUND: 404, VIEW_NOT_FOUND: 404 };

/**
 * Checks the user is an owner or manager with an organization.
 *
 * @param request - The incoming request.
 * @param reply - The Fastify reply instance.
 * @returns The actor, or null after an error response was sent.
 */
function authorize(request: FastifyRequest, reply: FastifyReply): HistoryActor | null {
  const context = getAuthContext(request);

  if (!context) {
    sendError(reply, 401, "Authentication required", ErrorCode.UNAUTHENTICATED);
    return null;
  }

  if (!hasRole(context, HISTORY_ROLES)) {
    sendError(reply, 403, "Only owners and managers can see order history", ErrorCode.FORBIDDEN);
    return null;
  }

  const organizationId = getOrganizationId(request);

  if (!organizationId) {
    sendError(reply, 403, "No organization selected", ErrorCode.FORBIDDEN);
    return null;
  }

  return { userId: context.userId, organizationId, branchIds: context.branchIds };
}

/**
 * Parses input or sends a 400.
 *
 * @param reply - The Fastify reply instance.
 * @param result - The Zod parse result.
 * @returns The data, or null after an error response was sent.
 */
function parsed<T>(reply: FastifyReply, result: { success: true; data: T } | { success: false; error: { issues: { message: string }[] } }): T | null {
  if (!result.success) {
    sendError(reply, 400, result.error.issues[0]?.message ?? "Invalid request", ErrorCode.VALIDATION_ERROR);
    return null;
  }

  return result.data;
}

/**
 * Sends a known error, or a generic 500.
 *
 * @param request - The incoming request.
 * @param reply - The Fastify reply instance.
 * @param error - The error.
 * @param logMessage - What failed.
 * @returns The error response.
 */
function fail(request: FastifyRequest, reply: FastifyReply, error: unknown, logMessage: string) {
  if (error instanceof OrderHistoryError) {
    return sendError(reply, ERROR_STATUS[error.code], error.message, error.code);
  }

  request.log.error({ err: error }, logMessage);
  return sendError(reply, 500, "An unexpected error occurred", ErrorCode.INTERNAL_SERVER_ERROR);
}

/** The Order history list. */
export async function listOrderHistoryController(request: Request, reply: FastifyReply) {
  const actor = authorize(request, reply);
  const params = actor && parsed(reply, orderHistoryParamsSchema.safeParse(request.params));
  const query = params && parsed(reply, listOrderHistoryQuerySchema.safeParse(request.query));

  if (!actor || !params || !query) return reply;

  try {
    return sendSuccess(reply, 200, "Order history retrieved successfully", await listOrderHistory(actor, params.branchId, query));
  } catch (error: unknown) {
    return fail(request, reply, error, "Failed to list order history");
  }
}

/** The five numbers at the top. */
export async function orderHistorySummaryController(request: Request, reply: FastifyReply) {
  const actor = authorize(request, reply);
  const params = actor && parsed(reply, orderHistoryParamsSchema.safeParse(request.params));
  const query = params && parsed(reply, orderHistoryFiltersSchema.safeParse(request.query));

  if (!actor || !params || !query) return reply;

  try {
    return sendSuccess(reply, 200, "Order summary retrieved successfully", await getOrderHistorySummary(actor, params.branchId, { from: query.from, to: query.to }));
  } catch (error: unknown) {
    return fail(request, reply, error, "Failed to summarize orders");
  }
}

/** One order for the side panel. */
export async function orderHistoryDetailController(request: Request, reply: FastifyReply) {
  const actor = authorize(request, reply);
  const params = actor && parsed(reply, orderHistoryOrderParamsSchema.safeParse(request.params));

  if (!actor || !params) return reply;

  try {
    return sendSuccess(reply, 200, "Order retrieved successfully", await getOrderHistoryDetail(actor, params.branchId, params.orderId));
  } catch (error: unknown) {
    return fail(request, reply, error, "Failed to get the order");
  }
}

/** Marks orders as reviewed. */
export async function reviewOrdersController(request: Request, reply: FastifyReply) {
  const actor = authorize(request, reply);
  const params = actor && parsed(reply, orderHistoryParamsSchema.safeParse(request.params));
  const body = params && parsed(reply, reviewOrdersSchema.safeParse(request.body));

  if (!actor || !params || !body) return reply;

  try {
    return sendSuccess(reply, 200, "Orders marked reviewed", await markOrdersReviewed(actor, params.branchId, body.orderIds));
  } catch (error: unknown) {
    return fail(request, reply, error, "Failed to mark orders reviewed");
  }
}

/** Escapes text for the Excel (HTML table) export. */
function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]!);
}

/** Downloads the filtered (or selected) orders as CSV or Excel. */
export async function exportOrderHistoryController(request: Request, reply: FastifyReply) {
  const actor = authorize(request, reply);
  const params = actor && parsed(reply, orderHistoryParamsSchema.safeParse(request.params));
  const query = params && parsed(reply, exportOrderHistoryQuerySchema.safeParse(request.query));

  if (!actor || !params || !query) return reply;

  try {
    const rows = await exportOrderHistory(actor, params.branchId, query, query.ids);
    type Row = (typeof rows)[number];
    const time = (row: Row) => new Date(row.createdAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });
    const columns: CsvColumn<Row>[] = [
      { header: "Order #", value: (row) => row.orderNumber },
      { header: "Invoice #", value: (row) => row.invoiceNumber },
      { header: "Date", value: (row) => row.businessDate },
      { header: "Time", value: time },
      { header: "Customer", value: (row) => row.customerName ?? "" },
      { header: "Phone", value: (row) => row.customerPhone ?? "" },
      { header: "Channel", value: (row) => row.channelLabel },
      { header: "Table", value: (row) => row.table?.name ?? "" },
      { header: "Staff", value: (row) => row.staff?.name ?? "" },
      { header: "Items", value: (row) => row.items.map((item) => `${item.quantity} x ${item.name}`).join("; ") },
      { header: "Payment", value: (row) => row.paymentMethods.join(" + ") || "unpaid" },
      { header: "Amount (₹)", value: (row) => row.amount.toFixed(2) },
      { header: "Refunded (₹)", value: (row) => row.refunded.toFixed(2) },
      { header: "Status", value: (row) => row.statusLabel },
      { header: "Reviewed", value: (row) => (row.reviewedAt ? "Yes" : "") },
    ];
    const fileName = `orders-${query.from ?? "all"}${query.to && query.to !== query.from ? `-to-${query.to}` : ""}`;

    if (query.format === "excel") {
      // An HTML table that Excel opens as a sheet (no paid library needed).
      const table = `<table><thead><tr>${columns.map((column) => `<th>${escapeHtml(column.header)}</th>`).join("")}</tr></thead><tbody>${rows
        .map((row) => `<tr>${columns.map((column) => `<td>${escapeHtml(column.value(row))}</td>`).join("")}</tr>`)
        .join("")}</tbody></table>`;

      return reply
        .header("Content-Type", "application/vnd.ms-excel; charset=utf-8")
        .header("Content-Disposition", `attachment; filename="${fileName}.xls"`)
        .send(`﻿<html><head><meta charset="utf-8"></head><body>${table}</body></html>`);
    }

    return reply
      .header("Content-Type", "text/csv; charset=utf-8")
      .header("Content-Disposition", `attachment; filename="${fileName}.csv"`)
      .send(toCsv(rows, columns));
  } catch (error: unknown) {
    return fail(request, reply, error, "Failed to export orders");
  }
}

/** The user's saved views. */
export async function listOrderViewsController(request: Request, reply: FastifyReply) {
  const actor = authorize(request, reply);
  const params = actor && parsed(reply, orderHistoryParamsSchema.safeParse(request.params));

  if (!actor || !params) return reply;

  try {
    return sendSuccess(reply, 200, "Views retrieved successfully", await listOrderViews(actor));
  } catch (error: unknown) {
    return fail(request, reply, error, "Failed to list views");
  }
}

/** Saves the current filters as a view. */
export async function createOrderViewController(request: Request, reply: FastifyReply) {
  const actor = authorize(request, reply);
  const params = actor && parsed(reply, orderHistoryParamsSchema.safeParse(request.params));
  const body = params && parsed(reply, createOrderViewSchema.safeParse(request.body));

  if (!actor || !params || !body) return reply;

  try {
    return sendSuccess(reply, 201, "View saved", await createOrderView(actor, body));
  } catch (error: unknown) {
    return fail(request, reply, error, "Failed to save the view");
  }
}

/** Deletes a saved view. */
export async function deleteOrderViewController(request: Request, reply: FastifyReply) {
  const actor = authorize(request, reply);
  const params = actor && parsed(reply, orderHistoryViewParamsSchema.safeParse(request.params));

  if (!actor || !params) return reply;

  try {
    return sendSuccess(reply, 200, "View deleted", await deleteOrderView(actor, params.viewId));
  } catch (error: unknown) {
    return fail(request, reply, error, "Failed to delete the view");
  }
}
