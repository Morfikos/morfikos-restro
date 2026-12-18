import { prisma } from "@morfikos/database";
import type { BookingInput, BookingStatus, MoveBookingInput, ReservationSettings, WaitlistAddInput } from "@morfikos/validation";
import { guestLink } from "../live-floor/service.js";
import {
  ACTIVE_STATUSES,
  addDays,
  dayDiff,
  dayLabel,
  enquiryFormSettings,
  firstName,
  loadBranch,
  localToUtc,
  normalizePhone,
  ReservationError,
  reservationSettings,
  saveBranchSetting,
  setMenus,
  timeLabel,
  utcToLocal,
  waLink,
  type ReservationActor,
} from "./common.js";
import { enquiryView, enquirySelect } from "./enquiries.js";

type Branch = Awaited<ReturnType<typeof loadBranch>>;

const bookingSelect = {
  id: true,
  tableId: true,
  joinedTableIds: true,
  guestName: true,
  guestPhone: true,
  guests: true,
  reservedFor: true,
  durationMinutes: true,
  status: true,
  note: true,
  source: true,
  occasion: true,
  seatingPrefs: true,
  highChair: true,
  allergies: true,
  depositLabel: true,
  depositPaid: true,
  preOrdered: true,
  messageState: true,
  reminderSentAt: true,
  enquiryId: true,
  createdAt: true,
} as const;

type BookingRow = Awaited<ReturnType<typeof prisma.tableReservation.findFirstOrThrow<{ select: typeof bookingSelect }>>>;

/** The outlet's tables, in floor order. */
async function branchTables(branchId: string) {
  const tables = await prisma.diningTable.findMany({
    where: { branchId, isActive: true },
    select: { id: true, name: true, seats: true, floorId: true, outOfService: true, sortOrder: true, positionX: true, positionY: true },
  });
  return tables.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "en", { numeric: true }));
}

const tableIdsOf = (booking: Pick<BookingRow, "tableId" | "joinedTableIds">) => (booking.tableId ? [booking.tableId, ...booking.joinedTableIds] : []);

/** A booking as the page uses it: local date, minutes from midnight, table names. */
function bookingView(booking: BookingRow, timezone: string, tableNames: Map<string, string>) {
  const local = utcToLocal(timezone, booking.reservedFor);
  const ids = tableIdsOf(booking);
  return {
    id: booking.id,
    date: local.date,
    time: local.minutes,
    dur: booking.durationMinutes,
    name: booking.guestName,
    phone: booking.guestPhone,
    guests: booking.guests,
    tableIds: ids,
    table: ids.map((id) => tableNames.get(id) ?? "?").join(" + "),
    status: booking.status as BookingStatus,
    source: booking.source,
    occasion: booking.occasion,
    prefs: booking.seatingPrefs,
    highChair: booking.highChair,
    allergies: booking.allergies,
    depositLabel: booking.depositLabel,
    depositPaid: booking.depositPaid,
    preOrdered: booking.preOrdered,
    note: booking.note,
    messageState: booking.messageState,
    enquiryId: booking.enquiryId,
  };
}

/**
 * Throws unless the tables seat the party and are free for the slot.
 *
 * @param exceptId - The booking being edited (ignored in the clash check).
 */
async function assertTablesFree(branch: Branch, tableIds: string[], guests: number, start: Date, durationMinutes: number, exceptId?: string) {
  if (!tableIds.length) return;
  const tables = await prisma.diningTable.findMany({ where: { id: { in: tableIds }, branchId: branch.id, isActive: true }, select: { id: true, name: true, seats: true } });
  if (tables.length !== new Set(tableIds).size) throw new ReservationError("TABLE_NOT_FOUND", "Table not found", 404);

  const label = tableIds.map((id) => tables.find((table) => table.id === id)!.name).join(" + ");
  const seats = tables.reduce((sum, table) => sum + table.seats, 0);
  if (seats < guests) throw new ReservationError("TABLE_TOO_SMALL", `${label} has ${seats} seats — too small for ${guests}`, 409);

  const end = new Date(start.getTime() + durationMinutes * 60_000);
  const nearby = await prisma.tableReservation.findMany({
    where: {
      branchId: branch.id,
      status: { in: ACTIVE_STATUSES },
      reservedFor: { gte: new Date(start.getTime() - 12 * 3_600_000), lt: end },
      OR: [{ tableId: { in: tableIds } }, { joinedTableIds: { hasSome: tableIds } }],
      ...(exceptId && { id: { not: exceptId } }),
    },
    select: { guestName: true, reservedFor: true, durationMinutes: true },
  });
  const clash = nearby.find((booking) => booking.reservedFor.getTime() + booking.durationMinutes * 60_000 > start.getTime());
  if (clash) {
    const local = utcToLocal(branch.timezone, clash.reservedFor);
    throw new ReservationError("TABLE_CLASH", `${label} is booked by ${clash.guestName} at ${timeLabel(local.minutes)}. Pick another table or time.`, 409);
  }
}

async function tableNameMap(branchId: string) {
  return new Map((await branchTables(branchId)).map((table) => [table.id, table.name]));
}

/** The WhatsApp text for a booking message. */
function bookingText(kind: "confirmation" | "reminder" | "update" | "cancel", view: ReturnType<typeof bookingView>, branch: Branch) {
  const name = firstName(view.name);
  const when = `${dayLabel(view.date, branch.today)} at ${timeLabel(view.time)}`;
  const party = `${view.guests} ${view.guests === 1 ? "guest" : "guests"}`;
  const table = view.table ? ` (table ${view.table})` : "";
  switch (kind) {
    case "confirmation":
      return `Hi ${name}! Your table at ${branch.restaurant} is booked for ${party}, ${when}${table}. Reply YES to confirm, or message us to change it. See you soon!`;
    case "reminder":
      return `Hi ${name}, a reminder of your table at ${branch.restaurant} for ${party}, ${when}. Reply YES to confirm or let us know if plans change.`;
    case "update":
      return `Hi ${name}, your booking at ${branch.restaurant} is now ${when} for ${party}${table}. See you then!`;
    case "cancel":
      return `Hi ${name}, your booking at ${branch.restaurant} for ${when} has been cancelled. Hope to see you another time.`;
  }
}

async function loadBooking(branchId: string, bookingId: string) {
  const booking = await prisma.tableReservation.findFirst({ where: { id: bookingId, branchId }, select: bookingSelect });
  if (!booking) throw new ReservationError("BOOKING_NOT_FOUND", "Booking not found", 404);
  return booking;
}

/** Saved booking + the WhatsApp link to send (null when there's no phone). */
async function withMessage(branch: Branch, booking: BookingRow, kind: "confirmation" | "reminder" | "update" | "cancel") {
  const view = bookingView(booking, branch.timezone, await tableNameMap(branch.id));
  return { booking: view, whatsappUrl: view.phone ? waLink(view.phone, bookingText(kind, view, branch)) : null };
}

// ─── Board ─────────────────────────────────────────────────────────────

/**
 * Everything the Reservations page shows: the week's bookings (plus the
 * last 7 days for the no-show count), tables, waitlist, enquiries and
 * settings.
 *
 * @param from - First day of the 7-day strip (default today).
 */
export async function getReservationBoard(actor: ReservationActor, branchId: string, from?: string) {
  const branch = await loadBranch(actor, branchId);
  const start = from ?? branch.today;
  const firstDay = dayDiff(start, addDays(branch.today, -6)) < 0 ? addDays(branch.today, -6) : start;
  const lastDay = dayDiff(addDays(start, 6), branch.today) > 0 ? branch.today : addDays(start, 6);

  const [tables, bookings, waitlist, enquiries, members] = await Promise.all([
    branchTables(branchId),
    prisma.tableReservation.findMany({
      where: { branchId, reservedFor: { gte: localToUtc(branch.timezone, firstDay, 0), lt: localToUtc(branch.timezone, addDays(lastDay, 1), 0) } },
      orderBy: { reservedFor: "asc" },
      select: bookingSelect,
    }),
    prisma.reservationWaitlist.findMany({ where: { branchId, status: "waiting" }, orderBy: { createdAt: "asc" } }),
    prisma.eventEnquiry.findMany({ where: { branchId }, orderBy: { createdAt: "desc" }, take: 300, select: enquirySelect }),
    prisma.membership.findMany({
      where: { organizationId: actor.organizationId, status: "active", branchRoles: { some: { OR: [{ branchId }, { branchId: null }] } } },
      select: { user: { select: { id: true, name: true } } },
    }),
  ]);

  const names = new Map(tables.map((table) => [table.id, table.name]));
  const phones = [...new Set(bookings.map((booking) => booking.guestPhone).filter((phone): phone is string => Boolean(phone)))];
  const guests = phones.length
    ? await prisma.guest.findMany({ where: { organizationId: actor.organizationId, phone: { in: phones } }, select: { phone: true, totalVisits: true, notes: true } })
    : [];
  const known = new Map(guests.map((guest) => [guest.phone, guest]));
  // Allergies noted on earlier bookings by the same phone (shown on every booking of that guest).
  const allergyRows = phones.length
    ? await prisma.tableReservation.findMany({
        where: { organizationId: actor.organizationId, guestPhone: { in: phones }, allergies: { not: null } },
        orderBy: { reservedFor: "desc" },
        select: { guestPhone: true, allergies: true },
        take: 500,
      })
    : [];
  const allergyOf = new Map<string, string>();
  for (const row of allergyRows) if (row.guestPhone && row.allergies && !allergyOf.has(row.guestPhone)) allergyOf.set(row.guestPhone, row.allergies);
  const now = Date.now();
  const menus = setMenus(branch.settings);

  return {
    today: branch.today,
    nowMinutes: branch.nowMinutes,
    from: start,
    restaurant: branch.restaurant,
    tables: tables.map((table) => ({ id: table.id, name: table.name, seats: table.seats, floorId: table.floorId, outOfService: table.outOfService, x: table.positionX, y: table.positionY })),
    bookings: bookings.map((booking) => {
      const guest = booking.guestPhone ? known.get(booking.guestPhone) : undefined;
      return { ...bookingView(booking, branch.timezone, names), visits: guest?.totalVisits ?? 0, guestNote: guest?.notes ?? null, guestAllergy: booking.guestPhone ? (allergyOf.get(booking.guestPhone) ?? null) : null };
    }),
    waitlist: waitlist.map((entry) => ({
      id: entry.id,
      name: entry.guestName,
      phone: entry.guestPhone,
      guests: entry.guests,
      source: entry.source,
      note: entry.note,
      waitingMinutes: Math.max(0, Math.round((now - entry.createdAt.getTime()) / 60_000)),
      notifiedMinutes: entry.notifiedAt ? Math.max(0, Math.round((now - entry.notifiedAt.getTime()) / 60_000)) : null,
      heldTableId: entry.heldTableId,
    })),
    enquiries: enquiries.map((enquiry) => enquiryView(enquiry, menus)),
    settings: reservationSettings(branch.settings),
    enquiryForm: enquiryFormSettings(branch.settings),
    setMenus: menus,
    staff: members.map((member) => member.user).sort((a, b) => a.name.localeCompare(b.name)),
    enquiryUrl: guestLink(`/enquire/${branchId}`),
  };
}

/** A returning guest by phone, for the booking form. */
export async function lookupGuest(actor: ReservationActor, branchId: string, phone: string) {
  await loadBranch(actor, branchId);
  const normalized = normalizePhone(phone);
  if (!normalized) return { guest: null };
  const [guest, last] = await Promise.all([
    prisma.guest.findUnique({ where: { organizationId_phone: { organizationId: actor.organizationId, phone: normalized } }, select: { id: true, name: true, totalVisits: true, notes: true } }),
    prisma.tableReservation.findFirst({ where: { organizationId: actor.organizationId, guestPhone: normalized }, orderBy: { reservedFor: "desc" }, select: { guestName: true, allergies: true } }),
  ]);
  if (!guest && !last) return { guest: null };
  return { guest: { id: guest?.id ?? null, name: guest?.name ?? last?.guestName ?? null, visits: guest?.totalVisits ?? 0, note: guest?.notes ?? null, allergies: last?.allergies ?? null } };
}

// ─── Bookings ──────────────────────────────────────────────────────────

function bookingData(input: BookingInput, branch: Branch) {
  const [tableId = null, ...joined] = input.tableIds;
  return {
    guestName: input.guestName,
    guestPhone: normalizePhone(input.guestPhone),
    guests: input.guests,
    reservedFor: localToUtc(branch.timezone, input.date, input.time),
    durationMinutes: input.durationMinutes,
    tableId,
    joinedTableIds: joined,
    source: input.source,
    occasion: input.occasion ?? null,
    seatingPrefs: input.seatingPrefs,
    allergies: input.allergies,
    highChair: input.highChair,
    preOrdered: input.preOrdered,
    depositLabel: input.depositLabel,
    note: input.note,
  };
}

/**
 * New booking. Confirmed straight away; returns the WhatsApp
 * confirmation to send.
 */
export async function createBooking(actor: ReservationActor, branchId: string, input: BookingInput) {
  const branch = await loadBranch(actor, branchId);
  const data = bookingData(input, branch);
  await assertTablesFree(branch, input.tableIds, input.guests, data.reservedFor, input.durationMinutes);

  if (input.enquiryId) {
    const enquiry = await prisma.eventEnquiry.findFirst({ where: { id: input.enquiryId, branchId }, select: { id: true } });
    if (!enquiry) throw new ReservationError("ENQUIRY_NOT_FOUND", "Enquiry not found", 404);
  }

  const booking = await prisma.$transaction(async (tx) => {
    const created = await tx.tableReservation.create({
      data: { ...data, organizationId: actor.organizationId, branchId, status: input.status ?? "booked", createdById: actor.userId, enquiryId: input.enquiryId ?? null },
      select: bookingSelect,
    });
    if (input.enquiryId) {
      const enquiry = await tx.eventEnquiry.findUniqueOrThrow({ where: { id: input.enquiryId }, select: { quoteStatus: true } });
      await tx.eventEnquiry.update({ where: { id: input.enquiryId }, data: { stage: "booked", reservationId: created.id, ...(enquiry.quoteStatus && { quoteStatus: "accepted" }) } });
    }
    return created;
  });

  return withMessage(branch, booking, "confirmation");
}

/** Edit booking (the guest gets a WhatsApp with the changes). */
export async function updateBooking(actor: ReservationActor, branchId: string, bookingId: string, input: BookingInput) {
  const branch = await loadBranch(actor, branchId);
  const existing = await loadBooking(branchId, bookingId);
  const data = bookingData(input, branch);
  const status = input.status ?? existing.status;
  if (ACTIVE_STATUSES.includes(status)) await assertTablesFree(branch, input.tableIds, input.guests, data.reservedFor, input.durationMinutes, bookingId);

  const booking = await prisma.tableReservation.update({
    where: { id: bookingId },
    data: { ...data, status, ...statusStamps(existing.status, status) },
    select: bookingSelect,
  });
  return withMessage(branch, booking, status === "cancelled" ? "cancel" : "update");
}

/** Timestamps when a booking moves to a status. */
function statusStamps(from: string, to: string) {
  if (from === to) return {};
  const now = new Date();
  if (to === "arrived") return { arrivedAt: now };
  if (to === "seated") return { seatedAt: now, messageState: "done" };
  if (to === "left") return { leftAt: now, messageState: "done" };
  return {};
}

/**
 * Confirm → Arrived → Seat → Left, or cancel / no-show.
 * Returns the WhatsApp to send for confirm and cancel.
 */
export async function setBookingStatus(actor: ReservationActor, branchId: string, bookingId: string, status: BookingStatus) {
  const branch = await loadBranch(actor, branchId);
  const existing = await loadBooking(branchId, bookingId);

  if (ACTIVE_STATUSES.includes(status) && !ACTIVE_STATUSES.includes(existing.status)) {
    await assertTablesFree(branch, tableIdsOf(existing), existing.guests, existing.reservedFor, existing.durationMinutes, bookingId);
  }

  const booking = await prisma.tableReservation.update({ where: { id: bookingId }, data: { status, ...statusStamps(existing.status, status) }, select: bookingSelect });
  const result = await withMessage(branch, booking, status === "cancelled" ? "cancel" : "confirmation");
  const sends = (existing.status === "pending" && status === "booked") || status === "cancelled";
  return { ...result, whatsappUrl: sends ? result.whatsappUrl : null };
}

/** Drag to another day, time or table. */
export async function moveBooking(actor: ReservationActor, branchId: string, bookingId: string, input: MoveBookingInput) {
  const branch = await loadBranch(actor, branchId);
  const existing = await loadBooking(branchId, bookingId);
  const tableIds = input.tableIds ?? tableIdsOf(existing);
  const reservedFor = localToUtc(branch.timezone, input.date, input.time);
  await assertTablesFree(branch, tableIds, existing.guests, reservedFor, existing.durationMinutes, bookingId);

  const [tableId = null, ...joined] = tableIds;
  const booking = await prisma.tableReservation.update({ where: { id: bookingId }, data: { reservedFor, tableId, joinedTableIds: joined }, select: bookingSelect });
  return withMessage(branch, booking, "update");
}

/** Resend confirmation / send reminder now / mark the guest replied. */
export async function messageBooking(actor: ReservationActor, branchId: string, bookingId: string, kind: "confirmation" | "reminder" | "update" | "cancel" | "replied") {
  const branch = await loadBranch(actor, branchId);
  const existing = await loadBooking(branchId, bookingId);
  const state =
    kind === "replied" ? "guest_confirmed" : kind === "reminder" ? "reminder_sent" : kind === "confirmation" && existing.messageState !== "done" ? "confirmation_sent" : existing.messageState;
  const booking = await prisma.tableReservation.update({
    where: { id: bookingId },
    data: { messageState: state, ...(kind === "reminder" && { reminderSentAt: new Date() }) },
    select: bookingSelect,
  });
  const result = await withMessage(branch, booking, kind === "replied" ? "confirmation" : kind);
  return { ...result, whatsappUrl: kind === "replied" ? null : result.whatsappUrl };
}

/** "Remind all tonight" / bulk "Send reminder": marks them and returns a link per guest. */
export async function remindBookings(actor: ReservationActor, branchId: string, ids: string[]) {
  const branch = await loadBranch(actor, branchId);
  const bookings = await prisma.tableReservation.findMany({ where: { id: { in: ids }, branchId, status: { in: ["pending", "booked", "arrived"] } }, select: bookingSelect });
  if (!bookings.length) return { count: 0, messages: [] };

  await prisma.tableReservation.updateMany({
    where: { id: { in: bookings.filter((booking) => booking.messageState !== "guest_confirmed").map((booking) => booking.id) } },
    data: { messageState: "reminder_sent", reminderSentAt: new Date() },
  });
  const names = await tableNameMap(branchId);
  const messages = bookings
    .map((booking) => bookingView(booking, branch.timezone, names))
    .filter((view) => view.phone)
    .map((view) => ({ id: view.id, name: view.name, url: waLink(view.phone, bookingText("reminder", view, branch)) }));
  return { count: bookings.length, messages };
}

const csvCell = (value: unknown) => {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
const STATUS_LABEL: Record<string, string> = { pending: "Pending", booked: "Confirmed", arrived: "Arrived", seated: "Seated", left: "Left", cancelled: "Cancelled", no_show: "No-show" };

/** CSV of a day's bookings, or of the picked ones. */
export async function exportBookings(actor: ReservationActor, branchId: string, date: string | undefined, ids: string[]) {
  const branch = await loadBranch(actor, branchId);
  const day = date ?? branch.today;
  const bookings = await prisma.tableReservation.findMany({
    where: ids.length
      ? { branchId, id: { in: ids } }
      : { branchId, reservedFor: { gte: localToUtc(branch.timezone, day, 0), lt: localToUtc(branch.timezone, addDays(day, 1), 0) } },
    orderBy: { reservedFor: "asc" },
    select: bookingSelect,
  });
  const names = await tableNameMap(branchId);
  const rows = bookings.map((booking) => {
    const view = bookingView(booking, branch.timezone, names);
    return [view.date, timeLabel(view.time), view.name, view.phone, view.guests, view.table || "Any table", STATUS_LABEL[view.status] ?? view.status, view.source, view.occasion, view.prefs.join("; "), view.allergies, view.highChair ? "Yes" : "", view.depositLabel ? `${view.depositLabel} ${view.depositPaid ? "paid" : "pending"}` : "", view.note];
  });
  const head = ["Date", "Time", "Guest", "Phone", "Guests", "Table", "Status", "Source", "Occasion", "Seating", "Allergies", "High chair", "Deposit", "Note"];
  return { fileName: `bookings-${ids.length ? "selected" : day}.csv`, csv: [head, ...rows].map((row) => row.map(csvCell).join(",")).join("\n") };
}

/** Booking settings dialog → saved on the outlet. */
export async function saveReservationSettings(actor: ReservationActor, branchId: string, input: ReservationSettings) {
  const branch = await loadBranch(actor, branchId, true);
  await saveBranchSetting(branchId, branch.settings, "reservations", input);
  return { settings: input };
}

// ─── Waitlist ──────────────────────────────────────────────────────────

async function loadWaiting(branchId: string, entryId: string) {
  const entry = await prisma.reservationWaitlist.findFirst({ where: { id: entryId, branchId, status: "waiting" } });
  if (!entry) throw new ReservationError("WAITLIST_NOT_FOUND", "This guest is no longer on the waitlist", 404);
  return entry;
}

/** Add walk-in. Returns the WhatsApp to send them. */
export async function addToWaitlist(actor: ReservationActor, branchId: string, input: WaitlistAddInput) {
  const branch = await loadBranch(actor, branchId);
  const entry = await prisma.reservationWaitlist.create({
    data: {
      organizationId: actor.organizationId,
      branchId,
      guestName: input.guestName,
      guestPhone: normalizePhone(input.guestPhone),
      guests: input.guests,
      source: input.source,
      note: input.note,
      createdById: actor.userId,
    },
  });
  const text = `Hi ${firstName(entry.guestName)}, you're on the waitlist at ${branch.restaurant} for ${entry.guests}. We'll WhatsApp you as soon as your table is ready.`;
  return { id: entry.id, name: entry.guestName, whatsappUrl: entry.guestPhone ? waLink(entry.guestPhone, text) : null };
}

/** "Table ready": holds the table for 10 minutes and returns the WhatsApp. */
export async function notifyWaitlist(actor: ReservationActor, branchId: string, entryId: string, tableId: string | null) {
  const branch = await loadBranch(actor, branchId);
  const entry = await loadWaiting(branchId, entryId);
  const table = tableId ? await prisma.diningTable.findFirst({ where: { id: tableId, branchId }, select: { id: true, name: true } }) : null;
  await prisma.reservationWaitlist.update({ where: { id: entry.id }, data: { notifiedAt: new Date(), heldTableId: table?.id ?? null } });
  const text = `Hi ${firstName(entry.guestName)}, your table at ${branch.restaurant} is ready${table ? ` (${table.name})` : ""}! Please come to the host stand within 10 minutes.`;
  return { held: table?.name ?? null, whatsappUrl: entry.guestPhone ? waLink(entry.guestPhone, text) : null };
}

/** No reply after the hold: release the table, keep them on the list. */
export async function releaseWaitlist(actor: ReservationActor, branchId: string, entryId: string) {
  await loadBranch(actor, branchId);
  const entry = await loadWaiting(branchId, entryId);
  await prisma.reservationWaitlist.update({ where: { id: entry.id }, data: { notifiedAt: null, heldTableId: null } });
  return { released: true };
}

/** Seat now: a seated booking from now, and off the list. */
export async function seatWaitlist(actor: ReservationActor, branchId: string, entryId: string, tableId: string) {
  const branch = await loadBranch(actor, branchId);
  const entry = await loadWaiting(branchId, entryId);
  const duration = reservationSettings(branch.settings).defaultDuration;
  const time = Math.round(branch.nowMinutes / 15) * 15;
  const reservedFor = localToUtc(branch.timezone, branch.today, time);
  await assertTablesFree(branch, [tableId], entry.guests, reservedFor, duration);

  const booking = await prisma.$transaction(async (tx) => {
    const created = await tx.tableReservation.create({
      data: {
        organizationId: actor.organizationId,
        branchId,
        tableId,
        guestName: entry.guestName,
        guestPhone: entry.guestPhone,
        guests: entry.guests,
        reservedFor,
        durationMinutes: duration,
        status: "seated",
        seatedAt: new Date(),
        source: entry.source === "Walk-in" ? "Walk-in" : entry.source,
        note: entry.note ?? "From waitlist",
        messageState: "done",
        createdById: actor.userId,
      },
      select: { id: true, table: { select: { name: true } } },
    });
    await tx.reservationWaitlist.update({ where: { id: entry.id }, data: { status: "seated", seatedAt: new Date(), reservationId: created.id } });
    return created;
  });
  return { bookingId: booking.id, table: booking.table?.name ?? "" };
}

/** Remove from the waitlist. */
export async function removeFromWaitlist(actor: ReservationActor, branchId: string, entryId: string) {
  await loadBranch(actor, branchId);
  const entry = await loadWaiting(branchId, entryId);
  await prisma.reservationWaitlist.update({ where: { id: entry.id }, data: { status: "removed" } });
  return { removed: true };
}

/** Deposit for a big group received (or undone). */
export async function setDepositPaid(actor: ReservationActor, branchId: string, bookingId: string, paid: boolean) {
  const branch = await loadBranch(actor, branchId);
  const existing = await loadBooking(branchId, bookingId);
  if (!existing.depositLabel) throw new ReservationError("NO_DEPOSIT", "This booking has no deposit", 400);
  const booking = await prisma.tableReservation.update({ where: { id: bookingId }, data: { depositPaid: paid }, select: bookingSelect });
  return { booking: bookingView(booking, branch.timezone, await tableNameMap(branchId)) };
}
