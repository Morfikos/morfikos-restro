import { z } from "zod";

/** Live floor statuses of a table, as in the design legend. */
export const LIVE_TABLE_STATUSES = ["free", "eating", "bill_asked", "reserved", "out_of_service"] as const;

/** Reservation states. */
export const RESERVATION_STATUSES = ["pending", "booked", "arrived", "seated", "left", "cancelled", "no_show"] as const;

export const liveFloorParamsSchema = z.object({
  branchId: z.uuid(),
});

export const liveFloorTableParamsSchema = z.object({
  branchId: z.uuid(),
  tableId: z.uuid(),
});

/** Changes from the table panel: waiter, out of service, cleaned. */
export const updateLiveTableSchema = z
  .object({
    waiterId: z.uuid().nullable().optional(),
    outOfService: z.boolean().optional(),
    /** true: "Mark cleaned". */
    cleaned: z.literal(true).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, { message: "Nothing to change" });

const tableShapeSchema = z.enum(["SQUARE", "ROUND", "RECTANGLE"]);

/** "Add tables": one table, or several numbered ones (T9, T10, …). */
export const addTablesSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("one"),
    name: z.string().trim().min(1).max(30),
    seats: z.number().int().min(1).max(30),
    floorId: z.uuid().nullable(),
    shape: tableShapeSchema,
  }),
  z.object({
    mode: z.literal("several"),
    prefix: z.string().trim().max(10).default("T"),
    startNumber: z.number().int().min(1).max(9999),
    count: z.number().int().min(1).max(50),
    seats: z.number().int().min(1).max(30),
    floorId: z.uuid().nullable(),
    shape: tableShapeSchema,
  }),
]);

export const reservationParamsSchema = z.object({
  branchId: z.uuid(),
  reservationId: z.uuid(),
});

export const listReservationsQuerySchema = z.object({
  /** Business day YYYY-MM-DD (default today). */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[0-9 -]{7,16}$/, "Enter a valid phone number");

export const createReservationSchema = z.object({
  tableId: z.uuid().nullable().optional(),
  guestName: z.string().trim().min(1).max(100),
  guestPhone: phoneSchema.optional(),
  guests: z.number().int().min(1).max(100),
  reservedFor: z.iso.datetime({ offset: true }),
  durationMinutes: z.number().int().min(15).max(480).default(90),
  note: z.string().trim().max(300).optional(),
});

export const updateReservationSchema = z
  .object({
    tableId: z.uuid().nullable().optional(),
    guestName: z.string().trim().min(1).max(100).optional(),
    guestPhone: phoneSchema.nullable().optional(),
    guests: z.number().int().min(1).max(100).optional(),
    reservedFor: z.iso.datetime({ offset: true }).optional(),
    durationMinutes: z.number().int().min(15).max(480).optional(),
    status: z.enum(RESERVATION_STATUSES).optional(),
    note: z.string().trim().max(300).nullable().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, { message: "Nothing to change" });

const hexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a colour like #1f1d2b");

/** The branded QR design (same for every QR of the branch). */
export const qrDesignSchema = z.object({
  /** Body style: square, dots, rounded, classy, classy-rounded, extra-rounded. */
  dotStyle: z.enum(["square", "dots", "rounded", "classy", "classy-rounded", "extra-rounded"]),
  /** Eye frame: sharp, soft, round. */
  eyeFrame: z.enum(["sharp", "soft", "round"]),
  /** Eye ball: sharp, soft, round. */
  eyeBall: z.enum(["sharp", "soft", "round"]),
  qrColor: hexColorSchema,
  eyeColor: hexColorSchema,
  background: hexColorSchema,
  quietZone: z.enum(["none", "standard", "wide"]),
  showInitial: z.boolean(),
});

export type UpdateLiveTableInput = z.infer<typeof updateLiveTableSchema>;
export type AddTablesInput = z.infer<typeof addTablesSchema>;
export type CreateReservationInput = z.infer<typeof createReservationSchema>;
export type UpdateReservationInput = z.infer<typeof updateReservationSchema>;
export type QrDesign = z.infer<typeof qrDesignSchema>;
export type LiveTableStatus = (typeof LIVE_TABLE_STATUSES)[number];
