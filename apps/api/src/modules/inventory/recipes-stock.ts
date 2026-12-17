import ExcelJS from "exceljs";
import { InventoryServiceErrorCode } from "@morfikos/auth";
import { prisma } from "@morfikos/database";
import type { AddRecipeInput, CreatePurchaseOrderInput, RestockSuggestedInput } from "@morfikos/validation";
import { createInventoryItem, createPurchase, createStockCount, InventoryServiceError, saveRecipe, updateBranchStock, updateInventoryItem, type InventoryActor } from "./service.js";

const MANAGER_ROLES = new Set(["owner", "manager", "admin"]);
const UNITS = ["kg", "g", "l", "ml", "pcs"] as const;
type Unit = (typeof UNITS)[number];
const STORAGE = ["fridge", "freezer", "dry"] as const;

/** Throws unless an owner/manager can use this outlet. */
async function managerBranch(actor: InventoryActor, branchId: string) {
  if (!MANAGER_ROLES.has(actor.role)) throw new InventoryServiceError(InventoryServiceErrorCode.BRANCH_ACCESS_DENIED, "Only owners and managers can change stock and recipes");
  if (!actor.branchIds.includes(branchId)) throw new InventoryServiceError(InventoryServiceErrorCode.BRANCH_ACCESS_DENIED, "Access denied for this branch");
  const branch = await prisma.branch.findFirst({ where: { id: branchId, organizationId: actor.organizationId, status: "active" }, select: { id: true, name: true, settings: true } });
  if (!branch) throw new InventoryServiceError(InventoryServiceErrorCode.BRANCH_NOT_FOUND, "Branch not found");
  return branch;
}

/** GST on food from the outlet's settings (5 by default). */
function foodGst(settings: unknown): number {
  const value = settings && typeof settings === "object" ? (settings as Record<string, unknown>).foodGst : undefined;
  return value === "18" ? 18 : value === "none" ? 0 : 5;
}

/**
 * Adds a dish to the menu (category made if needed) with this outlet's
 * price, for "Add recipe" with a new dish name.
 */
async function createDish(organizationId: string, branchId: string, gst: number, dish: { name: string; price: number; category: string }) {
  const existing = await prisma.menuItem.findFirst({ where: { organizationId, isActive: true, name: { equals: dish.name, mode: "insensitive" } }, select: { id: true } });
  if (existing) {
    await prisma.branchMenuItem.upsert({
      where: { branchId_menuItemId: { branchId, menuItemId: existing.id } },
      create: { branchId, menuItemId: existing.id, price: dish.price },
      update: { price: dish.price },
    });
    return existing.id;
  }

  const category = await prisma.menuCategory.upsert({
    where: { organizationId_name: { organizationId, name: dish.category } },
    create: { organizationId, name: dish.category, sortOrder: 99 },
    update: {},
    select: { id: true },
  });
  const created = await prisma.menuItem.create({
    data: {
      organizationId,
      categoryId: category.id,
      name: dish.name,
      gst,
      hsn: "996331",
      isVeg: true,
      categoryLinks: { create: { categoryId: category.id } },
      branchItems: { create: { branchId, price: dish.price } },
    },
    select: { id: true },
  });
  return created.id;
}

/**
 * "Add recipe": the ingredients of a dish. With a new dish name the dish is
 * added to the Menu first (price and category); sales then deduct stock.
 *
 * @returns The dish ID.
 */
export async function addRecipe(actor: InventoryActor, branchId: string, input: AddRecipeInput) {
  const branch = await managerBranch(actor, branchId);
  let menuItemId = input.menuItemId;

  if (menuItemId) {
    const dish = await prisma.menuItem.findFirst({ where: { id: menuItemId, organizationId: actor.organizationId, isActive: true }, select: { id: true } });
    if (!dish) throw new InventoryServiceError(InventoryServiceErrorCode.MENU_ITEM_NOT_FOUND, "Dish not found on the menu");
  } else {
    menuItemId = await createDish(actor.organizationId, branchId, foodGst(branch.settings), input.newDish!);
  }

  await saveRecipe(actor, menuItemId, { variants: [{ variantId: null, ingredients: input.ingredients }], addons: [] });
  return { menuItemId };
}

/** Indian mobile → wa.me digits. */
function whatsappDigits(phone: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 12 && digits.startsWith("91")) return digits;
  return digits.length >= 8 ? digits : null;
}

/**
 * "Create purchase order": saves the order as sent and, for WhatsApp,
 * returns a link that opens the supplier's chat with the order typed in.
 */
export async function createPurchaseOrder(actor: InventoryActor, branchId: string, input: CreatePurchaseOrderInput) {
  const branch = await managerBranch(actor, branchId);
  const [supplier, items, organization] = await Promise.all([
    prisma.supplier.findFirst({ where: { id: input.supplierId, organizationId: actor.organizationId }, select: { id: true, name: true, phone: true } }),
    prisma.inventoryItem.findMany({ where: { id: { in: input.lines.map((line) => line.inventoryItemId) }, organizationId: actor.organizationId }, select: { id: true, name: true, unit: true } }),
    prisma.organization.findUnique({ where: { id: actor.organizationId }, select: { name: true } }),
  ]);
  if (!supplier) throw new InventoryServiceError(InventoryServiceErrorCode.SUPPLIER_NOT_FOUND, "Supplier not found");
  if (items.length !== new Set(input.lines.map((line) => line.inventoryItemId)).size) {
    throw new InventoryServiceError(InventoryServiceErrorCode.INVENTORY_ITEM_NOT_FOUND, "One of the ingredients wasn’t found");
  }

  const total = input.lines.reduce((sum, line) => sum + line.quantity * line.unitCost, 0);
  const order = await prisma.$transaction(async (tx) => {
    const last = await tx.purchaseOrder.findFirst({ where: { branchId }, orderBy: { poNumber: "desc" }, select: { poNumber: true } });
    return tx.purchaseOrder.create({
      data: {
        organizationId: actor.organizationId,
        branchId,
        poNumber: (last?.poNumber ?? 0) + 1,
        supplierId: supplier.id,
        status: "sent",
        sentAt: new Date(),
        sentVia: input.sendVia === "whatsapp" ? "whatsapp" : "other",
        totalCost: Math.round(total * 100) / 100,
        notes: input.notes ?? null,
        createdById: actor.userId,
        lines: { create: input.lines.map((line) => ({ inventoryItemId: line.inventoryItemId, orderedQuantity: line.quantity, unitCost: line.unitCost })) },
      },
      select: { id: true, poNumber: true },
    });
  });

  const unitOf = (id: string) => (items.find((item) => item.id === id)?.unit ?? "").toLowerCase().replace(/^l$/, "L");
  const text = [
    `Purchase order PO-${order.poNumber} from ${organization?.name ?? "us"} (${branch.name})`,
    "",
    ...input.lines.map((line) => `• ${items.find((item) => item.id === line.inventoryItemId)?.name}: ${Math.round(line.quantity * 1000) / 1000} ${unitOf(line.inventoryItemId)}`),
    "",
    `Approx. total ₹${Math.round(total).toLocaleString("en-IN")}. Please confirm delivery time.`,
  ].join("\n");
  const digits = whatsappDigits(supplier.phone);

  return {
    id: order.id,
    poNumber: order.poNumber,
    supplier: supplier.name,
    total,
    whatsappUrl: input.sendVia === "whatsapp" ? (digits ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}` : `https://wa.me/?text=${encodeURIComponent(text)}`) : null,
    supplierHasPhone: Boolean(digits),
  };
}

/**
 * "Restock suggested": adds each selected ingredient's suggested quantity
 * as a delivery from its usual supplier, at its current cost.
 */
export async function restockSuggested(actor: InventoryActor, branchId: string, input: RestockSuggestedInput) {
  await managerBranch(actor, branchId);
  const items = await prisma.inventoryItem.findMany({
    where: { id: { in: input.items.map((entry) => entry.inventoryItemId) }, organizationId: actor.organizationId, isActive: true },
    select: { id: true, defaultSupplierId: true, stocks: { where: { branchId }, select: { avgUnitCost: true } } },
  });

  const groups = new Map<string, { inventoryItemId: string; quantity: number; unitCost: number }[]>();
  for (const entry of input.items) {
    const item = items.find((candidate) => candidate.id === entry.inventoryItemId);
    if (!item) continue;
    const key = item.defaultSupplierId ?? "none";
    const list = groups.get(key) ?? [];
    list.push({ inventoryItemId: item.id, quantity: Math.round(entry.quantity * 1000) / 1000, unitCost: Math.round(Number(item.stocks[0]?.avgUnitCost ?? 0) * 10000) / 10000 });
    groups.set(key, list);
  }

  let restocked = 0;
  for (const [supplierId, lines] of groups) {
    await createPurchase(actor, branchId, { ...(supplierId !== "none" && { supplierId }), items: lines, notes: "Restocked (suggested) from Recipes & stock" });
    restocked += lines.length;
  }
  return { restocked };
}

/** Ingredient rows for the export / template. */
const STOCK_COLUMNS = [
  { header: "name", key: "name", width: 26 },
  { header: "unit", key: "unit", width: 8 },
  { header: "stock", key: "stock", width: 10 },
  { header: "min", key: "min", width: 10 },
  { header: "cost", key: "cost", width: 10 },
  { header: "supplier", key: "supplier", width: 20 },
  { header: "storage", key: "storage", width: 10 },
];
const RECIPE_COLUMNS = [
  { header: "dish", key: "dish", width: 26 },
  { header: "price", key: "price", width: 10 },
  { header: "category", key: "category", width: 16 },
  { header: "ingredient", key: "ingredient", width: 26 },
  { header: "quantity", key: "quantity", width: 10 },
  { header: "unit", key: "unit", width: 8 },
];

/**
 * Excel of the outlet's ingredients (all, or the selected ones).
 */
export async function exportStock(actor: InventoryActor, branchId: string, ids: string[]) {
  await managerBranch(actor, branchId);
  const items = await prisma.inventoryItem.findMany({
    where: { organizationId: actor.organizationId, isActive: true, ...(ids.length ? { id: { in: ids } } : {}) },
    orderBy: { name: "asc" },
    select: { name: true, unit: true, storage: true, defaultSupplier: { select: { name: true } }, stocks: { where: { branchId }, select: { quantity: true, lowStockLevel: true, avgUnitCost: true } } },
  });
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Ingredients");
  sheet.columns = [...STOCK_COLUMNS, { header: "value", key: "value", width: 12 }];
  for (const item of items) {
    const stock = item.stocks[0];
    const quantity = Number(stock?.quantity ?? 0);
    const cost = Number(stock?.avgUnitCost ?? 0);
    sheet.addRow({ name: item.name, unit: item.unit.toLowerCase(), stock: quantity, min: Number(stock?.lowStockLevel ?? 0), cost, supplier: item.defaultSupplier?.name ?? "", storage: item.storage, value: Math.round(quantity * cost * 100) / 100 });
  }
  sheet.getRow(1).font = { bold: true };
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

/** The import template: an Ingredients sheet and a Recipes sheet. */
export async function importTemplate() {
  const workbook = new ExcelJS.Workbook();
  const ingredients = workbook.addWorksheet("Ingredients");
  ingredients.columns = STOCK_COLUMNS;
  ingredients.addRow({ name: "Milk", unit: "l", stock: 10, min: 3, cost: 50, supplier: "Nandini Dairy", storage: "fridge" });
  ingredients.addRow({ name: "Coffee beans", unit: "kg", stock: 2, min: 1, cost: 1600, supplier: "Blue Tokai", storage: "dry" });
  const recipes = workbook.addWorksheet("Recipes");
  recipes.columns = RECIPE_COLUMNS;
  recipes.addRow({ dish: "Cappuccino", price: 180, category: "Coffee", ingredient: "Milk", quantity: 180, unit: "ml" });
  recipes.addRow({ dish: "Cappuccino", price: 180, category: "Coffee", ingredient: "Coffee beans", quantity: 18, unit: "g" });
  for (const sheet of [ingredients, recipes]) sheet.getRow(1).font = { bold: true };
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

/** Rows of a sheet as objects keyed by lower-case header. */
function sheetRows(sheet: ExcelJS.Worksheet | undefined): Record<string, string>[] {
  if (!sheet) return [];
  const headers: string[] = [];
  sheet.getRow(1).eachCell((cell, column) => (headers[column] = String(cell.text ?? "").trim().toLowerCase()));
  const rows: Record<string, string>[] = [];
  sheet.eachRow((row, index) => {
    if (index === 1) return;
    const entry: Record<string, string> = {};
    row.eachCell((cell, column) => {
      if (headers[column]) entry[headers[column]] = String(cell.text ?? "").trim();
    });
    if (Object.values(entry).some(Boolean)) rows.push(entry);
  });
  return rows;
}

/** Simple CSV (quoted fields allowed) → rows keyed by lower-case header. */
function csvRows(text: string): Record<string, string>[] {
  const lines: string[][] = [];
  let field = "";
  let row: string[] = [];
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') (field += '"'), (index += 1);
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") row.push(field.trim()), (field = "");
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(field.trim());
      lines.push(row);
      row = [];
      field = "";
    } else field += char;
  }
  if (field || row.length) row.push(field.trim()), lines.push(row);
  const [header = [], ...body] = lines.filter((line) => line.some(Boolean));
  const keys = header.map((key) => key.toLowerCase());
  return body.map((line) => Object.fromEntries(keys.map((key, column) => [key, line[column] ?? ""])));
}

const asNumber = (value: string | undefined) => {
  const parsed = Number(String(value ?? "").replace(/[₹,\s]/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
};
const asUnit = (value: string | undefined): Unit | null => {
  const unit = String(value ?? "").trim().toLowerCase().replace(/^ltr$|^litre$|^liter$/, "l").replace(/^pc$|^piece(s)?$/, "pcs").replace(/^kgs$/, "kg");
  return (UNITS as readonly string[]).includes(unit) ? (unit as Unit) : null;
};

/**
 * Imports ingredients (name, unit, stock, min, cost, supplier, storage) and
 * recipe lines (dish, price, category, ingredient, quantity, unit) from an
 * Excel or CSV file. Existing ingredients are updated; dishes not on the
 * menu are added.
 */
export async function importStock(actor: InventoryActor, branchId: string, file: Buffer, fileName: string) {
  const branch = await managerBranch(actor, branchId);
  let ingredientRows: Record<string, string>[] = [];
  let recipeRows: Record<string, string>[] = [];

  if (/\.csv$/i.test(fileName)) {
    const rows = csvRows(file.toString("utf8").replace(/^﻿/, ""));
    if (rows[0] && "dish" in rows[0]) recipeRows = rows;
    else ingredientRows = rows;
  } else {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(file as unknown as ArrayBuffer);
    const sheets = workbook.worksheets;
    const byName = (name: string) => sheets.find((sheet) => sheet.name.trim().toLowerCase() === name);
    ingredientRows = sheetRows(byName("ingredients") ?? (byName("recipes") ? undefined : sheets[0]));
    recipeRows = sheetRows(byName("recipes"));
    if (!byName("ingredients") && !byName("recipes") && ingredientRows[0] && "dish" in ingredientRows[0]) {
      recipeRows = ingredientRows;
      ingredientRows = [];
    }
  }

  const problems: string[] = [];
  let ingredientsAdded = 0;
  let ingredientsUpdated = 0;
  const supplierIds = new Map<string, string>();
  const supplierFor = async (name: string) => {
    const clean = name.trim();
    if (!clean || /^in-?house$/i.test(clean)) return null;
    if (supplierIds.has(clean.toLowerCase())) return supplierIds.get(clean.toLowerCase())!;
    const supplier = await prisma.supplier.upsert({
      where: { organizationId_name: { organizationId: actor.organizationId, name: clean } },
      create: { organizationId: actor.organizationId, name: clean },
      update: {},
      select: { id: true },
    });
    supplierIds.set(clean.toLowerCase(), supplier.id);
    return supplier.id;
  };

  for (const [index, row] of ingredientRows.entries()) {
    const name = (row.name ?? row.ingredient ?? "").trim();
    const unit = asUnit(row.unit);
    if (!name) continue;
    if (!unit) {
      problems.push(`Ingredients row ${index + 2}: unit must be kg, g, l, ml or pcs`);
      continue;
    }
    const stock = asNumber(row.stock);
    const min = asNumber(row.min);
    const cost = asNumber(row.cost);
    const storage = (STORAGE as readonly string[]).includes((row.storage ?? "").toLowerCase()) ? ((row.storage ?? "").toLowerCase() as (typeof STORAGE)[number]) : undefined;
    const inHouse = /^in-?house$/i.test((row.supplier ?? "").trim());
    const supplierId = await supplierFor(row.supplier ?? "");

    try {
      const existing = await prisma.inventoryItem.findFirst({ where: { organizationId: actor.organizationId, name: { equals: name, mode: "insensitive" } }, select: { id: true, isActive: true } });
      if (!existing) {
        await createInventoryItem(actor, {
          name,
          unit,
          category: "other",
          isEssential: true,
          ...(storage && { storage }),
          ...(supplierId && { defaultSupplierId: supplierId }),
          isInHouse: inHouse,
          branchStock: [{ branchId, openingQuantity: Math.max(0, stock ?? 0), unitCost: Math.max(0, cost ?? 0), lowStockLevel: Math.max(0, min ?? 0) }],
        });
        ingredientsAdded += 1;
      } else {
        await updateInventoryItem(actor, existing.id, { ...(storage && { storage }), ...(supplierId && { defaultSupplierId: supplierId }), isInHouse: inHouse, ...(!existing.isActive && { isActive: true }) });
        if (min !== null) await updateBranchStock(actor, branchId, existing.id, Math.max(0, min));
        if (stock !== null) await createStockCount(actor, branchId, { items: [{ inventoryItemId: existing.id, countedQuantity: Math.max(0, stock) }], notes: "Imported from file" });
        ingredientsUpdated += 1;
      }
    } catch (error: unknown) {
      problems.push(`${name}: ${error instanceof Error ? error.message : "couldn’t be saved"}`);
    }
  }

  // Recipes: one row per ingredient line, grouped by dish.
  const dishes = new Map<string, { price: number | null; category: string; lines: { name: string; quantity: number; unit: Unit | null }[] }>();
  for (const row of recipeRows) {
    const dish = (row.dish ?? "").trim();
    const ingredient = (row.ingredient ?? "").trim();
    const quantity = asNumber(row.quantity);
    if (!dish || !ingredient || !quantity) continue;
    const entry = dishes.get(dish) ?? { price: asNumber(row.price), category: (row.category ?? "").trim() || "Imported", lines: [] };
    entry.lines.push({ name: ingredient, quantity, unit: asUnit(row.unit) });
    dishes.set(dish, entry);
  }

  let recipesSaved = 0;
  for (const [dish, entry] of dishes) {
    try {
      const ingredients = [];
      for (const line of entry.lines) {
        const item = await prisma.inventoryItem.findFirst({ where: { organizationId: actor.organizationId, isActive: true, name: { equals: line.name, mode: "insensitive" } }, select: { id: true } });
        if (!item) throw new Error(`ingredient “${line.name}” isn’t in stock`);
        ingredients.push({ inventoryItemId: item.id, quantity: line.quantity, ...(line.unit && { unit: line.unit }) });
      }
      const existing = await prisma.menuItem.findFirst({ where: { organizationId: actor.organizationId, isActive: true, name: { equals: dish, mode: "insensitive" } }, select: { id: true } });
      if (existing) await addRecipe(actor, branchId, { menuItemId: existing.id, ingredients });
      else if (entry.price) await addRecipe(actor, branchId, { newDish: { name: dish, price: entry.price, category: entry.category }, ingredients });
      else throw new Error("not on the menu and no price given");
      recipesSaved += 1;
    } catch (error: unknown) {
      problems.push(`${dish}: ${error instanceof Error ? error.message : "couldn’t be saved"}`);
    }
  }

  void branch;
  return { ingredientsAdded, ingredientsUpdated, recipesSaved, problems: problems.slice(0, 20) };
}
