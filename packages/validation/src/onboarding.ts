import { z } from "zod";
import { normalizePhone } from "./guests.js";

/** "How many outlets?" answers at sign-up. */
export const OUTLET_HINTS = ["1", "2-3", "4+"] as const;
/** "What kind of place?" in the setup wizard. */
export const PLACE_KINDS = ["Café", "Quick service", "Casual dining", "Fine dining", "Bar & pub", "Cloud kitchen"] as const;
/** Ways to add the menu in the setup wizard. */
export const MENU_METHODS = ["upload", "link", "template", "later"] as const;
/** Seating areas offered in the setup wizard. */
export const SETUP_AREAS = ["Indoor", "Outdoor", "Terrace", "First floor"] as const;
/** Roles offered when inviting the team in the setup wizard. */
export const SETUP_TEAM_ROLES = ["manager", "cashier", "waiter", "kitchen"] as const;
/** "GST on food" choices. */
export const FOOD_GST_OPTIONS = ["5", "18", "none"] as const;
/** Morfikos plans. */
export const PLAN_KEYS = ["starter", "growth", "pro"] as const;
export const PLAN_CYCLES = ["monthly", "yearly"] as const;
export const PLAN_PAY_METHODS = ["upi", "card"] as const;

/** Indian mobile number: 10 digits starting 6-9, stored as +91XXXXXXXXXX. */
const mobileSchema = z
  .string()
  .trim()
  .min(1, "Enter your mobile number")
  .transform(normalizePhone)
  .pipe(z.string().regex(/^\+91[6-9]\d{9}$/, "Enter a 10-digit mobile number"));

const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:mm");
const tokenSchema = z.string().trim().min(20).max(200);

export const sendLoginCodeSchema = z.object({
  phone: mobileSchema,
  /** signup: "Start free trial" tab; signin: "Sign in" tab. */
  intent: z.enum(["signup", "signin"]).default("signup"),
  channel: z.enum(["whatsapp", "sms"]).default("whatsapp"),
});

export const verifyLoginCodeSchema = z.object({
  phone: mobileSchema,
  code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code"),
  rememberMe: z.boolean().default(true),
});

export const googleSignInSchema = z.object({
  /** OAuth access token from Google Identity Services (scopes: openid email profile). */
  accessToken: z.string().trim().min(20).max(5000),
});

export const completeSignupSchema = z.object({
  signupToken: tokenSchema,
  name: z.string().trim().min(2, "Enter your name").max(100),
  cafeName: z.string().trim().min(2, "Enter your café or restaurant name").max(120),
  outlets: z.enum(OUTLET_HINTS).default("1"),
  /** Required for Google sign-ups, which have no verified number yet. */
  phone: mobileSchema.optional(),
});

export const setupCafeSchema = z.object({
  name: z.string().trim().min(2, "Enter the café name").max(120),
  area: z.string().trim().max(120).default(""),
  address: z.string().trim().max(300).default(""),
  city: z.string().trim().max(80).optional(),
  state: z.string().trim().max(80).optional(),
  opensAt: timeSchema,
  closesAt: timeSchema,
  kind: z.enum(PLACE_KINDS),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .refine((value) => value === "" || /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(value), "Enter a valid 15-character GSTIN")
    .default(""),
});

export const setupMenuSchema = z
  .object({
    method: z.enum(MENU_METHODS),
    link: z.string().trim().max(500).optional(),
  })
  .refine((data) => data.method !== "link" || /^https?:\/\/(www\.)?(zomato\.com|swiggy\.com)\//i.test(data.link ?? ""), {
    message: "Paste a zomato.com or swiggy.com page link",
    path: ["link"],
  });

export const setupTablesSchema = z.object({
  count: z.number().int().min(1, "Add at least 1 table").max(60, "Up to 60 tables here; add more later in Live floor"),
  areas: z.array(z.enum(SETUP_AREAS)).min(1, "Pick at least one area").max(4),
  takeaway: z.boolean().default(true),
});

export const setupTeamSchema = z.object({
  people: z
    .array(
      z.object({
        name: z.string().trim().min(2, "Enter each person's name").max(100),
        phone: mobileSchema,
        role: z.enum(SETUP_TEAM_ROLES),
      }),
    )
    .max(20),
});

export const setupPaymentsSchema = z.object({
  upiId: z
    .string()
    .trim()
    .toLowerCase()
    .refine((value) => value === "" || /^[a-z0-9.\-_]{2,256}@[a-z][a-z0-9.\-]{1,63}$/.test(value), "Enter a UPI ID like cafe@okhdfcbank")
    .default(""),
  cash: z.boolean(),
  upi: z.boolean(),
  card: z.boolean(),
  foodGst: z.enum(FOOD_GST_OPTIONS),
});

export const setupSkipSchema = z.object({ step: z.number().int().min(1).max(5) });
export const setupGoToSchema = z.object({ step: z.number().int().min(1).max(6) });

export const addressSearchSchema = z.object({ q: z.string().trim().min(3).max(200) });

export const choosePlanSchema = z.object({
  plan: z.enum(PLAN_KEYS),
  cycle: z.enum(PLAN_CYCLES),
  payMethod: z.enum(PLAN_PAY_METHODS),
});

export const confirmPlanPaymentSchema = z.object({
  razorpay_payment_id: z.string().trim().min(5).max(100),
  razorpay_subscription_id: z.string().trim().min(5).max(100),
  razorpay_signature: z.string().trim().min(10).max(200),
});

export type SendLoginCodeInput = z.infer<typeof sendLoginCodeSchema>;
export type VerifyLoginCodeInput = z.infer<typeof verifyLoginCodeSchema>;
export type CompleteSignupInput = z.infer<typeof completeSignupSchema>;
export type SetupCafeInput = z.infer<typeof setupCafeSchema>;
export type SetupMenuInput = z.infer<typeof setupMenuSchema>;
export type SetupTablesInput = z.infer<typeof setupTablesSchema>;
export type SetupTeamInput = z.infer<typeof setupTeamSchema>;
export type SetupPaymentsInput = z.infer<typeof setupPaymentsSchema>;
export type ChoosePlanInput = z.infer<typeof choosePlanSchema>;
export type ConfirmPlanPaymentInput = z.infer<typeof confirmPlanPaymentSchema>;
export type PlanKey = (typeof PLAN_KEYS)[number];
export type PlanCycle = (typeof PLAN_CYCLES)[number];
