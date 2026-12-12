import { createPrismaClient } from "@morfikos/database";
import type {
  CreateCategoryInput,
  CreateCuisineInput,
  CreateMenuItemInput,
  ListMenuItemsQuery,
  ListMenuQuery,
  UpdateCategoryInput,
  UpdateCuisineInput,
  UpdateMenuItemInput,
  UpsertBranchMenuItemInput,
} from "@morfikos/validation";

import { MenuServiceErrorCode } from "@morfikos/auth";

import { isPrismaUniqueConstraintError } from "../../utils/prisma-errors.js";
import { deleteUpload, saveUpload } from "../../utils/storage.js";

/** Folder under uploads/ for dish photos. */
const MENU_IMAGE_FOLDER = "menu";

const prisma = createPrismaClient();

/**
 * Fields returned for categories and cuisines in API responses.
 */
const menuEntitySelect = {
  id: true,
  name: true,
  description: true,
  sortOrder: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} as const;

/**
 * Fields returned when a category or cuisine is deactivated.
 */
const menuStatusSelect = {
  id: true,
  isActive: true,
  updatedAt: true,
} as const;

/**
 * Represents errors that can occur during menu operations.
 */
export class MenuServiceError extends Error {
  /**
   * Creates a menu service error.
   *
   * @param code - The standardized error code.
   * @param message - A description of the error.
   */
  constructor(
    public readonly code: MenuServiceErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "MenuServiceError";
  }
}

/**
 * Ensures the organization exists and is active.
 *
 * @param organizationId - The organization ID.
 * @throws MenuServiceError If the organization does not exist or is inactive.
 */
async function assertActiveOrganization(organizationId: string) {
  const organization = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { status: true },
  });

  if (!organization || organization.status !== "active") {
    throw new MenuServiceError(
      MenuServiceErrorCode.ORGANIZATION_NOT_FOUND,
      "Active organization not found",
    );
  }
}

/**
 * Creates a menu category for an organization.
 *
 * @param data - The validated category details.
 * @returns The created category.
 * @throws MenuServiceError If the organization is inactive or the name is taken.
 */
export async function createCategory(data: CreateCategoryInput) {
  await assertActiveOrganization(data.organizationId);

  try {
    return await prisma.menuCategory.create({
      data: {
        organizationId: data.organizationId,
        name: data.name,
        description: data.description || null,
        sortOrder: data.sortOrder,
        isActive: data.isActive,
      },
      select: menuEntitySelect,
    });
  } catch (error: unknown) {
    if (isPrismaUniqueConstraintError(error)) {
      throw new MenuServiceError(
        MenuServiceErrorCode.CATEGORY_NAME_CONFLICT,
        "A category with this name already exists",
      );
    }

    throw error;
  }
}

/**
 * Retrieves a paginated list of menu categories for an organization.
 *
 * @param organizationId - The owning organization ID.
 * @param isActive - The active state to filter by, or undefined for all.
 * @param limit - The maximum number of categories to return.
 * @param offset - The number of categories to skip.
 * @returns The categories and pagination metadata.
 */
export async function listCategories(
  organizationId: string,
  isActive: ListMenuQuery["isActive"],
  limit: number,
  offset: number,
) {
  const where = {
    organizationId,
    ...(isActive !== undefined && { isActive }),
  };

  const [categories, total] = await Promise.all([
    prisma.menuCategory.findMany({
      where,
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      take: limit,
      skip: offset,
      select: { ...menuEntitySelect, items: { select: { id: true } }, itemLinks: { select: { menuItemId: true } } },
    }),
    prisma.menuCategory.count({ where }),
  ]);

  return {
    total,
    limit,
    offset,
    // dishCount: dishes whose main or extra category this is.
    categories: categories.map(({ items, itemLinks, ...category }) => ({
      ...category,
      dishCount: new Set([...items.map((item) => item.id), ...itemLinks.map((link) => link.menuItemId)]).size,
    })),
  };
}

/**
 * Updates the provided fields of a menu category.
 *
 * Fields not provided in the input are left unchanged.
 *
 * @param id - The category ID.
 * @param organizationId - The owning organization ID.
 * @param data - The validated fields to update.
 * @returns The updated category, or null if not found.
 * @throws MenuServiceError If the new name is already taken.
 */
export async function updateCategory(
  id: string,
  organizationId: string,
  data: UpdateCategoryInput,
) {
  const existing = await prisma.menuCategory.findFirst({
    where: { id, organizationId },
    select: { id: true },
  });

  if (!existing) {
    return null;
  }

  try {
    return await prisma.menuCategory.update({
      where: { id: existing.id },
      data: {
        ...(data.name !== undefined && { name: data.name }),
        ...(data.description !== undefined && {
          description: data.description || null,
        }),
        ...(data.sortOrder !== undefined && { sortOrder: data.sortOrder }),
        ...(data.isActive !== undefined && { isActive: data.isActive }),
      },
      select: menuEntitySelect,
    });
  } catch (error: unknown) {
    if (isPrismaUniqueConstraintError(error)) {
      throw new MenuServiceError(
        MenuServiceErrorCode.CATEGORY_NAME_CONFLICT,
        "A category with this name already exists",
      );
    }

    throw error;
  }
}

/**
 * Soft-deactivates a menu category without removing linked menu history.
 *
 * @param id - The category ID.
 * @param organizationId - The owning organization ID.
 * @returns The category status details, or null if not found.
 */
export async function deactivateCategory(
  id: string,
  organizationId: string,
  permanent = false,
) {
  const existing = await prisma.menuCategory.findFirst({
    where: { id, organizationId },
    select: menuStatusSelect,
  });

  if (!existing) {
    return null;
  }

  if (permanent) {
    // Only an empty category can be deleted; move its dishes first.
    const dishes = await prisma.menuItem.count({
      where: { OR: [{ categoryId: existing.id }, { categoryLinks: { some: { categoryId: existing.id } } }] },
    });

    if (dishes > 0) {
      throw new MenuServiceError(
        MenuServiceErrorCode.CATEGORY_NOT_EMPTY,
        "Categories with dishes in them can't be deleted. Move the dishes first.",
      );
    }

    await prisma.menuCategory.delete({ where: { id: existing.id } });
    return { id: existing.id, isActive: false, deleted: true, updatedAt: new Date() };
  }

  if (!existing.isActive) {
    return existing;
  }

  return prisma.menuCategory.update({
    where: { id: existing.id },
    data: { isActive: false },
    select: menuStatusSelect,
  });
}

/**
 * Creates a cuisine for an organization.
 *
 * @param data - The validated cuisine details.
 * @returns The created cuisine.
 * @throws MenuServiceError If the organization is inactive or the name is taken.
 */
export async function createCuisine(data: CreateCuisineInput) {
  await assertActiveOrganization(data.organizationId);

  try {
    return await prisma.cuisine.create({
      data: {
        organizationId: data.organizationId,
        name: data.name,
        description: data.description || null,
        sortOrder: data.sortOrder,
        isActive: data.isActive,
      },
      select: menuEntitySelect,
    });
  } catch (error: unknown) {
    if (isPrismaUniqueConstraintError(error)) {
      throw new MenuServiceError(
        MenuServiceErrorCode.CUISINE_NAME_CONFLICT,
        "A cuisine with this name already exists",
      );
    }

    throw error;
  }
}

/**
 * Retrieves a paginated list of cuisines for an organization.
 *
 * @param organizationId - The owning organization ID.
 * @param isActive - The active state to filter by, or undefined for all.
 * @param limit - The maximum number of cuisines to return.
 * @param offset - The number of cuisines to skip.
 * @returns The cuisines and pagination metadata.
 */
export async function listCuisines(
  organizationId: string,
  isActive: ListMenuQuery["isActive"],
  limit: number,
  offset: number,
) {
  const where = {
    organizationId,
    ...(isActive !== undefined && { isActive }),
  };

  const [cuisines, total] = await Promise.all([
    prisma.cuisine.findMany({
      where,
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      take: limit,
      skip: offset,
      select: menuEntitySelect,
    }),
    prisma.cuisine.count({ where }),
  ]);

  return { total, limit, offset, cuisines };
}

/**
 * Updates the provided fields of a cuisine.
 *
 * Fields not provided in the input are left unchanged.
 *
 * @param id - The cuisine ID.
 * @param organizationId - The owning organization ID.
 * @param data - The validated fields to update.
 * @returns The updated cuisine, or null if not found.
 * @throws MenuServiceError If the new name is already taken.
 */
export async function updateCuisine(
  id: string,
  organizationId: string,
  data: UpdateCuisineInput,
) {
  const existing = await prisma.cuisine.findFirst({
    where: { id, organizationId },
    select: { id: true },
  });

  if (!existing) {
    return null;
  }

  try {
    return await prisma.cuisine.update({
      where: { id: existing.id },
      data: {
        ...(data.name !== undefined && { name: data.name }),
        ...(data.description !== undefined && {
          description: data.description || null,
        }),
        ...(data.sortOrder !== undefined && { sortOrder: data.sortOrder }),
        ...(data.isActive !== undefined && { isActive: data.isActive }),
      },
      select: menuEntitySelect,
    });
  } catch (error: unknown) {
    if (isPrismaUniqueConstraintError(error)) {
      throw new MenuServiceError(
        MenuServiceErrorCode.CUISINE_NAME_CONFLICT,
        "A cuisine with this name already exists",
      );
    }

    throw error;
  }
}

/**
 * Soft-deactivates a cuisine without removing linked menu history.
 *
 * @param id - The cuisine ID.
 * @param organizationId - The owning organization ID.
 * @returns The cuisine status details, or null if not found.
 */
export async function deactivateCuisine(
  id: string,
  organizationId: string,
) {
  const existing = await prisma.cuisine.findFirst({
    where: { id, organizationId },
    select: menuStatusSelect,
  });

  if (!existing) {
    return null;
  }

  if (!existing.isActive) {
    return existing;
  }

  return prisma.cuisine.update({
    where: { id: existing.id },
    data: { isActive: false },
    select: menuStatusSelect,
  });
}

/**
 * Whether a unique-constraint error is about the dish code (not the name).
 *
 * @param error - The Prisma error.
 * @returns True when the code is already taken.
 */
function isCodeConflict(error: unknown): boolean {
  const target = (error as { meta?: { target?: unknown } }).meta?.target;
  return Array.isArray(target) ? target.includes("code") : String(target ?? "").includes("code");
}

/**
 * Checks that every category exists in the organization and is active.
 *
 * @param organizationId - The organization.
 * @param categoryIds - The categories a dish should show under.
 * @throws MenuServiceError If any category is missing or hidden.
 */
async function assertCategories(organizationId: string, categoryIds: string[]) {
  const found = await prisma.menuCategory.count({
    where: { id: { in: categoryIds }, organizationId, isActive: true },
  });

  if (found !== new Set(categoryIds).size) {
    throw new MenuServiceError(MenuServiceErrorCode.CATEGORY_NOT_FOUND, "Active category not found");
  }
}

/**
 * Checks the dishes picked for a combo: they belong to the organization,
 * aren't combos themselves and aren't the combo.
 *
 * @param organizationId - The organization.
 * @param comboItems - The dishes in the combo.
 * @param comboId - The combo being edited, or null when creating.
 * @throws MenuServiceError If a dish can't be part of the combo.
 */
async function assertComboItems(organizationId: string, comboItems: { itemId: string }[], comboId: string | null) {
  if (comboItems.length === 0) {
    return;
  }

  if (comboId && comboItems.some((entry) => entry.itemId === comboId)) {
    throw new MenuServiceError(MenuServiceErrorCode.INVALID_COMBO, "A combo can't include itself");
  }

  const dishes = await prisma.menuItem.findMany({
    where: { id: { in: comboItems.map((entry) => entry.itemId) }, organizationId },
    select: { id: true, isCombo: true },
  });

  if (dishes.length !== comboItems.length) {
    throw new MenuServiceError(MenuServiceErrorCode.MENU_ITEM_NOT_FOUND, "A dish in the combo was not found");
  }

  if (dishes.some((dish) => dish.isCombo)) {
    throw new MenuServiceError(MenuServiceErrorCode.INVALID_COMBO, "A combo can't include another combo");
  }
}

/**
 * Fields returned for menu items in API responses.
 */
const menuItemSelect = {
  id: true,
  name: true,
  code: true,
  description: true,
  category: { select: { id: true, name: true } },
  gst: true,
  hsn: true,
  imageUrl: true,
  imageUrls: true,
  isVeg: true,
  isJain: true,
  isEgg: true,
  isCombo: true,
  isRecommended: true,
  allergens: true,
  preparationTime: true,
  kitchenStation: true,
  sortOrder: true,
  categoryLinks: {
    orderBy: { createdAt: "asc" },
    select: { category: { select: { id: true, name: true } } },
  },
  comboItems: {
    orderBy: { sortOrder: "asc" },
    select: { itemId: true, quantity: true, item: { select: { name: true } } },
  },
  timingEnabled: true,
  availableDays: true,
  availableTimeStart: true,
  availableTimeEnd: true,
  isActive: true,
  variants: {
    orderBy: { sortOrder: "asc" },
    select: {
      id: true,
      name: true,
      extraPrice: true,
      dineInAvailable: true,
      parcelAvailable: true,
      deliveryAvailable: true,
    },
  },
  addons: {
    orderBy: { sortOrder: "asc" },
    select: { id: true, name: true, price: true, isVeg: true },
  },
  createdAt: true,
  updatedAt: true,
} as const;

/**
 * Branch-level fields of a menu item (price, availability and channels).
 */
const branchItemSelect = {
  menuItemId: true,
  price: true,
  costPrice: true,
  comparePrice: true,
  deliveryPrice: true,
  isAvailable: true,
  dineInAvailable: true,
  parcelAvailable: true,
  deliveryAvailable: true,
  maxQuantityPerOrder: true,
} as const;

/**
 * A Prisma Decimal value, typed structurally so the Prisma namespace
 * does not need to be imported.
 */
type DecimalValue = { toNumber(): number };

/**
 * Branch-level menu item fields as selected by {@link branchItemSelect}.
 */
type BranchItemRecord = {
  price: DecimalValue;
  costPrice: DecimalValue | null;
  comparePrice: DecimalValue | null;
  deliveryPrice: DecimalValue | null;
  isAvailable: boolean;
  dineInAvailable: boolean;
  parcelAvailable: boolean;
  deliveryAvailable: boolean;
  maxQuantityPerOrder: number | null;
};

/**
 * Converts a Prisma Decimal to a JSON-friendly number.
 *
 * @param value - The Decimal value, or null.
 * @returns The numeric value, or null.
 */
function decimalToNumber(value: DecimalValue | null): number | null {
  return value === null ? null : value.toNumber();
}

/**
 * Serializes a menu item by converting its Decimal fields (GST, variant
 * extra prices and addon prices) to numbers.
 *
 * @param item - A menu item record selected with {@link menuItemSelect}.
 * @returns The menu item with numeric values.
 */
function serializeMenuItem<
  T extends {
    gst: DecimalValue;
    category: { id: string; name: string };
    categoryLinks: Array<{ category: { id: string; name: string } }>;
    comboItems: Array<{ itemId: string; quantity: number; item: { name: string } }>;
    variants: Array<{ extraPrice: DecimalValue }>;
    addons: Array<{ price: DecimalValue }>;
  },
>(item: T) {
  const { categoryLinks, comboItems, ...rest } = item;
  // The main category always counts, even if its link row is missing.
  const categories = [item.category, ...categoryLinks.map((link) => link.category).filter((category) => category.id !== item.category.id)];

  return {
    ...rest,
    categories,
    comboItems: comboItems.map((entry) => ({ itemId: entry.itemId, name: entry.item.name, quantity: entry.quantity })),
    gst: item.gst.toNumber(),
    variants: item.variants.map((variant) => ({
      ...variant,
      extraPrice: variant.extraPrice.toNumber(),
    })),
    addons: item.addons.map((addon) => ({
      ...addon,
      price: addon.price.toNumber(),
    })),
  };
}

/**
 * Serializes the branch-level fields of a menu item. An item that has not
 * been priced at the branch yet is reported as unpriced and unavailable.
 *
 * @param branchItem - The branch entry, or undefined if not priced there.
 * @param includeCostPrice - Whether the cost price may be returned.
 * @returns The branch price, availability and ordering channels.
 */
function serializeBranchFields(
  branchItem: BranchItemRecord | undefined,
  includeCostPrice: boolean,
) {
  return {
    price: branchItem ? branchItem.price.toNumber() : null,
    comparePrice: branchItem ? decimalToNumber(branchItem.comparePrice) : null,
    deliveryPrice: branchItem ? decimalToNumber(branchItem.deliveryPrice) : null,
    // Cost price is margin data, so only owners and managers see it.
    ...(includeCostPrice && {
      costPrice: branchItem ? decimalToNumber(branchItem.costPrice) : null,
    }),
    isAvailable: branchItem?.isAvailable ?? false,
    dineInAvailable: branchItem?.dineInAvailable ?? false,
    parcelAvailable: branchItem?.parcelAvailable ?? false,
    deliveryAvailable: branchItem?.deliveryAvailable ?? false,
    maxQuantityPerOrder: branchItem?.maxQuantityPerOrder ?? null,
  };
}

/**
 * Creates a menu item, with its variants and addons, under an active
 * category of the organization.
 *
 * @param data - The validated menu item details.
 * @returns The created menu item.
 * @throws MenuServiceError If the organization or category is not found,
 * or an item with the same name exists in the category.
 */
export async function createMenuItem(data: CreateMenuItemInput) {
  await assertActiveOrganization(data.organizationId);

  // The main category comes first; the rest are extra places it shows.
  const categoryIds = [data.categoryId, ...(data.categoryIds ?? []).filter((id) => id !== data.categoryId)];
  await assertCategories(data.organizationId, categoryIds);
  const comboItems = data.isCombo ? data.comboItems : [];
  await assertComboItems(data.organizationId, comboItems, null);
  const imageUrls = data.imageUrls ?? (data.imageUrl ? [data.imageUrl] : []);

  try {
    // Nested creates keep the item, its variants and addons atomic.
    const item = await prisma.menuItem.create({
      data: {
        organizationId: data.organizationId,
        categoryId: data.categoryId,
        name: data.name,
        code: data.code ?? null,
        description: data.description || null,
        gst: data.gst,
        hsn: data.hsn,
        imageUrl: imageUrls[0] ?? null,
        imageUrls,
        // An egg dish is never marked veg.
        isVeg: data.isEgg ? false : data.isVeg,
        isJain: data.isJain,
        isEgg: data.isEgg,
        isCombo: data.isCombo,
        isRecommended: data.isRecommended,
        allergens: data.allergens,
        preparationTime: data.preparationTime ?? null,
        kitchenStation: data.kitchenStation,
        sortOrder: data.sortOrder,
        timingEnabled: data.timingEnabled,
        availableDays: data.availableDays,
        // Times only apply when timing restrictions are enabled.
        availableTimeStart: data.timingEnabled ? (data.availableTimeStart ?? null) : null,
        availableTimeEnd: data.timingEnabled ? (data.availableTimeEnd ?? null) : null,
        isActive: data.isActive,
        variants: {
          create: data.variants.map((variant, index) => ({
            ...variant,
            sortOrder: index,
          })),
        },
        addons: {
          create: data.addons.map((addon, index) => ({
            ...addon,
            sortOrder: index,
          })),
        },
        categoryLinks: { create: categoryIds.map((categoryId) => ({ categoryId })) },
        comboItems: {
          create: comboItems.map((entry, index) => ({ itemId: entry.itemId, quantity: entry.quantity, sortOrder: index })),
        },
      },
      select: menuItemSelect,
    });

    return serializeMenuItem(item);
  } catch (error: unknown) {
    if (isPrismaUniqueConstraintError(error)) {
      throw new MenuServiceError(
        MenuServiceErrorCode.MENU_ITEM_NAME_CONFLICT,
        isCodeConflict(error)
          ? "Another dish already uses this code"
          : "A menu item with this name already exists in this category",
      );
    }

    throw error;
  }
}

/**
 * Updates the provided fields of a menu item.
 *
 * Fields not provided are left unchanged. When `variants` or `addons` are
 * provided they replace the item's existing lists. Timing is validated
 * against the merged (stored + provided) values, and times are cleared
 * when timing is disabled.
 *
 * @param id - The menu item ID.
 * @param organizationId - The owning organization ID.
 * @param data - The validated fields to update.
 * @returns The updated menu item, or null if not found.
 * @throws MenuServiceError If the new category is not found, timing is
 * incomplete, or the new name is already taken in the category.
 */
export async function updateMenuItem(
  id: string,
  organizationId: string,
  data: UpdateMenuItemInput,
) {
  const existing = await prisma.menuItem.findFirst({
    where: { id, organizationId },
    select: {
      id: true,
      categoryId: true,
      isVeg: true,
      isEgg: true,
      isCombo: true,
      imageUrl: true,
      imageUrls: true,
      timingEnabled: true,
      availableTimeStart: true,
      availableTimeEnd: true,
    },
  });

  if (!existing) {
    return null;
  }

  // Categories: the main one stays first. Sending only categoryIds keeps
  // the main category if it's still picked, else the first picked becomes main.
  let mainCategoryId = data.categoryId ?? existing.categoryId;
  let categoryIds: string[] | undefined;

  if (data.categoryIds !== undefined) {
    if (data.categoryId === undefined && !data.categoryIds.includes(mainCategoryId)) {
      mainCategoryId = data.categoryIds[0]!;
    }
    categoryIds = [mainCategoryId, ...data.categoryIds.filter((categoryId) => categoryId !== mainCategoryId)];
  } else if (data.categoryId !== undefined) {
    categoryIds = [data.categoryId];
  }

  if (categoryIds) {
    await assertCategories(organizationId, categoryIds);
  }

  const isCombo = data.isCombo ?? existing.isCombo;
  const comboItems = data.comboItems !== undefined || data.isCombo === false ? (isCombo ? (data.comboItems ?? []) : []) : undefined;

  if (comboItems) {
    await assertComboItems(organizationId, comboItems, existing.id);
  }

  // Photos: the gallery and the main photo (first one) stay in step.
  let imageUrls: string[] | undefined;

  if (data.imageUrls !== undefined) {
    imageUrls = data.imageUrls;
  } else if (data.imageUrl !== undefined) {
    imageUrls = data.imageUrl === null ? [] : [data.imageUrl, ...existing.imageUrls.filter((url) => url !== data.imageUrl && url !== existing.imageUrl)];
  }

  const isEgg = data.isEgg ?? existing.isEgg;

  const timingEnabled = data.timingEnabled ?? existing.timingEnabled;
  const availableTimeStart =
    data.availableTimeStart !== undefined
      ? data.availableTimeStart
      : existing.availableTimeStart;
  const availableTimeEnd =
    data.availableTimeEnd !== undefined
      ? data.availableTimeEnd
      : existing.availableTimeEnd;

  if (timingEnabled && (!availableTimeStart || !availableTimeEnd)) {
    throw new MenuServiceError(
      MenuServiceErrorCode.INVALID_ITEM_TIMING,
      "availableTimeStart and availableTimeEnd are required when timingEnabled is true",
    );
  }

  try {
    const item = await prisma.menuItem.update({
      where: { id: existing.id },
      data: {
        ...(categoryIds && {
          categoryId: mainCategoryId,
          categoryLinks: { deleteMany: {}, create: categoryIds.map((categoryId) => ({ categoryId })) },
        }),
        ...(data.name !== undefined && { name: data.name }),
        ...(data.code !== undefined && { code: data.code }),
        ...(data.description !== undefined && {
          description: data.description || null,
        }),
        ...(data.gst !== undefined && { gst: data.gst }),
        ...(data.hsn !== undefined && { hsn: data.hsn }),
        ...(imageUrls && { imageUrls, imageUrl: imageUrls[0] ?? null }),
        ...(data.isVeg !== undefined && { isVeg: data.isVeg }),
        // An egg dish is never marked veg.
        ...(isEgg && { isVeg: false }),
        ...(data.isEgg !== undefined && { isEgg: data.isEgg }),
        ...(data.isCombo !== undefined && { isCombo: data.isCombo }),
        ...(comboItems && {
          comboItems: {
            deleteMany: {},
            create: comboItems.map((entry, index) => ({ itemId: entry.itemId, quantity: entry.quantity, sortOrder: index })),
          },
        }),
        ...(data.isJain !== undefined && { isJain: data.isJain }),
        ...(data.isRecommended !== undefined && {
          isRecommended: data.isRecommended,
        }),
        ...(data.allergens !== undefined && { allergens: data.allergens }),
        ...(data.preparationTime !== undefined && {
          preparationTime: data.preparationTime,
        }),
        ...(data.kitchenStation !== undefined && {
          kitchenStation: data.kitchenStation,
        }),
        ...(data.sortOrder !== undefined && { sortOrder: data.sortOrder }),
        ...(data.availableDays !== undefined && {
          availableDays: data.availableDays,
        }),
        ...(data.isActive !== undefined && { isActive: data.isActive }),
        // Always write the resolved timing so times are cleared when disabled.
        timingEnabled,
        availableTimeStart: timingEnabled ? availableTimeStart : null,
        availableTimeEnd: timingEnabled ? availableTimeEnd : null,
        // Sent lists replace the existing ones within the same update.
        ...(data.variants !== undefined && {
          variants: {
            deleteMany: {},
            create: data.variants.map((variant, index) => ({
              ...variant,
              sortOrder: index,
            })),
          },
        }),
        ...(data.addons !== undefined && {
          addons: {
            deleteMany: {},
            create: data.addons.map((addon, index) => ({
              ...addon,
              sortOrder: index,
            })),
          },
        }),
      },
      select: menuItemSelect,
    });

    // Photos taken out of the gallery are removed from storage.
    if (imageUrls) {
      const removed = new Set([...existing.imageUrls, ...(existing.imageUrl ? [existing.imageUrl] : [])]);
      imageUrls.forEach((url) => removed.delete(url));
      await Promise.all([...removed].map((url) => deleteUpload(url)));
    }

    return serializeMenuItem(item);
  } catch (error: unknown) {
    if (isPrismaUniqueConstraintError(error)) {
      throw new MenuServiceError(
        MenuServiceErrorCode.MENU_ITEM_NAME_CONFLICT,
        isCodeConflict(error)
          ? "Another dish already uses this code"
          : "A menu item with this name already exists in this category",
      );
    }

    throw error;
  }
}

/**
 * Retrieves a paginated list of menu items for an organization, ordered
 * by category and item sort order.
 *
 * When a branch is given, each item also carries that branch's price,
 * availability and ordering channels.
 *
 * @param organizationId - The owning organization ID.
 * @param query - Validated filters and pagination.
 * @param includeCostPrice - Whether branch cost prices may be returned.
 * @returns The menu items and pagination metadata.
 */
export async function listMenuItems(
  organizationId: string,
  query: ListMenuItemsQuery,
  includeCostPrice: boolean,
) {
  const where = {
    organizationId,
    // A dish shows under its main category and every extra one.
    ...(query.categoryId !== undefined && {
      OR: [{ categoryId: query.categoryId }, { categoryLinks: { some: { categoryId: query.categoryId } } }],
    }),
    ...(query.isActive !== undefined && { isActive: query.isActive }),
  };

  const [items, total] = await Promise.all([
    prisma.menuItem.findMany({
      where,
      orderBy: [
        { category: { sortOrder: "asc" } },
        { sortOrder: "asc" },
        { name: "asc" },
      ],
      take: query.limit,
      skip: query.offset,
      select: menuItemSelect,
    }),
    prisma.menuItem.count({ where }),
  ]);

  const { branchId } = query;

  if (branchId === undefined) {
    return {
      total,
      limit: query.limit,
      offset: query.offset,
      items: items.map((item) => serializeMenuItem(item)),
    };
  }

  const branchItems = await prisma.branchMenuItem.findMany({
    where: {
      branchId,
      menuItemId: { in: items.map((item) => item.id) },
    },
    select: branchItemSelect,
  });

  const branchItemsByMenuItemId = new Map(
    branchItems.map((branchItem) => [branchItem.menuItemId, branchItem]),
  );

  return {
    total,
    limit: query.limit,
    offset: query.offset,
    branchId,
    items: items.map((item) => ({
      ...serializeMenuItem(item),
      ...serializeBranchFields(
        branchItemsByMenuItemId.get(item.id),
        includeCostPrice,
      ),
    })),
  };
}

/**
 * Saves an uploaded dish photo and makes it the menu item's image. The
 * previous photo is deleted if it was an upload.
 *
 * @param id - The menu item ID.
 * @param organizationId - The owning organization ID.
 * @param image - The image file contents (already checked to be JPG/PNG/WebP).
 * @param extension - The file extension for the detected image type.
 * @param includeCostPrice - Whether branch cost prices may be returned.
 * @returns The updated menu item with branch prices, or null if not found.
 */
export async function setMenuItemImage(
  id: string,
  organizationId: string,
  image: Buffer,
  extension: string,
  includeCostPrice: boolean,
) {
  const existing = await prisma.menuItem.findFirst({
    where: { id, organizationId },
    select: { id: true, imageUrl: true, imageUrls: true },
  });

  if (!existing) {
    return null;
  }

  const imageUrl = await saveUpload(image, MENU_IMAGE_FOLDER, extension);
  // The new photo replaces the main one; the rest of the gallery stays.
  const imageUrls = [imageUrl, ...existing.imageUrls.filter((url) => url !== existing.imageUrl)].slice(0, 8);

  await prisma.menuItem.update({ where: { id: existing.id }, data: { imageUrl, imageUrls } });
  await deleteUpload(existing.imageUrl);

  return getMenuItem(id, organizationId, includeCostPrice);
}

/**
 * Retrieves a menu item with its price at every branch.
 *
 * @param id - The menu item ID.
 * @param organizationId - The owning organization ID.
 * @param includeCostPrice - Whether branch cost prices may be returned.
 * @returns The menu item with branch prices, or null if not found.
 */
export async function getMenuItem(
  id: string,
  organizationId: string,
  includeCostPrice: boolean,
) {
  const item = await prisma.menuItem.findFirst({
    where: { id, organizationId },
    select: {
      ...menuItemSelect,
      branchItems: {
        orderBy: { createdAt: "asc" },
        select: {
          ...branchItemSelect,
          branchId: true,
          branch: { select: { name: true } },
        },
      },
    },
  });

  if (!item) {
    return null;
  }

  const { branchItems, ...itemData } = item;

  return {
    ...serializeMenuItem(itemData),
    branchPrices: branchItems.map((branchItem) => ({
      branchId: branchItem.branchId,
      branchName: branchItem.branch.name,
      ...serializeBranchFields(branchItem, includeCostPrice),
    })),
  };
}

/**
 * Sets the branch-specific price, availability and ordering channels of a
 * menu item.
 *
 * Creates the branch entry on first use and updates it afterwards.
 * Fields not provided on update are left unchanged.
 *
 * @param branchId - The branch ID.
 * @param itemId - The menu item ID.
 * @param organizationId - The owning organization ID.
 * @param data - The validated branch pricing details.
 * @returns The menu item with its branch price and availability.
 * @throws MenuServiceError If the branch or menu item is not found.
 */
export async function upsertBranchMenuItem(
  branchId: string,
  itemId: string,
  organizationId: string,
  data: UpsertBranchMenuItemInput,
) {
  const branch = await prisma.branch.findFirst({
    where: { id: branchId, organizationId, status: "active" },
    select: { id: true },
  });

  if (!branch) {
    throw new MenuServiceError(
      MenuServiceErrorCode.BRANCH_NOT_FOUND,
      "Active branch not found",
    );
  }

  const item = await prisma.menuItem.findFirst({
    where: { id: itemId, organizationId },
    select: { id: true, name: true },
  });

  if (!item) {
    throw new MenuServiceError(
      MenuServiceErrorCode.MENU_ITEM_NOT_FOUND,
      "Menu item not found",
    );
  }

  const branchItem = await prisma.branchMenuItem.upsert({
    where: {
      branchId_menuItemId: { branchId: branch.id, menuItemId: item.id },
    },
    create: {
      branchId: branch.id,
      menuItemId: item.id,
      price: data.price,
      costPrice: data.costPrice ?? null,
      comparePrice: data.comparePrice ?? null,
      deliveryPrice: data.deliveryPrice ?? null,
      isAvailable: data.isAvailable ?? true,
      dineInAvailable: data.dineInAvailable ?? true,
      parcelAvailable: data.parcelAvailable ?? true,
      deliveryAvailable: data.deliveryAvailable ?? true,
      maxQuantityPerOrder: data.maxQuantityPerOrder ?? null,
    },
    update: {
      price: data.price,
      ...(data.costPrice !== undefined && { costPrice: data.costPrice }),
      ...(data.comparePrice !== undefined && { comparePrice: data.comparePrice }),
      ...(data.deliveryPrice !== undefined && { deliveryPrice: data.deliveryPrice }),
      // A manager's choice overrides auto-86 (it won't switch the dish back on).
      ...(data.isAvailable !== undefined && { isAvailable: data.isAvailable, autoUnavailableAt: null }),
      ...(data.dineInAvailable !== undefined && {
        dineInAvailable: data.dineInAvailable,
      }),
      ...(data.parcelAvailable !== undefined && {
        parcelAvailable: data.parcelAvailable,
      }),
      ...(data.deliveryAvailable !== undefined && {
        deliveryAvailable: data.deliveryAvailable,
      }),
      ...(data.maxQuantityPerOrder !== undefined && {
        maxQuantityPerOrder: data.maxQuantityPerOrder,
      }),
    },
    select: { ...branchItemSelect, updatedAt: true },
  });

  return {
    id: item.id,
    name: item.name,
    branchId: branch.id,
    branchPrice: branchItem.price.toNumber(),
    ...serializeBranchFields(branchItem, true),
    updatedAt: branchItem.updatedAt,
  };
}

/** Timezone used when a branch has an invalid timezone configured. */
const FALLBACK_TIMEZONE = "Asia/Kolkata";

/**
 * Returns the current weekday ("mon".."sun") and time ("HH:mm") in a
 * branch's timezone.
 *
 * @param timezone - The branch's IANA timezone, e.g. "Asia/Kolkata".
 * @param now - The current instant.
 * @returns The local weekday and time of day.
 */
function getBranchClock(timezone: string, now: Date) {
  let formatter: Intl.DateTimeFormat;

  try {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
  } catch {
    // An unknown timezone throws a RangeError; fall back to the default.
    return getBranchClock(FALLBACK_TIMEZONE, now);
  }

  const parts = formatter.formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((entry) => entry.type === type)?.value ?? "";

  return {
    day: part("weekday").toLowerCase(),
    time: `${part("hour")}:${part("minute")}`,
  };
}

/**
 * Checks whether a menu item can be ordered at the given local time.
 * Time windows that end before they start (e.g. 22:00–02:00) run past
 * midnight.
 *
 * @param item - The item's timing settings.
 * @param clock - The branch's current weekday and time.
 * @returns True if the item is orderable now.
 */
function isWithinItemTiming(
  item: {
    timingEnabled: boolean;
    availableDays: string[];
    availableTimeStart: string | null;
    availableTimeEnd: string | null;
  },
  clock: { day: string; time: string },
): boolean {
  if (!item.timingEnabled) {
    return true;
  }

  if (!item.availableDays.includes(clock.day)) {
    return false;
  }

  const { availableTimeStart: start, availableTimeEnd: end } = item;

  if (!start || !end) {
    return true;
  }

  return start <= end
    ? clock.time >= start && clock.time < end
    : clock.time >= start || clock.time < end;
}

/**
 * Retrieves the guest-facing dine-in menu for the branch a table QR code
 * belongs to.
 *
 * Only active categories and active items that are priced, available and
 * dine-in enabled at that branch, and within their timing window, are
 * returned. Categories left without items are omitted.
 *
 * @param qrCode - The table's QR code.
 * @returns The branch, table and categorized menu items.
 * @throws MenuServiceError If the QR code does not map to an active table
 * in an active branch and organization.
 */
export async function getPublicMenu(qrCode: string) {
  const table = await prisma.diningTable.findUnique({
    where: { qrCode },
    select: {
      id: true,
      name: true,
      isActive: true,
      branch: {
        select: {
          id: true,
          name: true,
          status: true,
          timezone: true,
          organizationId: true,
          organization: { select: { status: true } },
        },
      },
    },
  });

  if (
    !table ||
    !table.isActive ||
    table.branch.status !== "active" ||
    table.branch.organization.status !== "active"
  ) {
    throw new MenuServiceError(
      MenuServiceErrorCode.TABLE_NOT_FOUND,
      "Table not found",
    );
  }

  const { branch } = table;

  return {
    branch: { id: branch.id, name: branch.name },
    table: { id: table.id, name: table.name },
    categories: await buildPublicMenu(branch, true),
  };
}

/**
 * The menu of an active branch for the main menu QR (no table): every dish
 * on the menu, priced and in stock at the branch, in any channel. Read-only.
 *
 * @param branchId - The branch.
 * @returns The branch and its categorized dishes.
 * @throws MenuServiceError If the branch or organization isn't active.
 */
export async function getPublicBranchMenu(branchId: string) {
  const branch = await prisma.branch.findFirst({
    where: { id: branchId, status: "active", organization: { status: "active" } },
    select: { id: true, name: true, timezone: true, organizationId: true, organization: { select: { name: true } } },
  });

  if (!branch) {
    throw new MenuServiceError(MenuServiceErrorCode.BRANCH_NOT_FOUND, "Menu not found");
  }

  return {
    branch: { id: branch.id, name: branch.name },
    restaurant: branch.organization.name,
    categories: await buildPublicMenu(branch, false),
  };
}

/**
 * Builds the guest menu of a branch by category: active dishes priced and
 * in stock at the branch (dine-in enabled when dineInOnly), within their
 * timing window. Categories without dishes are left out.
 *
 * @param branch - The branch (id, organization and timezone).
 * @param dineInOnly - Only dine-in dishes and portions (table QR).
 * @returns The categories with their dishes.
 */
async function buildPublicMenu(branch: { id: string; organizationId: string; timezone: string }, dineInOnly: boolean) {
  const orderableItemWhere = {
    isActive: true,
    branchItems: {
      some: { branchId: branch.id, isAvailable: true, ...(dineInOnly && { dineInAvailable: true }) },
    },
  };

  const publicItemSelect = {
    id: true,
    name: true,
    description: true,
    imageUrl: true,
    imageUrls: true,
    isVeg: true,
    isJain: true,
    isEgg: true,
    isCombo: true,
    isRecommended: true,
    allergens: true,
    preparationTime: true,
    sortOrder: true,
    timingEnabled: true,
    availableDays: true,
    availableTimeStart: true,
    availableTimeEnd: true,
    comboItems: {
      orderBy: { sortOrder: "asc" as const },
      select: { quantity: true, item: { select: { name: true } } },
    },
    variants: {
      ...(dineInOnly && { where: { dineInAvailable: true } }),
      orderBy: { sortOrder: "asc" as const },
      select: { id: true, name: true, extraPrice: true },
    },
    addons: {
      orderBy: { sortOrder: "asc" as const },
      select: { id: true, name: true, price: true, isVeg: true },
    },
    branchItems: {
      where: { branchId: branch.id },
      select: {
        price: true,
        comparePrice: true,
        maxQuantityPerOrder: true,
      },
    },
  };

  // A dish shows under its main category and every extra one it's linked to.
  const categories = await prisma.menuCategory.findMany({
    where: {
      organizationId: branch.organizationId,
      isActive: true,
      OR: [
        { items: { some: orderableItemWhere } },
        { itemLinks: { some: { menuItem: orderableItemWhere } } },
      ],
    },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      items: { where: orderableItemWhere, select: publicItemSelect },
      itemLinks: {
        where: { menuItem: orderableItemWhere },
        select: { menuItem: { select: publicItemSelect } },
      },
    },
  });

  const clock = getBranchClock(branch.timezone, new Date());

  const menuCategories = categories
    .map((category) => {
      const byId = new Map(category.items.map((item) => [item.id, item]));
      category.itemLinks.forEach((link) => byId.set(link.menuItem.id, link.menuItem));
      const items = [...byId.values()].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));

      return {
        id: category.id,
        name: category.name,
        items: items
          .filter((item) => isWithinItemTiming(item, clock))
          .map((item) => {
            // The where clause guarantees exactly one entry for this branch.
            const branchItem = item.branchItems[0];

            return {
              id: item.id,
              name: item.name,
              description: item.description,
              imageUrl: item.imageUrl,
              imageUrls: item.imageUrls,
              price: branchItem ? branchItem.price.toNumber() : null,
              comparePrice: branchItem
                ? decimalToNumber(branchItem.comparePrice)
                : null,
              isVeg: item.isVeg,
              isJain: item.isJain,
              isEgg: item.isEgg,
              isRecommended: item.isRecommended,
              allergens: item.allergens,
              preparationTime: item.preparationTime,
              maxQuantityPerOrder: branchItem?.maxQuantityPerOrder ?? null,
              // Guests see what's inside a combo.
              comboItems: item.isCombo
                ? item.comboItems.map((entry) => ({ name: entry.item.name, quantity: entry.quantity }))
                : [],
              variants: item.variants.map((variant) => ({
                ...variant,
                extraPrice: variant.extraPrice.toNumber(),
              })),
              addons: item.addons.map((addon) => ({
                ...addon,
                price: addon.price.toNumber(),
              })),
            };
          }),
      };
    })
    .filter((category) => category.items.length > 0);

  return menuCategories;
}

/**
 * Checks whether an unknown value matches a known menu service error.
 *
 * @param error - The unknown value to validate.
 * @returns True if the value contains a recognized menu service error
 * code and a string message.
 */
export function isMenuServiceError(
  error: unknown,
): error is MenuServiceError {
  if (
    typeof error !== "object" ||
    error === null ||
    !("code" in error) ||
    !("message" in error)
  ) {
    return false;
  }

  return (
    typeof error.code === "string" &&
    typeof error.message === "string" &&
    Object.values(MenuServiceErrorCode).includes(
      error.code as MenuServiceErrorCode,
    )
  );
}
