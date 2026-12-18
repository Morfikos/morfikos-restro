import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { prisma } from "@morfikos/database";
import { menuAvailabilitySchema, menuPerformanceQuerySchema, repriceSchema, salesQuerySchema, salesSettingsSchema, specialSchema } from "@morfikos/validation";
import { z } from "zod";
import { authenticate } from "../../middleware/authenticate.js";
import { getAuthContext, getOrganizationId } from "../../utils/auth-helpers.js";
import { ErrorCode } from "../../utils/error-codes.js";
import { sendError, sendSuccess } from "../../utils/response.js";
import { AnalyticsError, type AnalyticsActor } from "./common.js";
import { menuWorkbook, salesPdf, salesWorkbook } from "./exports.js";
import { getMenuPerformance, repriceDish, setOnMenu, setSpecial } from "./menu-performance.js";
import { getSalesBoard, saveSalesSettings } from "./sales.js";

type Route = { Params: Record<string, string>; Querystring: Record<string, string> };
type Req = FastifyRequest<Route>;
type SafeParse<T> = { success: true; data: T } | { success: false; error: { issues: { message: string }[] } };

const auth = { preHandler: authenticate };
const uuid = z.uuid();
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function parsed<T>(reply: FastifyReply, result: SafeParse<T>): T | null {
  if (!result.success) {
    sendError(reply, 400, result.error.issues[0]?.message ?? "Invalid request", ErrorCode.VALIDATION_ERROR);
    return null;
  }
  return result.data;
}

function actorOf(request: Req, reply: FastifyReply): AnalyticsActor | null {
  const user = getAuthContext(request);
  if (!user) return void sendError(reply, 401, "Authentication required", ErrorCode.UNAUTHENTICATED), null;
  const organizationId = getOrganizationId(request);
  if (!organizationId) return void sendError(reply, 403, "No organization selected", ErrorCode.FORBIDDEN), null;
  for (const key of ["branchId", "menuItemId"]) {
    if (request.params[key] !== undefined && !uuid.safeParse(request.params[key]).success) return void sendError(reply, 400, `Invalid ${key}`, ErrorCode.VALIDATION_ERROR), null;
  }
  return { userId: user.userId, role: user.role, organizationId, branchIds: user.branchIds };
}

async function run(request: FastifyRequest, reply: FastifyReply, work: () => Promise<unknown>) {
  try {
    return await work();
  } catch (error: unknown) {
    if (error instanceof AnalyticsError) return sendError(reply, error.status, error.message, error.code);
    request.log.error({ err: error }, "Analytics request failed");
    return sendError(reply, 500, "Something went wrong. Please try again.", "INTERNAL_ERROR");
  }
}

/** Route with a parsed query or body. */
function route<T>(schema: z.ZodType<T> | null, from: "query" | "body", work: (actor: AnalyticsActor, input: T, request: Req, reply: FastifyReply) => Promise<unknown>) {
  return async (request: Req, reply: FastifyReply) => {
    const actor = actorOf(request, reply);
    if (!actor) return;
    const input = schema ? parsed(reply, schema.safeParse(from === "query" ? request.query : (request.body ?? {})) as SafeParse<T>) : (undefined as T);
    if (schema && input === null) return;
    return run(request, reply, () => work(actor, input as T, request, reply));
  };
}

const file = (reply: FastifyReply, type: string, name: string, bytes: Buffer) => reply.header("Content-Type", type).header("Content-Disposition", `attachment; filename="${name}"`).send(bytes);
const safe = (text: string) => text.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase();

/**
 * Sales (board 13) and Menu performance (board 14).
 *
 * @param app - Fastify application instance.
 */
export async function analyticsRoutes(app: FastifyInstance) {
  // Sales
  app.get<Route>("/api/v1/sales", auth, route(salesQuerySchema, "query", async (actor, query, _request, reply) => sendSuccess(reply, 200, "Sales", await getSalesBoard(actor, query))));
  app.get<Route>("/api/v1/sales/export.xlsx", auth, route(salesQuerySchema, "query", async (actor, query, _request, reply) => {
    const board = await getSalesBoard(actor, query);
    return file(reply, XLSX, `sales-${safe(board.outletName)}-${board.range.from}-to-${board.range.to}.xlsx`, await salesWorkbook(board));
  }));
  app.get<Route>("/api/v1/sales/summary.pdf", auth, route(salesQuerySchema, "query", async (actor, query, _request, reply) => {
    const board = await getSalesBoard(actor, query);
    const org = await prisma.organization.findUnique({ where: { id: actor.organizationId }, select: { name: true } });
    return file(reply, "application/pdf", `sales-summary-${safe(board.outletName)}-${board.range.from}.pdf`, await salesPdf(board, org?.name ?? "Sales"));
  }));
  app.put<Route>("/api/v1/sales/settings", auth, route(salesSettingsSchema, "body", async (actor, body, request, reply) => {
    const branch = request.query.branch ?? "all";
    if (branch !== "all" && !uuid.safeParse(branch).success) return sendError(reply, 400, "Invalid branch", ErrorCode.VALIDATION_ERROR);
    return sendSuccess(reply, 200, "Sales settings saved", await saveSalesSettings(actor, branch, body));
  }));

  // Menu performance
  const MP = "/api/v1/branches/:branchId/menu-performance";
  app.get<Route>(MP, auth, route(menuPerformanceQuerySchema, "query", async (actor, query, request, reply) => sendSuccess(reply, 200, "Menu performance", await getMenuPerformance(actor, request.params.branchId!, query))));
  app.get<Route>(`${MP}/export.xlsx`, auth, route(menuPerformanceQuerySchema, "query", async (actor, query, request, reply) => {
    const board = await getMenuPerformance(actor, request.params.branchId!, query);
    return file(reply, XLSX, `menu-performance-last-${query.days}-days.xlsx`, await menuWorkbook(board));
  }));
  app.put<Route>(`${MP}/:menuItemId/price`, auth, route(repriceSchema, "body", async (actor, body, request, reply) => sendSuccess(reply, 200, "Price updated", await repriceDish(actor, request.params.branchId!, request.params.menuItemId!, body.price))));
  app.put<Route>(`${MP}/:menuItemId/special`, auth, route(specialSchema, "body", async (actor, body, request, reply) => sendSuccess(reply, 200, body.special ? "Marked as special" : "Removed from specials", await setSpecial(actor, request.params.branchId!, request.params.menuItemId!, body.special))));
  app.put<Route>(`${MP}/:menuItemId/menu`, auth, route(menuAvailabilitySchema, "body", async (actor, body, request, reply) => sendSuccess(reply, 200, body.available ? "Back on the menu" : "Removed from the menu", await setOnMenu(actor, request.params.branchId!, request.params.menuItemId!, body.available))));
}
