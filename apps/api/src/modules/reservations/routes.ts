import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  bookingMessageSchema,
  bookingSchema,
  bookingStatusSchema,
  bulkRemindSchema,
  enquiryFormSettingsSchema,
  enquiryReplySchema,
  moveBookingSchema,
  publicEnquirySchema,
  reservationBoardQuerySchema,
  reservationSettingsSchema,
  updateEnquirySchema,
  waitlistAddSchema,
  waitlistReadySchema,
  waitlistSeatSchema,
} from "@morfikos/validation";
import { z } from "zod";
import { authenticate } from "../../middleware/authenticate.js";
import { getAuthContext, getOrganizationId } from "../../utils/auth-helpers.js";
import { ErrorCode } from "../../utils/error-codes.js";
import { sendError, sendSuccess } from "../../utils/response.js";
import {
  addToWaitlist,
  createBooking,
  exportBookings,
  getReservationBoard,
  lookupGuest,
  messageBooking,
  moveBooking,
  notifyWaitlist,
  releaseWaitlist,
  remindBookings,
  removeFromWaitlist,
  saveReservationSettings,
  seatWaitlist,
  setDepositPaid,
  setBookingStatus,
  updateBooking,
} from "./bookings.js";
import { ReservationError, type ReservationActor } from "./common.js";
import { createPublicEnquiry, getPublicEnquiryForm, markEnquiryLost, quotePdf, replyToEnquiry, saveEnquiryForm, sendQuote, updateEnquiry } from "./enquiries.js";

type Route = { Params: Record<string, string>; Querystring: Record<string, string> };
type Req = FastifyRequest<Route>;
type SafeParse<T> = { success: true; data: T } | { success: false; error: { issues: { message: string }[] } };
type Ctx = { actor: ReservationActor; branchId: string; id: string };

const auth = { preHandler: authenticate };
const BRANCH = "/api/v1/branches/:branchId";
const uuid = z.uuid();

function parsed<T>(reply: FastifyReply, result: SafeParse<T>): T | null {
  if (!result.success) {
    sendError(reply, 400, result.error.issues[0]?.message ?? "Invalid request", ErrorCode.VALIDATION_ERROR);
    return null;
  }
  return result.data;
}

/** Signed-in user, outlet and the booking / waitlist / enquiry id. */
function context(request: Req, reply: FastifyReply): Ctx | null {
  const user = getAuthContext(request);
  if (!user) return void sendError(reply, 401, "Authentication required", ErrorCode.UNAUTHENTICATED), null;
  const organizationId = getOrganizationId(request);
  if (!organizationId) return void sendError(reply, 403, "No organization selected", ErrorCode.FORBIDDEN), null;
  for (const key of ["branchId", "id"]) {
    if (request.params[key] !== undefined && !uuid.safeParse(request.params[key]).success) return void sendError(reply, 400, `Invalid ${key}`, ErrorCode.VALIDATION_ERROR), null;
  }
  return { actor: { userId: user.userId, role: user.role, organizationId, branchIds: user.branchIds }, branchId: request.params.branchId!, id: request.params.id ?? "" };
}

async function run(request: FastifyRequest, reply: FastifyReply, work: () => Promise<unknown>) {
  try {
    return await work();
  } catch (error: unknown) {
    if (error instanceof ReservationError) return sendError(reply, error.status, error.message, error.code);
    request.log.error({ err: error }, "Reservations request failed");
    return sendError(reply, 500, "Something went wrong. Please try again.", "INTERNAL_ERROR");
  }
}

/** Route with an optional JSON body. */
function route<T>(schema: z.ZodType<T> | null, work: (ctx: Ctx, body: T, reply: FastifyReply, request: Req) => Promise<unknown>) {
  return async (request: Req, reply: FastifyReply) => {
    const ctx = context(request, reply);
    if (!ctx) return;
    const body = schema ? parsed(reply, schema.safeParse(request.body ?? {}) as SafeParse<T>) : (undefined as T);
    if (schema && body === null) return;
    return run(request, reply, () => work(ctx, body as T, reply, request));
  };
}

/** Public form: a few enquiries per visitor every 10 minutes. */
const recent = new Map<string, number[]>();
function tooMany(ip: string): boolean {
  const now = Date.now();
  const hits = (recent.get(ip) ?? []).filter((at) => now - at < 10 * 60_000);
  hits.push(now);
  recent.set(ip, hits);
  if (recent.size > 5000) recent.clear();
  return hits.length > 5;
}

/**
 * Reservations (board 18): bookings, the walk-in waitlist, event
 * enquiries, settings, and the public enquiry form.
 *
 * @param app - Fastify application instance.
 */
export async function reservationRoutes(app: FastifyInstance) {
  const ok = (reply: FastifyReply, message: string, data: unknown, status = 200) => sendSuccess(reply, status, message, data);

  app.get<Route>(`${BRANCH}/reservations/board`, auth, route(null, async ({ actor, branchId }, _body, reply, request) => {
    const query = parsed(reply, reservationBoardQuerySchema.safeParse(request.query));
    if (!query) return;
    return ok(reply, "Reservations", await getReservationBoard(actor, branchId, query.from));
  }));
  app.get<Route>(`${BRANCH}/reservations/guest`, auth, route(null, async ({ actor, branchId }, _body, reply, request) => ok(reply, "Guest", await lookupGuest(actor, branchId, request.query.phone ?? ""))));
  app.get<Route>(`${BRANCH}/reservations/export`, auth, route(null, async ({ actor, branchId }, _body, reply, request) => {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(request.query.date ?? "") ? request.query.date : undefined;
    const ids = (request.query.ids ?? "").split(",").filter((id) => uuid.safeParse(id).success);
    const file = await exportBookings(actor, branchId, date, ids);
    return reply.header("Content-Type", "text/csv; charset=utf-8").header("Content-Disposition", `attachment; filename="${file.fileName}"`).send(`\uFEFF${file.csv}`);
  }));
  app.put<Route>(`${BRANCH}/reservations/settings`, auth, route(reservationSettingsSchema, async ({ actor, branchId }, body, reply) => ok(reply, "Booking settings saved", await saveReservationSettings(actor, branchId, body))));

  app.post<Route>(`${BRANCH}/bookings`, auth, route(bookingSchema, async ({ actor, branchId }, body, reply) => ok(reply, "Booking saved", await createBooking(actor, branchId, body), 201)));
  app.post<Route>(`${BRANCH}/bookings/remind`, auth, route(bulkRemindSchema, async ({ actor, branchId }, body, reply) => ok(reply, "Reminders", await remindBookings(actor, branchId, body.ids))));
  app.put<Route>(`${BRANCH}/bookings/:id`, auth, route(bookingSchema, async ({ actor, branchId, id }, body, reply) => ok(reply, "Booking updated", await updateBooking(actor, branchId, id, body))));
  app.post<Route>(`${BRANCH}/bookings/:id/status`, auth, route(bookingStatusSchema, async ({ actor, branchId, id }, body, reply) => ok(reply, "Status changed", await setBookingStatus(actor, branchId, id, body.status))));
  app.post<Route>(`${BRANCH}/bookings/:id/move`, auth, route(moveBookingSchema, async ({ actor, branchId, id }, body, reply) => ok(reply, "Booking moved", await moveBooking(actor, branchId, id, body))));
  app.post<Route>(`${BRANCH}/bookings/:id/message`, auth, route(bookingMessageSchema.or(z.object({ kind: z.literal("replied") })), async ({ actor, branchId, id }, body, reply) => ok(reply, "Message", await messageBooking(actor, branchId, id, body.kind))));

  app.post<Route>(`${BRANCH}/bookings/:id/deposit`, auth, route(z.object({ paid: z.boolean() }), async ({ actor, branchId, id }, body, reply) => ok(reply, body.paid ? "Deposit paid" : "Deposit pending", await setDepositPaid(actor, branchId, id, body.paid))));

  app.post<Route>(`${BRANCH}/waitlist`, auth, route(waitlistAddSchema, async ({ actor, branchId }, body, reply) => ok(reply, "Added to the waitlist", await addToWaitlist(actor, branchId, body), 201)));
  app.post<Route>(`${BRANCH}/waitlist/:id/ready`, auth, route(waitlistReadySchema, async ({ actor, branchId, id }, body, reply) => ok(reply, "Table ready", await notifyWaitlist(actor, branchId, id, body.tableId ?? null))));
  app.post<Route>(`${BRANCH}/waitlist/:id/release`, auth, route(null, async ({ actor, branchId, id }, _body, reply) => ok(reply, "Table released", await releaseWaitlist(actor, branchId, id))));
  app.post<Route>(`${BRANCH}/waitlist/:id/seat`, auth, route(waitlistSeatSchema, async ({ actor, branchId, id }, body, reply) => ok(reply, "Seated", await seatWaitlist(actor, branchId, id, body.tableId))));
  app.delete<Route>(`${BRANCH}/waitlist/:id`, auth, route(null, async ({ actor, branchId, id }, _body, reply) => ok(reply, "Removed", await removeFromWaitlist(actor, branchId, id))));

  app.put<Route>(`${BRANCH}/enquiries/form`, auth, route(enquiryFormSettingsSchema, async ({ actor, branchId }, body, reply) => ok(reply, "Enquiry form saved", await saveEnquiryForm(actor, branchId, body))));
  app.patch<Route>(`${BRANCH}/enquiries/:id`, auth, route(updateEnquirySchema, async ({ actor, branchId, id }, body, reply) => ok(reply, "Enquiry updated", await updateEnquiry(actor, branchId, id, body))));
  app.post<Route>(`${BRANCH}/enquiries/:id/reply`, auth, route(enquiryReplySchema, async ({ actor, branchId, id }, body, reply) => ok(reply, "Reply saved", await replyToEnquiry(actor, branchId, id, body.body))));
  app.post<Route>(`${BRANCH}/enquiries/:id/quote`, auth, route(null, async ({ actor, branchId, id }, _body, reply) => ok(reply, "Quote sent", await sendQuote(actor, branchId, id))));
  app.post<Route>(`${BRANCH}/enquiries/:id/lost`, auth, route(null, async ({ actor, branchId, id }, _body, reply) => ok(reply, "Marked lost", await markEnquiryLost(actor, branchId, id))));
  app.get<Route>(`${BRANCH}/enquiries/:id/quote.pdf`, auth, route(null, async ({ actor, branchId, id }, _body, reply) => {
    const file = await quotePdf(actor, branchId, id);
    return reply.header("Content-Type", "application/pdf").header("Content-Disposition", `attachment; filename="${file.fileName}"`).send(file.bytes);
  }));

  // Public enquiry form (no login).
  app.get<Route>("/api/v1/public/b/:branchId/enquiry-form", async (request, reply) => {
    if (!uuid.safeParse(request.params.branchId).success) return sendError(reply, 404, "This enquiry link isn’t active", "BRANCH_NOT_FOUND");
    return run(request, reply, async () => ok(reply, "Enquiry form", await getPublicEnquiryForm(request.params.branchId!)));
  });
  app.post<Route>("/api/v1/public/b/:branchId/enquiries", async (request, reply) => {
    if (!uuid.safeParse(request.params.branchId).success) return sendError(reply, 404, "This enquiry link isn’t active", "BRANCH_NOT_FOUND");
    if (tooMany(request.ip)) return sendError(reply, 429, "Too many enquiries. Please try again in a few minutes.", "RATE_LIMITED");
    const body = parsed(reply, publicEnquirySchema.safeParse(request.body ?? {}));
    if (!body) return;
    return run(request, reply, async () => ok(reply, "Enquiry sent", await createPublicEnquiry(request.params.branchId!, body), 201));
  });
}
