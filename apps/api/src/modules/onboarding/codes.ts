import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import type { FastifyBaseLogger } from "fastify";
import { prisma } from "@morfikos/database";
import { hashPassword } from "@morfikos/auth";
import type { CompleteSignupInput, SendLoginCodeInput, VerifyLoginCodeInput } from "@morfikos/validation";
import { authService } from "../auth/service.js";
import { ensureStaffRoles } from "../staff/access.js";
import { trialEndFor } from "./dates.js";
import { OnboardingError } from "./errors.js";

/** A code works for 10 minutes. */
const CODE_TTL_MS = 10 * 60 * 1000;
/** Wait before another code can be sent to the same number. */
export const RESEND_SECONDS = 30;
/** Codes per number per hour. */
const MAX_CODES_PER_HOUR = 5;
/** Wrong tries before a code stops working. */
const MAX_ATTEMPTS = 5;
/** Time to fill in "About you" after verifying. */
const SIGNUP_TOKEN_TTL_MS = 30 * 60 * 1000;

const WHATSAPP_API = "https://graph.facebook.com/v21.0";
const GOOGLE_TOKEN_INFO = "https://oauth2.googleapis.com/tokeninfo";
const GOOGLE_USER_INFO = "https://www.googleapis.com/oauth2/v3/userinfo";

/** Login roles that use the owner dashboard. */
const DASHBOARD_ROLES = new Set(["owner", "manager", "admin"]);

/** Where sign-in codes go. */
export type CodeChannel = "whatsapp" | "sms" | "dev";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const hashCode = (phone: string, code: string) => sha256(`${phone}:${code}`);

/** True when WhatsApp Cloud API keys are set, so codes really go out on WhatsApp. */
export function isWhatsAppConfigured(): boolean {
  return Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID);
}

/** True when sign-in codes are only printed (no WhatsApp/SMS sender set up). */
export function isDevCodeMode(): boolean {
  return !isWhatsAppConfigured() && process.env.NODE_ENV !== "production";
}

/** Google sign-in client ID, when set up. */
export function googleClientId(): string | null {
  return process.env.GOOGLE_CLIENT_ID?.trim() || null;
}

/**
 * Sends a sign-in code on WhatsApp with an approved "authentication"
 * template (Meta WhatsApp Cloud API).
 *
 * @param phone - E.164 number.
 * @param code - The 6-digit code.
 */
async function sendWhatsAppCode(phone: string, code: string): Promise<void> {
  const response = await fetch(`${WHATSAPP_API}/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: phone.replace(/^\+/, ""),
      type: "template",
      template: {
        name: process.env.WHATSAPP_CODE_TEMPLATE ?? "login_code",
        language: { code: process.env.WHATSAPP_TEMPLATE_LANGUAGE ?? "en" },
        components: [
          { type: "body", parameters: [{ type: "text", text: code }] },
          { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: code }] },
        ],
      },
    }),
    signal: AbortSignal.timeout(15_000),
  });

  if (!response.ok) {
    throw new Error(`WhatsApp send failed (${response.status}): ${(await response.text()).slice(0, 300)}`);
  }
}

/**
 * Delivers a code: WhatsApp when set up; otherwise (development only) the
 * code is written to the API log and returned to the screen.
 *
 * @returns The channel actually used.
 */
async function deliverCode(phone: string, code: string, channel: "whatsapp" | "sms", log: FastifyBaseLogger): Promise<CodeChannel> {
  if (channel === "whatsapp" && isWhatsAppConfigured()) {
    try {
      await sendWhatsAppCode(phone, code);
      return "whatsapp";
    } catch (error: unknown) {
      log.error({ err: error }, "WhatsApp sign-in code failed");
      if (process.env.NODE_ENV === "production") {
        throw new OnboardingError("SEND_FAILED", "We couldn't send the code on WhatsApp. Try SMS or again in a minute.", 502);
      }
    }
  }

  if (process.env.NODE_ENV === "production") {
    throw new OnboardingError("SEND_UNAVAILABLE", "Sign-in codes by SMS aren't set up yet. Use WhatsApp or Google.", 503);
  }

  log.warn(`[dev] Morfikos sign-in code for ${phone}: ${code}`);
  return "dev";
}

/**
 * Sends a 6-digit sign-in code to a mobile number.
 *
 * @param input - Number, tab (sign up / sign in) and channel.
 * @param log - Logger (dev codes are printed here).
 * @returns Where it went, when it can be resent and, in development, the code.
 * @throws OnboardingError For unknown numbers on "Sign in" and when sending too often.
 */
export async function sendLoginCode(input: SendLoginCodeInput, log: FastifyBaseLogger) {
  const user = await prisma.user.findUnique({ where: { phone: input.phone }, select: { id: true, status: true } });

  if (input.intent === "signin" && !user) {
    throw new OnboardingError("NO_ACCOUNT", "No account uses this number. Start a free trial instead, or sign in with Google.", 404);
  }

  const recent = await prisma.loginCode.findMany({
    where: { phone: input.phone, codeHash: { not: null }, createdAt: { gte: new Date(Date.now() - 60 * 60 * 1000) } },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  const waitSeconds = recent[0] ? Math.ceil(RESEND_SECONDS - (Date.now() - recent[0].createdAt.getTime()) / 1000) : 0;

  if (waitSeconds > 0) {
    throw new OnboardingError("TOO_SOON", `Wait ${waitSeconds} seconds before asking for another code.`, 429);
  }
  if (recent.length >= MAX_CODES_PER_HOUR) {
    throw new OnboardingError("TOO_MANY_CODES", "Too many codes for this number. Try again in an hour.", 429);
  }

  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const channel = await deliverCode(input.phone, code, input.channel, log);

  await prisma.loginCode.create({
    data: { phone: input.phone, codeHash: hashCode(input.phone, code), channel, expiresAt: new Date(Date.now() + CODE_TTL_MS) },
  });

  return {
    phone: input.phone,
    channel,
    resendInSeconds: RESEND_SECONDS,
    existingAccount: Boolean(user),
    devCode: channel === "dev" ? code : undefined,
  };
}

/**
 * Signs an existing dashboard user in.
 *
 * @throws OnboardingError For inactive accounts and staff-only accounts.
 */
async function signInUser(userId: string, rememberMe: boolean) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, name: true, role: true, status: true } });

  if (user.status !== "active") {
    throw new OnboardingError("ACCOUNT_INACTIVE", "This account is switched off. Contact Morfikos support.", 403);
  }
  if (!DASHBOARD_ROLES.has(user.role)) {
    throw new OnboardingError("STAFF_ACCOUNT", "This is a staff account. Staff sign in with their 4-digit PIN on the POS, kitchen screen or waiter app.", 403);
  }

  return authService.issueSession(user, rememberMe);
}

/** Starts the "About you" step: a one-time token that finishes sign-up. */
async function issueSignupToken(loginCodeId: string): Promise<string> {
  const token = randomBytes(32).toString("hex");
  await prisma.loginCode.update({
    where: { id: loginCodeId },
    data: { verifiedAt: new Date(), signupTokenHash: sha256(token), expiresAt: new Date(Date.now() + SIGNUP_TOKEN_TTL_MS) },
  });
  return token;
}

/**
 * Checks a sign-in code. A known number is signed straight in; a new number
 * gets a token for the "About you" step.
 *
 * @param input - Number, code and remember-me.
 * @returns `signed_in` with a session, or `new_account` with a sign-up token.
 * @throws OnboardingError For wrong, expired or over-tried codes.
 */
export async function verifyLoginCode(input: VerifyLoginCodeInput) {
  const record = await prisma.loginCode.findFirst({
    where: { phone: input.phone, codeHash: { not: null }, verifiedAt: null, usedAt: null },
    orderBy: { createdAt: "desc" },
  });

  if (!record || record.expiresAt < new Date()) {
    throw new OnboardingError("CODE_EXPIRED", "This code has expired. Ask for a new one.", 400);
  }
  if (record.attempts >= MAX_ATTEMPTS) {
    throw new OnboardingError("TOO_MANY_TRIES", "Too many wrong tries. Ask for a new code.", 429);
  }
  if (record.codeHash !== hashCode(input.phone, input.code)) {
    const attempts = record.attempts + 1;
    await prisma.loginCode.update({ where: { id: record.id }, data: { attempts } });
    const left = MAX_ATTEMPTS - attempts;
    throw new OnboardingError("CODE_WRONG", left > 0 ? `That code isn't right. ${left} ${left === 1 ? "try" : "tries"} left.` : "Too many wrong tries. Ask for a new code.", 400);
  }

  const user = await prisma.user.findUnique({ where: { phone: input.phone }, select: { id: true } });

  if (user) {
    await prisma.loginCode.update({ where: { id: record.id }, data: { verifiedAt: new Date(), usedAt: new Date() } });
    return { status: "signed_in" as const, session: await signInUser(user.id, input.rememberMe) };
  }

  return { status: "new_account" as const, signupToken: await issueSignupToken(record.id), phone: input.phone };
}

/** Fields of a verified Google access token (and profile) we use. */
interface GoogleToken {
  aud?: string;
  azp?: string;
  sub: string;
  email?: string;
  email_verified?: string | boolean;
  name?: string;
}

/**
 * Checks a Google OAuth access token with Google: it must have been issued
 * to our client ID. Then reads the account's name.
 *
 * @throws OnboardingError When Google sign-in isn't set up or the token is invalid.
 */
async function verifyGoogleToken(accessToken: string): Promise<GoogleToken> {
  const clientId = googleClientId();
  if (!clientId) {
    throw new OnboardingError("GOOGLE_UNAVAILABLE", "Google sign-in isn't set up yet. Use your mobile number.", 503);
  }

  const response = await fetch(`${GOOGLE_TOKEN_INFO}?access_token=${encodeURIComponent(accessToken)}`, { signal: AbortSignal.timeout(10_000) });
  const token = (await response.json().catch(() => null)) as GoogleToken | null;

  if (!response.ok || !token || (token.aud !== clientId && token.azp !== clientId) || !token.sub) {
    throw new OnboardingError("GOOGLE_INVALID", "Google sign-in didn't go through. Try again.", 401);
  }
  if (!token.email || String(token.email_verified) !== "true") {
    throw new OnboardingError("GOOGLE_EMAIL", "Your Google account's email isn't verified.", 401);
  }

  const profile = await fetch(GOOGLE_USER_INFO, { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(10_000) })
    .then((reply): Promise<{ name?: string }> => (reply.ok ? (reply.json() as Promise<{ name?: string }>) : Promise.resolve({})))
    .catch(() => ({}) as { name?: string });

  return { ...token, name: profile.name };
}

/**
 * Signs in with Google. A known account is signed straight in; a new one
 * goes on to "About you", which also asks for a mobile number.
 *
 * @param accessToken - The Google OAuth access token.
 * @returns `signed_in` with a session, or `new_account` with a sign-up token.
 */
export async function googleSignIn(accessToken: string) {
  const token = await verifyGoogleToken(accessToken);
  const email = token.email!.toLowerCase();
  const user = await prisma.user.findFirst({ where: { OR: [{ googleId: token.sub }, { email }] }, select: { id: true, googleId: true } });

  if (user) {
    if (!user.googleId) await prisma.user.update({ where: { id: user.id }, data: { googleId: token.sub } });
    return { status: "signed_in" as const, session: await signInUser(user.id, true) };
  }

  const record = await prisma.loginCode.create({
    data: { email, googleId: token.sub, googleName: token.name ?? null, channel: "google", expiresAt: new Date(Date.now() + SIGNUP_TOKEN_TTL_MS) },
  });

  return { status: "new_account" as const, signupToken: await issueSignupToken(record.id), name: token.name ?? "", email };
}

/** Branch code from the café name, e.g. "Demo Café" → "DEMO". */
function branchCode(name: string): string {
  return (name.trim().split(/\s+/)[0] ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10) || "MAIN";
}

/** Indian financial year, e.g. "26-27". */
function financialYear(date = new Date()): string {
  const start = date.getMonth() + 1 >= 4 ? date.getFullYear() : date.getFullYear() - 1;
  return `${String(start).slice(-2)}-${String(start + 1).slice(-2)}`;
}

/**
 * Finishes sign-up ("About you"): creates the owner, the café, its first
 * outlet, the 14-day trial and the setup wizard, then signs the owner in.
 *
 * @param input - Sign-up token, names and outlets (and mobile for Google).
 * @returns The new owner's session.
 * @throws OnboardingError For used or expired tokens and numbers already in use.
 */
export async function completeSignup(input: CompleteSignupInput) {
  const record = await prisma.loginCode.findUnique({ where: { signupTokenHash: sha256(input.signupToken) } });

  if (!record || record.usedAt || !record.verifiedAt || record.expiresAt < new Date()) {
    throw new OnboardingError("SIGNUP_EXPIRED", "This sign-up has expired. Start again with your mobile number.", 410);
  }

  const phone = record.phone ?? input.phone;
  if (!phone) {
    throw new OnboardingError("PHONE_REQUIRED", "Add the mobile number you want bills and alerts on.", 400);
  }
  if (await prisma.user.findUnique({ where: { phone }, select: { id: true } })) {
    throw new OnboardingError("PHONE_TAKEN", "This number already has an account. Use Sign in instead.", 409);
  }

  const ownerRole = await prisma.role.findFirst({ where: { name: "owner", organizationId: null, isSystem: true }, select: { id: true } });
  if (!ownerRole) {
    throw new OnboardingError("NOT_READY", "Morfikos isn't set up on this server yet (system roles missing). Run the database seed.", 500);
  }

  const now = new Date();
  const passwordHash = await hashPassword(randomBytes(24).toString("hex"));
  const fy = financialYear(now);

  const user = await prisma.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: {
        name: input.name,
        // Owners sign in with their mobile or Google; the email is a placeholder for phone sign-ups.
        email: record.email ?? `owner-${randomUUID()}@owner.morfikos.local`,
        phone,
        googleId: record.googleId,
        passwordHash,
        role: "owner",
        status: "active",
      },
      select: { id: true, name: true, role: true },
    });

    const organization = await tx.organization.create({
      data: { name: input.cafeName, state: "", city: "", businessType: "Café", phone, email: record.email, status: "active" },
    });

    const branch = await tx.branch.create({
      data: {
        organizationId: organization.id,
        name: input.cafeName,
        code: branchCode(input.cafeName),
        address: "",
        city: "",
        state: "",
        phone,
        gstin: "",
        tables: 0,
        timezone: "Asia/Kolkata",
        businessDays: ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"],
        status: "active",
        invoiceFy: fy,
        invoiceLastNumber: 0,
        settings: { autoAcceptOrders: false, defaultOrderType: "dine-in", discountApprovalAbove: 10, walletCommission: 2.0, businessHours: { open: "08:00", close: "23:00" } },
      },
    });

    await tx.invoiceSequence.create({ data: { branchId: branch.id, financialYear: fy, lastNumber: 0 } });
    await tx.membership.create({
      data: { organizationId: organization.id, userId: created.id, phone, branchRoles: { create: { branchId: null, roleId: ownerRole.id } } },
    });
    await tx.subscription.create({
      data: { organizationId: organization.id, status: "trialing", trialStartsAt: now, trialEndsAt: trialEndFor(now), outletsHint: input.outlets },
    });
    await tx.onboarding.create({ data: { organizationId: organization.id, branchId: branch.id, step: 1 } });
    await tx.loginCode.update({ where: { id: record.id }, data: { usedAt: now } });

    return { ...created, organizationId: organization.id };
  });

  await ensureStaffRoles(user.organizationId);

  return authService.issueSession(user, true);
}
