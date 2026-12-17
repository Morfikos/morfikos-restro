import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  approvalParamsSchema,
  cashCountSchema,
  closeDaySchema,
  coverWaiterSchema,
  createApprovalSchema,
  handoverNoteParamsSchema,
  handoverNoteSchema,
  rushOrderParamsSchema,
  salesTargetSchema,
  sendStaffMessageSchema,
  setSectionSchema,
  shiftBranchParamsSchema,
  staffBreakSchema,
} from "@morfikos/validation";
import { z } from "zod";
import { authenticate } from "../../middleware/authenticate.js";
import { getAuthContext, getOrganizationId } from "../../utils/auth-helpers.js";
import { ErrorCode } from "../../utils/error-codes.js";
import { sendError, sendSuccess } from "../../utils/response.js";
import {
  addHandoverNote,
  callWaiterForOrder,
  closeDay,
  coverWaiter,
  getMyMessages,
  markMyMessagesRead,
  markStockCounted,
  recordCashCount,
  removeHandoverNote,
  rushOrder,
  sendStaffMessage,
  setSalesTarget,
  setStaffBreak,
  setWaiterSection,
} from "./actions.js";
import { cancelApproval, createApproval, decideApproval, getApproval } from "./approvals.js";
import { getShiftBoard } from "./board.js";
import { ShiftControlError, type ShiftControlActor } from "./common.js";

type Route = { Params: Record<string, string>; Querystring: Record<string, string> };
type Request = FastifyRequest<Route>;
type SafeParse<T> = { success: true; data: T } | { success: false; error: { issues: { message: string }[] } };

const auth = { preHandler: authenticate };
const BASE = "/api/v1/branches/:branchId/shift-control";

/** Parses input or sends a 400. */
function parsed<T>(reply: FastifyReply, result: SafeParse<T>): T | null {
  if (!result.success) {
    sendError(reply, 400, result.error.issues[0]?.message ?? "Invalid request", ErrorCode.VALIDATION_ERROR);
    return null;
  }
  return result.data;
}

/** The signed-in user with their organization. */
function actorOf(request: FastifyRequest, reply: FastifyReply): ShiftControlActor | null {
  const context = getAuthContext(request);
  if (!context) {
    sendError(reply, 401, "Authentication required", ErrorCode.UNAUTHENTICATED);
    return null;
  }
  const organizationId = getOrganizationId(request);
  if (!organizationId) {
    sendError(reply, 403, "No organization selected", ErrorCode.FORBIDDEN);
    return null;
  }
  return { userId: context.userId, role: context.role, organizationId, branchIds: context.branchIds };
}

/** Runs the work and maps errors to responses. */
async function run(request: FastifyRequest, reply: FastifyReply, work: () => Promise<[number, string, unknown]>) {
  try {
    const [status, message, data] = await work();
    return sendSuccess(reply, status, message, data);
  } catch (error: unknown) {
    if (error instanceof ShiftControlError) return sendError(reply, error.status, error.message, error.code);
    // Errors from the shifts / billing / orders services carry their own message.
    if (error instanceof Error && "code" in error && typeof (error as { code: unknown }).code === "string") {
      return sendError(reply, 409, error.message, (error as { code: string }).code);
    }
    request.log.error({ err: error }, "Shift control request failed");
    return sendError(reply, 500, "Something went wrong. Please try again.", "INTERNAL_ERROR");
  }
}

/** Handler for a branch route with an optional JSON body. */
function branchRoute<T>(schema: z.ZodType<T> | null, work: (actor: ShiftControlActor, branchId: string, body: T, params: Record<string, string>) => Promise<[number, string, unknown]>) {
  return async (request: Request, reply: FastifyReply) => {
    const actor = actorOf(request, reply);
    if (!actor) return;
    const params = parsed(reply, shiftBranchParamsSchema.safeParse({ branchId: request.params.branchId }));
    if (!params) return;
    const body = schema ? parsed(reply, schema.safeParse(request.body ?? {}) as SafeParse<T>) : (undefined as T);
    if (schema && body === null) return;
    return run(request, reply, () => work(actor, params.branchId, body as T, request.params));
  };
}

/**
 * Shift control ("Run tonight's shift"): the live board and every action
 * on it, "Ask manager" approvals, staff messages and closing the day.
 *
 * @param app - Fastify application instance.
 */
export async function shiftControlRoutes(app: FastifyInstance) {
  app.get<Route>(BASE, auth, branchRoute(null, async (actor, branchId) => [200, "Shift loaded", await getShiftBoard(actor, branchId)]));

  app.post<Route>(`${BASE}/orders/:orderId/rush`, auth, branchRoute(null, async (actor, branchId, _body, params) => {
    const ids = rushOrderParamsSchema.parse(params);
    const done = await rushOrder(actor, branchId, ids.orderId);
    return [200, `${done.number} rushed`, done];
  }));
  app.post<Route>(`${BASE}/orders/:orderId/call-waiter`, auth, branchRoute(null, async (actor, branchId, _body, params) => {
    const ids = rushOrderParamsSchema.parse(params);
    const done = await callWaiterForOrder(actor, branchId, ids.orderId);
    return [200, `Sent to ${done.to}`, done];
  }));

  app.post<Route>(`${BASE}/messages`, auth, branchRoute(sendStaffMessageSchema.extend({ serviceRequestId: z.uuid().optional() }), async (actor, branchId, body) => {
    const done = await sendStaffMessage(actor, branchId, body);
    return [201, `Message sent to ${done.to}`, done];
  }));
  app.put<Route>(`${BASE}/sections`, auth, branchRoute(setSectionSchema, async (actor, branchId, body) => [200, "Section changed", await setWaiterSection(actor, branchId, body)]));
  app.post<Route>(`${BASE}/cover`, auth, branchRoute(coverWaiterSchema, async (actor, branchId, body) => [200, "Tables moved", await coverWaiter(actor, branchId, body.fromUserId, body.toUserId)]));
  app.post<Route>(`${BASE}/breaks`, auth, branchRoute(staffBreakSchema, async (actor, branchId, body) => [200, body.action === "start" ? "Break started" : "Break ended", await setStaffBreak(actor, branchId, body.userId, body.action)]));
  app.post<Route>(`${BASE}/cash-counts`, auth, branchRoute(cashCountSchema, async (actor, branchId, body) => [201, "Count recorded", await recordCashCount(actor, branchId, body.countedPaise)]));
  app.post<Route>(`${BASE}/notes`, auth, branchRoute(handoverNoteSchema, async (actor, branchId, body) => [201, "Note added", await addHandoverNote(actor, branchId, body.text)]));
  app.delete<Route>(`${BASE}/notes/:noteId`, auth, branchRoute(null, async (actor, branchId, _body, params) => {
    const ids = handoverNoteParamsSchema.parse(params);
    return [200, "Note removed", await removeHandoverNote(actor, branchId, ids.noteId)];
  }));
  app.put<Route>(`${BASE}/target`, auth, branchRoute(salesTargetSchema, async (actor, branchId, body) => [200, "Target saved", await setSalesTarget(actor, branchId, body.targetPaise)]));
  app.post<Route>(`${BASE}/stock-counted`, auth, branchRoute(null, async (actor, branchId) => [200, "Stock count marked done", await markStockCounted(actor, branchId)]));
  app.post<Route>(`${BASE}/close-day`, auth, branchRoute(closeDaySchema, async (actor, branchId, body) => [200, "Day closed", await closeDay(actor, branchId, body)]));

  // "Ask manager" approvals
  app.post("/api/v1/approvals", auth, async (request, reply) => {
    const actor = actorOf(request, reply);
    const body = actor && parsed(reply, createApprovalSchema.safeParse(request.body));
    if (!actor || !body) return;
    return run(request, reply, async () => [201, "Sent to the manager", await createApproval(actor, body)]);
  });
  app.get<Route>("/api/v1/approvals/:approvalId", auth, async (request, reply) => {
    const actor = actorOf(request, reply);
    const params = actor && parsed(reply, approvalParamsSchema.safeParse(request.params));
    if (!actor || !params) return;
    return run(request, reply, async () => [200, "Request", await getApproval(actor, params.approvalId)]);
  });
  app.post<Route>("/api/v1/approvals/:approvalId/cancel", auth, async (request, reply) => {
    const actor = actorOf(request, reply);
    const params = actor && parsed(reply, approvalParamsSchema.safeParse(request.params));
    if (!actor || !params) return;
    return run(request, reply, async () => [200, "Request cancelled", await cancelApproval(actor, params.approvalId)]);
  });
  for (const [path, approve] of [["approve", true], ["reject", false]] as const) {
    app.post<Route>(`/api/v1/approvals/:approvalId/${path}`, auth, async (request, reply) => {
      const actor = actorOf(request, reply);
      const params = actor && parsed(reply, approvalParamsSchema.safeParse(request.params));
      if (!actor || !params) return;
      return run(request, reply, async () => {
        const result = await decideApproval(actor, params.approvalId, approve);
        return [200, approve ? `${result.title} · approved` : "Rejected", result];
      });
    });
  }

  // Staff app inbox
  app.get("/api/v1/staff/me/messages", auth, async (request, reply) => {
    const actor = actorOf(request, reply);
    if (!actor) return;
    return run(request, reply, async () => [200, "Messages", await getMyMessages(actor.userId)]);
  });
  app.post("/api/v1/staff/me/messages/read", auth, async (request, reply) => {
    const actor = actorOf(request, reply);
    const body = actor && parsed(reply, z.object({ ids: z.array(z.uuid()).max(100).optional() }).safeParse(request.body ?? {}));
    if (!actor || !body) return;
    return run(request, reply, async () => [200, "Marked read", await markMyMessagesRead(actor.userId, body.ids)]);
  });
}
