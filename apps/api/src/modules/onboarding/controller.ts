import type { FastifyReply, FastifyRequest } from "fastify";
import {
  addressSearchSchema,
  choosePlanSchema,
  completeSignupSchema,
  confirmPlanPaymentSchema,
  googleSignInSchema,
  sendLoginCodeSchema,
  setupCafeSchema,
  setupGoToSchema,
  setupMenuSchema,
  setupPaymentsSchema,
  setupSkipSchema,
  setupTablesSchema,
  setupTeamSchema,
  verifyLoginCodeSchema,
} from "@morfikos/validation";
import { getAuthContext, getOrganizationId } from "../../utils/auth-helpers.js";
import { ErrorCode } from "../../utils/error-codes.js";
import { sendError, sendSuccess } from "../../utils/response.js";
import { detectImageType, saveUpload } from "../../utils/storage.js";
import { completeSignup, googleClientId, googleSignIn, isDevCodeMode, isWhatsAppConfigured, sendLoginCode, verifyLoginCode } from "./codes.js";
import { OnboardingError } from "./errors.js";
import { cancelPlan, confirmPlanPayment, ensureSubscription, getPlanPage, PLANS, startPlanCheckout, trialStatus } from "./plans.js";
import { addMenuFiles, getSetup, goToStep, saveCafe, saveMenu, savePayments, saveTables, saveTeam, searchAddress, skipStep, type SetupActor } from "./setup.js";

/** Biggest menu photo / PDF. */
const MAX_MENU_FILE_BYTES = 15 * 1024 * 1024;
/** Menu files per upload. */
const MAX_MENU_FILES = 10;

type SafeParse<T> = { success: true; data: T } | { success: false; error: { issues: { message: string }[] } };

/** Parses input or sends a 400. */
function parsed<T>(reply: FastifyReply, result: SafeParse<T>): T | null {
  if (!result.success) {
    sendError(reply, 400, result.error.issues[0]?.message ?? "Invalid request", ErrorCode.VALIDATION_ERROR);
    return null;
  }
  return result.data;
}

/** The signed-in user with their organization, or null after a 401/403. */
function actorOf(request: FastifyRequest, reply: FastifyReply): SetupActor | null {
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
    if (error instanceof OnboardingError) return sendError(reply, error.status, error.message, error.code);
    request.log.error({ err: error }, "Sign-up / setup request failed");
    return sendError(reply, 500, "Something went wrong. Please try again.", "INTERNAL_ERROR");
  }
}

// ─── Sign up / sign in ──────────────────────────────────────────────────

/** GET /auth/signup-config: which sign-in options are switched on. */
export async function signupConfigController(_request: FastifyRequest, reply: FastifyReply) {
  return sendSuccess(reply, 200, "Sign-in options", {
    googleClientId: googleClientId(),
    whatsapp: isWhatsAppConfigured(),
    devCodes: isDevCodeMode(),
  });
}

/** POST /auth/code/send */
export async function sendCodeController(request: FastifyRequest, reply: FastifyReply) {
  const body = parsed(reply, sendLoginCodeSchema.safeParse(request.body));
  if (!body) return;
  return run(request, reply, async () => {
    const result = await sendLoginCode(body, request.log);
    return [200, result.channel === "dev" ? "Code ready (development mode)" : `Code sent on ${result.channel === "sms" ? "SMS" : "WhatsApp"}`, result];
  });
}

/** POST /auth/code/verify */
export async function verifyCodeController(request: FastifyRequest, reply: FastifyReply) {
  const body = parsed(reply, verifyLoginCodeSchema.safeParse(request.body));
  if (!body) return;
  return run(request, reply, async () => {
    const result = await verifyLoginCode(body);
    return [200, result.status === "signed_in" ? "Signed in" : "Number verified", result];
  });
}

/** POST /auth/google */
export async function googleController(request: FastifyRequest, reply: FastifyReply) {
  const body = parsed(reply, googleSignInSchema.safeParse(request.body));
  if (!body) return;
  return run(request, reply, async () => {
    const result = await googleSignIn(body.accessToken);
    return [200, result.status === "signed_in" ? "Signed in" : "Google account verified", result];
  });
}

/** POST /auth/signup/complete */
export async function completeSignupController(request: FastifyRequest, reply: FastifyReply) {
  const body = parsed(reply, completeSignupSchema.safeParse(request.body));
  if (!body) return;
  return run(request, reply, async () => [201, "Your free trial has started", await completeSignup(body)]);
}

// ─── Setup wizard ───────────────────────────────────────────────────────

/** GET /setup */
export async function getSetupController(request: FastifyRequest, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  if (!actor) return;
  return run(request, reply, async () => [200, "Setup loaded", await getSetup(actor)]);
}

/** PUT /setup/cafe */
export async function saveCafeController(request: FastifyRequest, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  const body = actor && parsed(reply, setupCafeSchema.safeParse(request.body));
  if (!actor || !body) return;
  return run(request, reply, async () => [200, "Café details saved", await saveCafe(actor, body)]);
}

/** PUT /setup/menu */
export async function saveMenuController(request: FastifyRequest, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  const body = actor && parsed(reply, setupMenuSchema.safeParse(request.body));
  if (!actor || !body) return;
  return run(request, reply, async () => [200, "Menu step saved", await saveMenu(actor, body)]);
}

/** POST /setup/menu/files (multipart): menu photos or PDFs. */
export async function uploadMenuFilesController(request: FastifyRequest, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  if (!actor) return;
  if (!request.isMultipart()) return sendError(reply, 400, "Upload the files as multipart/form-data", ErrorCode.VALIDATION_ERROR);

  return run(request, reply, async () => {
    const urls: string[] = [];
    for await (const part of request.files({ limits: { fileSize: MAX_MENU_FILE_BYTES } })) {
      if (urls.length >= MAX_MENU_FILES) break;
      const buffer = await part.toBuffer();
      if (part.file.truncated) throw new OnboardingError("FILE_TOO_LARGE", "Each file must be at most 15 MB", 413);
      const isPdf = buffer.subarray(0, 5).toString("latin1") === "%PDF-";
      const image = isPdf ? null : detectImageType(buffer);
      if (!isPdf && !image) throw new OnboardingError("FILE_TYPE", "Upload JPG, PNG or WebP photos, or a PDF", 400);
      urls.push(await saveUpload(buffer, "menu-uploads", isPdf ? "pdf" : image!.extension));
    }
    if (urls.length === 0) throw new OnboardingError("NO_FILE", "Pick at least one photo or PDF", 400);
    return [201, "Menu received", await addMenuFiles(actor, urls)];
  });
}

/** PUT /setup/tables */
export async function saveTablesController(request: FastifyRequest, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  const body = actor && parsed(reply, setupTablesSchema.safeParse(request.body));
  if (!actor || !body) return;
  return run(request, reply, async () => [200, "Tables and QR codes ready", await saveTables(actor, body)]);
}

/** POST /setup/team */
export async function saveTeamController(request: FastifyRequest, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  const body = actor && parsed(reply, setupTeamSchema.safeParse(request.body));
  if (!actor || !body) return;
  return run(request, reply, async () => [200, "Team invited", await saveTeam(actor, body)]);
}

/** PUT /setup/payments */
export async function savePaymentsController(request: FastifyRequest, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  const body = actor && parsed(reply, setupPaymentsSchema.safeParse(request.body));
  if (!actor || !body) return;
  return run(request, reply, async () => [200, "Setup finished", await savePayments(actor, body)]);
}

/** POST /setup/skip */
export async function skipStepController(request: FastifyRequest, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  const body = actor && parsed(reply, setupSkipSchema.safeParse(request.body));
  if (!actor || !body) return;
  return run(request, reply, async () => [200, "Skipped for now", await skipStep(actor, body.step)]);
}

/** POST /setup/step */
export async function goToStepController(request: FastifyRequest, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  const body = actor && parsed(reply, setupGoToSchema.safeParse(request.body));
  if (!actor || !body) return;
  return run(request, reply, async () => [200, "Step opened", await goToStep(actor, body.step)]);
}

/** GET /setup/address-search?q= */
export async function addressSearchController(request: FastifyRequest, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  const query = actor && parsed(reply, addressSearchSchema.safeParse(request.query));
  if (!actor || !query) return;
  return run(request, reply, async () => [200, "Addresses", await searchAddress(query.q)]);
}

// ─── Trial & plans ──────────────────────────────────────────────────────

/** GET /billing/trial: the sidebar's countdown (any signed-in member). */
export async function trialController(request: FastifyRequest, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  if (!actor) return;
  return run(request, reply, async () => {
    const subscription = await ensureSubscription(actor.organizationId);
    return [
      200,
      "Trial status",
      {
        status: subscription.status,
        plan: subscription.plan ? (PLANS[subscription.plan as keyof typeof PLANS]?.name ?? subscription.plan) : null,
        planStartsAt: subscription.planStartsAt?.toISOString() ?? null,
        ...trialStatus(subscription),
      },
    ];
  });
}

/** GET /billing/plan */
export async function planPageController(request: FastifyRequest, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  if (!actor) return;
  return run(request, reply, async () => [200, "Plan loaded", await getPlanPage(actor.organizationId)]);
}

/** POST /billing/plan/checkout */
export async function planCheckoutController(request: FastifyRequest, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  const body = actor && parsed(reply, choosePlanSchema.safeParse(request.body));
  if (!actor || !body) return;
  return run(request, reply, async () => [200, "Checkout ready", await startPlanCheckout(actor, body)]);
}

/** POST /billing/plan/confirm */
export async function planConfirmController(request: FastifyRequest, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  const body = actor && parsed(reply, confirmPlanPaymentSchema.safeParse(request.body));
  if (!actor || !body) return;
  return run(request, reply, async () => [200, "Plan confirmed", await confirmPlanPayment(actor, body)]);
}

/** POST /billing/plan/cancel */
export async function planCancelController(request: FastifyRequest, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  if (!actor) return;
  return run(request, reply, async () => [200, "Plan cancelled", await cancelPlan(actor)]);
}


