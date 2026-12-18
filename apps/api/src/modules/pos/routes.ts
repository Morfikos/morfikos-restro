import type { FastifyInstance } from "fastify";
import { authenticate } from "../../middleware/authenticate.js";
import {
  getBestsellersController,
  getCounterUpiQrController,
  getPosSettingsController,
  printOrderController,
  printTestPageController,
  updatePosSettingsController,
} from "./controller.js";

type BranchRoute = { Params: { branchId: string } };

/**
 * POS counter routes: settings, bestsellers, network printing and the counter UPI QR.
 *
 * @param app - The Fastify instance.
 */
export async function posRoutes(app: FastifyInstance) {
  /**
   * Retrieves the branch's POS counter settings.
   * GET /api/v1/branches/:branchId/pos-settings
   */
  app.get<BranchRoute>("/api/v1/branches/:branchId/pos-settings", { preHandler: authenticate }, getPosSettingsController);

  /**
   * Updates the branch's POS counter settings (owner or manager).
   * PUT /api/v1/branches/:branchId/pos-settings
   */
  app.put<BranchRoute>("/api/v1/branches/:branchId/pos-settings", { preHandler: authenticate }, updatePosSettingsController);

  /**
   * Lists the branch's best-selling dishes of the last 30 days.
   * GET /api/v1/branches/:branchId/pos/bestsellers
   */
  app.get<BranchRoute>("/api/v1/branches/:branchId/pos/bestsellers", { preHandler: authenticate }, getBestsellersController);

  /**
   * Prints a test page on a network printer (owner or manager).
   * POST /api/v1/branches/:branchId/pos/printers/test
   */
  app.post<BranchRoute>("/api/v1/branches/:branchId/pos/printers/test", { preHandler: authenticate }, printTestPageController);

  /**
   * Prints an order's KOT or bill on the branch's network printer.
   * POST /api/v1/branches/:branchId/pos/print
   */
  app.post<BranchRoute>("/api/v1/branches/:branchId/pos/print", { preHandler: authenticate }, printOrderController);

  /**
   * A UPI QR for an amount, shown at the counter when the cashier picks UPI.
   * GET /api/v1/branches/:branchId/pos/upi-qr?amountPaise=
   */
  app.get<BranchRoute>("/api/v1/branches/:branchId/pos/upi-qr", { preHandler: authenticate }, getCounterUpiQrController);
}
