import { prisma } from "@morfikos/database";
import { InventoryServiceErrorCode } from "@morfikos/auth";
import { InventoryServiceError, type InventoryActor } from "./service.js";

const DAY = 24 * 60 * 60 * 1000;
/** Days of sales used for "lasts N days". */
const USAGE_DAYS = 7;

/** Prisma unit → what the page shows. */
const UNIT_LABEL: Record<string, string> = { KG: "kg", G: "g", L: "L", ML: "ml", PCS: "pcs" };

/** Throws unless the actor may open the outlet's stock. */
async function branchFor(actor: InventoryActor, branchId: string) {
  if (!actor.branchIds.includes(branchId)) throw new InventoryServiceError(InventoryServiceErrorCode.BRANCH_ACCESS_DENIED, "Access denied for this branch");
  const branch = await prisma.branch.findFirst({ where: { id: branchId, organizationId: actor.organizationId, status: "active" }, select: { id: true, name: true } });
  if (!branch) throw new InventoryServiceError(InventoryServiceErrorCode.BRANCH_NOT_FOUND, "Branch not found");
  return branch;
}

const num = (value: unknown) => Number(value ?? 0);

/**
 * Everything "Recipes & stock" shows for one outlet: ingredients with
 * stock, usage, days left, price history and use-first dates; every dish
 * recipe with its cost and margin; this week's waste; open purchase
 * orders; and the four numbers with last week's values.
 *
 * @param actor - Owner or manager.
 * @param branchId - The outlet.
 */
export async function getRecipesStockBoard(actor: InventoryActor, branchId: string) {
  await branchFor(actor, branchId);
  const now = Date.now();
  const weekAgo = new Date(now - 7 * DAY);
  const twoWeeksAgo = new Date(now - 14 * DAY);
  const usageSince = new Date(now - USAGE_DAYS * DAY);

  const [items, sales, lastWeekMoves, wasteMoves, purchases, lastDeliveries, recipeLines, dishes, categories, suppliers, orders, alertsThen, salesWeek] = await Promise.all([
    prisma.inventoryItem.findMany({
      where: { organizationId: actor.organizationId, isActive: true },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        unit: true,
        category: true,
        isEssential: true,
        storage: true,
        shelfLifeDays: true,
        yieldPercent: true,
        isInHouse: true,
        defaultSupplier: { select: { id: true, name: true, phone: true } },
        stocks: { where: { branchId }, select: { quantity: true, lowStockLevel: true, avgUnitCost: true } },
      },
    }),
    prisma.stockMovement.groupBy({ by: ["inventoryItemId"], where: { branchId, type: { in: ["SALE", "SALE_REVERSAL"] }, createdAt: { gte: usageSince } }, _sum: { quantity: true } }),
    prisma.stockMovement.groupBy({ by: ["inventoryItemId"], where: { branchId, createdAt: { gte: weekAgo } }, _sum: { quantity: true } }),
    prisma.stockMovement.findMany({
      where: { branchId, type: "WASTAGE", createdAt: { gte: twoWeeksAgo } },
      orderBy: { createdAt: "desc" },
      select: { id: true, inventoryItemId: true, quantity: true, value: true, unitCost: true, wastageReason: true, note: true, createdAt: true },
    }),
    prisma.purchaseLine.findMany({
      where: { purchase: { branchId } },
      orderBy: { purchase: { createdAt: "desc" } },
      select: { inventoryItemId: true, unitCost: true, purchase: { select: { createdAt: true, supplier: { select: { name: true } } } } },
      take: 2000,
    }),
    prisma.stockMovement.groupBy({ by: ["inventoryItemId"], where: { branchId, type: "PURCHASE" }, _max: { createdAt: true } }),
    prisma.recipeLine.findMany({
      where: { variantId: null, addonId: null, menuItem: { organizationId: actor.organizationId, isActive: true } },
      select: { menuItemId: true, inventoryItemId: true, quantity: true },
    }),
    prisma.menuItem.findMany({
      where: { organizationId: actor.organizationId, isActive: true },
      orderBy: [{ category: { sortOrder: "asc" } }, { sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true, category: { select: { name: true } }, branchItems: { where: { branchId }, select: { price: true, isAvailable: true, autoUnavailableAt: true } } },
    }),
    prisma.menuCategory.findMany({ where: { organizationId: actor.organizationId, isActive: true }, orderBy: { sortOrder: "asc" }, select: { id: true, name: true } }),
    prisma.supplier.findMany({ where: { organizationId: actor.organizationId, isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true, phone: true, notes: true } }),
    prisma.purchaseOrder.findMany({
      where: { branchId, status: { in: ["draft", "sent", "partial"] } },
      orderBy: { createdAt: "desc" },
      select: { id: true, poNumber: true, status: true, supplierId: true, createdAt: true, totalCost: true },
    }),
    prisma.stockAlert.findMany({
      where: { branchId, createdAt: { lte: weekAgo }, OR: [{ resolvedAt: null }, { resolvedAt: { gt: weekAgo } }] },
      select: { inventoryItemId: true },
      distinct: ["inventoryItemId"],
    }),
    prisma.order.aggregate({ where: { branchId, status: { not: "CANCELLED" }, createdAt: { gte: weekAgo } }, _sum: { totalAmount: true } }),
  ]);

  const sold = new Map(sales.map((entry) => [entry.inventoryItemId, -num(entry._sum.quantity)]));
  const movedThisWeek = new Map(lastWeekMoves.map((entry) => [entry.inventoryItemId, num(entry._sum.quantity)]));
  const delivered = new Map(lastDeliveries.map((entry) => [entry.inventoryItemId, entry._max.createdAt]));

  // Last 3 delivery prices per item (oldest → newest) and the price a week ago.
  const priceHistory = new Map<string, number[]>();
  const priceWeekAgo = new Map<string, number>();
  for (const line of purchases) {
    const list = priceHistory.get(line.inventoryItemId) ?? [];
    if (list.length < 3) list.unshift(num(line.unitCost));
    priceHistory.set(line.inventoryItemId, list);
    if (!priceWeekAgo.has(line.inventoryItemId) && line.purchase.createdAt <= weekAgo) priceWeekAgo.set(line.inventoryItemId, num(line.unitCost));
  }

  const ingredients = items.map((item) => {
    const stock = item.stocks[0];
    const quantity = num(stock?.quantity);
    const min = num(stock?.lowStockLevel);
    const cost = num(stock?.avgUnitCost);
    const usePerDay = Math.max(0, (sold.get(item.id) ?? 0) / USAGE_DAYS);
    const lastDelivery = delivered.get(item.id) ?? null;
    const expiresInDays = item.shelfLifeDays && lastDelivery && quantity > 0 ? Math.ceil((lastDelivery.getTime() + item.shelfLifeDays * DAY - now) / DAY) : null;
    const prices = priceHistory.get(item.id) ?? [];
    return {
      id: item.id,
      name: item.name,
      unit: UNIT_LABEL[item.unit] ?? item.unit.toLowerCase(),
      category: item.category.toLowerCase(),
      isEssential: item.isEssential,
      storage: item.storage,
      shelfLifeDays: item.shelfLifeDays,
      yieldPercent: item.yieldPercent,
      isInHouse: item.isInHouse,
      supplier: item.defaultSupplier,
      stock: quantity,
      min,
      cost,
      value: quantity * cost,
      usePerDay: Math.round(usePerDay * 1000) / 1000,
      daysLeft: usePerDay > 0 ? quantity / usePerDay : null,
      status: quantity <= 0 ? "out" : quantity < min ? "low" : "normal",
      lastDeliveryAt: lastDelivery?.toISOString() ?? null,
      expiresInDays,
      prices: prices.length ? prices : cost ? [cost] : [],
      costWeekAgo: priceWeekAgo.get(item.id) ?? prices[0] ?? cost,
      stockWeekAgo: quantity - (movedThisWeek.get(item.id) ?? 0),
    };
  });
  const byId = new Map(ingredients.map((item) => [item.id, item]));

  // Recipes: each active dish with base-recipe lines.
  const linesByDish = new Map<string, { inventoryItemId: string; quantity: number }[]>();
  for (const line of recipeLines) {
    const list = linesByDish.get(line.menuItemId) ?? [];
    list.push({ inventoryItemId: line.inventoryItemId, quantity: num(line.quantity) });
    linesByDish.set(line.menuItemId, list);
  }
  const lineCost = (line: { inventoryItemId: string; quantity: number }, then = false) => {
    const item = byId.get(line.inventoryItemId);
    if (!item) return 0;
    return ((then ? item.costWeekAgo : item.cost) * line.quantity) / ((item.yieldPercent || 100) / 100);
  };

  const recipes = dishes
    .filter((dish) => linesByDish.has(dish.id))
    .map((dish) => {
      const lines = linesByDish.get(dish.id)!;
      const branchItem = dish.branchItems[0];
      const price = num(branchItem?.price);
      const cost = lines.reduce((sum, line) => sum + lineCost(line), 0);
      const costThen = lines.reduce((sum, line) => sum + lineCost(line, true), 0);
      const canMake = Math.min(
        ...lines.map((line) => {
          const item = byId.get(line.inventoryItemId);
          return item && line.quantity > 0 ? Math.floor(Math.max(0, item.stock) / line.quantity + 1e-9) : 0;
        }),
      );
      return {
        menuItemId: dish.id,
        name: dish.name,
        category: dish.category?.name ?? "Menu",
        price,
        cost,
        costWeekAgo: costThen,
        margin: price > 0 ? Math.round((1 - cost / price) * 100) : null,
        marginWeekAgo: price > 0 ? Math.round((1 - costThen / price) * 100) : null,
        canMake: Number.isFinite(canMake) ? canMake : 0,
        soldOut: branchItem ? !branchItem.isAvailable : false,
        autoSoldOut: Boolean(branchItem?.autoUnavailableAt),
        lines: lines.map((line) => ({ inventoryItemId: line.inventoryItemId, quantity: line.quantity, cost: lineCost(line) })),
      };
    });

  // Waste this week and last week.
  const waste = wasteMoves.map((move) => ({
    id: move.id,
    inventoryItemId: move.inventoryItemId,
    name: byId.get(move.inventoryItemId)?.name ?? "Ingredient",
    unit: byId.get(move.inventoryItemId)?.unit ?? "",
    quantity: Math.abs(num(move.quantity)),
    value: Math.abs(num(move.value)) || Math.abs(num(move.quantity)) * num(move.unitCost),
    reason: (move.wastageReason ?? "OTHER").toLowerCase(),
    note: move.note,
    at: move.createdAt.toISOString(),
    thisWeek: move.createdAt >= weekAgo,
  }));
  const wasteWeek = waste.filter((entry) => entry.thisWeek).reduce((sum, entry) => sum + entry.value, 0);
  const wasteLastWeek = waste.filter((entry) => !entry.thisWeek).reduce((sum, entry) => sum + entry.value, 0);

  const margins = recipes.filter((recipe) => recipe.margin !== null);
  const average = (values: number[]) => (values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : null);

  return {
    generatedAt: new Date(now).toISOString(),
    ingredients,
    recipes,
    waste: waste.filter((entry) => entry.thisWeek),
    dishes: dishes.map((dish) => ({ id: dish.id, name: dish.name, category: dish.category?.name ?? "Menu", price: num(dish.branchItems[0]?.price), hasRecipe: linesByDish.has(dish.id) })),
    categories: categories.map((category) => category.name),
    suppliers,
    purchaseOrders: orders.map((order) => ({ id: order.id, poNumber: order.poNumber, status: order.status, supplierId: order.supplierId, createdAt: order.createdAt.toISOString(), totalCost: num(order.totalCost) })),
    stats: {
      averageMargin: average(margins.map((recipe) => recipe.margin!)),
      averageMarginWeekAgo: average(margins.map((recipe) => recipe.marginWeekAgo!)),
      lowOrOut: ingredients.filter((item) => item.status !== "normal").length,
      lowOrOutWeekAgo: alertsThen.length,
      stockValue: ingredients.reduce((sum, item) => sum + Math.max(0, item.value), 0),
      stockValueWeekAgo: ingredients.reduce((sum, item) => sum + Math.max(0, item.stockWeekAgo) * item.costWeekAgo, 0),
      wasteWeek,
      wasteLastWeek,
      salesWeek: num(salesWeek._sum.totalAmount),
    },
  };
}
