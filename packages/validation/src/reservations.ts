import { z } from "zod";

/** Booking states shown on the Reservations board ("booked" is Confirmed). */
export const BOOKING_STATUSES = ["pending", "booked", "arrived", "seated", "left", "cancelled", "no_show"] as const;
/** Where a booking came from. */
export const BOOKING_SOURCES = ["Phone", "WhatsApp", "Café page", "Walk-in", "Enquiry"] as const;
export const BOOKING_OCCASIONS = ["Birthday", "Anniversary", "Business", "Date"] as const;
export const SEATING_PREFS = ["Window", "Outdoor", "Quiet", "Near play area"] as const;
/** Enquiry pipeline stages. */
export const ENQUIRY_STAGES = ["new", "replied", "quote_sent", "booked", "lost"] as const;
export const ENQUIRY_TYPES = ["Party", "Birthday", "Corporate", "Catering"] as const;
export const ENQUIRY_FIELDS = ["Name", "Phone", "Email", "Date", "Guests", "Budget", "Food preference", "Notes"] as const;
export const ENQUIRY_PLACES = ["Café page", "Instagram link", "Google", "WhatsApp bot"] as const;
export const LOST_REASONS = ["Went elsewhere", "Too expensive", "Date not free", "No reply"] as const;

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-11-28");
const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[0-9 -]{7,16}$/, "Enter a valid phone number");
const optionalPhone = z.union([phoneSchema, z.literal("")]).optional().transform((value) => (value ? value : null));
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((value) => (value ? value : null));

export const reservationBoardQuerySchema = z.object({
  /** First day of the 7-day strip (branch date). Default today. */
  from: dateSchema.optional(),
});

/** New booking / edit booking (the booking dialog). */
export const bookingSchema = z.object({
  guestName: z.string().trim().min(1, "Add the guest’s name").max(100),
  guestPhone: optionalPhone,
  guests: z.number().int().min(1).max(200),
  date: dateSchema,
  /** Minutes since local midnight (12:00 pm = 720). */
  time: z.number().int().min(0).max(24 * 60 - 1),
  durationMinutes: z.number().int().min(15).max(480),
  /** One table, or several joined ("T9 + T10"). Empty = any table. */
  tableIds: z.array(z.uuid()).max(4).default([]),
  source: z.enum(BOOKING_SOURCES).default("Phone"),
  occasion: z.enum(BOOKING_OCCASIONS).nullable().optional(),
  seatingPrefs: z.array(z.enum(SEATING_PREFS)).max(4).default([]),
  allergies: optionalText(120),
  highChair: z.boolean().default(false),
  preOrdered: z.boolean().default(false),
  depositLabel: optionalText(40),
  note: optionalText(300),
  /** Only when editing. */
  status: z.enum(BOOKING_STATUSES).optional(),
  /** Booking made from an event enquiry: moves the enquiry to Booked. */
  enquiryId: z.uuid().optional(),
});

export const bookingStatusSchema = z.object({ status: z.enum(BOOKING_STATUSES) });

/** Drag a booking to another day / time / table. */
export const moveBookingSchema = z.object({
  date: dateSchema,
  time: z.number().int().min(0).max(24 * 60 - 1),
  tableIds: z.array(z.uuid()).max(4).optional(),
});

/** WhatsApp messages to the guest. */
export const bookingMessageSchema = z.object({ kind: z.enum(["confirmation", "reminder", "update", "cancel"]) });

export const bulkRemindSchema = z.object({ ids: z.array(z.uuid()).min(1).max(200) });

/** Booking settings dialog. */
export const reservationSettingsSchema = z.object({
  onlineBooking: z.boolean(),
  maxOnlineParty: z.number().int().min(1).max(50),
  windowDays: z.number().int().min(1).max(365),
  lunchSlot: z.enum(["12:00-16:00", "12:30-15:30", "none"]),
  eveningSlot: z.enum(["18:00-23:00", "19:00-23:00", "18:30-22:30"]),
  defaultDuration: z.number().int().min(15).max(480),
  reminder: z.enum(["2h", "4h", "morning", "none"]),
  noShowRule: z.enum(["deposit_after_2", "block_after_3", "flag"]),
});

export const waitlistAddSchema = z.object({
  guestName: z.string().trim().min(1, "Add the guest’s name").max(100),
  guestPhone: optionalPhone,
  guests: z.number().int().min(1).max(50),
  source: z.enum(["Walk-in", "WhatsApp", "Phone"]).default("Walk-in"),
  note: optionalText(200),
});

export const waitlistReadySchema = z.object({ tableId: z.uuid().nullable().optional() });
export const waitlistSeatSchema = z.object({ tableId: z.uuid() });

/** Changes from the enquiry drawer. */
export const updateEnquirySchema = z
  .object({
    setMenu: z.string().trim().min(1).max(60).optional(),
    guests: z.number().int().min(1).max(5000).optional(),
    advancePercent: z.number().int().min(0).max(100).optional(),
    ownerId: z.uuid().nullable().optional(),
    lostReason: z.enum(LOST_REASONS).nullable().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, { message: "Nothing to change" });

export const enquiryReplySchema = z.object({ body: z.string().trim().min(1, "Type a reply").max(1000) });

/** Enquiry form settings. */
export const enquiryFormSettingsSchema = z.object({
  fields: z.array(z.enum(ENQUIRY_FIELDS)).min(1),
  places: z.array(z.enum(ENQUIRY_PLACES)),
  replyTargetMinutes: z.union([z.literal(60), z.literal(120), z.literal(240)]),
});

/** A guest sends an enquiry from the public form. */
export const publicEnquirySchema = z.object({
  name: z.string().trim().min(1, "Add your name").max(100),
  phone: phoneSchema,
  email: z.union([z.email(), z.literal("")]).optional().transform((value) => (value ? value : null)),
  eventType: z.enum(ENQUIRY_TYPES).default("Party"),
  eventDate: dateSchema.optional().nullable(),
  guests: z.number().int().min(1).max(5000),
  budget: optionalText(60),
  foodPreference: optionalText(60),
  notes: optionalText(1000),
  /** Where the link was opened from (?from=instagram). */
  source: z.enum(["Café page", "Instagram link", "Google", "WhatsApp bot"]).default("Café page"),
  /** Honeypot: bots fill every field. */
  website: z.string().max(0).optional(),
});

export type BookingInput = z.infer<typeof bookingSchema>;
export type MoveBookingInput = z.infer<typeof moveBookingSchema>;
export type ReservationSettings = z.infer<typeof reservationSettingsSchema>;
export type WaitlistAddInput = z.infer<typeof waitlistAddSchema>;
export type UpdateEnquiryInput = z.infer<typeof updateEnquirySchema>;
export type EnquiryFormSettings = z.infer<typeof enquiryFormSettingsSchema>;
export type PublicEnquiryInput = z.infer<typeof publicEnquirySchema>;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];
