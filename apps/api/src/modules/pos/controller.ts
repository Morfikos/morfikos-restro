import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

import type { UserRole } from "@morfikos/auth";

import {
  getBestsellers,
  getCounterUpiQr,
  getPosSettings,
  type PosActor,
  PosServiceError,
  printOrderDocument,
  printTestPage,
  updatePosSettings,
} from "./service.js";
import { posSettingsSchema } from "./settings.js";

import { getAuthContext, getOrganizationId, hasRole } from "../../utils/auth-helpers.js";
import { ErrorCode } from "../../utils/error-codes.js";
import { sendError, sendSuccess } from "../../utils/response.js";

type BranchRequest = FastifyRequest<{ Params: { branchId: string } }>;

/** Everyone who works the counter or the floor can read POS data. */
const POS_STAFF_ROLES: UserRole[] = ["owner", "manager", "waiter", "staff"];

/** Only owners and managers change POS settings. */
const POS_MANAGER_ROLES: UserRole[] = ["owner", "manager"];

const branchParamsSchema = z.object({ branchId: z.uuid() });

/** Any subset of the POS settings; at least one field. */
const updatePosSettingsSchema = posSettingsSchema
  .partial()
  .strict()
  .refine((data) => Object.keys(data).length > 0, { message: "At least one setting must be provided" });

/**
 * Checks the user is signed in with an allowed role and an organization.
 *
 * @param request - The incoming request.
 * @param reply - The Fastify reply instance.
 * @param allowedRoles - Roles allowed for this action.
 * @returns The actor, or null after an error response was sent.
 */
function authorizePosRequest(
  request: FastifyRequest,
  reply: FastifyReply,
  allowedRoles: UserRole[],
): (PosActor & { userId: string }) | null {
  const context = getAuthContext(request);

  if (!context) {
    sendError(reply, 401, "Authentication required", ErrorCode.UNAUTHENTICATED);
    return null;
  }

  if (!hasRole(context, allowedRoles)) {
    sendError(reply, 403, "You don't have permission to do this", ErrorCode.FORBIDDEN);
    return null;
  }

  const organizationId = getOrganizationId(request);

  if (!organizationId) {
    sendError(reply, 403, "No organization selected", ErrorCode.FORBIDDEN);
    return null;
  }

  return { organizationId, branchIds: context.branchIds, userId: context.userId };
}

/**
 * Parses the branch ID from the URL.
 *
 * @param request - The incoming request.
 * @param reply - The Fastify reply instance.
 * @returns The branch ID, or null after an error response was sent.
 */
function parseBranchId(request: BranchRequest, reply: FastifyReply): string | null {
  const parsed = branchParamsSchema.safeParse(request.params);

  if (!parsed.success) {
    sendError(reply, 400, "Invalid branch ID", ErrorCode.VALIDATION_ERROR);
    return null;
  }

  return parsed.data.branchId;
}

/**
 * Logs an unexpected error and sends a generic 500.
 *
 * @param request - The incoming request.
 * @param reply - The Fastify reply instance.
 * @param error - The error.
 * @param logMessage - What failed.
 * @returns The error response.
 */
function sendUnexpectedError(request: FastifyRequest, reply: FastifyReply, error: unknown, logMessage: string) {
  request.log.error({ err: error }, logMessage);
  return sendError(reply, 500, "An unexpected error occurred", ErrorCode.INTERNAL_SERVER_ERROR);
}

/** Sends the branch-not-found error. */
function sendBranchNotFound(reply: FastifyReply) {
  return sendError(reply, 404, "Branch not found", ErrorCode.BRANCH_NOT_FOUND);
}

/**
 * Retrieves the branch's POS counter settings.
 *
 * @param request - The incoming request containing the branch ID.
 * @param reply - The Fastify reply instance.
 * @returns The settings or an error response.
 */
export async function getPosSettingsController(request: BranchRequest, reply: FastifyReply) {
  const actor = authorizePosRequest(request, reply, POS_STAFF_ROLES);
  const branchId = actor && parseBranchId(request, reply);

  if (!actor || !branchId) {
    return reply;
  }

  try {
    const settings = await getPosSettings(actor, branchId);

    return settings ? sendSuccess(reply, 200, "POS settings retrieved successfully", settings) : sendBranchNotFound(reply);
  } catch (error: unknown) {
    return sendUnexpectedError(request, reply, error, "Failed to get POS settings");
  }
}

/**
 * Updates the branch's POS counter settings (owner or manager).
 *
 * @param request - The incoming request containing the branch ID and settings.
 * @param reply - The Fastify reply instance.
 * @returns The updated settings or an error response.
 */
export async function updatePosSettingsController(request: BranchRequest, reply: FastifyReply) {
  const actor = authorizePosRequest(request, reply, POS_MANAGER_ROLES);
  const branchId = actor && parseBranchId(request, reply);

  if (!actor || !branchId) {
    return reply;
  }

  const parsed = updatePosSettingsSchema.safeParse(request.body);

  if (!parsed.success) {
    return sendError(reply, 400, parsed.error.issues[0]?.message ?? "Invalid settings", ErrorCode.VALIDATION_ERROR);
  }

  try {
    const settings = await updatePosSettings(actor, branchId, parsed.data);

    return settings ? sendSuccess(reply, 200, "POS settings updated successfully", settings) : sendBranchNotFound(reply);
  } catch (error: unknown) {
    return sendUnexpectedError(request, reply, error, "Failed to update POS settings");
  }
}

/**
 * Lists the branch's best-selling dishes of the last 30 days.
 *
 * @param request - The incoming request containing the branch ID.
 * @param reply - The Fastify reply instance.
 * @returns The bestsellers or an error response.
 */
export async function getBestsellersController(request: BranchRequest, reply: FastifyReply) {
  const actor = authorizePosRequest(request, reply, POS_STAFF_ROLES);
  const branchId = actor && parseBranchId(request, reply);

  if (!actor || !branchId) {
    return reply;
  }

  try {
    const result = await getBestsellers(actor, branchId);

    return result ? sendSuccess(reply, 200, "Bestsellers retrieved successfully", result) : sendBranchNotFound(reply);
  } catch (error: unknown) {
    return sendUnexpectedError(request, reply, error, "Failed to get bestsellers");
  }
}

const printTestSchema = z.object({
  name: z.string().trim().min(1).max(40),
  host: z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9.-]+$/, "Enter an IP address like 192.168.1.50"),
  port: z.number().int().min(1).max(65535).default(9100),
  width: z.union([z.literal(48), z.literal(32)]).default(48),
});

const printOrderSchema = z.object({
  orderId: z.uuid(),
  kind: z.enum(["kot", "bill"]),
  kotNumber: z.number().int().min(1).optional(),
});

const upiQrQuerySchema = z.object({
  amountPaise: z.coerce.number().int().min(100, "Minimum UPI amount is ₹1").max(1_000_000_000),
});

/** HTTP status for each POS error. */
const POS_ERROR_STATUS: Record<PosServiceError["code"], number> = {
  PRINTER_NOT_SET: 409,
  PRINTER_UNREACHABLE: 502,
  ORDER_NOT_FOUND: 404,
  NOTHING_TO_PRINT: 409,
  UPI_NOT_SET: 409,
};

/**
 * Sends a known POS error, or a generic 500.
 *
 * @param request - The incoming request.
 * @param reply - The Fastify reply instance.
 * @param error - The error.
 * @param logMessage - What failed.
 * @returns The error response.
 */
function sendPosError(request: FastifyRequest, reply: FastifyReply, error: unknown, logMessage: string) {
  if (error instanceof PosServiceError) {
    return sendError(reply, POS_ERROR_STATUS[error.code], error.message, error.code);
  }

  return sendUnexpectedError(request, reply, error, logMessage);
}

/**
 * Prints a test page on a network printer (owner or manager).
 *
 * @param request - The incoming request containing the printer address.
 * @param reply - The Fastify reply instance.
 * @returns Success or an error response.
 */
export async function printTestPageController(request: BranchRequest, reply: FastifyReply) {
  const actor = authorizePosRequest(request, reply, POS_MANAGER_ROLES);
  const branchId = actor && parseBranchId(request, reply);

  if (!actor || !branchId) {
    return reply;
  }

  const parsed = printTestSchema.safeParse(request.body);

  if (!parsed.success) {
    return sendError(reply, 400, parsed.error.issues[0]?.message ?? "Invalid printer", ErrorCode.VALIDATION_ERROR);
  }

  try {
    const done = await printTestPage(actor, branchId, parsed.data);

    return done ? sendSuccess(reply, 200, "Test page sent to the printer", { printed: true }) : sendBranchNotFound(reply);
  } catch (error: unknown) {
    return sendPosError(request, reply, error, "Failed to print a test page");
  }
}

/**
 * Prints an order's KOT or bill on the branch's network printer.
 *
 * @param request - The incoming request containing the order and what to print.
 * @param reply - The Fastify reply instance.
 * @returns The printer used or an error response.
 */
export async function printOrderController(request: BranchRequest, reply: FastifyReply) {
  const actor = authorizePosRequest(request, reply, POS_STAFF_ROLES);
  const branchId = actor && parseBranchId(request, reply);

  if (!actor || !branchId) {
    return reply;
  }

  const parsed = printOrderSchema.safeParse(request.body);

  if (!parsed.success) {
    return sendError(reply, 400, parsed.error.issues[0]?.message ?? "Invalid print request", ErrorCode.VALIDATION_ERROR);
  }

  try {
    const result = await printOrderDocument(actor, branchId, { ...parsed.data, userId: actor.userId });

    return result ? sendSuccess(reply, 200, "Sent to the printer", result) : sendBranchNotFound(reply);
  } catch (error: unknown) {
    return sendPosError(request, reply, error, "Failed to print");
  }
}

/**
 * A UPI QR for an amount, from the branch's UPI settings.
 *
 * @param request - The incoming request containing the branch and amount.
 * @param reply - The Fastify reply instance.
 * @returns The QR or an error response.
 */
export async function getCounterUpiQrController(request: BranchRequest, reply: FastifyReply) {
  const actor = authorizePosRequest(request, reply, POS_STAFF_ROLES);
  const branchId = actor && parseBranchId(request, reply);

  if (!actor || !branchId) {
    return reply;
  }

  const parsed = upiQrQuerySchema.safeParse(request.query);

  if (!parsed.success) {
    return sendError(reply, 400, parsed.error.issues[0]?.message ?? "Invalid amount", ErrorCode.VALIDATION_ERROR);
  }

  try {
    const qr = await getCounterUpiQr(actor, branchId, parsed.data.amountPaise);

    return qr ? sendSuccess(reply, 200, "UPI QR created", qr) : sendBranchNotFound(reply);
  } catch (error: unknown) {
    return sendPosError(request, reply, error, "Failed to create the UPI QR");
  }
}
