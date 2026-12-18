import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

import type { UserRole } from "@morfikos/auth";

import { subscribeKitchenEvents } from "../kitchen/events.js";
import { LIVE_ACTION_ROLES, LIVE_STREAM_HEARTBEAT_MS, LIVE_VIEW_ROLES } from "./constants.js";
import { getLiveBoard, type LiveActor, LiveOrderError, moveLiveOrder } from "./service.js";

import { getAuthContext, getOrganizationId, hasRole } from "../../utils/auth-helpers.js";
import { ErrorCode } from "../../utils/error-codes.js";
import { sendError, sendSuccess } from "../../utils/response.js";

type BranchRequest = FastifyRequest<{ Params: { branchId: string } }>;
type BranchOrderRequest = FastifyRequest<{ Params: { branchId: string; orderId: string } }>;

const branchParamsSchema = z.object({ branchId: z.uuid() });
const branchOrderParamsSchema = z.object({ branchId: z.uuid(), orderId: z.uuid() });

/** HTTP status for each live board error. */
const ERROR_STATUS: Record<LiveOrderError["code"], number> = {
  BRANCH_NOT_FOUND: 404,
  ORDER_NOT_FOUND: 404,
  NOTHING_TO_DO: 409,
};

/**
 * Checks the user is signed in with an allowed role and an organization.
 *
 * @param request - The incoming request.
 * @param reply - The Fastify reply instance.
 * @param roles - Roles allowed for this action.
 * @returns The actor, or null after an error response was sent.
 */
function authorize(request: FastifyRequest, reply: FastifyReply, roles: UserRole[]): LiveActor | null {
  const context = getAuthContext(request);

  if (!context) {
    sendError(reply, 401, "Authentication required", ErrorCode.UNAUTHENTICATED);
    return null;
  }

  if (!hasRole(context, roles)) {
    sendError(reply, 403, "You don't have permission to do this", ErrorCode.FORBIDDEN);
    return null;
  }

  const organizationId = getOrganizationId(request);

  if (!organizationId) {
    sendError(reply, 403, "No organization selected", ErrorCode.FORBIDDEN);
    return null;
  }

  return { organizationId, branchIds: context.branchIds };
}

/**
 * Sends a known live board error, or a generic 500.
 *
 * @param request - The incoming request.
 * @param reply - The Fastify reply instance.
 * @param error - The error.
 * @param logMessage - What failed.
 * @returns The error response.
 */
function sendLiveError(request: FastifyRequest, reply: FastifyReply, error: unknown, logMessage: string) {
  if (error instanceof LiveOrderError) {
    return sendError(reply, ERROR_STATUS[error.code], error.message, error.code);
  }

  // Kitchen bump errors (e.g. a ticket already served) carry a code and message.
  if (typeof error === "object" && error !== null && "code" in error && error instanceof Error && error.name === "KitchenServiceError") {
    return sendError(reply, 409, error.message, String((error as { code: unknown }).code));
  }

  request.log.error({ err: error }, logMessage);
  return sendError(reply, 500, "An unexpected error occurred", ErrorCode.INTERNAL_SERVER_ERROR);
}

/**
 * The live orders board of a branch.
 *
 * @param request - The incoming request containing the branch ID.
 * @param reply - The Fastify reply instance.
 * @returns The board or an error response.
 */
export async function getLiveBoardController(request: BranchRequest, reply: FastifyReply) {
  const actor = authorize(request, reply, LIVE_VIEW_ROLES);

  if (!actor) {
    return reply;
  }

  const parsed = branchParamsSchema.safeParse(request.params);

  if (!parsed.success) {
    return sendError(reply, 400, "Invalid branch ID", ErrorCode.VALIDATION_ERROR);
  }

  try {
    const board = await getLiveBoard(actor, parsed.data.branchId);

    return board ? sendSuccess(reply, 200, "Live orders retrieved successfully", board) : sendError(reply, 404, "Branch not found", ErrorCode.BRANCH_NOT_FOUND);
  } catch (error: unknown) {
    return sendLiveError(request, reply, error, "Failed to build the live orders board");
  }
}

/**
 * Moves an order to ready, or marks it handed over.
 *
 * @param to - Where the order goes.
 * @returns The route handler.
 */
function moveController(to: "ready" | "handed_over") {
  return async (request: BranchOrderRequest, reply: FastifyReply) => {
    const actor = authorize(request, reply, LIVE_ACTION_ROLES);

    if (!actor) {
      return reply;
    }

    const parsed = branchOrderParamsSchema.safeParse(request.params);

    if (!parsed.success) {
      return sendError(reply, 400, "Invalid branch or order ID", ErrorCode.VALIDATION_ERROR);
    }

    try {
      const result = await moveLiveOrder(actor, parsed.data.branchId, parsed.data.orderId, to);

      return sendSuccess(reply, 200, to === "ready" ? "Order marked ready" : "Order handed over", result);
    } catch (error: unknown) {
      return sendLiveError(request, reply, error, "Failed to move the order");
    }
  };
}

/** POST …/live-orders/:orderId/ready */
export const markOrderReadyController = moveController("ready");

/** POST …/live-orders/:orderId/handover */
export const handOverOrderController = moveController("handed_over");

/**
 * Opens the live orders stream (Server-Sent Events) for a branch. Every
 * change to the branch's orders, kitchen tickets, QR orders and payments
 * is pushed as an event; the board refreshes when one arrives. A keep-alive
 * comment goes out every 25 seconds.
 *
 * @param request - The incoming request containing the branch ID.
 * @param reply - The Fastify reply instance.
 * @returns An error response, or nothing once the stream is open.
 */
export async function liveOrdersStreamController(request: BranchRequest, reply: FastifyReply) {
  const actor = authorize(request, reply, LIVE_VIEW_ROLES);

  if (!actor) {
    return reply;
  }

  const parsed = branchParamsSchema.safeParse(request.params);

  if (!parsed.success) {
    return sendError(reply, 400, "Invalid branch ID", ErrorCode.VALIDATION_ERROR);
  }

  const { branchId } = parsed.data;

  if (!actor.branchIds.includes(branchId)) {
    return sendError(reply, 403, "You don't have access to this branch", ErrorCode.BRANCH_ACCESS_DENIED);
  }

  // From here Fastify hands the raw connection to us for streaming.
  reply.hijack();
  const stream = reply.raw;

  stream.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });

  const write = (event: string, data: unknown) => stream.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

  write("connected", { branchId, connectedAt: new Date().toISOString() });

  // Forward only what the board needs to know: which kind of change happened.
  const unsubscribe = subscribeKitchenEvents(branchId, (event) => write(event.event, { at: new Date().toISOString() }));
  const heartbeat = setInterval(() => stream.write(": ping\n\n"), LIVE_STREAM_HEARTBEAT_MS);

  request.raw.on("close", () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
}
