import { prisma } from "@morfikos/database";
import type { MenuPerformanceQuery } from "@morfikos/validation";
import { getBusinessDate } from "../../utils/branch-time.js";
import { addDays, AnalyticsError, assertManager, channelOf, commissionRate, DAY_MS, isAppChannel, salesSettings, settingsOf, type AnalyticsActor } from "./common.js";

type Quadrant = "Star" | "Plowhorse" | "Puzzle" | "Dog";
const VERDICT: Record<Quadrant, string> = { Star: "Keep", Plowhorse: "Reprice", Puzzle: "Promote", Dog: "Rethink" };
/** Days without a sale before a dish that used to sell gets flagged. */
const QUIET_DAYS = 4;
/** Ingredient cost rise (%) worth flagging. */
const COST_RISE = 8;

async function loadBranch(actor: AnalyticsActor, branchId: string) {
  assertManager(actor);
  if (!actor.branchIds.includes(branchId)) throw new AnalyticsError("BRANCH_ACCESS_DENIED", "You can't open this outlet", 403);
  const branch = await prisma.branch.findFirst({
    where: { id: branchId, organizationId: actor.organizationId, status: "active" },
    select: { id: true, name: true, timezone: true, businessDayCutoff: true, settings: true },
  });
  if (!branch) throw new AnalyticsError("BRANCH_NOT_FOUND", "Outlet not found", 404);
  return { ...branch, settings: settingsOf(branch.settings), today: getBusinessDate(branch.timezone, branch.businessDayCutoff) };
}

/** Rounds a suggested price up to ₹10: +8% or a 55% margin, whichever is higher. */
export function suggestPrice(price: number, cost: number, commissionShare: number): number {
  return Math.ceil(Math.max(price * 1.08, cost / (1 - commissionShare) / 0.45) / 10) * 10;
}

/**
 * Every dish of the outlet with sales, cost per plate, profit and a
 * verdict (Keep / Promote / Reprice / Rethink), the watch list, and the
 * numbers for each dish's detail panel.
 */
export async function getMenuPerformance(actor: AnalyticsActor, branchId: string, query: MenuPerformanceQuery) {
  const branch = await loadBranch(actor, branchId);
  const { commission } = salesSettings(branch.settings);
  const to = branch.today;
  const from = addDays(to, -(query.days - 1));
  const prevFrom = addDays(from, -query.days);
  const weeksFrom = addDays(to, -55);
  const earliest = [prevFrom, weeksFrom].sort()[0]!;
  const now = Date.now();

  const [dishes, recipeLines, lines, alerts, purchases] = await Promise.all([
    prisma.menuItem.findMany({
      where: { organizationId: actor.organizationId, isActive: true, branchItems: { some: { branchId, isAvailable: true } } },
      select: {
        id: true,
        name: true,
        imageUrl: true,
        isRecommended: true,
        category: { select: { name: true } },
        branchItems: { where: { branchId }, select: { price: true, costPrice: true, autoUnavailableAt: true } },
      },
    }),
    prisma.recipeLine.findMany({
      where: { variantId: null, addonId: null, menuItem: { organizationId: actor.organizationId } },
      select: { menuItemId: true, quantity: true, inventoryItem: { select: { id: true, name: true, yieldPercent: true, stocks: { where: { branchId }, select: { avgUnitCost: true } } } } },
    }),
    prisma.orderItem.findMany({
      where: { status: { not: "VOID" }, menuItemId: { not: null }, order: { branchId, status: { not: "CANCELLED" }, businessDate: { gte: earliest, lte: to } } },
      select: {
        menuItemId: true,
        quantity: true,
        orderId: true,
        order: { select: { businessDate: true, orderType: true, source: true, deliveryApp: true } },
      },
    }),
    prisma.stockAlert.findMany({ where: { branchId, type: "OUT_OF_STOCK", createdAt: { gte: new Date(now - 7 * DAY_MS) } }, select: { inventoryItemId: true } }),
    prisma.purchaseLine.findMany({
      where: { purchase: { branchId, createdAt: { gte: new Date(now - 90 * DAY_MS) } } },
      orderBy: { purchase: { createdAt: "asc" } },
      select: { inventoryItemId: true, unitCost: true, purchase: { select: { createdAt: true } } },
    }),
  ]);

  // Cost per plate from the recipe (ingredient average cost ÷ yield).
  const recipeOf = new Map<string, typeof recipeLines>();
  for (const line of recipeLines) recipeOf.set(line.menuItemId, [...(recipeOf.get(line.menuItemId) ?? []), line]);
  const plateCost = (id: string, fallback: number | null) => {
    const recipe = recipeOf.get(id);
    if (!recipe?.length) return fallback;
    return recipe.reduce((sum, line) => sum + (Number(line.inventoryItem.stocks[0]?.avgUnitCost ?? 0) * Number(line.quantity)) / ((line.inventoryItem.yieldPercent || 100) / 100), 0);
  };

  // Ingredient price rises over the last 30 days.
  const firstPrice = new Map<string, number>();
  const lastPrice = new Map<string, number>();
  const monthAgo = now - 30 * DAY_MS;
  for (const line of purchases) {
    if (line.purchase.createdAt.getTime() <= monthAgo || !firstPrice.has(line.inventoryItemId)) firstPrice.set(line.inventoryItemId, Number(line.unitCost));
    lastPrice.set(line.inventoryItemId, Number(line.unitCost));
  }
  const outCount = new Map<string, number>();
  for (const alert of alerts) outCount.set(alert.inventoryItemId, (outCount.get(alert.inventoryItemId) ?? 0) + 1);

  const inChannel = (order: { orderType: string; source: string; deliveryApp: string | null }) => {
    const ch = channelOf(order);
    return query.channel === "all" || (query.channel === "dine_in" ? ch === "Dine-in" : isAppChannel(ch));
  };

  type Stat = { sold: number; prev: number; commissionUnits: number; lastSold: string | null; weeks: number[]; channels: [number, number, number] };
  const stats = new Map<string, Stat>();
  const ordersOf = new Map<string, Set<string>>();
  const weekStart = addDays(to, -55);
  for (const line of lines) {
    const id = line.menuItemId!;
    const stat = stats.get(id) ?? { sold: 0, prev: 0, commissionUnits: 0, lastSold: null, weeks: Array(8).fill(0), channels: [0, 0, 0] };
    const date = line.order.businessDate;
    const ch = channelOf(line.order);
    if (date >= weekStart) {
      const week = Math.min(7, Math.floor((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${weekStart}T00:00:00Z`)) / (7 * DAY_MS)));
      stat.weeks[week]! += line.quantity;
    }
    if (!stat.lastSold || date > stat.lastSold) stat.lastSold = date;
    if (inChannel(line.order)) {
      if (date >= from) {
        stat.sold += line.quantity;
        stat.commissionUnits += line.quantity * commissionRate(ch, commission);
        stat.channels[ch === "Dine-in" ? 0 : ch === "Pickup & QR" ? 1 : 2] += line.quantity;
        const set = ordersOf.get(line.orderId) ?? new Set<string>();
        set.add(id);
        ordersOf.set(line.orderId, set);
      } else if (date >= prevFrom) {
        stat.prev += line.quantity;
      }
    }
    stats.set(id, stat);
  }

  // Dishes ordered together.
  const pairs = new Map<string, Map<string, number>>();
  for (const set of ordersOf.values()) {
    for (const a of set) for (const b of set) {
      if (a === b) continue;
      const map = pairs.get(a) ?? new Map<string, number>();
      map.set(b, (map.get(b) ?? 0) + 1);
      pairs.set(a, map);
    }
  }
  const nameOf = new Map(dishes.map((dish) => [dish.id, dish.name]));
  // The café's latest sale: a dish is "quiet" only if others kept selling after it.
  const lastAnySale = [...stats.values()].reduce<string | null>((latest, stat) => (stat.lastSold && (!latest || stat.lastSold > latest) ? stat.lastSold : latest), null);
  const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);

  const base = dishes
    .filter((dish) => dish.branchItems[0])
    .map((dish) => {
      const branchItem = dish.branchItems[0]!;
      const stat = stats.get(dish.id) ?? { sold: 0, prev: 0, commissionUnits: 0, lastSold: null, weeks: Array(8).fill(0), channels: [0, 0, 0] as [number, number, number] };
      const price = Number(branchItem.price);
      const costValue = plateCost(dish.id, branchItem.costPrice != null ? Number(branchItem.costPrice) : null);
      const cost = costValue ?? 0;
      const commissionShare = stat.sold ? stat.commissionUnits / stat.sold : query.channel === "delivery" ? (commission.swiggy + commission.zomato) / 200 : 0;
      const netPrice = price * (1 - commissionShare);
      const unit = netPrice - cost;

      // Flags for the watch list.
      const recipe = recipeOf.get(dish.id) ?? [];
      const soldOut = recipe.reduce((max, line) => Math.max(max, outCount.get(line.inventoryItem.id) ?? 0), 0);
      const rise = recipe
        .map((line) => {
          const first = firstPrice.get(line.inventoryItem.id);
          const last = lastPrice.get(line.inventoryItem.id);
          return { name: line.inventoryItem.name, percent: first && last ? ((last - first) / first) * 100 : 0 };
        })
        .sort((a, b) => b.percent - a.percent)[0];
      const quietDays = stat.lastSold ? daysBetween(stat.lastSold, to) : null;
      const quietWhileOthersSold = stat.lastSold && lastAnySale ? daysBetween(stat.lastSold, lastAnySale) >= QUIET_DAYS : false;
      let flag: { kind: "sold_out" | "cost" | "quiet"; text: string } | null = null;
      if (soldOut > 0 || branchItem.autoUnavailableAt) flag = { kind: "sold_out", text: soldOut > 1 ? `Sold out ${soldOut}× this week` : "Sold out this week" };
      else if (rise && rise.percent >= COST_RISE) flag = { kind: "cost", text: `${rise.name} cost up ${Math.round(rise.percent)}%` };
      else if (quietDays !== null && quietWhileOthersSold) flag = { kind: "quiet", text: `No sales in ${quietDays} days` };

      const together = [...(pairs.get(dish.id) ?? new Map<string, number>()).entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id]) => nameOf.get(id) ?? "");

      return {
        id: dish.id,
        dish: dish.name,
        category: dish.category.name,
        image: dish.imageUrl,
        special: dish.isRecommended,
        sold: stat.sold,
        /** null: nothing sold in the previous period to compare with. */
        trend: stat.prev ? Math.round(((stat.sold - stat.prev) / stat.prev) * 100) : stat.sold ? null : 0,
        price,
        cost: Math.round(cost * 100) / 100,
        hasCost: costValue !== null,
        commissionShare,
        unit: Math.round(unit * 100) / 100,
        margin: netPrice > 0 ? unit / netPrice : 0,
        profit: Math.round(unit * stat.sold),
        flag,
        weeks: stat.weeks,
        channels: stat.channels,
        together,
      };
    });

  const totalSold = base.reduce((sum, dish) => sum + dish.sold, 0);
  const avgSold = base.length ? totalSold / base.length : 0;
  const avgUnit = base.length ? base.reduce((sum, dish) => sum + dish.unit, 0) / base.length : 0;
  const quadrant = (dish: (typeof base)[number]): Quadrant => (dish.sold >= avgSold && dish.sold > 0 ? (dish.unit >= avgUnit ? "Star" : "Plowhorse") : dish.unit >= avgUnit ? "Puzzle" : "Dog");

  return {
    range: { days: query.days, from, to },
    channel: query.channel,
    commission,
    averages: { sold: avgSold, unit: avgUnit },
    totals: { sold: totalSold, profit: base.reduce((sum, dish) => sum + dish.profit, 0) },
    dishes: base.map((dish) => {
      const q = quadrant(dish);
      return { ...dish, quadrant: q, verdict: VERDICT[q], suggested: suggestPrice(dish.price, dish.cost, dish.commissionShare) };
    }),
    categories: [...new Set(base.map((dish) => dish.category))].sort(),
  };
}

async function loadBranchItem(actor: AnalyticsActor, branchId: string, menuItemId: string) {
  await loadBranch(actor, branchId);
  const item = await prisma.branchMenuItem.findFirst({
    where: { branchId, menuItemId, menuItem: { organizationId: actor.organizationId } },
    select: { id: true, price: true, menuItem: { select: { id: true, name: true, isRecommended: true } } },
  });
  if (!item) throw new AnalyticsError("DISH_NOT_FOUND", "Dish not found on this outlet's menu", 404);
  return item;
}

/** "Update price everywhere": the outlet's price on POS, QR and delivery apps. */
export async function repriceDish(actor: AnalyticsActor, branchId: string, menuItemId: string, price: number) {
  const item = await loadBranchItem(actor, branchId, menuItemId);
  await prisma.branchMenuItem.update({ where: { id: item.id }, data: { price } });
  return { id: menuItemId, name: item.menuItem.name, oldPrice: Number(item.price), price };
}

/** Today's special: shown first on the QR menu and POS. */
export async function setSpecial(actor: AnalyticsActor, branchId: string, menuItemId: string, special: boolean) {
  const item = await loadBranchItem(actor, branchId, menuItemId);
  await prisma.menuItem.update({ where: { id: item.menuItem.id }, data: { isRecommended: special } });
  return { id: menuItemId, name: item.menuItem.name, special };
}

/** Remove from (or put back on) the outlet's menu: hidden on POS, QR and delivery apps. */
export async function setOnMenu(actor: AnalyticsActor, branchId: string, menuItemId: string, available: boolean) {
  const item = await loadBranchItem(actor, branchId, menuItemId);
  await prisma.branchMenuItem.update({ where: { id: item.id }, data: { isAvailable: available, autoUnavailableAt: null } });
  return { id: menuItemId, name: item.menuItem.name, available };
}
