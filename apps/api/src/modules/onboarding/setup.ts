import { prisma, type Prisma } from "@morfikos/database";
import type { SetupCafeInput, SetupMenuInput, SetupPaymentsInput, SetupTablesInput, SetupTeamInput } from "@morfikos/validation";
import { isPrismaUniqueConstraintError } from "../../utils/prisma-errors.js";
import { ensureStaffRoles } from "../staff/access.js";
import { createStaff, StaffServiceError } from "../staff/service.js";
import { CAFE_TEMPLATE, RESTAURANT_SAC } from "./cafe-template.js";
import { OnboardingError } from "./errors.js";
import { ensureSubscription, trialStatus } from "./plans.js";

/** Who is setting up. */
export interface SetupActor {
  userId: string;
  role: string;
  organizationId: string;
  branchIds: string[];
}

/** The five steps, in order. 6 = done. */
const LAST_STEP = 5;
const DONE = 6;

/** Name of the extra table that takes walk-in and parcel orders by QR. */
const TAKEAWAY_TABLE = "Takeaway";

/** UPI handle → bank or app, to show whose UPI ID it is. */
const UPI_HANDLES: Record<string, string> = {
  okhdfcbank: "HDFC Bank",
  hdfcbank: "HDFC Bank",
  okaxis: "Axis Bank",
  axisbank: "Axis Bank",
  oksbi: "SBI",
  sbi: "SBI",
  okicici: "ICICI Bank",
  icici: "ICICI Bank",
  ybl: "PhonePe",
  ibl: "PhonePe",
  axl: "PhonePe",
  paytm: "Paytm",
  pthdfc: "Paytm",
  ptsbi: "Paytm",
  ptyes: "Paytm",
  ptaxis: "Paytm",
  upi: "BHIM",
  apl: "Amazon Pay",
  kotak: "Kotak Bank",
  yesbank: "Yes Bank",
  idfcbank: "IDFC First Bank",
  federal: "Federal Bank",
  indus: "IndusInd Bank",
  freecharge: "Freecharge",
  jupiteraxis: "Jupiter",
};

/**
 * Bank or app behind a UPI ID, from its handle.
 *
 * @param upiId - e.g. "cafe@okhdfcbank".
 * @returns e.g. "HDFC Bank", or null when the handle isn't known.
 */
export function upiBank(upiId: string | null | undefined): string | null {
  const handle = upiId?.split("@")[1]?.toLowerCase();
  return handle ? (UPI_HANDLES[handle] ?? null) : null;
}

/** Throws unless the actor is the owner. */
function assertOwner(actor: SetupActor) {
  if (actor.role !== "owner" && actor.role !== "admin") {
    throw new OnboardingError("FORBIDDEN", "Only the owner can set up the café.", 403);
  }
}

/** Branch settings JSON as an object. */
function settingsOf(value: Prisma.JsonValue | null): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/**
 * The wizard's progress row, created on first visit. Its outlet is the one
 * made at sign-up, or the organization's first active outlet.
 */
async function ensureOnboarding(organizationId: string) {
  const existing = await prisma.onboarding.findUnique({ where: { organizationId } });
  if (existing?.branchId) return existing;

  const branch = await prisma.branch.findFirst({ where: { organizationId, status: "active" }, orderBy: { createdAt: "asc" }, select: { id: true } });
  if (!branch) throw new OnboardingError("NO_OUTLET", "This account has no active outlet to set up.", 404);

  return prisma.onboarding.upsert({
    where: { organizationId },
    create: { organizationId, branchId: branch.id },
    update: { branchId: branch.id },
  });
}

/** Records a step as done (or skipped) and moves the wizard on. */
async function completeStep(organizationId: string, step: number, how: "done" | "skipped") {
  const onboarding = await ensureOnboarding(organizationId);
  const completed = new Set(onboarding.completedSteps);
  const skipped = new Set(onboarding.skippedSteps);

  if (how === "done") {
    completed.add(step);
    skipped.delete(step);
  } else if (!completed.has(step)) {
    skipped.add(step);
  }

  await prisma.onboarding.update({
    where: { organizationId },
    data: {
      completedSteps: [...completed].sort(),
      skippedSteps: [...skipped].sort(),
      step: Math.max(onboarding.step, Math.min(step + 1, step === LAST_STEP ? DONE : LAST_STEP)),
      ...(step === LAST_STEP && { finishedAt: new Date() }),
    },
  });
}

/**
 * Everything the setup wizard shows: progress, the saved answers of each
 * step and the trial countdown.
 *
 * @param actor - The owner.
 * @returns The wizard state.
 */
export async function getSetup(actor: SetupActor) {
  assertOwner(actor);
  const onboarding = await ensureOnboarding(actor.organizationId);
  const branchId = onboarding.branchId!;

  const [organization, branch, subscription, payment, tables, dishes, invited] = await Promise.all([
    prisma.organization.findUniqueOrThrow({ where: { id: actor.organizationId }, select: { name: true, businessType: true } }),
    prisma.branch.findUniqueOrThrow({ where: { id: branchId }, select: { name: true, area: true, address: true, city: true, state: true, gstin: true, settings: true } }),
    ensureSubscription(actor.organizationId),
    prisma.paymentSettings.findUnique({ where: { branchId } }),
    prisma.diningTable.findMany({ where: { branchId, isActive: true }, select: { name: true, floor: { select: { name: true } } } }),
    prisma.menuItem.count({ where: { organizationId: actor.organizationId, isActive: true } }),
    prisma.membership.findMany({
      where: { organizationId: actor.organizationId, status: "active", userId: { not: actor.userId }, staffRoleId: { not: null } },
      orderBy: { createdAt: "asc" },
      select: { phone: true, pinHash: true, user: { select: { name: true } }, staffRole: { select: { key: true, name: true } } },
    }),
  ]);

  const settings = settingsOf(branch.settings);
  const hours = settingsOf((settings.businessHours ?? null) as Prisma.JsonValue);
  const methods = settingsOf((settings.paymentMethods ?? null) as Prisma.JsonValue);
  const diningTables = tables.filter((table) => table.name !== TAKEAWAY_TABLE);
  const areas = [...new Set(diningTables.map((table) => table.floor?.name).filter((name): name is string => Boolean(name)))];
  const done = onboarding.completedSteps.length;

  return {
    step: onboarding.step,
    completedSteps: onboarding.completedSteps,
    skippedSteps: onboarding.skippedSteps,
    percent: onboarding.finishedAt ? 100 : Math.round((done / LAST_STEP) * 100),
    finishedAt: onboarding.finishedAt?.toISOString() ?? null,
    branchId,
    trial: trialStatus(subscription),
    cafe: {
      name: organization.name,
      area: branch.area ?? "",
      address: branch.address,
      city: branch.city,
      state: branch.state,
      opensAt: typeof hours.open === "string" ? hours.open : "08:00",
      closesAt: typeof hours.close === "string" ? hours.close : "23:00",
      kind: organization.businessType || "Café",
      gstin: branch.gstin,
    },
    menu: {
      method: onboarding.menuMethod,
      files: onboarding.menuFiles,
      link: onboarding.menuLink,
      status: onboarding.menuStatus,
      dishes,
    },
    tables: {
      count: onboarding.tablesCount ?? (diningTables.length || 12),
      existing: diningTables.length,
      areas: onboarding.areas.length ? onboarding.areas : areas.length ? areas : ["Indoor"],
      takeaway: onboarding.takeaway,
    },
    team: {
      invited: onboarding.teamInvited,
      people: invited.map((member) => ({
        name: member.user.name,
        phone: member.phone,
        role: member.staffRole?.name ?? "Staff",
        hasPin: Boolean(member.pinHash),
      })),
    },
    payments: {
      upiId: payment?.upiVpa ?? "",
      upiBank: upiBank(payment?.upiVpa),
      cash: methods.cash !== false,
      upi: methods.upi !== false,
      card: methods.card === true,
      foodGst: typeof settings.foodGst === "string" ? settings.foodGst : "5",
    },
  };
}

/**
 * Step 1 · Your café: name, area, address, hours, kind of place and GSTIN.
 *
 * @throws OnboardingError When the GSTIN is used by another account.
 */
export async function saveCafe(actor: SetupActor, input: SetupCafeInput) {
  assertOwner(actor);
  const onboarding = await ensureOnboarding(actor.organizationId);
  const branch = await prisma.branch.findUniqueOrThrow({ where: { id: onboarding.branchId! }, select: { settings: true } });
  const outlets = await prisma.branch.count({ where: { organizationId: actor.organizationId, status: "active" } });
  const settings = settingsOf(branch.settings);

  try {
    await prisma.$transaction([
      prisma.organization.update({
        where: { id: actor.organizationId },
        data: {
          name: input.name,
          businessType: input.kind,
          ...(input.city !== undefined && { city: input.city }),
          ...(input.state !== undefined && { state: input.state }),
          ...(input.gstin && { gstin: input.gstin }),
        },
      }),
      prisma.branch.update({
        where: { id: onboarding.branchId! },
        data: {
          // A single outlet carries the café's name.
          ...(outlets <= 1 && { name: input.name }),
          area: input.area || null,
          address: input.address,
          ...(input.city !== undefined && { city: input.city }),
          ...(input.state !== undefined && { state: input.state }),
          gstin: input.gstin,
          settings: { ...settings, businessHours: { open: input.opensAt, close: input.closesAt } } as Prisma.InputJsonValue,
        },
      }),
    ]);
  } catch (error: unknown) {
    if (isPrismaUniqueConstraintError(error)) {
      throw new OnboardingError("GSTIN_TAKEN", "This GSTIN is already used by another Morfikos account.", 409);
    }
    throw error;
  }

  await completeStep(actor.organizationId, 1, "done");
  return getSetup(actor);
}

/**
 * Adds the 24-dish café template (categories, dishes and this outlet's
 * prices). Dishes that already exist are left as they are.
 *
 * @returns How many dishes were added.
 */
async function addCafeTemplate(organizationId: string, branchId: string, gst: number): Promise<number> {
  let added = 0;

  for (const [index, group] of CAFE_TEMPLATE.entries()) {
    const category = await prisma.menuCategory.upsert({
      where: { organizationId_name: { organizationId, name: group.category } },
      create: { organizationId, name: group.category, sortOrder: index },
      update: {},
      select: { id: true },
    });

    for (const [position, dish] of group.dishes.entries()) {
      const exists = await prisma.menuItem.findFirst({ where: { categoryId: category.id, name: dish.name }, select: { id: true } });
      if (exists) continue;

      await prisma.menuItem.create({
        data: {
          organizationId,
          categoryId: category.id,
          name: dish.name,
          description: dish.description,
          gst: gst,
          hsn: RESTAURANT_SAC,
          isVeg: dish.isVeg,
          isEgg: dish.isEgg ?? false,
          kitchenStation: dish.station,
          sortOrder: position,
          categoryLinks: { create: { categoryId: category.id } },
          branchItems: { create: { branchId, price: dish.price } },
        },
      });
      added += 1;
    }
  }

  return added;
}

/**
 * Step 2 · Add your menu: upload (files sent separately), Zomato/Swiggy
 * link, the café template, or later.
 */
export async function saveMenu(actor: SetupActor, input: SetupMenuInput) {
  assertOwner(actor);
  const onboarding = await ensureOnboarding(actor.organizationId);
  const branch = await prisma.branch.findUniqueOrThrow({ where: { id: onboarding.branchId! }, select: { settings: true } });
  const foodGst = settingsOf(branch.settings).foodGst;
  let status: string;

  switch (input.method) {
    case "upload":
      status = onboarding.menuFiles.length > 0 ? "received" : "waiting";
      break;
    case "link":
      status = "importing";
      break;
    case "template":
      await addCafeTemplate(actor.organizationId, onboarding.branchId!, foodGst === "18" ? 18 : foodGst === "none" ? 0 : 5);
      status = "added";
      break;
    default:
      status = "later";
  }

  await prisma.onboarding.update({
    where: { organizationId: actor.organizationId },
    data: { menuMethod: input.method, menuStatus: status, ...(input.method === "link" && { menuLink: input.link }) },
  });
  await completeStep(actor.organizationId, 2, "done");
  return getSetup(actor);
}

/**
 * Saves uploaded menu photos/PDFs for the Morfikos team to type in.
 *
 * @param actor - The owner.
 * @param urls - The stored files.
 * @returns All files received so far.
 */
export async function addMenuFiles(actor: SetupActor, urls: string[]) {
  assertOwner(actor);
  const onboarding = await ensureOnboarding(actor.organizationId);
  const files = [...onboarding.menuFiles, ...urls].slice(-20);

  await prisma.onboarding.update({
    where: { organizationId: actor.organizationId },
    data: { menuFiles: files, menuMethod: "upload", menuStatus: "received" },
  });

  return { files };
}

/**
 * Step 3 · Tables & QR codes: one floor per area, tables T1…Tn spread over
 * the areas (each with its own QR), and the takeaway QR. Existing tables
 * are kept; only missing ones are added.
 */
export async function saveTables(actor: SetupActor, input: SetupTablesInput) {
  assertOwner(actor);
  const onboarding = await ensureOnboarding(actor.organizationId);
  const branchId = onboarding.branchId!;

  const floors: { id: string; name: string }[] = [];
  for (const [index, name] of input.areas.entries()) {
    floors.push(
      await prisma.floor.upsert({
        where: { branchId_name: { branchId, name } },
        create: { branchId, name, sortOrder: index },
        update: { isActive: true },
        select: { id: true, name: true },
      }),
    );
  }

  const existing = await prisma.diningTable.findMany({ where: { branchId }, select: { name: true, isActive: true } });
  const names = new Set(existing.map((table) => table.name));
  const perArea = Math.ceil(input.count / floors.length);

  for (let number = 1; number <= input.count; number += 1) {
    const name = `T${number}`;
    if (names.has(name)) continue;
    const floor = floors[Math.min(floors.length - 1, Math.floor((number - 1) / perArea))]!;
    await prisma.diningTable.create({ data: { branchId, name, seats: 4, floorId: floor.id, sortOrder: number } });
  }

  if (input.takeaway && !names.has(TAKEAWAY_TABLE)) {
    await prisma.diningTable.create({ data: { branchId, name: TAKEAWAY_TABLE, seats: 1, sortOrder: 999 } });
  } else if (names.has(TAKEAWAY_TABLE)) {
    await prisma.diningTable.updateMany({ where: { branchId, name: TAKEAWAY_TABLE }, data: { isActive: input.takeaway } });
  }

  const total = await prisma.diningTable.count({ where: { branchId, isActive: true, name: { not: TAKEAWAY_TABLE } } });
  await prisma.branch.update({ where: { id: branchId }, data: { tables: total } });
  await prisma.onboarding.update({
    where: { organizationId: actor.organizationId },
    data: { tablesCount: input.count, areas: input.areas, takeaway: input.takeaway },
  });
  await completeStep(actor.organizationId, 3, "done");
  return getSetup(actor);
}

/**
 * Step 4 · Invite your team: adds each person with their role at this
 * outlet and a WhatsApp invite to set their 4-digit PIN.
 *
 * @returns The wizard state, the invite links and anyone who couldn't be added.
 */
export async function saveTeam(actor: SetupActor, input: SetupTeamInput) {
  assertOwner(actor);
  const onboarding = await ensureOnboarding(actor.organizationId);
  await ensureStaffRoles(actor.organizationId);

  const roles = await prisma.role.findMany({ where: { organizationId: actor.organizationId, key: { not: null } }, select: { id: true, key: true } });
  const roleId = new Map(roles.map((role) => [role.key, role.id]));
  const invites: { name: string; phone: string; role: string; whatsappUrl: string | null; inviteUrl: string | null }[] = [];
  const failed: { name: string; reason: string }[] = [];

  for (const person of input.people) {
    const id = roleId.get(person.role);
    if (!id) {
      failed.push({ name: person.name, reason: "Role not found" });
      continue;
    }

    try {
      const created = await createStaff(
        { userId: actor.userId, role: actor.role as never, organizationId: actor.organizationId, branchIds: actor.branchIds },
        {
          name: person.name,
          phone: person.phone,
          roleId: id,
          branchIds: [onboarding.branchId!],
          tableIds: [],
          features: null,
          shiftPreset: "custom",
          shiftStart: null,
          shiftEnd: null,
          expectedHours: null,
          workDays: [],
          salaryType: null,
          salary: null,
          overtimeRule: null,
          payMethod: null,
          pinMode: "invite",
        },
      );
      invites.push({ name: person.name, phone: person.phone, role: person.role, whatsappUrl: created.whatsappUrl, inviteUrl: created.inviteUrl });
    } catch (error: unknown) {
      if (error instanceof StaffServiceError) failed.push({ name: person.name, reason: error.message });
      else throw error;
    }
  }

  await prisma.onboarding.update({
    where: { organizationId: actor.organizationId },
    data: { teamInvited: { increment: invites.length } },
  });
  if (failed.length === 0) await completeStep(actor.organizationId, 4, "done");

  return { setup: await getSetup(actor), invites, failed };
}

/**
 * Step 5 · How guests pay: UPI ID, cash / UPI / card machine, GST on food.
 * Finishes the wizard.
 */
export async function savePayments(actor: SetupActor, input: SetupPaymentsInput) {
  assertOwner(actor);
  const onboarding = await ensureOnboarding(actor.organizationId);
  const branchId = onboarding.branchId!;
  const [branch, organization] = await Promise.all([
    prisma.branch.findUniqueOrThrow({ where: { id: branchId }, select: { settings: true } }),
    prisma.organization.findUniqueOrThrow({ where: { id: actor.organizationId }, select: { name: true } }),
  ]);

  if (input.upi && !input.upiId) {
    throw new OnboardingError("UPI_REQUIRED", "Add the UPI ID guests pay to, or switch UPI off.", 400);
  }

  const settings = settingsOf(branch.settings);
  await prisma.$transaction([
    prisma.paymentSettings.upsert({
      where: { branchId },
      create: { branchId, upiEnabled: input.upi && Boolean(input.upiId), upiVpa: input.upiId || null, payeeName: organization.name },
      update: { upiEnabled: input.upi && Boolean(input.upiId), upiVpa: input.upiId || null, payeeName: organization.name },
    }),
    prisma.branch.update({
      where: { id: branchId },
      data: { settings: { ...settings, paymentMethods: { cash: input.cash, upi: input.upi, card: input.card }, foodGst: input.foodGst } as Prisma.InputJsonValue },
    }),
  ]);

  await completeStep(actor.organizationId, 5, "done");
  return getSetup(actor);
}

/** "Skip for now" on a step. */
export async function skipStep(actor: SetupActor, step: number) {
  assertOwner(actor);
  await completeStep(actor.organizationId, step, "skipped");
  return getSetup(actor);
}

/** Opens a step from the left rail (or the "done" screen). */
export async function goToStep(actor: SetupActor, step: number) {
  assertOwner(actor);
  await ensureOnboarding(actor.organizationId);
  await prisma.onboarding.update({ where: { organizationId: actor.organizationId }, data: { step } });
  return getSetup(actor);
}

/** Result of the free address search. */
interface AddressHit {
  label: string;
  area: string;
  city: string;
  state: string;
  postcode: string;
}

/**
 * Address suggestions for "Full address", from OpenStreetMap (free).
 *
 * @param query - What the owner typed.
 * @returns Up to 5 addresses in India.
 */
export async function searchAddress(query: string): Promise<AddressHit[]> {
  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.search = new URLSearchParams({ q: query, format: "jsonv2", addressdetails: "1", countrycodes: "in", limit: "5" }).toString();

  const response = await fetch(url, {
    headers: { "User-Agent": "MorfikosRestaurantApp/1.0 (owner setup address search)", "Accept-Language": "en" },
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  if (!response?.ok) return [];

  const results = (await response.json().catch(() => [])) as { display_name: string; address?: Record<string, string> }[];
  return results.map((result) => {
    const address = result.address ?? {};
    const city = address.city ?? address.town ?? address.village ?? address.county ?? address.state_district ?? "";
    const locality = address.suburb ?? address.neighbourhood ?? address.quarter ?? address.city_district ?? "";
    return {
      label: result.display_name.replace(/, India$/, ""),
      area: [locality, city].filter(Boolean).join(", "),
      city,
      state: address.state ?? "",
      postcode: address.postcode ?? "",
    };
  });
}
