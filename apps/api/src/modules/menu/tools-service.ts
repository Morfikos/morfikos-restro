import ExcelJS from "exceljs";

import { createPrismaClient } from "@morfikos/database";
import { MenuServiceErrorCode } from "@morfikos/auth";
import type { BulkMenuItemsInput, BulkPriceUpdateInput, MenuImportQuery, PriceChangeInput } from "@morfikos/validation";

import { toCsv } from "../../utils/csv.js";
import { deleteUpload, detectImageType, MAX_IMAGE_BYTES, readUpload, saveUpload, UPLOADS_URL_PREFIX } from "../../utils/storage.js";
import { MenuServiceError } from "./service.js";

/**
 * Menu Master tools: reorder, duplicate, delete, bulk changes, price
 * updates, import/export and dish photos (free stock photos and AI).
 */

const prisma = createPrismaClient();

/** Folder under uploads/ for dish photos. */
const MENU_IMAGE_FOLDER = "menu";

/** Defaults for imported dishes when the file leaves them out. */
const IMPORT_DEFAULT_GST = 5;
/** SAC for restaurant service, used when a row has no HSN. */
const IMPORT_DEFAULT_HSN = "996331";
/** Most rows read from one import file. */
const MAX_IMPORT_ROWS = 1000;

/** Free, openly licensed photo search (no key). Only CC0 / public domain, so no credit is needed. */
const OPENVERSE_API = "https://api.openverse.org/v1/images/";
/** Free AI image generation (no key). */
const POLLINATIONS_API = "https://image.pollinations.ai/prompt/";
/** Sent to the free photo services so they can tell apps apart. */
const PHOTO_SERVICE_USER_AGENT = "MorfikosPOS/1.0 (menu photos)";

/**
 * Updates the order categories are shown in.
 *
 * @param organizationId - The organization.
 * @param ids - Category IDs, first shown first.
 * @returns How many categories were reordered.
 */
export async function reorderCategories(organizationId: string, ids: string[]) {
  const owned = await prisma.menuCategory.findMany({ where: { id: { in: ids }, organizationId }, select: { id: true } });
  const ownedIds = new Set(owned.map((category) => category.id));
  const ordered = ids.filter((id) => ownedIds.has(id));

  await prisma.$transaction(ordered.map((id, index) => prisma.menuCategory.update({ where: { id }, data: { sortOrder: index } })));

  return { reordered: ordered.length };
}

/**
 * Updates the order dishes are shown in (within their category).
 *
 * @param organizationId - The organization.
 * @param ids - Dish IDs, first shown first.
 * @returns How many dishes were reordered.
 */
export async function reorderMenuItems(organizationId: string, ids: string[]) {
  const owned = await prisma.menuItem.findMany({ where: { id: { in: ids }, organizationId }, select: { id: true } });
  const ownedIds = new Set(owned.map((item) => item.id));
  const ordered = ids.filter((id) => ownedIds.has(id));

  await prisma.$transaction(ordered.map((id, index) => prisma.menuItem.update({ where: { id }, data: { sortOrder: index } })));

  return { reordered: ordered.length };
}

/**
 * Deletes dishes and their photos. Past orders keep their history (order
 * lines store the dish name and price; the link is cleared).
 *
 * @param organizationId - The organization.
 * @param ids - The dishes.
 * @returns How many dishes were deleted.
 */
export async function deleteMenuItems(organizationId: string, ids: string[]) {
  const items = await prisma.menuItem.findMany({
    where: { id: { in: ids }, organizationId },
    select: { id: true, imageUrl: true, imageUrls: true },
  });

  if (items.length === 0) {
    return { deleted: 0 };
  }

  await prisma.menuItem.deleteMany({ where: { id: { in: items.map((item) => item.id) } } });

  const photos = new Set(items.flatMap((item) => [...item.imageUrls, ...(item.imageUrl ? [item.imageUrl] : [])]));
  await Promise.all([...photos].map((url) => deleteUpload(url)));

  return { deleted: items.length };
}

/**
 * Copies a stored photo so the copy can be changed or deleted on its own.
 *
 * @param url - The photo URL.
 * @returns The copy's URL (external URLs are reused as they are).
 */
async function copyPhoto(url: string): Promise<string> {
  if (!url.startsWith(UPLOADS_URL_PREFIX)) {
    return url;
  }

  try {
    const buffer = await readUpload(url);
    const type = detectImageType(buffer);
    return type ? await saveUpload(buffer, MENU_IMAGE_FOLDER, type.extension) : url;
  } catch {
    return url;
  }
}

/**
 * Duplicates a dish: details, photos, portions, add-ons, categories,
 * combo contents and branch prices. The copy is named "… (copy)" and has
 * no code, so the original keeps its code.
 *
 * @param organizationId - The organization.
 * @param id - The dish to copy.
 * @returns The new dish's ID, or null if the dish wasn't found.
 */
export async function duplicateMenuItem(organizationId: string, id: string) {
  const item = await prisma.menuItem.findFirst({
    where: { id, organizationId },
    include: {
      variants: { orderBy: { sortOrder: "asc" } },
      addons: { orderBy: { sortOrder: "asc" } },
      categoryLinks: true,
      comboItems: { orderBy: { sortOrder: "asc" } },
      branchItems: true,
    },
  });

  if (!item) {
    return null;
  }

  // Find a free name in the category: "X (copy)", "X (copy 2)"…
  const taken = new Set(
    (await prisma.menuItem.findMany({ where: { categoryId: item.categoryId, name: { startsWith: item.name } }, select: { name: true } })).map(
      (entry) => entry.name,
    ),
  );
  let name = `${item.name} (copy)`;
  for (let attempt = 2; taken.has(name); attempt += 1) {
    name = `${item.name} (copy ${attempt})`;
  }

  const imageUrls = await Promise.all(item.imageUrls.map(copyPhoto));

  const copy = await prisma.menuItem.create({
    data: {
      organizationId,
      categoryId: item.categoryId,
      name: name.slice(0, 100),
      code: null,
      description: item.description,
      gst: item.gst,
      hsn: item.hsn,
      isVeg: item.isVeg,
      isJain: item.isJain,
      isEgg: item.isEgg,
      isCombo: item.isCombo,
      isRecommended: item.isRecommended,
      allergens: item.allergens,
      preparationTime: item.preparationTime,
      imageUrl: imageUrls[0] ?? null,
      imageUrls,
      sortOrder: item.sortOrder + 1,
      kitchenStation: item.kitchenStation,
      timingEnabled: item.timingEnabled,
      availableDays: item.availableDays,
      availableTimeStart: item.availableTimeStart,
      availableTimeEnd: item.availableTimeEnd,
      isActive: item.isActive,
      variants: {
        create: item.variants.map((variant) => ({
          name: variant.name,
          extraPrice: variant.extraPrice,
          sortOrder: variant.sortOrder,
          dineInAvailable: variant.dineInAvailable,
          parcelAvailable: variant.parcelAvailable,
          deliveryAvailable: variant.deliveryAvailable,
        })),
      },
      addons: {
        create: item.addons.map((addon) => ({ name: addon.name, price: addon.price, isVeg: addon.isVeg, sortOrder: addon.sortOrder })),
      },
      categoryLinks: {
        create: [item.categoryId, ...item.categoryLinks.map((link) => link.categoryId).filter((categoryId) => categoryId !== item.categoryId)].map(
          (categoryId) => ({ categoryId }),
        ),
      },
      comboItems: {
        create: item.comboItems.map((entry) => ({ itemId: entry.itemId, quantity: entry.quantity, sortOrder: entry.sortOrder })),
      },
      branchItems: {
        create: item.branchItems.map((branchItem) => ({
          branchId: branchItem.branchId,
          price: branchItem.price,
          costPrice: branchItem.costPrice,
          comparePrice: branchItem.comparePrice,
          deliveryPrice: branchItem.deliveryPrice,
          isAvailable: branchItem.isAvailable,
          dineInAvailable: branchItem.dineInAvailable,
          parcelAvailable: branchItem.parcelAvailable,
          deliveryAvailable: branchItem.deliveryAvailable,
          maxQuantityPerOrder: branchItem.maxQuantityPerOrder,
        })),
      },
    },
    select: { id: true, name: true },
  });

  return copy;
}

/**
 * Applies a price change to one price.
 *
 * @param price - The current price.
 * @param change - Percent or fixed amount.
 * @returns The new price: whole rupees for a percent change, never below 0.
 */
export function changePrice(price: number, change: PriceChangeInput): number {
  const next = change.mode === "percent" ? Math.round(price * (1 + change.value / 100)) : price + change.value;
  return Math.max(0, Math.round(next * 100) / 100);
}

/**
 * Changes the branch price (and delivery-app price) of dishes.
 *
 * @param branchId - The branch.
 * @param itemIds - The dishes (only priced ones change).
 * @param change - Percent or fixed amount.
 * @returns How many dishes changed.
 */
async function updatePrices(branchId: string, itemIds: string[], change: PriceChangeInput) {
  const branchItems = await prisma.branchMenuItem.findMany({
    where: { branchId, menuItemId: { in: itemIds } },
    select: { id: true, price: true, deliveryPrice: true, comparePrice: true },
  });

  await prisma.$transaction(
    branchItems.map((branchItem) => {
      const price = changePrice(branchItem.price.toNumber(), change);
      const comparePrice = branchItem.comparePrice?.toNumber() ?? null;

      return prisma.branchMenuItem.update({
        where: { id: branchItem.id },
        data: {
          price,
          ...(branchItem.deliveryPrice !== null && { deliveryPrice: changePrice(branchItem.deliveryPrice.toNumber(), change) }),
          // A compare-at price below the new price would make no sense.
          ...(comparePrice !== null && comparePrice < price && { comparePrice: null }),
        },
      });
    }),
  );

  return branchItems.length;
}

/**
 * One action on several dishes, from the bulk bar.
 *
 * @param input - Dishes, branch and action.
 * @returns How many dishes changed.
 */
export async function bulkUpdateMenuItems(input: BulkMenuItemsInput) {
  const items = await prisma.menuItem.findMany({
    where: { id: { in: input.itemIds }, organizationId: input.organizationId },
    select: { id: true },
  });
  const ids = items.map((item) => item.id);

  switch (input.action) {
    case "show":
    case "hide":
      await prisma.menuItem.updateMany({ where: { id: { in: ids } }, data: { isActive: input.action === "show" } });
      return { updated: ids.length };

    case "feature":
    case "unfeature":
      await prisma.menuItem.updateMany({ where: { id: { in: ids } }, data: { isRecommended: input.action === "feature" } });
      return { updated: ids.length };

    case "sold_out":
    case "in_stock": {
      // A manager's choice overrides auto-86 (like a single dish change).
      const result = await prisma.branchMenuItem.updateMany({
        where: { branchId: input.branchId, menuItemId: { in: ids } },
        data: { isAvailable: input.action === "in_stock", autoUnavailableAt: null },
      });
      return { updated: result.count };
    }

    case "price":
      return { updated: await updatePrices(input.branchId, ids, input.price!) };

    case "delete":
      return { updated: (await deleteMenuItems(input.organizationId, ids)).deleted };
  }
}

/**
 * "Bulk price update" from Menu tools: every priced dish, or one category.
 *
 * @param input - Branch, change and optional category.
 * @returns How many dishes changed.
 */
export async function bulkPriceUpdate(input: BulkPriceUpdateInput) {
  const items = await prisma.menuItem.findMany({
    where: {
      organizationId: input.organizationId,
      ...(input.categoryId && {
        OR: [{ categoryId: input.categoryId }, { categoryLinks: { some: { categoryId: input.categoryId } } }],
      }),
    },
    select: { id: true },
  });

  return { updated: await updatePrices(input.branchId, items.map((item) => item.id), input) };
}

/** One dish as a row of the export / import file. */
interface MenuRow {
  code: string;
  name: string;
  category: string;
  price: number | null;
  comparePrice: number | null;
  deliveryPrice: number | null;
  foodType: string;
  description: string;
  gst: number;
  hsn: string;
  inStock: boolean;
  onMenu: boolean;
  featured: boolean;
  dineIn: boolean;
  parcel: boolean;
  delivery: boolean;
}

/** Columns of the export and import file, in order. */
const MENU_COLUMNS: { key: keyof MenuRow; header: string }[] = [
  { key: "code", header: "Code" },
  { key: "name", header: "Dish name" },
  { key: "category", header: "Category" },
  { key: "price", header: "Price" },
  { key: "comparePrice", header: "Compare-at price" },
  { key: "deliveryPrice", header: "Delivery app price" },
  { key: "foodType", header: "Food type" },
  { key: "description", header: "Description" },
  { key: "gst", header: "GST %" },
  { key: "hsn", header: "HSN" },
  { key: "inStock", header: "In stock" },
  { key: "onMenu", header: "On menu" },
  { key: "featured", header: "Featured" },
  { key: "dineIn", header: "Dine-in" },
  { key: "parcel", header: "Parcel" },
  { key: "delivery", header: "Delivery" },
];

/**
 * A dish's food type as written in the file.
 *
 * @param item - The dish's markers.
 * @returns veg, non-veg, egg or jain.
 */
function foodTypeOf(item: { isVeg: boolean; isJain: boolean; isEgg: boolean }): string {
  if (item.isJain) return "jain";
  if (item.isEgg) return "egg";
  return item.isVeg ? "veg" : "non-veg";
}

/**
 * The menu as file rows, with one branch's prices.
 *
 * @param organizationId - The organization.
 * @param branchId - Whose prices and stock to include.
 * @returns The rows, in menu order.
 */
async function loadMenuRows(organizationId: string, branchId: string): Promise<MenuRow[]> {
  const items = await prisma.menuItem.findMany({
    where: { organizationId },
    orderBy: [{ category: { sortOrder: "asc" } }, { sortOrder: "asc" }, { name: "asc" }],
    select: {
      code: true,
      name: true,
      description: true,
      gst: true,
      hsn: true,
      isVeg: true,
      isJain: true,
      isEgg: true,
      isActive: true,
      isRecommended: true,
      category: { select: { name: true } },
      branchItems: { where: { branchId }, select: { price: true, comparePrice: true, deliveryPrice: true, isAvailable: true, dineInAvailable: true, parcelAvailable: true, deliveryAvailable: true } },
    },
  });

  return items.map((item) => {
    const branchItem = item.branchItems[0];

    return {
      code: item.code ?? "",
      name: item.name,
      category: item.category.name,
      price: branchItem?.price.toNumber() ?? null,
      comparePrice: branchItem?.comparePrice?.toNumber() ?? null,
      deliveryPrice: branchItem?.deliveryPrice?.toNumber() ?? null,
      foodType: foodTypeOf(item),
      description: item.description ?? "",
      gst: item.gst.toNumber(),
      hsn: item.hsn,
      inStock: branchItem?.isAvailable ?? false,
      onMenu: item.isActive,
      featured: item.isRecommended,
      dineIn: branchItem?.dineInAvailable ?? true,
      parcel: branchItem?.parcelAvailable ?? true,
      delivery: branchItem?.deliveryAvailable ?? true,
    };
  });
}

/**
 * A cell value for the file.
 *
 * @param value - The row value.
 * @returns Text, number or blank.
 */
function cellOf(value: MenuRow[keyof MenuRow]): string | number {
  if (typeof value === "boolean") return value ? "yes" : "no";
  return value ?? "";
}

/**
 * Builds an Excel workbook of menu rows.
 *
 * @param rows - The rows (empty for the template).
 * @returns The .xlsx file.
 */
async function buildWorkbook(rows: MenuRow[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Menu");
  sheet.columns = MENU_COLUMNS.map((column) => ({ header: column.header, key: column.key, width: column.key === "description" ? 40 : 16 }));
  sheet.getRow(1).font = { bold: true };
  rows.forEach((row) => sheet.addRow(Object.fromEntries(MENU_COLUMNS.map((column) => [column.key, cellOf(row[column.key])]))));
  sheet.views = [{ state: "frozen", ySplit: 1 }];

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

/**
 * Exports the menu with one branch's prices.
 *
 * @param organizationId - The organization.
 * @param branchId - Whose prices to include.
 * @param format - csv or excel.
 * @returns The file contents, type and extension.
 */
export async function exportMenu(organizationId: string, branchId: string, format: "csv" | "excel") {
  const rows = await loadMenuRows(organizationId, branchId);

  if (format === "csv") {
    return {
      body: toCsv(rows, MENU_COLUMNS.map((column) => ({ header: column.header, value: (row: MenuRow) => cellOf(row[column.key]) }))),
      contentType: "text/csv; charset=utf-8",
      extension: "csv",
    };
  }

  return {
    body: await buildWorkbook(rows),
    contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    extension: "xlsx",
  };
}

/**
 * The import template: the columns plus two example rows.
 *
 * @returns The .xlsx template.
 */
export async function getImportTemplate(): Promise<Buffer> {
  const example = (overrides: Partial<MenuRow>): MenuRow => ({
    code: "",
    name: "",
    category: "",
    price: null,
    comparePrice: null,
    deliveryPrice: null,
    foodType: "veg",
    description: "",
    gst: IMPORT_DEFAULT_GST,
    hsn: IMPORT_DEFAULT_HSN,
    inStock: true,
    onMenu: true,
    featured: false,
    dineIn: true,
    parcel: true,
    delivery: true,
    ...overrides,
  });

  return buildWorkbook([
    example({ code: "C01", name: "Cappuccino", category: "Coffee", price: 180, description: "Double shot with steamed milk" }),
    example({ code: "F01", name: "Chicken club", category: "Food", price: 300, deliveryPrice: 320, foodType: "non-veg" }),
  ]);
}

/**
 * Splits CSV text into rows of cells (handles quotes and commas in quotes).
 *
 * @param text - The CSV file.
 * @returns The rows.
 */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;

  const source = text.replace(/^﻿/, "");

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]!;

    if (quoted) {
      if (char === '"' && source[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[index + 1] === "\n") index += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }

  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  return rows.filter((cells) => cells.some((value) => value.trim() !== ""));
}

/**
 * Reads the rows of an uploaded Excel or CSV file.
 *
 * @param buffer - The file.
 * @returns Rows of text cells, header first.
 * @throws MenuServiceError If the file can't be read.
 */
async function readSheet(buffer: Buffer): Promise<string[][]> {
  // .xlsx files are zip archives ("PK").
  if (buffer[0] === 0x50 && buffer[1] === 0x4b) {
    const workbook = new ExcelJS.Workbook();

    try {
      await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    } catch {
      throw new MenuServiceError(MenuServiceErrorCode.INVALID_MENU_FILE, "Couldn't read this Excel file");
    }

    const sheet = workbook.worksheets[0];
    const rows: string[][] = [];

    sheet?.eachRow((row) => {
      const values = Array.isArray(row.values) ? row.values.slice(1) : [];
      rows.push(
        values.map((value) => {
          if (value === null || value === undefined) return "";
          if (typeof value === "object" && "text" in value) return String(value.text);
          if (typeof value === "object" && "result" in value) return String(value.result ?? "");
          return String(value);
        }),
      );
    });

    return rows;
  }

  return parseCsv(buffer.toString("utf8"));
}

/**
 * A yes/no cell.
 *
 * @param value - The cell text.
 * @param fallback - Used when the cell is blank.
 * @returns The boolean.
 */
function yesNo(value: string | undefined, fallback: boolean): boolean {
  const text = (value ?? "").trim().toLowerCase();
  if (text === "") return fallback;
  return ["yes", "y", "true", "1", "on"].includes(text);
}

/**
 * A number cell.
 *
 * @param value - The cell text.
 * @returns The number, or null when blank or not a number.
 */
function numberOf(value: string | undefined): number | null {
  const text = (value ?? "").replace(/[₹,\s]/g, "");
  if (text === "") return null;
  const number = Number(text);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

/** One problem found in an import file. */
interface ImportProblem {
  row: number;
  message: string;
}

/**
 * Imports dishes from an Excel or CSV file (see the template). Missing
 * categories are created. With replaceByCode, a row whose code matches a
 * dish updates it; otherwise such rows are skipped.
 *
 * @param organizationId - The organization.
 * @param query - Branch and replace option.
 * @param buffer - The file.
 * @returns Counts and the rows that couldn't be imported.
 * @throws MenuServiceError If the file is unreadable or has no dish rows.
 */
export async function importMenu(organizationId: string, query: MenuImportQuery, buffer: Buffer) {
  const sheet = await readSheet(buffer);
  const [header, ...body] = sheet;

  if (!header || body.length === 0) {
    throw new MenuServiceError(MenuServiceErrorCode.INVALID_MENU_FILE, "The file has no dishes. Use the template's columns.");
  }

  if (body.length > MAX_IMPORT_ROWS) {
    throw new MenuServiceError(MenuServiceErrorCode.INVALID_MENU_FILE, `Import up to ${MAX_IMPORT_ROWS} dishes at a time`);
  }

  // Match columns by header text, so their order doesn't matter.
  const normalize = (text: string) => text.toLowerCase().replace(/[^a-z]/g, "");
  const columnIndex = new Map<keyof MenuRow, number>();
  MENU_COLUMNS.forEach((column) => {
    const index = header.findIndex((cell) => normalize(cell) === normalize(column.header));
    if (index >= 0) columnIndex.set(column.key, index);
  });
  if (!columnIndex.has("name")) {
    const index = header.findIndex((cell) => normalize(cell) === "name");
    if (index >= 0) columnIndex.set("name", index);
  }

  if (!columnIndex.has("name") || !columnIndex.has("category") || !columnIndex.has("price")) {
    throw new MenuServiceError(MenuServiceErrorCode.INVALID_MENU_FILE, "The file needs Dish name, Category and Price columns");
  }

  const read = (cells: string[], key: keyof MenuRow) => {
    const index = columnIndex.get(key);
    return index === undefined ? undefined : (cells[index] ?? "").trim();
  };

  const categories = await prisma.menuCategory.findMany({ where: { organizationId }, select: { id: true, name: true, sortOrder: true } });
  const categoryByName = new Map(categories.map((category) => [category.name.toLowerCase(), category.id]));
  let nextCategoryOrder = Math.max(0, ...categories.map((category) => category.sortOrder + 1));

  const problems: ImportProblem[] = [];
  let created = 0;
  let updated = 0;
  let skipped = 0;

  for (const [offset, cells] of body.entries()) {
    const rowNumber = offset + 2;
    const name = read(cells, "name") ?? "";
    const categoryName = read(cells, "category") ?? "";
    const price = numberOf(read(cells, "price"));

    if (!name || !categoryName || price === null) {
      problems.push({ row: rowNumber, message: "Dish name, category and price are required" });
      continue;
    }

    if (name.length > 100 || categoryName.length > 100) {
      problems.push({ row: rowNumber, message: "Names can have up to 100 letters" });
      continue;
    }

    const rawCode = (read(cells, "code") ?? "").toUpperCase();
    const code = rawCode === "" ? null : rawCode;

    if (code && !/^[A-Z0-9-]{1,12}$/.test(code)) {
      problems.push({ row: rowNumber, message: `Code "${rawCode}" can have up to 12 letters, numbers or dashes` });
      continue;
    }

    const hsn = read(cells, "hsn") || IMPORT_DEFAULT_HSN;

    if (!/^(\d{4}|\d{6}|\d{8})$/.test(hsn)) {
      problems.push({ row: rowNumber, message: `HSN "${hsn}" must be 4, 6 or 8 digits` });
      continue;
    }

    const gst = numberOf(read(cells, "gst")) ?? IMPORT_DEFAULT_GST;
    const foodType = (read(cells, "foodType") ?? "veg").toLowerCase().replace(/[^a-z]/g, "");
    const comparePrice = numberOf(read(cells, "comparePrice"));
    const deliveryPrice = numberOf(read(cells, "deliveryPrice"));

    try {
      let categoryId = categoryByName.get(categoryName.toLowerCase());

      if (!categoryId) {
        const category = await prisma.menuCategory.create({
          data: { organizationId, name: categoryName, sortOrder: nextCategoryOrder },
          select: { id: true },
        });
        nextCategoryOrder += 1;
        categoryId = category.id;
        categoryByName.set(categoryName.toLowerCase(), categoryId);
      }

      const details = {
        name,
        description: read(cells, "description") || null,
        gst: Math.min(gst, 100),
        hsn,
        isVeg: foodType === "veg" || foodType === "jain" || foodType === "",
        isJain: foodType === "jain",
        isEgg: foodType === "egg",
        isActive: yesNo(read(cells, "onMenu"), true),
        isRecommended: yesNo(read(cells, "featured"), false),
      };

      const existing = code
        ? await prisma.menuItem.findFirst({ where: { organizationId, code }, select: { id: true } })
        : await prisma.menuItem.findFirst({ where: { organizationId, categoryId, name }, select: { id: true } });

      if (existing && !query.replaceByCode) {
        skipped += 1;
        continue;
      }

      const itemId = existing
        ? (
            await prisma.menuItem.update({
              where: { id: existing.id },
              data: {
                ...details,
                categoryId,
                categoryLinks: { connectOrCreate: { where: { menuItemId_categoryId: { menuItemId: existing.id, categoryId } }, create: { categoryId } } },
              },
              select: { id: true },
            })
          ).id
        : (
            await prisma.menuItem.create({
              data: { ...details, organizationId, categoryId, code, categoryLinks: { create: { categoryId } } },
              select: { id: true },
            })
          ).id;

      const branchData = {
        price,
        comparePrice: comparePrice !== null && comparePrice >= price ? comparePrice : null,
        deliveryPrice,
        isAvailable: yesNo(read(cells, "inStock"), true),
        dineInAvailable: yesNo(read(cells, "dineIn"), true),
        parcelAvailable: yesNo(read(cells, "parcel"), true),
        deliveryAvailable: yesNo(read(cells, "delivery"), true),
      };

      await prisma.branchMenuItem.upsert({
        where: { branchId_menuItemId: { branchId: query.branchId, menuItemId: itemId } },
        create: { branchId: query.branchId, menuItemId: itemId, ...branchData },
        update: { ...branchData, autoUnavailableAt: null },
      });

      if (existing) updated += 1;
      else created += 1;
    } catch (error: unknown) {
      const target = String((error as { meta?: { target?: unknown } }).meta?.target ?? "");
      problems.push({
        row: rowNumber,
        message: (error as { code?: string }).code === "P2002" ? (target.includes("code") ? `Code ${code} is used by another dish` : `"${name}" already exists in ${categoryName}`) : "Couldn't save this dish",
      });
    }
  }

  return { created, updated, skipped, failed: problems.length, problems: problems.slice(0, 50) };
}

/**
 * Downloads an image (up to the upload limit) and stores it as a dish photo.
 *
 * @param url - Where to download from.
 * @param timeoutMs - How long to wait.
 * @returns The stored photo's URL.
 * @throws MenuServiceError If the download fails or isn't an image.
 */
async function downloadPhoto(url: string, timeoutMs: number): Promise<string> {
  const parsed = new URL(url);

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new MenuServiceError(MenuServiceErrorCode.PHOTO_SERVICE_UNAVAILABLE, "This photo can't be downloaded");
  }

  let buffer: Buffer;

  try {
    const response = await fetch(parsed, { headers: { "User-Agent": PHOTO_SERVICE_USER_AGENT }, signal: AbortSignal.timeout(timeoutMs) });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const declared = Number(response.headers.get("content-length") ?? 0);
    if (declared > MAX_IMAGE_BYTES) {
      throw new Error("too large");
    }

    buffer = Buffer.from(await response.arrayBuffer());
  } catch {
    throw new MenuServiceError(MenuServiceErrorCode.PHOTO_SERVICE_UNAVAILABLE, "The photo service didn't respond. Try again.");
  }

  const type = detectImageType(buffer);

  if (!type || buffer.length > MAX_IMAGE_BYTES) {
    throw new MenuServiceError(MenuServiceErrorCode.PHOTO_SERVICE_UNAVAILABLE, "That photo isn't a JPG, PNG or WebP image under 10 MB");
  }

  return saveUpload(buffer, MENU_IMAGE_FOLDER, type.extension);
}

/** One result of a free stock photo search. */
export interface StockPhoto {
  id: string;
  title: string;
  thumbnail: string;
  creator: string | null;
  source: string | null;
  license: string;
}

/**
 * Searches free stock photos (CC0 / public domain from Openverse, so no
 * credit is needed and they are free to use).
 *
 * @param query - What to search for, e.g. the dish name.
 * @param page - Result page.
 * @returns Up to 20 photos.
 * @throws MenuServiceError If Openverse can't be reached.
 */
export async function searchStockPhotos(query: string, page: number) {
  const url = new URL(OPENVERSE_API);
  url.search = new URLSearchParams({ q: query, license: "cc0,pdm", page_size: "20", page: String(page), mature: "false" }).toString();

  try {
    const response = await fetch(url, { headers: { "User-Agent": PHOTO_SERVICE_USER_AGENT }, signal: AbortSignal.timeout(15_000) });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const data = (await response.json()) as {
      result_count?: number;
      results?: { id: string; title?: string; thumbnail?: string; creator?: string; source?: string; license?: string }[];
    };

    const photos: StockPhoto[] = (data.results ?? []).map((photo) => ({
      id: photo.id,
      title: photo.title ?? "Photo",
      thumbnail: photo.thumbnail ?? `${OPENVERSE_API}${photo.id}/thumb/`,
      creator: photo.creator ?? null,
      source: photo.source ?? null,
      license: (photo.license ?? "cc0").toUpperCase(),
    }));

    return { total: data.result_count ?? photos.length, page, photos };
  } catch {
    throw new MenuServiceError(MenuServiceErrorCode.PHOTO_SERVICE_UNAVAILABLE, "Stock photo search isn't responding. Try again.");
  }
}

/**
 * Saves a stock photo picked from {@link searchStockPhotos} to our storage.
 * The image address comes from Openverse, not from the browser.
 *
 * @param photoId - The Openverse photo ID.
 * @returns The stored photo's URL.
 * @throws MenuServiceError If the photo can't be fetched.
 */
export async function importStockPhoto(photoId: string) {
  let imageUrl: string;

  try {
    const response = await fetch(`${OPENVERSE_API}${encodeURIComponent(photoId)}/`, {
      headers: { "User-Agent": PHOTO_SERVICE_USER_AGENT },
      signal: AbortSignal.timeout(15_000),
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const photo = (await response.json()) as { url?: string; license?: string };

    if (!photo.url || !["cc0", "pdm"].includes((photo.license ?? "").toLowerCase())) {
      throw new Error("not free to use");
    }

    imageUrl = photo.url;
  } catch {
    throw new MenuServiceError(MenuServiceErrorCode.PHOTO_SERVICE_UNAVAILABLE, "Couldn't get that photo. Pick another one.");
  }

  return { url: await downloadPhoto(imageUrl, 30_000) };
}

/**
 * Makes a dish photo with AI (Pollinations, free) from the dish name and
 * description. Only these two are sent.
 *
 * @param name - The dish name.
 * @param description - The dish description.
 * @returns The stored photo's URL.
 * @throws MenuServiceError If the AI service fails.
 */
export async function generateDishPhoto(name: string, description?: string) {
  const prompt = [
    `Professional food photograph of ${name}`,
    description ? `(${description})` : "",
    "served in a cafe, natural light, appetizing, shallow depth of field, top quality, no text",
  ]
    .filter(Boolean)
    .join(", ");

  const url = new URL(`${POLLINATIONS_API}${encodeURIComponent(prompt)}`);
  url.search = new URLSearchParams({ width: "768", height: "768", nologo: "true", seed: String(Math.floor(Math.random() * 1_000_000)) }).toString();

  return { url: await downloadPhoto(url.toString(), 90_000) };
}

/**
 * Stores an uploaded dish photo (for the dish dialog's gallery).
 *
 * @param image - The image (already checked to be JPG/PNG/WebP).
 * @param extension - Its file extension.
 * @returns The stored photo's URL.
 */
export async function uploadDishPhoto(image: Buffer, extension: string) {
  return { url: await saveUpload(image, MENU_IMAGE_FOLDER, extension) };
}
