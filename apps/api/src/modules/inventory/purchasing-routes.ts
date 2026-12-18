import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { createPurchaseOrderSchema, markPaidSchema, receivePurchaseOrderSchema, standingOrderSchema, toggleStandingSchema } from "@morfikos/validation";
import { z } from "zod";
import { authenticate } from "../../middleware/authenticate.js";
import { getAuthContext, getOrganizationId } from "../../utils/auth-helpers.js";
import { ErrorCode } from "../../utils/error-codes.js";
import { sendError, sendSuccess } from "../../utils/response.js";
import { detectImageType, saveUpload } from "../../utils/storage.js";
import { handleInventoryServiceError } from "./controller.js";
import {
  attachBill,
  cancelPurchaseOrder,
  createStandingOrder,
  deleteStandingOrder,
  getPurchasingBoard,
  importSuppliers,
  markOrderPaid,
  purchaseOrderPdf,
  receivePurchaseOrder,
  sendDraftOrder,
  setStandingActive,
  shareOrder,
  startStandingOrderScheduler,
  supplierTemplate,
  updateDraftOrder,
} from "./purchasing.js";
import type { InventoryActor } from "./service.js";

type Route = { Params: Record<string, string>; Querystring: Record<string, string> };
type Req = FastifyRequest<Route>;
type SafeParse<T> = { success: true; data: T } | { success: false; error: { issues: { message: string }[] } };

const auth = { preHandler: authenticate };
const BRANCH = "/api/v1/branches/:branchId";
const ORDER = `${BRANCH}/purchase-orders/:orderId`;
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const uuid = z.uuid();

function parsed<T>(reply: FastifyReply, result: SafeParse<T>): T | null {
  if (!result.success) {
    sendError(reply, 400, result.error.issues[0]?.message ?? "Invalid request", ErrorCode.VALIDATION_ERROR);
    return null;
  }
  return result.data;
}

/** Signed-in user, outlet and (optional) order / standing order IDs. */
function context(request: Req, reply: FastifyReply) {
  const user = getAuthContext(request);
  if (!user) return void sendError(reply, 401, "Authentication required", ErrorCode.UNAUTHENTICATED), null;
  const organizationId = getOrganizationId(request);
  if (!organizationId) return void sendError(reply, 403, "No organization selected", ErrorCode.FORBIDDEN), null;
  const ids = ["branchId", "orderId", "standingId"].filter((key) => request.params[key] !== undefined);
  for (const key of ids) {
    if (!uuid.safeParse(request.params[key]).success) return void sendError(reply, 400, `Invalid ${key}`, ErrorCode.VALIDATION_ERROR), null;
  }
  const actor: InventoryActor = { userId: user.userId, role: user.role, organizationId, branchIds: user.branchIds };
  return { actor, branchId: request.params.branchId!, orderId: request.params.orderId ?? "", standingId: request.params.standingId ?? "" };
}

async function run(request: FastifyRequest, reply: FastifyReply, work: () => Promise<unknown>) {
  try {
    return await work();
  } catch (error: unknown) {
    const handled = handleInventoryServiceError(error, reply);
    if (handled) return handled;
    request.log.error({ err: error }, "Purchasing request failed");
    return sendError(reply, 500, "Something went wrong. Please try again.", "INTERNAL_ERROR");
  }
}

/** Route with an optional JSON body. */
function route<T>(schema: z.ZodType<T> | null, work: (ctx: NonNullable<ReturnType<typeof context>>, body: T, reply: FastifyReply) => Promise<unknown>) {
  return async (request: Req, reply: FastifyReply) => {
    const ctx = context(request, reply);
    if (!ctx) return;
    const body = schema ? parsed(reply, schema.safeParse(request.body ?? {}) as SafeParse<T>) : (undefined as T);
    if (schema && body === null) return;
    return run(request, reply, () => work(ctx, body as T, reply));
  };
}

/**
 * Purchasing & suppliers: the board, purchase orders (edit draft, send,
 * receive, bill, cancel, mark paid, share, PDF), standing orders and
 * supplier import. Also starts the evening standing-order run.
 *
 * @param app - Fastify application instance.
 */
export async function purchasingRoutes(app: FastifyInstance) {
  startStandingOrderScheduler(app.log);

  app.get<Route>(`${BRANCH}/purchasing`, auth, route(null, async ({ actor, branchId }, _body, reply) => sendSuccess(reply, 200, "Purchasing", await getPurchasingBoard(actor, branchId))));

  app.put<Route>(ORDER, auth, route(createPurchaseOrderSchema, async ({ actor, branchId, orderId }, body, reply) => sendSuccess(reply, 200, body.status === "draft" ? "Draft saved" : "Purchase order sent", await updateDraftOrder(actor, branchId, orderId, body))));
  app.post<Route>(`${ORDER}/send`, auth, route(null, async ({ actor, branchId, orderId }, _body, reply) => sendSuccess(reply, 200, "Purchase order sent", await sendDraftOrder(actor, branchId, orderId))));
  app.post<Route>(`${ORDER}/receive`, auth, route(receivePurchaseOrderSchema, async ({ actor, branchId, orderId }, body, reply) => sendSuccess(reply, 200, "Received into stock", await receivePurchaseOrder(actor, branchId, orderId, body))));
  app.post<Route>(`${ORDER}/cancel`, auth, route(null, async ({ actor, branchId, orderId }, _body, reply) => sendSuccess(reply, 200, "Order cancelled", await cancelPurchaseOrder(actor, branchId, orderId))));
  app.post<Route>(`${ORDER}/paid`, auth, route(markPaidSchema, async ({ actor, branchId, orderId }, body, reply) => sendSuccess(reply, 200, "Marked as paid", await markOrderPaid(actor, branchId, orderId, body))));
  app.post<Route>(`${ORDER}/share`, auth, route(z.object({ kind: z.enum(["order", "remind", "cancel", "issues"]).default("order") }), async ({ actor, branchId, orderId }, body, reply) => sendSuccess(reply, 200, "WhatsApp link", await shareOrder(actor, branchId, orderId, body.kind))));
  app.get<Route>(`${ORDER}/pdf`, auth, route(null, async ({ actor, branchId, orderId }, _body, reply) => {
    const file = await purchaseOrderPdf(actor, branchId, orderId);
    return reply.header("Content-Type", "application/pdf").header("Content-Disposition", `attachment; filename="${file.fileName}"`).send(file.bytes);
  }));

  app.post<Route>(`${ORDER}/bill`, auth, async (request, reply) => {
    const ctx = context(request, reply);
    if (!ctx) return;
    if (!request.isMultipart()) return sendError(reply, 400, "Upload the bill as multipart/form-data", ErrorCode.VALIDATION_ERROR);
    return run(request, reply, async () => {
      const file = await request.file({ limits: { fileSize: 10 * 1024 * 1024 } });
      if (!file) return sendError(reply, 400, "Pick a photo or PDF of the bill", ErrorCode.VALIDATION_ERROR);
      const buffer = await file.toBuffer();
      if (file.file.truncated) return sendError(reply, 413, "The bill must be at most 10 MB", ErrorCode.VALIDATION_ERROR);
      const isPdf = buffer.subarray(0, 5).toString("latin1") === "%PDF-";
      const image = isPdf ? null : detectImageType(buffer);
      if (!isPdf && !image) return sendError(reply, 400, "Upload a JPG, PNG or WebP photo, or a PDF", ErrorCode.VALIDATION_ERROR);
      const url = await saveUpload(buffer, "purchase-bills", isPdf ? "pdf" : image!.extension);
      return sendSuccess(reply, 200, "Bill attached", await attachBill(ctx.actor, ctx.branchId, ctx.orderId, url));
    });
  });

  app.post<Route>(`${BRANCH}/standing-orders`, auth, route(standingOrderSchema, async ({ actor, branchId }, body, reply) => sendSuccess(reply, 201, "Standing order started", await createStandingOrder(actor, branchId, body))));
  app.put<Route>(`${BRANCH}/standing-orders/:standingId`, auth, route(toggleStandingSchema, async ({ actor, branchId, standingId }, body, reply) => sendSuccess(reply, 200, body.active ? "Resumed" : "Paused", await setStandingActive(actor, branchId, standingId, body.active))));
  app.delete<Route>(`${BRANCH}/standing-orders/:standingId`, auth, route(null, async ({ actor, branchId, standingId }, _body, reply) => sendSuccess(reply, 200, "Standing order removed", await deleteStandingOrder(actor, branchId, standingId))));

  app.get("/api/v1/inventory/suppliers/template", auth, async (request, reply) =>
    run(request, reply, async () => reply.header("Content-Type", XLSX).header("Content-Disposition", 'attachment; filename="suppliers_template.xlsx"').send(await supplierTemplate())),
  );
  app.post<Route>(`${BRANCH}/suppliers/import`, auth, async (request, reply) => {
    const ctx = context(request, reply);
    if (!ctx) return;
    if (!request.isMultipart()) return sendError(reply, 400, "Upload the file as multipart/form-data", ErrorCode.VALIDATION_ERROR);
    return run(request, reply, async () => {
      const file = await request.file({ limits: { fileSize: 5 * 1024 * 1024 } });
      if (!file || !/\.(xlsx|csv)$/i.test(file.filename)) return sendError(reply, 400, "Use an .xlsx or .csv file", ErrorCode.VALIDATION_ERROR);
      const dryRun = request.query.preview === "true";
      return sendSuccess(reply, 200, dryRun ? "Preview" : "Suppliers imported", await importSuppliers(ctx.actor, ctx.branchId, await file.toBuffer(), file.filename, dryRun));
    });
  });
}
