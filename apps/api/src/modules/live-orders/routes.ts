import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { authenticate } from "../../middleware/authenticate.js";
import { getAuthContext } from "../../utils/auth-helpers.js";
import { publishKitchenEvent } from "../kitchen/events.js";
import { LiveOrderEventName } from "./constants.js";
import { getLiveBoardController, handOverOrderController, liveOrdersStreamController, markOrderReadyController } from "./controller.js";

type BranchRoute = { Params: { branchId: string } };
type BranchOrderRoute = { Params: { branchId: string; orderId: string } };

/**
 * Authenticates the live stream. Browsers' EventSource cannot send an
 * Authorization header, so the access token may also come as ?accessToken=.
 *
 * @param request - The incoming request.
 * @param reply - The Fastify reply instance.
 * @returns An unauthorized response if the token is missing or invalid.
 */
async function authenticateStream(request: FastifyRequest, reply: FastifyReply) {
  const token = (request.query as { accessToken?: unknown } | undefined)?.accessToken;

  if (!request.headers.authorization && typeof token === "string" && token.length > 0) {
    request.headers.authorization = `Bearer ${token}`;
  }

  return authenticate(request, reply);
}

/** Requests that change orders, bills, payments, QR orders or kitchen tickets. */
const ORDER_CHANGE_PATHS = /^\/api\/v1\/(orders\b|tables\b|floors\b|branches\/[^/]+\/(bills|live-orders|live-floor|reservations)\b|qr\/(orders|sessions)\b|public\/t\/[^/]+\/session\b|public\/sessions\b|kitchen\/tickets\b|payment-requests\b|staff\/people\b|branches\/[^/]+\/shift-control\b|approvals\b)/;

/**
 * Tells the branch's live screens that its orders changed, after any
 * successful change request (create, items, KOT, bill, payment, cancel,
 * accept, bump…). The branch comes from the URL, the body or the
 * x-branch-id header the apps send, and must be one the user can access.
 *
 * @param app - The Fastify instance (the hook is global).
 */
export function announceOrderChanges(app: FastifyInstance) {
  app.addHook("onResponse", async (request, reply) => {
    if (request.method === "GET" || reply.statusCode >= 300 || !ORDER_CHANGE_PATHS.test(request.url)) {
      return;
    }

    const context = getAuthContext(request);
    const fromParams = (request.params as { branchId?: unknown } | undefined)?.branchId;
    const fromBody = (request.body as { branchId?: unknown } | undefined)?.branchId;
    const fromHeader = request.headers["x-branch-id"];
    const branchId = [fromParams, fromBody, fromHeader].find((value): value is string => typeof value === "string" && value.length > 0);

    if (branchId && context?.branchIds.includes(branchId)) {
      publishKitchenEvent(branchId, { event: LiveOrderEventName.ORDERS_CHANGED, data: { path: request.url.split("?")[0], method: request.method } });
    }
  });
}

/**
 * Live orders board routes: the board, moving orders along it, and the
 * live stream (Server-Sent Events).
 *
 * @param app - The Fastify instance.
 */
export async function liveOrderRoutes(app: FastifyInstance) {
  /**
   * The live orders board: cards (new QR orders, cooking, ready) and its numbers.
   * GET /api/v1/branches/:branchId/live-orders
   */
  app.get<BranchRoute>("/api/v1/branches/:branchId/live-orders", { preHandler: authenticate }, getLiveBoardController);

  /**
   * Live orders stream (Server-Sent Events). Token may come as ?accessToken=.
   * GET /api/v1/branches/:branchId/live-orders/stream
   */
  app.get<BranchRoute>("/api/v1/branches/:branchId/live-orders/stream", { preHandler: authenticateStream }, liveOrdersStreamController);

  /**
   * Marks everything still cooking on an order as ready.
   * POST /api/v1/branches/:branchId/live-orders/:orderId/ready
   */
  app.post<BranchOrderRoute>("/api/v1/branches/:branchId/live-orders/:orderId/ready", { preHandler: authenticate }, markOrderReadyController);

  /**
   * Marks a ready order as handed over (served); it leaves the board.
   * POST /api/v1/branches/:branchId/live-orders/:orderId/handover
   */
  app.post<BranchOrderRoute>("/api/v1/branches/:branchId/live-orders/:orderId/handover", { preHandler: authenticate }, handOverOrderController);
}
