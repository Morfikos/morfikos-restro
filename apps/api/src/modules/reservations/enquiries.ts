import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { prisma } from "@morfikos/database";
import type { EnquiryFormSettings, PublicEnquiryInput, UpdateEnquiryInput } from "@morfikos/validation";
import {
  defaultMenuFor,
  enquiryFormSettings,
  firstName,
  loadBranch,
  normalizePhone,
  ReservationError,
  saveBranchSetting,
  setMenus,
  settingsOf,
  waLink,
  type ReservationActor,
} from "./common.js";

const GST = 0.05;

export const enquirySelect = {
  id: true,
  name: true,
  phone: true,
  email: true,
  eventType: true,
  title: true,
  eventDate: true,
  guests: true,
  budget: true,
  foodPreference: true,
  notes: true,
  source: true,
  stage: true,
  setMenu: true,
  perHead: true,
  advancePercent: true,
  quoteStatus: true,
  quoteSentAt: true,
  lostReason: true,
  repliedAt: true,
  reservationId: true,
  createdAt: true,
  owner: { select: { id: true, name: true } },
  messages: { orderBy: { createdAt: "asc" as const }, select: { id: true, direction: true, kind: true, body: true, createdAt: true } },
} as const;

type EnquiryRow = Awaited<ReturnType<typeof prisma.eventEnquiry.findFirstOrThrow<{ select: typeof enquirySelect }>>>;

/** Quote numbers in rupees: set menu × guests + 5% GST, and the advance. */
function quoteOf(enquiry: Pick<EnquiryRow, "eventType" | "setMenu" | "perHead" | "guests" | "advancePercent">, menus: { name: string; perHead: number }[]) {
  const menu = enquiry.setMenu ?? defaultMenuFor(enquiry.eventType);
  const perHead = enquiry.perHead ?? menus.find((entry) => entry.name === menu)?.perHead ?? 400;
  const subtotal = perHead * enquiry.guests;
  const gst = Math.round(subtotal * GST);
  const total = subtotal + gst;
  return { menu, perHead, subtotal, gst, total, advance: Math.round((total * enquiry.advancePercent) / 100) };
}

/** An enquiry as the page uses it. */
export function enquiryView(enquiry: EnquiryRow, menus: { name: string; perHead: number }[]) {
  return {
    id: enquiry.id,
    name: enquiry.name,
    phone: enquiry.phone,
    email: enquiry.email,
    type: enquiry.eventType,
    title: enquiry.title,
    eventDate: enquiry.eventDate,
    guests: enquiry.guests,
    budget: enquiry.budget,
    foodPreference: enquiry.foodPreference,
    notes: enquiry.notes,
    source: enquiry.source,
    stage: enquiry.stage,
    ageMinutes: Math.max(0, Math.round((Date.now() - enquiry.createdAt.getTime()) / 60_000)),
    owner: enquiry.owner,
    advancePercent: enquiry.advancePercent,
    quoteStatus: enquiry.quoteStatus,
    lostReason: enquiry.lostReason,
    reservationId: enquiry.reservationId,
    quote: quoteOf(enquiry, menus),
    messages: enquiry.messages.map((message) => ({ ...message, createdAt: message.createdAt.toISOString() })),
    createdAt: enquiry.createdAt.toISOString(),
  };
}

const rupees = (value: number) => `₹ ${Math.round(value).toLocaleString("en-IN")}`;

async function loadEnquiry(branchId: string, enquiryId: string) {
  const enquiry = await prisma.eventEnquiry.findFirst({ where: { id: enquiryId, branchId }, select: enquirySelect });
  if (!enquiry) throw new ReservationError("ENQUIRY_NOT_FOUND", "Enquiry not found", 404);
  return enquiry;
}

async function fresh(branchId: string, enquiryId: string, settings: Record<string, unknown>) {
  return enquiryView(await loadEnquiry(branchId, enquiryId), setMenus(settings));
}

/** Drawer changes: set menu, guests, advance, owner, lost reason. */
export async function updateEnquiry(actor: ReservationActor, branchId: string, enquiryId: string, input: UpdateEnquiryInput) {
  const branch = await loadBranch(actor, branchId);
  await loadEnquiry(branchId, enquiryId);
  const menus = setMenus(branch.settings);
  let perHead: number | undefined;
  if (input.setMenu !== undefined) {
    const menu = menus.find((entry) => entry.name === input.setMenu);
    if (!menu) throw new ReservationError("MENU_NOT_FOUND", "Pick one of your set menus", 400);
    perHead = menu.perHead;
  }
  if (input.ownerId) {
    const member = await prisma.membership.findFirst({ where: { organizationId: actor.organizationId, userId: input.ownerId, status: "active" }, select: { id: true } });
    if (!member) throw new ReservationError("OWNER_NOT_FOUND", "Pick someone from your team", 400);
  }
  await prisma.eventEnquiry.update({
    where: { id: enquiryId },
    data: {
      ...(input.setMenu !== undefined && { setMenu: input.setMenu, perHead }),
      ...(input.guests !== undefined && { guests: input.guests }),
      ...(input.advancePercent !== undefined && { advancePercent: input.advancePercent }),
      ...(input.ownerId !== undefined && { ownerId: input.ownerId }),
      ...(input.lostReason !== undefined && { lostReason: input.lostReason }),
    },
  });
  return fresh(branchId, enquiryId, branch.settings);
}

/** Reply on WhatsApp: saved to the thread; a New enquiry becomes Replied. */
export async function replyToEnquiry(actor: ReservationActor, branchId: string, enquiryId: string, body: string) {
  const branch = await loadBranch(actor, branchId);
  const enquiry = await loadEnquiry(branchId, enquiryId);
  await prisma.$transaction([
    prisma.enquiryMessage.create({ data: { enquiryId, direction: "out", body, createdById: actor.userId } }),
    prisma.eventEnquiry.update({
      where: { id: enquiryId },
      data: {
        ...(enquiry.stage === "new" && { stage: "replied", repliedAt: new Date() }),
        ...(!enquiry.owner && { ownerId: actor.userId }),
      },
    }),
  ]);
  return { enquiry: await fresh(branchId, enquiryId, branch.settings), whatsappUrl: enquiry.phone ? waLink(enquiry.phone, body) : null };
}

/** Send / resend the quote: Quote sent stage, a quote message and the WhatsApp. */
export async function sendQuote(actor: ReservationActor, branchId: string, enquiryId: string) {
  const branch = await loadBranch(actor, branchId);
  const enquiry = await loadEnquiry(branchId, enquiryId);
  const quote = quoteOf(enquiry, setMenus(branch.settings));
  const body = `Quote: ${quote.menu} ${rupees(quote.perHead)} × ${enquiry.guests} = ${rupees(quote.total)} (incl. GST). Advance ${enquiry.advancePercent}%.`;
  const text = `Hi ${firstName(enquiry.name)}! Thanks for thinking of ${branch.restaurant} for your ${enquiry.title.toLowerCase()}. ${body.replace(/\.$/, "")} (${rupees(quote.advance)}) to confirm. Sharing the quote PDF here.`;

  await prisma.$transaction([
    prisma.enquiryMessage.create({ data: { enquiryId, direction: "out", kind: "quote", body, createdById: actor.userId } }),
    prisma.eventEnquiry.update({
      where: { id: enquiryId },
      data: {
        stage: enquiry.stage === "booked" ? "booked" : "quote_sent",
        quoteStatus: enquiry.quoteStatus === "accepted" ? "accepted" : "sent",
        quoteSentAt: new Date(),
        setMenu: quote.menu,
        perHead: quote.perHead,
        ...(!enquiry.repliedAt && { repliedAt: new Date() }),
        ...(!enquiry.owner && { ownerId: actor.userId }),
      },
    }),
  ]);
  return { enquiry: await fresh(branchId, enquiryId, branch.settings), whatsappUrl: enquiry.phone ? waLink(enquiry.phone, text) : null };
}

/** Mark lost (with the reason picked in the drawer). */
export async function markEnquiryLost(actor: ReservationActor, branchId: string, enquiryId: string) {
  const branch = await loadBranch(actor, branchId);
  await loadEnquiry(branchId, enquiryId);
  await prisma.eventEnquiry.update({ where: { id: enquiryId }, data: { stage: "lost" } });
  return fresh(branchId, enquiryId, branch.settings);
}

/** The quote as a one-page PDF. */
export async function quotePdf(actor: ReservationActor, branchId: string, enquiryId: string) {
  const branch = await loadBranch(actor, branchId);
  const enquiry = await loadEnquiry(branchId, enquiryId);
  const quote = quoteOf(enquiry, setMenus(branch.settings));

  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.12, 0.11, 0.17);
  const muted = rgb(0.42, 0.41, 0.47);
  // Helvetica has no ₹ glyph.
  const rs = (value: number) => `Rs ${Math.round(value).toLocaleString("en-IN")}`;
  let y = 780;
  const line = (text: string, size = 11, useBold = false, color = ink, x = 50) => {
    page.drawText(text, { x, y, size, font: useBold ? bold : font, color });
  };

  line(branch.restaurant, 20, true);
  y -= 18;
  line(branch.phone ?? "", 10, false, muted);
  y -= 40;
  line("Event quote", 16, true);
  y -= 24;
  for (const [label, value] of [
    ["For", enquiry.name],
    ["Event", enquiry.title],
    ["Date", enquiry.eventDate ?? "To be confirmed"],
    ["Guests", String(enquiry.guests)],
  ]) {
    line(label!, 11, false, muted);
    line(value!, 11, false, ink, 160);
    y -= 18;
  }
  y -= 20;
  page.drawLine({ start: { x: 50, y: y + 8 }, end: { x: 545, y: y + 8 }, thickness: 0.6, color: muted });
  y -= 12;
  for (const [label, value, strong] of [
    [`${quote.menu} (${rs(quote.perHead)} x ${enquiry.guests})`, rs(quote.subtotal), false],
    ["GST 5%", rs(quote.gst), false],
    ["Total", rs(quote.total), true],
    [`Advance to confirm (${enquiry.advancePercent}%)`, rs(quote.advance), true],
  ] as const) {
    line(label, 11, strong);
    const width = (strong ? bold : font).widthOfTextAtSize(value, 11);
    page.drawText(value, { x: 545 - width, y, size: 11, font: strong ? bold : font, color: ink });
    y -= 22;
  }
  y -= 20;
  line("The date is held once the advance is paid. Prices include GST at 5%.", 9, false, muted);

  const safe = enquiry.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase();
  return { bytes: Buffer.from(await pdf.save()), fileName: `quote-${safe}.pdf` };
}

/** Enquiry form settings. */
export async function saveEnquiryForm(actor: ReservationActor, branchId: string, input: EnquiryFormSettings) {
  const branch = await loadBranch(actor, branchId, true);
  await saveBranchSetting(branchId, branch.settings, "enquiryForm", input);
  return { enquiryForm: input };
}

// ─── Public form (no login) ───────────────────────────────────────────

async function publicBranch(branchId: string) {
  const branch = await prisma.branch.findFirst({
    where: { id: branchId, status: "active" },
    select: { id: true, organizationId: true, name: true, area: true, city: true, settings: true, organization: { select: { name: true } } },
  });
  if (!branch) throw new ReservationError("BRANCH_NOT_FOUND", "This enquiry link isn’t active", 404);
  return branch;
}

/** What the public enquiry form asks for. */
export async function getPublicEnquiryForm(branchId: string) {
  const branch = await publicBranch(branchId);
  const form = enquiryFormSettings(settingsOf(branch.settings));
  return { restaurant: branch.organization.name, place: branch.area ?? branch.city, fields: form.fields, replyTargetMinutes: form.replyTargetMinutes };
}

/** A guest sends a party / catering enquiry. */
export async function createPublicEnquiry(branchId: string, input: PublicEnquiryInput) {
  const branch = await publicBranch(branchId);
  const title = input.eventType === "Catering" ? `Catering for ${input.guests}` : input.eventType === "Corporate" ? `Team event for ${input.guests}` : `${input.eventType} for ${input.guests}`;
  const intro = [`Hi! ${title}${input.eventDate ? ` on ${input.eventDate}` : ""}.`, input.foodPreference ? `Food: ${input.foodPreference}.` : "", input.budget ? `Budget: ${input.budget}.` : "", input.notes ?? ""].filter(Boolean).join(" ");

  const enquiry = await prisma.eventEnquiry.create({
    data: {
      organizationId: branch.organizationId,
      branchId,
      name: input.name,
      phone: normalizePhone(input.phone),
      email: input.email,
      eventType: input.eventType,
      title,
      eventDate: input.eventDate ?? null,
      guests: input.guests,
      budget: input.budget,
      foodPreference: input.foodPreference,
      notes: input.notes,
      source: input.source,
      setMenu: defaultMenuFor(input.eventType),
      messages: { create: { direction: "in", body: intro } },
    },
    select: { id: true },
  });
  return { id: enquiry.id, restaurant: branch.organization.name };
}
