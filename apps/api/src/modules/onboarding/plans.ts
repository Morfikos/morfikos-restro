import { createHmac, timingSafeEqual } from "node:crypto";
import { prisma } from "@morfikos/database";
import type { ChoosePlanInput, ConfirmPlanPaymentInput, PlanCycle, PlanKey } from "@morfikos/validation";
import { GRACE_DAYS, TRIAL_DAYS, endOfIstDay, istDaysBetween, trialEndFor } from "./dates.js";
import { OnboardingError } from "./errors.js";

const RAZORPAY_API = "https://api.razorpay.com/v1";
const GST_RATE = 0.18;

/** Plans and their monthly price per outlet, in rupees. Yearly = 10 months. */
export const PLANS: Record<PlanKey, { name: string; monthly: number }> = {
  starter: { name: "Starter", monthly: 999 },
  growth: { name: "Growth", monthly: 2499 },
  pro: { name: "Pro", monthly: 4999 },
};

/** Who is changing the plan. */
export interface PlanActor {
  userId: string;
  role: string;
  organizationId: string;
}

/** Razorpay keys, when online payment is set up. */
function razorpayKeys(): { keyId: string; secret: string } | null {
  const keyId = process.env.RAZORPAY_KEY_ID?.trim();
  const secret = process.env.RAZORPAY_KEY_SECRET?.trim();
  return keyId && secret ? { keyId, secret } : null;
}

/** True when Razorpay keys are set. */
export function isRazorpayConfigured(): boolean {
  return razorpayKeys() !== null;
}

/**
 * Calls the Razorpay API.
 *
 * @throws OnboardingError When Razorpay refuses the request.
 */
async function razorpay<T>(path: string, body: unknown): Promise<T> {
  const keys = razorpayKeys();
  if (!keys) {
    throw new OnboardingError("PAYMENTS_UNAVAILABLE", "Online payment isn't set up yet. Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET to the API settings.", 503);
  }

  const response = await fetch(`${RAZORPAY_API}${path}`, {
    method: "POST",
    headers: { Authorization: `Basic ${Buffer.from(`${keys.keyId}:${keys.secret}`).toString("base64")}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const data = (await response.json().catch(() => ({}))) as T & { error?: { description?: string } };

  if (!response.ok) {
    throw new OnboardingError("PAYMENT_FAILED", data.error?.description ?? "Razorpay couldn't start the payment. Try again.", 502);
  }
  return data;
}

/** Throws unless the actor is the owner. */
function assertOwner(actor: PlanActor) {
  if (actor.role !== "owner" && actor.role !== "admin") {
    throw new OnboardingError("FORBIDDEN", "Only the owner can change the plan.", 403);
  }
}

/**
 * The organization's trial and plan record, starting a 14-day trial for
 * accounts made before plans existed.
 */
export async function ensureSubscription(organizationId: string) {
  const existing = await prisma.subscription.findUnique({ where: { organizationId } });
  if (existing) return existing;

  const now = new Date();
  return prisma.subscription.upsert({
    where: { organizationId },
    create: { organizationId, status: "trialing", trialStartsAt: now, trialEndsAt: trialEndFor(now) },
    update: {},
  });
}

/**
 * Trial countdown numbers for the sidebar, wizard header and plans page.
 *
 * @param subscription - The trial and plan record.
 * @returns Days left (counting today, 0 once ended), day number and dates.
 */
export function trialStatus(subscription: { status: string; trialStartsAt: Date; trialEndsAt: Date }) {
  const now = new Date();
  const ended = now > subscription.trialEndsAt;
  const daysLeft = ended ? 0 : Math.min(TRIAL_DAYS, istDaysBetween(now, subscription.trialEndsAt) + 1);

  return {
    onTrial: subscription.status === "trialing" || subscription.status === "scheduled",
    trialStartsAt: subscription.trialStartsAt.toISOString(),
    trialEndsAt: subscription.trialEndsAt.toISOString(),
    graceEndsAt: endOfIstDay(subscription.trialEndsAt, GRACE_DAYS - 1).toISOString(),
    totalDays: TRIAL_DAYS,
    daysLeft,
    day: ended ? TRIAL_DAYS : Math.max(1, TRIAL_DAYS + 1 - daysLeft),
    ended,
  };
}

/** Plan price for a period and number of outlets, in paise. */
function priceFor(plan: PlanKey, cycle: PlanCycle, outlets: number) {
  const perOutlet = PLANS[plan].monthly * (cycle === "yearly" ? 10 : 1);
  const amountPaise = perOutlet * outlets * 100;
  return { amountPaise, gstPaise: Math.round(amountPaise * GST_RATE) };
}

/**
 * Suggests the plan that "fits how you used your trial": Pro for several
 * outlets or a big team, Growth when QR ordering, guests or a bigger team
 * were used, otherwise Starter.
 */
async function recommendedPlan(organizationId: string, outlets: number): Promise<PlanKey> {
  const [staff, qrOrders, guests] = await Promise.all([
    prisma.membership.count({ where: { organizationId, status: "active" } }),
    prisma.qrOrder.count({ where: { organizationId } }).catch(() => 0),
    prisma.guest.count({ where: { organizationId } }).catch(() => 0),
  ]);

  if (outlets > 1 || staff > 10) return "pro";
  if (qrOrders > 0 || guests > 0 || staff > 3) return "growth";
  return "starter";
}

/** Active outlets (at least 1), which plans are priced by. */
async function outletCount(organizationId: string): Promise<number> {
  return Math.max(1, await prisma.branch.count({ where: { organizationId, status: "active" } }));
}

/**
 * Everything the "Plan & billing" page shows.
 *
 * @param organizationId - The organization.
 * @returns Trial countdown, the chosen plan and the plan prices.
 */
export async function getPlanPage(organizationId: string) {
  const subscription = await ensureSubscription(organizationId);
  const outlets = await outletCount(organizationId);

  return {
    status: subscription.status,
    trial: trialStatus(subscription),
    outlets,
    recommended: await recommendedPlan(organizationId, outlets),
    current: subscription.plan
      ? {
          plan: subscription.plan,
          name: PLANS[subscription.plan as PlanKey]?.name ?? subscription.plan,
          cycle: subscription.cycle,
          payMethod: subscription.payMethod,
          amountPaise: subscription.amountPaise,
          gstPaise: subscription.gstPaise,
          startsAt: subscription.planStartsAt?.toISOString() ?? null,
          renewsAt: subscription.currentPeriodEnd?.toISOString() ?? null,
          confirmed: Boolean(subscription.confirmedAt),
        }
      : null,
    plans: (Object.keys(PLANS) as PlanKey[]).map((key) => ({
      key,
      name: PLANS[key].name,
      monthly: PLANS[key].monthly,
      yearly: PLANS[key].monthly * 10,
    })),
    onlinePayment: isRazorpayConfigured(),
  };
}

/** Cached Razorpay plan IDs, by plan, cycle and amount. */
const razorpayPlanIds = new Map<string, string>();

/**
 * Starts paying for a plan: creates a Razorpay subscription that starts
 * after the trial (UPI autopay mandate or card), for Razorpay Checkout.
 *
 * @param actor - The owner.
 * @param input - Plan, monthly/yearly and UPI/card.
 * @returns What Razorpay Checkout needs.
 * @throws OnboardingError When not the owner, or Razorpay isn't set up or fails.
 */
export async function startPlanCheckout(actor: PlanActor, input: ChoosePlanInput) {
  assertOwner(actor);
  const subscription = await ensureSubscription(actor.organizationId);
  const keys = razorpayKeys();
  if (!keys) {
    throw new OnboardingError("PAYMENTS_UNAVAILABLE", "Online payment isn't set up yet. Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET to the API settings.", 503);
  }

  const outlets = await outletCount(actor.organizationId);
  const { amountPaise, gstPaise } = priceFor(input.plan, input.cycle, outlets);
  const total = amountPaise + gstPaise;
  const name = `${PLANS[input.plan].name} (${input.cycle}${outlets > 1 ? `, ${outlets} outlets` : ""})`;

  const cacheKey = `${input.plan}:${input.cycle}:${total}`;
  let planId = razorpayPlanIds.get(cacheKey);
  if (!planId) {
    const plan = await razorpay<{ id: string }>("/plans", {
      period: input.cycle,
      interval: 1,
      item: { name: `Morfikos ${name}`, amount: total, currency: "INR", description: "Includes 18% GST" },
    });
    planId = plan.id;
    razorpayPlanIds.set(cacheKey, planId);
  }

  const trialRunning = new Date() < subscription.trialEndsAt;
  const created = await razorpay<{ id: string }>("/subscriptions", {
    plan_id: planId,
    total_count: input.cycle === "monthly" ? 120 : 10,
    quantity: 1,
    customer_notify: 1,
    ...(trialRunning && { start_at: Math.floor(subscription.trialEndsAt.getTime() / 1000) + 60 }),
    notes: { organizationId: actor.organizationId, plan: input.plan, cycle: input.cycle },
  });

  await prisma.subscription.update({
    where: { organizationId: actor.organizationId },
    data: {
      plan: input.plan,
      cycle: input.cycle,
      payMethod: input.payMethod,
      amountPaise,
      gstPaise,
      outlets,
      razorpayPlanId: planId,
      razorpaySubscriptionId: created.id,
      confirmedAt: null,
    },
  });

  const [owner, organization] = await Promise.all([
    prisma.user.findUnique({ where: { id: actor.userId }, select: { name: true, phone: true, email: true } }),
    prisma.organization.findUnique({ where: { id: actor.organizationId }, select: { name: true } }),
  ]);

  return {
    keyId: keys.keyId,
    subscriptionId: created.id,
    name: "Morfikos",
    description: `${name} for ${organization?.name ?? "your café"}`,
    method: input.payMethod,
    prefill: {
      name: owner?.name ?? "",
      contact: owner?.phone ?? "",
      email: owner?.email && !owner.email.endsWith(".morfikos.local") ? owner.email : "",
    },
  };
}

/**
 * Confirms a plan after Razorpay Checkout: checks Razorpay's signature,
 * then schedules the plan to start after the trial (or now, if it ended).
 *
 * @param actor - The owner.
 * @param input - Razorpay's payment ID, subscription ID and signature.
 * @returns The updated plan page.
 * @throws OnboardingError For a wrong signature or another subscription.
 */
export async function confirmPlanPayment(actor: PlanActor, input: ConfirmPlanPaymentInput) {
  assertOwner(actor);
  const keys = razorpayKeys();
  const subscription = await ensureSubscription(actor.organizationId);

  if (!keys || subscription.razorpaySubscriptionId !== input.razorpay_subscription_id) {
    throw new OnboardingError("PAYMENT_MISMATCH", "This payment isn't for your current plan choice. Choose the plan again.", 400);
  }

  const expected = createHmac("sha256", keys.secret).update(`${input.razorpay_payment_id}|${input.razorpay_subscription_id}`).digest("hex");
  const valid = expected.length === input.razorpay_signature.length && timingSafeEqual(Buffer.from(expected), Buffer.from(input.razorpay_signature));
  if (!valid) {
    throw new OnboardingError("PAYMENT_UNVERIFIED", "We couldn't verify the payment with Razorpay. Nothing was activated.", 400);
  }

  const now = new Date();
  const ended = now > subscription.trialEndsAt;
  const startsAt = ended ? now : new Date(subscription.trialEndsAt.getTime() + 1);
  const periodEnd = new Date(startsAt);
  if (subscription.cycle === "yearly") periodEnd.setFullYear(periodEnd.getFullYear() + 1);
  else periodEnd.setMonth(periodEnd.getMonth() + 1);

  await prisma.subscription.update({
    where: { organizationId: actor.organizationId },
    data: {
      status: ended ? "active" : "scheduled",
      planStartsAt: startsAt,
      currentPeriodEnd: periodEnd,
      razorpayPaymentId: input.razorpay_payment_id,
      confirmedAt: now,
      cancelledAt: null,
    },
  });

  return getPlanPage(actor.organizationId);
}

/**
 * Cancels the chosen plan (and its Razorpay autopay). During the trial the
 * account simply goes back to the free trial.
 *
 * @param actor - The owner.
 * @returns The updated plan page.
 */
export async function cancelPlan(actor: PlanActor) {
  assertOwner(actor);
  const subscription = await ensureSubscription(actor.organizationId);

  if (subscription.razorpaySubscriptionId && subscription.confirmedAt && isRazorpayConfigured()) {
    await razorpay(`/subscriptions/${subscription.razorpaySubscriptionId}/cancel`, { cancel_at_cycle_end: 0 });
  }

  const trialRunning = new Date() <= subscription.trialEndsAt;
  await prisma.subscription.update({
    where: { organizationId: actor.organizationId },
    data: {
      status: trialRunning ? "trialing" : "cancelled",
      plan: null,
      cycle: null,
      payMethod: null,
      amountPaise: null,
      gstPaise: null,
      planStartsAt: null,
      currentPeriodEnd: null,
      razorpaySubscriptionId: null,
      razorpayPlanId: null,
      confirmedAt: null,
      cancelledAt: new Date(),
    },
  });

  return getPlanPage(actor.organizationId);
}
