import type { FastifyInstance } from "fastify";
import { authenticate } from "../../middleware/authenticate.js";
import {
  addressSearchController,
  completeSignupController,
  getSetupController,
  googleController,
  goToStepController,
  planCancelController,
  planCheckoutController,
  planConfirmController,
  planPageController,
  saveCafeController,
  saveMenuController,
  savePaymentsController,
  saveTablesController,
  saveTeamController,
  sendCodeController,
  signupConfigController,
  skipStepController,
  trialController,
  uploadMenuFilesController,
  verifyCodeController,
} from "./controller.js";

const auth = { preHandler: authenticate };

/**
 * Owner sign-up / sign-in with a WhatsApp code or Google, the 5-step setup
 * wizard, and the free trial & plans.
 *
 * @param app - Fastify application instance.
 */
export async function onboardingRoutes(app: FastifyInstance) {
  // Sign up / sign in (public)
  app.get("/api/v1/auth/signup-config", signupConfigController);
  app.post("/api/v1/auth/code/send", { preHandler: codeRateGuard }, sendCodeController);
  app.post("/api/v1/auth/code/verify", verifyCodeController);
  app.post("/api/v1/auth/google", googleController);
  app.post("/api/v1/auth/signup/complete", completeSignupController);

  // Setup wizard
  app.get("/api/v1/setup", auth, getSetupController);
  app.put("/api/v1/setup/cafe", auth, saveCafeController);
  app.put("/api/v1/setup/menu", auth, saveMenuController);
  app.post("/api/v1/setup/menu/files", auth, uploadMenuFilesController);
  app.put("/api/v1/setup/tables", auth, saveTablesController);
  app.post("/api/v1/setup/team", auth, saveTeamController);
  app.put("/api/v1/setup/payments", auth, savePaymentsController);
  app.post("/api/v1/setup/skip", auth, skipStepController);
  app.post("/api/v1/setup/step", auth, goToStepController);
  app.get("/api/v1/setup/address-search", auth, addressSearchController);

  // Trial & plans
  app.get("/api/v1/billing/trial", auth, trialController);
  app.get("/api/v1/billing/plan", auth, planPageController);
  app.post("/api/v1/billing/plan/checkout", auth, planCheckoutController);
  app.post("/api/v1/billing/plan/confirm", auth, planConfirmController);
  app.post("/api/v1/billing/plan/cancel", auth, planCancelController);
}

/** Per-IP limit on asking for codes (on top of the per-number limit). */
const codeRequests = new Map<string, number[]>();
const CODE_REQUESTS_PER_IP_PER_HOUR = 20;

async function codeRateGuard(request: import("fastify").FastifyRequest, reply: import("fastify").FastifyReply) {
  const now = Date.now();
  const recent = (codeRequests.get(request.ip) ?? []).filter((time) => now - time < 60 * 60 * 1000);
  if (recent.length >= CODE_REQUESTS_PER_IP_PER_HOUR) {
    return reply.status(429).send({ success: false, message: "Too many code requests. Try again later.", code: "TOO_MANY_CODES" });
  }
  recent.push(now);
  codeRequests.set(request.ip, recent);
}
