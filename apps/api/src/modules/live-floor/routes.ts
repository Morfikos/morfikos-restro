import type { FastifyInstance } from "fastify";

import { authenticate } from "../../middleware/authenticate.js";
import {
  addTablesController,
  createReservationController,
  getLiveFloorController,
  getQrDesignController,
  listReservationsController,
  saveQrDesignController,
  updateLiveTableController,
  updateReservationController,
} from "./controller.js";

type FloorRoute = { Params: Record<string, string>; Querystring: Record<string, string> };

const BASE = "/api/v1/branches/:branchId";

/**
 * Registers the live floor routes: the live map, table actions, adding
 * tables, reservations and the QR design.
 *
 * @param app - Fastify application instance.
 */
export async function liveFloorRoutes(app: FastifyInstance) {
  /**
   * Floors, tables with live status, stats and needs-attention list.
   * GET /api/v1/branches/:branchId/live-floor
   */
  app.get<FloorRoute>(`${BASE}/live-floor`, { preHandler: authenticate }, getLiveFloorController);

  /**
   * Adds one table or several numbered tables, each with its own QR.
   * POST /api/v1/branches/:branchId/live-floor/tables
   */
  app.post<FloorRoute>(`${BASE}/live-floor/tables`, { preHandler: authenticate }, addTablesController);

  /**
   * Assigns a waiter, blocks / unblocks or marks a table cleaned.
   * PATCH /api/v1/branches/:branchId/live-floor/tables/:tableId
   */
  app.patch<FloorRoute>(`${BASE}/live-floor/tables/:tableId`, { preHandler: authenticate }, updateLiveTableController);

  /**
   * The day's table reservations.
   * GET /api/v1/branches/:branchId/reservations?date=YYYY-MM-DD
   */
  app.get<FloorRoute>(`${BASE}/reservations`, { preHandler: authenticate }, listReservationsController);

  /**
   * Reserves a table.
   * POST /api/v1/branches/:branchId/reservations
   */
  app.post<FloorRoute>(`${BASE}/reservations`, { preHandler: authenticate }, createReservationController);

  /**
   * Seats, cancels, marks no-show, moves or edits a reservation.
   * PATCH /api/v1/branches/:branchId/reservations/:reservationId
   */
  app.patch<FloorRoute>(`${BASE}/reservations/:reservationId`, { preHandler: authenticate }, updateReservationController);

  /**
   * The branch's saved QR design.
   * GET /api/v1/branches/:branchId/qr-design
   */
  app.get<FloorRoute>(`${BASE}/qr-design`, { preHandler: authenticate }, getQrDesignController);

  /**
   * Saves (or resets) the QR design used for every QR of the branch.
   * PUT /api/v1/branches/:branchId/qr-design
   */
  app.put<FloorRoute>(`${BASE}/qr-design`, { preHandler: authenticate }, saveQrDesignController);
}
