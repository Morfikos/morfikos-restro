import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { addRecipeSchema, createPurchaseOrderSchema, restockSuggestedSchema, stockExportQuerySchema } from "@morfikos/validation";
import { z } from "zod";
import { authenticate } from "../../middleware/authenticate.js";
import { getAuthContext, getOrganizationId } from "../../utils/auth-helpers.js";
import { ErrorCode } from "../../utils/error-codes.js";
import { sendError, sendSuccess } from "../../utils/response.js";
import { getRecipesStockBoard } from "./board.js";
import { handleInventoryServiceError } from "./controller.js";
import { addRecipe, createPurchaseOrder, exportStock, importStock, importTemplate, restockSuggested } from "./recipes-stock.js";
import type { InventoryActor } from "./service.js";

type Route = { Params: { branchId: string }; Querystring: Record<string, string> };
type SafeParse<T> = { success: true; data: T } | { success: false; error: { issues: { message: string }[] } };

const auth = { preHandler: authenticate };
const BRANCH = "/api/v1/branches/:branchId";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

function parsed<T>(reply: FastifyReply, result: SafeParse<T>): T | null {
  if (!result.success) {
    sendError(reply, 400, result.error.issues[0]?.message ?? "Invalid request", ErrorCode.VALIDATION_ERROR);
    return null;
  }
  return result.data;
}

/** Signed-in user and outlet, or null after an error reply. */
function context(request: FastifyRequest<Route>, reply: FastifyReply): { actor: InventoryActor; branchId: string } | null {
  const auth = getAuthContext(request);
  if (!auth) {
    sendError(reply, 401, "Authentication required", ErrorCode.UNAUTHENTICATED);
    return null;
  }
  const organizationId = getOrganizationId(request);
  if (!organizationId) {
    sendError(reply, 403, "No organization selected", ErrorCode.FORBIDDEN);
    return null;
  }
  const branch = z.uuid().safeParse(request.params.branchId);
  if (!branch.success) {
    sendError(reply, 400, "Invalid branch", ErrorCode.VALIDATION_ERROR);
    return null;
  }
  return { actor: { userId: auth.userId, role: auth.role, organizationId, branchIds: auth.branchIds }, branchId: branch.data };
}

async function run(request: FastifyRequest, reply: FastifyReply, work: () => Promise<unknown>) {
  try {
    return await work();
  } catch (error: unknown) {
    const handled = handleInventoryServiceError(error, reply);
    if (handled) return handled;
    request.log.error({ err: error }, "Recipes & stock request failed");
    return sendError(reply, 500, "Something went wrong. Please try again.", "INTERNAL_ERROR");
  }
}

/**
 * Recipes & stock: the page's board, "Add recipe" (with a new menu dish),
 * purchase orders, "Restock suggested", export, import and its template.
 *
 * @param app - Fastify application instance.
 */
export async function recipesStockRoutes(app: FastifyInstance) {
  app.get<Route>(`${BRANCH}/inventory/board`, auth, async (request, reply) => {
    const ctx = context(request, reply);
    if (!ctx) return;
    return run(request, reply, async () => sendSuccess(reply, 200, "Recipes & stock", await getRecipesStockBoard(ctx.actor, ctx.branchId)));
  });

  app.post<Route>(`${BRANCH}/inventory/recipes`, auth, async (request, reply) => {
    const ctx = context(request, reply);
    const body = ctx && parsed(reply, addRecipeSchema.safeParse(request.body));
    if (!ctx || !body) return;
    return run(request, reply, async () => sendSuccess(reply, 201, "Recipe saved", await addRecipe(ctx.actor, ctx.branchId, body)));
  });

  app.post<Route>(`${BRANCH}/purchase-orders`, auth, async (request, reply) => {
    const ctx = context(request, reply);
    const body = ctx && parsed(reply, createPurchaseOrderSchema.safeParse(request.body));
    if (!ctx || !body) return;
    return run(request, reply, async () => {
      const order = await createPurchaseOrder(ctx.actor, ctx.branchId, body);
      return sendSuccess(reply, 201, `Purchase order PO-${order.poNumber} sent to ${order.supplier}`, order);
    });
  });

  app.post<Route>(`${BRANCH}/inventory/restock-suggested`, auth, async (request, reply) => {
    const ctx = context(request, reply);
    const body = ctx && parsed(reply, restockSuggestedSchema.safeParse(request.body));
    if (!ctx || !body) return;
    return run(request, reply, async () => sendSuccess(reply, 200, "Restocked", await restockSuggested(ctx.actor, ctx.branchId, body)));
  });

  app.get<Route>(`${BRANCH}/inventory/export`, auth, async (request, reply) => {
    const ctx = context(request, reply);
    const query = ctx && parsed(reply, stockExportQuerySchema.safeParse(request.query));
    if (!ctx || !query) return;
    return run(request, reply, async () => {
      const ids = (query.ids ?? "").split(",").map((id) => id.trim()).filter((id) => z.uuid().safeParse(id).success);
      const file = await exportStock(ctx.actor, ctx.branchId, ids);
      return reply.header("Content-Type", XLSX).header("Content-Disposition", 'attachment; filename="stock.xlsx"').send(file);
    });
  });

  app.get("/api/v1/inventory/import-template", auth, async (request, reply) =>
    run(request, reply, async () => reply.header("Content-Type", XLSX).header("Content-Disposition", 'attachment; filename="recipes-and-stock-template.xlsx"').send(await importTemplate())),
  );

  app.post<Route>(`${BRANCH}/inventory/import`, auth, async (request, reply) => {
    const ctx = context(request, reply);
    if (!ctx) return;
    if (!request.isMultipart()) return sendError(reply, 400, "Upload the file as multipart/form-data", ErrorCode.VALIDATION_ERROR);
    return run(request, reply, async () => {
      const file = await request.file({ limits: { fileSize: MAX_IMPORT_BYTES } });
      if (!file) return sendError(reply, 400, "Pick an Excel or CSV file", ErrorCode.VALIDATION_ERROR);
      if (!/\.(xlsx|csv)$/i.test(file.filename)) return sendError(reply, 400, "Use an .xlsx or .csv file", ErrorCode.VALIDATION_ERROR);
      const buffer = await file.toBuffer();
      if (file.file.truncated) return sendError(reply, 413, "The file must be at most 5 MB", ErrorCode.VALIDATION_ERROR);
      const result = await importStock(ctx.actor, ctx.branchId, buffer, file.filename);
      return sendSuccess(reply, 200, "Import finished", result);
    });
  });
}
