import { z } from "zod";

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-11-28");

/** Sales page channels (filter and table rows). */
export const SALES_CHANNELS = ["Dine-in", "Pickup & QR", "Swiggy", "Zomato", "Own delivery"] as const;

/** Sales page query (board, Excel, PDF). */
export const salesQuerySchema = z
  .object({
    /** An outlet ID, or "all" for every outlet you can open. */
    branch: z.union([z.uuid(), z.literal("all")]),
    range: z.enum(["today", "week", "30d", "custom"]).default("week"),
    from: dateSchema.optional(),
    to: dateSchema.optional(),
    /** previous | last_year | an outlet ID to compare with. */
    compare: z.union([z.enum(["previous", "last_year"]), z.uuid()]).default("previous"),
    channel: z.enum(SALES_CHANNELS).optional(),
    breakdown: z.enum(["day", "category", "staff"]).default("day"),
  })
  .refine((data) => data.range !== "custom" || (data.from && data.to && data.from <= data.to), { message: "Pick a start and end date", path: ["from"] });

/** Commission per delivery app and who gets the reports. */
export const salesSettingsSchema = z.object({
  commission: z.object({
    swiggy: z.number().min(0).max(60),
    zomato: z.number().min(0).max(60),
    own: z.number().min(0).max(60),
  }),
  accountantEmail: z.union([z.email("Enter a valid email"), z.literal("")]).optional().transform((value) => value || null),
});

/** Menu performance query. */
export const menuPerformanceQuerySchema = z.object({
  days: z.coerce.number().int().refine((value) => [7, 30, 90].includes(value), "Pick 7, 30 or 90 days").default(30),
  channel: z.enum(["all", "dine_in", "delivery"]).default("all"),
});

export const repriceSchema = z.object({ price: z.number().positive("Enter a price").max(100_000) });
export const specialSchema = z.object({ special: z.boolean() });
export const menuAvailabilitySchema = z.object({ available: z.boolean() });

export type SalesQuery = z.infer<typeof salesQuerySchema>;
export type SalesSettings = z.infer<typeof salesSettingsSchema>;
export type MenuPerformanceQuery = z.infer<typeof menuPerformanceQuerySchema>;
export type SalesChannel = (typeof SALES_CHANNELS)[number];
