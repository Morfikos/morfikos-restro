import type { FastifyReply, FastifyRequest } from "fastify";

import type { UserRole } from "@morfikos/auth";
import {
  addTablesSchema,
  createReservationSchema,
  listReservationsQuerySchema,
  liveFloorParamsSchema,
  liveFloorTableParamsSchema,
  qrDesignSchema,
  reservationParamsSchema,
  updateLiveTableSchema,
  updateReservationSchema,
} from "@morfikos/validation";

import { getAuthContext, getOrganizationId, hasRole } from "../../utils/auth-helpers.js";
import { ErrorCode } from "../../utils/error-codes.js";
import { sendError, sendSuccess } from "../../utils/response.js";
import {
  addTables,
  createReservation,
  getLiveFloor,
  getQrDesign,
  listReservations,
  LiveFloorError,
  type LiveFloorActor,
  saveQrDesign,
  updateLiveTable,
  updateReservation,
} from "./service.js";

type Request = FastifyRequest<{ Params: Record<string, string>; Querystring: Record<string, string> }>;

/** The live floor is for owners and managers. */
const FLOOR_ROLES: UserRole[] = ["owner", "manager"];

const ERROR_STATUS: Record<LiveFloorError["code"], number> = {
  BRANCH_NOT_FOUND: 404,
  TABLE_NOT_FOUND: 404,
  TABLE_NAME_CONFLICT: 409,
  TABLE_BUSY: 409,
  FLOOR_NOT_FOUND: 404,
  WAITER_NOT_FOUND: 404,
  RESERVATION_NOT_FOUND: 404,
};

/**
 * Checks the user is an owner or manager with an organization.
 *
 * @param request - The incoming request.
 * @param reply - The Fastify reply instance.
 * @returns The actor, or null after an error response was sent.
 */
function authorize(request: FastifyRequest, reply: FastifyReply): LiveFloorActor | null {
  const context = getAuthContext(request);

  if (!context) {
    sendError(reply, 401, "Authentication required", ErrorCode.UNAUTHENTICATED);
    return null;
  }

  if (!hasRole(context, FLOOR_ROLES)) {
    sendError(reply, 403, "Only owners and managers can manage the floor", ErrorCode.FORBIDDEN);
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
 * Runs the work and turns live floor errors into responses.
 *
 * @param request - The request.
 * @param reply - The reply.
 * @param work - Returns [status, message, data].
 * @returns The reply.
 */
async function respond(request: FastifyRequest, reply: FastifyReply, work: () => Promise<[number, string, unknown]>) {
  try {
    const [status, message, data] = await work();
    return sendSuccess(reply, status, message, data);
  } catch (error: unknown) {
    if (error instanceof LiveFloorError) {
      return sendError(reply, ERROR_STATUS[error.code], error.message, error.code);
    }

    request.log.error({ err: error }, "Live floor request failed");
    return sendError(reply, 500, "An unexpected error occurred", ErrorCode.INTERNAL_SERVER_ERROR);
  }
}

/** GET /branches/:branchId/live-floor */
export async function getLiveFloorController(request: Request, reply: FastifyReply) {
  const actor = authorize(request, reply);
  const params = actor && parsed(reply, liveFloorParamsSchema.safeParse(request.params));
  if (!actor || !params) return reply;

  return respond(request, reply, async () => [200, "Live floor retrieved", await getLiveFloor(actor, params.branchId)]);
}

/** PATCH /branches/:branchId/live-floor/tables/:tableId */
export async function updateLiveTableController(request: Request, reply: FastifyReply) {
  const actor = authorize(request, reply);
  const params = actor && parsed(reply, liveFloorTableParamsSchema.safeParse(request.params));
  const body = params && parsed(reply, updateLiveTableSchema.safeParse(request.body));
  if (!actor || !params || !body) return reply;

  return respond(request, reply, async () => [200, "Table updated", await updateLiveTable(actor, params.branchId, params.tableId, body)]);
}

/** POST /branches/:branchId/live-floor/tables */
export async function addTablesController(request: Request, reply: FastifyReply) {
  const actor = authorize(request, reply);
  const params = actor && parsed(reply, liveFloorParamsSchema.safeParse(request.params));
  const body = params && parsed(reply, addTablesSchema.safeParse(request.body));
  if (!actor || !params || !body) return reply;

  return respond(request, reply, async () => [201, "Tables added", await addTables(actor, params.branchId, body)]);
}

/** GET /branches/:branchId/reservations */
export async function listReservationsController(request: Request, reply: FastifyReply) {
  const actor = authorize(request, reply);
  const params = actor && parsed(reply, liveFloorParamsSchema.safeParse(request.params));
  const query = params && parsed(reply, listReservationsQuerySchema.safeParse(request.query));
  if (!actor || !params || !query) return reply;

  return respond(request, reply, async () => [200, "Reservations retrieved", await listReservations(actor, params.branchId, query.date)]);
}

/** POST /branches/:branchId/reservations */
export async function createReservationController(request: Request, reply: FastifyReply) {
  const actor = authorize(request, reply);
  const params = actor && parsed(reply, liveFloorParamsSchema.safeParse(request.params));
  const body = params && parsed(reply, createReservationSchema.safeParse(request.body));
  if (!actor || !params || !body) return reply;

  return respond(request, reply, async () => [201, "Table reserved", await createReservation(actor, params.branchId, body)]);
}

/** PATCH /branches/:branchId/reservations/:reservationId */
export async function updateReservationController(request: Request, reply: FastifyReply) {
  const actor = authorize(request, reply);
  const params = actor && parsed(reply, reservationParamsSchema.safeParse(request.params));
  const body = params && parsed(reply, updateReservationSchema.safeParse(request.body));
  if (!actor || !params || !body) return reply;

  return respond(request, reply, async () => [200, "Reservation updated", await updateReservation(actor, params.branchId, params.reservationId, body)]);
}

/** GET /branches/:branchId/qr-design */
export async function getQrDesignController(request: Request, reply: FastifyReply) {
  const actor = authorize(request, reply);
  const params = actor && parsed(reply, liveFloorParamsSchema.safeParse(request.params));
  if (!actor || !params) return reply;

  return respond(request, reply, async () => [200, "QR design retrieved", await getQrDesign(actor, params.branchId)]);
}

/** PUT /branches/:branchId/qr-design (body: design, or { reset: true }) */
export async function saveQrDesignController(request: Request, reply: FastifyReply) {
  const actor = authorize(request, reply);
  const params = actor && parsed(reply, liveFloorParamsSchema.safeParse(request.params));
  if (!actor || !params) return reply;

  const reset = (request.body as { reset?: unknown } | undefined)?.reset === true;
  const design = reset ? null : parsed(reply, qrDesignSchema.safeParse(request.body));
  if (!reset && !design) return reply;

  return respond(request, reply, async () => [200, reset ? "QR design reset" : "QR design saved", await saveQrDesign(actor, params.branchId, design)]);
}
