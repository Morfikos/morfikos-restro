import { z } from "zod";

import { normalizePhone } from "./guests.js";

/**
 * What a staff role can do. Ticked per role on the Staff → Roles & limits
 * tab and checked by the API.
 */
export const STAFF_PERMISSIONS = [
  "staff.orders.take",
  "staff.orders.void_after_kot",
  "staff.tables.move_merge",
  "staff.money.discount",
  "staff.money.refund",
  "staff.cash.drawer_open",
  "staff.shift.close",
  "staff.menu.edit",
  "staff.menu.sold_out",
  "staff.reports.view",
  "staff.data.export",
] as const;

/** Permissions that ask the owner to confirm before turning them on. */
export const RISKY_STAFF_PERMISSIONS: readonly StaffPermission[] = [
  "staff.orders.void_after_kot",
  "staff.money.refund",
  "staff.cash.drawer_open",
  "staff.menu.edit",
];

/** App areas a person can use. Defaults come from their role; each person can differ. */
export const STAFF_FEATURES = [
  "pos_billing",
  "live_orders",
  "void_fired",
  "kds",
  "kitchen_tasks",
  "guest_calls",
  "tables_qr",
  "menu_edit",
  "stock",
  "reports",
  "staff_manage",
  "payroll",
] as const;

/** Features only a manager-level person should normally have. */
export const MANAGER_RIGHT_FEATURES: readonly StaffFeature[] = ["void_fired", "staff_manage", "payroll"];

/** The four built-in job roles. */
export const STAFF_ROLE_KEYS = ["manager", "cashier", "waiter", "kitchen"] as const;

/** Shift presets on the Add staff form. */
export const SHIFT_PRESETS = ["morning", "evening", "night", "full_day", "custom"] as const;

export const SALARY_TYPES = ["monthly", "daily", "hourly"] as const;
export const OVERTIME_RULES = ["none", "1x", "1.5x", "2x"] as const;
export const PAY_METHODS = ["bank", "cash", "upi"] as const;

/** Activity log kinds. */
export const STAFF_ACTIVITY_KINDS = ["staff", "role", "permission", "limit", "security", "cash"] as const;

export type StaffPermission = (typeof STAFF_PERMISSIONS)[number];
export type StaffFeature = (typeof STAFF_FEATURES)[number];
export type StaffRoleKey = (typeof STAFF_ROLE_KEYS)[number];

const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:mm");
const pinSchema = z.string().regex(/^\d{4,6}$/, "PIN must be 4 to 6 digits");
const phoneSchema = z
  .string()
  .trim()
  .min(1, "Phone number is required")
  .transform(normalizePhone)
  .pipe(z.string().regex(/^\+\d{8,15}$/, "Enter a valid phone number"));
const rupeesLimitSchema = z.number().int().min(0).max(10_000_000).nullable();
const countLimitSchema = z.number().int().min(0).max(1000).nullable();

/** Schedule and salary fields shared by add and edit. */
const staffDetailsShape = {
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(100),
  phone: phoneSchema,
  roleId: z.uuid(),
  branchIds: z.array(z.uuid()).min(1, "Pick at least one outlet").max(50),
  /** Tables this person looks after (waiters). */
  tableIds: z.array(z.uuid()).max(500).default([]),
  /** null = use the role's defaults. */
  features: z.array(z.enum(STAFF_FEATURES)).max(STAFF_FEATURES.length).nullable().default(null),
  shiftPreset: z.enum(SHIFT_PRESETS).default("custom"),
  shiftStart: timeSchema.nullable().default(null),
  shiftEnd: timeSchema.nullable().default(null),
  expectedHours: z.number().min(0).max(24).nullable().default(null),
  workDays: z.array(z.number().int().min(1).max(7)).max(7).default([]),
  salaryType: z.enum(SALARY_TYPES).nullable().default(null),
  /** Rupees. */
  salary: z.number().min(0).max(10_000_000).nullable().default(null),
  overtimeRule: z.enum(OVERTIME_RULES).nullable().default(null),
  payMethod: z.enum(PAY_METHODS).nullable().default(null),
};

export const createStaffSchema = z
  .object({
    ...staffDetailsShape,
    /** "invite" sends a link to set the PIN; "pin" sets it now. */
    pinMode: z.enum(["invite", "pin"]).default("invite"),
    pin: pinSchema.optional(),
  })
  .refine((data) => data.pinMode !== "pin" || data.pin !== undefined, { message: "Enter a 4–6 digit PIN", path: ["pin"] });

export const updateStaffSchema = z
  .object({
    ...staffDetailsShape,
    /** Set a new PIN now (optional). */
    pin: pinSchema.optional(),
  })
  .partial()
  .refine((data) => Object.keys(data).length > 0, { message: "Nothing to change" });

export const staffUserParamsSchema = z.object({ userId: z.uuid() });
export const staffRoleParamsSchema = z.object({ roleId: z.uuid() });

export const staffBoardQuerySchema = z.object({
  /** Outlet filter; all the viewer's outlets when missing. */
  branchId: z.uuid().optional(),
});

export const changeStaffRoleSchema = z.object({ roleId: z.uuid() });

export const deactivateStaffSchema = z.object({ reason: z.string().trim().max(300).optional() });

export const createStaffRoleSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(40),
  /** The role whose permissions, limits and defaults it starts with. */
  copyFromRoleId: z.uuid(),
});

export const updateStaffRolePermissionSchema = z.object({
  permission: z.enum(STAFF_PERMISSIONS),
  allowed: z.boolean(),
});

export const updateStaffRoleLimitsSchema = z
  .object({
    /** Rupees per bill; null = no limit. */
    discountLimit: rupeesLimitSchema.optional(),
    refundLimit: rupeesLimitSchema.optional(),
    voidsPerShift: countLimitSchema.optional(),
    drawerOpensPerShift: countLimitSchema.optional(),
  })
  .refine((data) => Object.keys(data).length > 0, { message: "Nothing to change" });

export const renameStaffRoleSchema = z.object({ name: z.string().trim().min(2).max(40) });

export const staffActivityQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(100),
  kind: z.enum(STAFF_ACTIVITY_KINDS).optional(),
});

export const staffHoursQuerySchema = z.object({
  branchId: z.uuid().optional(),
  /** Monday of the week (YYYY-MM-DD); this week when missing. */
  weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export const staffInviteParamsSchema = z.object({ token: z.string().min(20).max(200) });

export const acceptStaffInviteSchema = z
  .object({ pin: pinSchema, confirmPin: pinSchema })
  .refine((data) => data.pin === data.confirmPin, { message: "PINs don't match", path: ["confirmPin"] });

export const pinLoginSchema = z.object({
  phone: phoneSchema,
  pin: pinSchema,
  rememberMe: z.boolean().default(true),
});

export const clockInSchema = z.object({ branchId: z.uuid() });

export const openDrawerSchema = z.object({
  reason: z.string().trim().max(200).optional(),
  /** A manager's PIN when over the limit or not allowed. */
  managerPin: pinSchema.optional(),
});

export type CreateStaffInput = z.infer<typeof createStaffSchema>;
export type UpdateStaffInput = z.infer<typeof updateStaffSchema>;
export type CreateStaffRoleInput = z.infer<typeof createStaffRoleSchema>;
export type UpdateStaffRoleLimitsInput = z.infer<typeof updateStaffRoleLimitsSchema>;
export type StaffHoursQuery = z.infer<typeof staffHoursQuerySchema>;
export type PinLoginInput = z.infer<typeof pinLoginSchema>;
export type OpenDrawerInput = z.infer<typeof openDrawerSchema>;
