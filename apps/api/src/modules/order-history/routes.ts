import type { FastifyInstance } from "fastify";
import { authenticate } from "../../middleware/authenticate.js";
import {
  createOrderViewController,
  deleteOrderViewController,
  exportOrderHistoryController,
  listOrderHistoryController,
  listOrderViewsController,
  orderHistoryDetailController,
  orderHistorySummaryController,
  reviewOrdersController,
} from "./controller.js";
import { requireStaffPermission } from "../staff/guard.js";

const BASE = "/api/v1/branches/:branchId/order-history";

type HistoryRoute = { Params: Record<string, string>; Querystring: Record<string, string> };

/**
 * Order history routes (owners and managers): the filtered list, the
 * numbers at the top, one order with its timeline, export, "mark
 * reviewed" and saved views.
 *
 * @param app - The Fastify instance.
 */
export async function orderHistoryRoutes(app: FastifyInstance) {
  const auth = { preHandler: authenticate };

  /**
   * Orders, filtered, sorted and paged.
   * GET /api/v1/branches/:branchId/order-history?from=&to=&status=&channel=&payment=&staffId=&tableId=&minAmount=&maxAmount=&hasNote=&search=&sort=&dir=&limit=&offset=
   */
  app.get<HistoryRoute>(BASE, auth, listOrderHistoryController);

  /**
   * Orders, net revenue, completed, cancelled and refunded for a date range.
   * GET /api/v1/branches/:branchId/order-history/summary?from=&to=
   */
  app.get<HistoryRoute>(`${BASE}/summary`, auth, orderHistorySummaryController);

  /**
   * Downloads the filtered (or selected) orders.
   * GET /api/v1/branches/:branchId/order-history/export?format=csv|excel&ids=&…filters
   */
  app.get<HistoryRoute>(`${BASE}/export`, { preHandler: [authenticate, requireStaffPermission("staff.data.export")] }, exportOrderHistoryController);

  /**
   * Marks orders as reviewed.
   * POST /api/v1/branches/:branchId/order-history/review
   */
  app.post<HistoryRoute>(`${BASE}/review`, auth, reviewOrdersController);

  /**
   * The user's saved views.
   * GET /api/v1/branches/:branchId/order-history/views
   */
  app.get<HistoryRoute>(`${BASE}/views`, auth, listOrderViewsController);

  /**
   * Saves the current filters as a view.
   * POST /api/v1/branches/:branchId/order-history/views
   */
  app.post<HistoryRoute>(`${BASE}/views`, auth, createOrderViewController);

  /**
   * Deletes a saved view.
   * DELETE /api/v1/branches/:branchId/order-history/views/:viewId
   */
  app.delete<HistoryRoute>(`${BASE}/views/:viewId`, auth, deleteOrderViewController);

  /**
   * One order with its items, bill and timeline.
   * GET /api/v1/branches/:branchId/order-history/:orderId
   */
  app.get<HistoryRoute>(`${BASE}/:orderId`, auth, orderHistoryDetailController);
}
