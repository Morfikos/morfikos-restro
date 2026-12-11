import { z } from "zod";

/** Order states shown in Order history. */
export const HISTORY_STATUSES = ["in_progress", "billed", "completed", "cancelled", "refunded"] as const;

/** How an order came in, as shown in Order history. */
export const HISTORY_CHANNELS = ["pos_dine_in", "pos_parcel", "pos_delivery", "qr_table", "waiter_app"] as const;

/** How an order was paid. */
export const HISTORY_PAYMENTS = ["cash", "upi", "card", "split", "unpaid"] as const;

/** Columns the list can be sorted by. */
export const HISTORY_SORTS = ["number", "time", "customer", "channel", "amount", "status"] as const;

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be in YYYY-MM-DD format");

/** The filters of the Order history list (also stored in saved views). */
export const orderHistoryFiltersSchema = z
  .object({
    from: dateSchema.optional(),
    to: dateSchema.optional(),
    status: z.enum(HISTORY_STATUSES).optional(),
    channel: z.enum(HISTORY_CHANNELS).optional(),
    payment: z.enum(HISTORY_PAYMENTS).optional(),
    staffId: z.uuid().optional(),
    tableId: z.uuid().optional(),
    minAmount: z.coerce.number().min(0).max(10_000_000).optional(),
    maxAmount: z.coerce.number().min(0).max(10_000_000).optional(),
    /** Only orders with a note, allergy note or a void reason. */
    hasNote: z
      .enum(["true", "false"])
      .transform((value) => value === "true")
      .optional(),
    /** Order #, invoice #, customer name, phone or an item's name. */
    search: z.string().trim().min(1).max(60).optional(),
  })
  .refine((data) => !data.from || !data.to || data.from <= data.to, { message: "from must be on or before to", path: ["from"] });

export const listOrderHistoryQuerySchema = orderHistoryFiltersSchema.and(
  z.object({
    sort: z.enum(HISTORY_SORTS).default("time"),
    dir: z.enum(["asc", "desc"]).default("desc"),
    limit: z.coerce.number().int().min(1).max(100).default(10),
    offset: z.coerce.number().int().min(0).default(0),
  }),
);

export const exportOrderHistoryQuerySchema = orderHistoryFiltersSchema.and(
  z.object({
    format: z.enum(["csv", "excel"]).default("csv"),
    /** Export only these orders (the selected rows). */
    ids: z
      .string()
      .optional()
      .transform((value) => (value ? value.split(",").filter(Boolean) : undefined))
      .pipe(z.array(z.uuid()).max(500).optional()),
  }),
);

export const orderHistoryParamsSchema = z.object({ branchId: z.uuid() });
export const orderHistoryOrderParamsSchema = z.object({ branchId: z.uuid(), orderId: z.uuid() });
export const orderHistoryViewParamsSchema = z.object({ branchId: z.uuid(), viewId: z.uuid() });

export const reviewOrdersSchema = z.object({
  orderIds: z.array(z.uuid()).min(1).max(200),
});

/** Filters a saved view can hold (the date range comes from the page, not the view). */
const savedViewFiltersSchema = z.object({
  status: z.enum(HISTORY_STATUSES).optional(),
  channel: z.enum(HISTORY_CHANNELS).optional(),
  payment: z.enum(HISTORY_PAYMENTS).optional(),
  staffId: z.uuid().optional(),
  tableId: z.uuid().optional(),
  minAmount: z.number().min(0).optional(),
  maxAmount: z.number().min(0).optional(),
  hasNote: z.boolean().optional(),
  search: z.string().trim().max(60).optional(),
});

export const createOrderViewSchema = z.object({
  name: z.string().trim().min(1).max(40),
  filters: savedViewFiltersSchema,
});

export type OrderHistoryFilters = z.infer<typeof orderHistoryFiltersSchema>;
export type ListOrderHistoryQuery = z.infer<typeof listOrderHistoryQuerySchema>;
export type ExportOrderHistoryQuery = z.infer<typeof exportOrderHistoryQuerySchema>;
export type CreateOrderViewInput = z.infer<typeof createOrderViewSchema>;
export type HistoryStatus = (typeof HISTORY_STATUSES)[number];
export type HistoryChannel = (typeof HISTORY_CHANNELS)[number];
