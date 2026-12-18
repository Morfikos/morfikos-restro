import { prisma } from "@morfikos/database";
import type { SalesQuery, SalesSettings } from "@morfikos/validation";
import {
  addDays,
  AnalyticsError,
  branchScope,
  channelOf,
  commissionRate,
  datesBetween,
  dayDiff,
  dowDate,
  isAppChannel,
  localHour,
  salesSettings,
  settingsOf,
  shortDate,
  weekdayOf,
  type AnalyticsActor,
} from "./common.js";

/** Two-hour slots of the "By time of day" chart (8 am … 10 pm). */
export const DAYPARTS = ["8a", "10a", "12p", "2p", "4p", "6p", "8p", "10p"];
/** "Today" breakdown rows. */
const TODAY_SLOTS = ["8–11 am", "11 am–2 pm", "2–5 pm", "5–8 pm", "8–11 pm"];

/** Hour → daypart (late night joins 10 pm, early morning joins 8 am). */
function daypartOf(hour: number): number {
  if (hour < 3) return 7;
  if (hour < 10) return 0;
  return Math.min(7, Math.floor((hour - 8) / 2));
}

function todaySlotOf(hour: number): number {
  if (hour < 11) return 0;
  if (hour < 14) return 1;
  if (hour < 17) return 2;
  if (hour < 20) return 3;
  return 4;
}

const rupees = (paise: number) => Math.round(paise) / 100;

/** The dates a range covers, its label, and the comparison dates. */
export function resolveRange(query: Pick<SalesQuery, "range" | "from" | "to">, today: string) {
  let from = today;
  let to = today;
  if (query.range === "week") from = addDays(today, -((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7));
  if (query.range === "30d") from = addDays(today, -29);
  if (query.range === "custom") {
    from = query.from!;
    to = query.to!;
    if (dayDiff(from, to) > 366) throw new AnalyticsError("RANGE_TOO_LONG", "Pick at most a year", 400);
  }
  const days = dayDiff(from, to) + 1;
  const label = query.range === "today" ? "Today" : query.range === "week" ? "This week" : query.range === "30d" ? "Last 30 days" : `${shortDate(from)} – ${shortDate(to)}`;
  return { from, to, days, label };
}

/** Comparison period and how to name it ("last week", "same period last year", an outlet). */
function compareRange(range: ReturnType<typeof resolveRange>, kind: SalesQuery["range"], compare: string) {
  if (compare === "last_year") return { from: addDays(range.from, -364), to: addDays(range.to, -364), label: "same period last year" };
  if (compare !== "previous") return { from: range.from, to: range.to, label: "" };
  const label = kind === "today" ? "yesterday" : kind === "week" ? "last week" : `previous ${range.days} days`;
  // "This week" so far compares with the same days of last week.
  return { from: addDays(range.from, kind === "week" ? -7 : -range.days), to: addDays(range.to, kind === "week" ? -7 : -range.days), label };
}

type Period = Awaited<ReturnType<typeof loadPeriod>>;

/**
 * Settled bills of some outlets between two business dates, each with its
 * channel, net (after discounts), hour and staff; plus refunds.
 */
async function loadPeriod(branchIds: string[], from: string, to: string, timezone: string, channel: string | undefined, commission: ReturnType<typeof salesSettings>["commission"]) {
  const [bills, credits] = await Promise.all([
    prisma.bill.findMany({
      where: { branchId: { in: branchIds }, status: "SETTLED", businessDate: { gte: from, lte: to } },
      select: {
        id: true,
        businessDate: true,
        subtotalPaise: true,
        serviceChargePaise: true,
        discountPaise: true,
        taxPaise: true,
        totalPaise: true,
        settledAt: true,
        createdAt: true,
        createdById: true,
        orders: {
          where: { status: { not: "CANCELLED" } },
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            orderType: true,
            source: true,
            deliveryApp: true,
            createdById: true,
            items: { where: { status: { not: "VOID" } }, select: { quantity: true, lineSubtotal: true, menuItem: { select: { category: { select: { name: true } } } } } },
          },
        },
        payments: { select: { method: true, amountPaise: true, tipPaise: true } },
      },
    }),
    prisma.creditNote.findMany({
      where: { branchId: { in: branchIds }, businessDate: { gte: from, lte: to } },
      select: { creditAmountPaise: true, taxPaise: true, invoice: { select: { bill: { select: { orders: { take: 1, orderBy: { createdAt: "asc" }, select: { orderType: true, source: true, deliveryApp: true } } } } } } },
    }),
  ]);

  const rows = bills
    .map((bill) => {
      const first = bill.orders[0];
      const ch = channelOf(first);
      const gross = bill.subtotalPaise + bill.serviceChargePaise;
      const net = gross - bill.discountPaise;
      const at = bill.settledAt ?? bill.createdAt;
      return {
        ...bill,
        channel: ch,
        gross,
        net,
        commission: net * commissionRate(ch, commission),
        hour: localHour(timezone, at),
        staffId: first?.createdById ?? bill.createdById,
        orderCount: Math.max(1, bill.orders.length),
        tips: bill.payments.reduce((sum, payment) => sum + payment.tipPaise, 0),
      };
    })
    .filter((bill) => !channel || bill.channel === channel);

  const refunds = credits
    .filter((note) => !channel || channelOf(note.invoice.bill?.orders[0]) === channel)
    .reduce((sum, note) => sum + Math.max(0, note.creditAmountPaise - note.taxPaise), 0);

  return { bills: rows, refunds };
}

/** The four numbers and the money flow of a period. */
function summarize(period: Period) {
  const sum = (pick: (bill: Period["bills"][number]) => number) => period.bills.reduce((total, bill) => total + pick(bill), 0);
  const gross = sum((bill) => bill.gross);
  const discounts = sum((bill) => bill.discountPaise);
  const net = gross - discounts - period.refunds;
  return {
    gross: rupees(gross),
    discounts: rupees(discounts),
    refunds: rupees(period.refunds),
    net: rupees(net),
    tax: rupees(sum((bill) => bill.taxPaise)),
    tips: rupees(sum((bill) => bill.tips)),
    orders: sum((bill) => bill.orderCount),
    bills: period.bills.length,
  };
}

function dayparts(period: Period) {
  const out = DAYPARTS.map(() => 0);
  for (const bill of period.bills) out[daypartOf(bill.hour)]! += bill.net;
  return out.map(rupees);
}

/** Average sales by weekday × daypart over the dates (Mon first). */
function heatmap(period: Period, from: string, to: string) {
  const sums = Array.from({ length: 7 }, () => DAYPARTS.map(() => 0));
  const counts = Array.from({ length: 7 }, () => 0);
  for (const date of datesBetween(from, to)) counts[weekdayOf(date)]! += 1;
  for (const bill of period.bills) sums[weekdayOf(bill.businessDate)]![daypartOf(bill.hour)]! += bill.net;
  return sums.map((row, weekday) => row.map((value) => rupees(counts[weekday] ? value / counts[weekday]! : 0)));
}

const CHANNEL_ORDER = ["Dine-in", "Pickup & QR", "Swiggy", "Zomato", "Own delivery"];

function channelRows(period: Period) {
  return CHANNEL_ORDER.map((name) => {
    const list = period.bills.filter((bill) => bill.channel === name);
    const sales = list.reduce((sum, bill) => sum + bill.net, 0);
    const commission = list.reduce((sum, bill) => sum + bill.commission, 0);
    const orders = list.reduce((sum, bill) => sum + bill.orderCount, 0);
    return { channel: name, sales: rupees(sales), orders, avgBill: list.length ? rupees(sales / list.length) : 0, commission: rupees(commission), net: rupees(sales - commission), hasCommission: name !== "Dine-in" && name !== "Pickup & QR" };
  }).filter((row) => row.channel !== "Own delivery" || row.orders > 0);
}

/** How guests paid: UPI, card, cash, and what delivery apps collected. */
function paymentRows(period: Period) {
  const totals = { UPI: 0, Card: 0, Cash: 0, "Wallet & app": 0 };
  for (const bill of period.bills) {
    if (isAppChannel(bill.channel)) {
      totals["Wallet & app"] += bill.totalPaise;
      continue;
    }
    for (const payment of bill.payments) {
      const key = payment.method === "UPI" ? "UPI" : payment.method === "CARD" ? "Card" : "Cash";
      totals[key] += payment.amountPaise;
    }
  }
  const all = Object.values(totals).reduce((sum, value) => sum + value, 0);
  return Object.entries(totals).map(([label, amount]) => ({ label, amount: rupees(amount), share: all ? amount / all : 0 }));
}

/** Breakdown tables: by day (or time slot today), by category, by staff. */
async function breakdowns(period: Period, range: ReturnType<typeof resolveRange>, isToday: boolean) {
  // By day
  const labels = isToday ? TODAY_SLOTS : datesBetween(range.from, range.to).map((date) => (range.days <= 7 ? dowDate(date) : shortDate(date)));
  const dates = isToday ? [] : datesBetween(range.from, range.to);
  const day = labels.map((label) => ({ label, orders: 0, dineIn: 0, online: 0, discounts: 0, net: 0 }));
  for (const bill of period.bills) {
    const row = day[isToday ? todaySlotOf(bill.hour) : dates.indexOf(bill.businessDate)];
    if (!row) continue;
    row.orders += bill.orderCount;
    row.discounts += bill.discountPaise;
    row.net += bill.net;
    if (bill.channel === "Dine-in") row.dineIn += bill.net;
    else row.online += bill.net;
  }

  // By category: each bill's net and discount shared across its dishes by value.
  const categories = new Map<string, { items: number; net: number; discounts: number }>();
  for (const bill of period.bills) {
    const lines = bill.orders.flatMap((order) => order.items);
    const value = lines.reduce((sum, line) => sum + Number(line.lineSubtotal), 0);
    for (const line of lines) {
      const share = value ? Number(line.lineSubtotal) / value : 0;
      const name = line.menuItem?.category.name ?? "Other";
      const entry = categories.get(name) ?? { items: 0, net: 0, discounts: 0 };
      entry.items += line.quantity;
      entry.net += bill.net * share;
      entry.discounts += bill.discountPaise * share;
      categories.set(name, entry);
    }
  }
  const netAll = period.bills.reduce((sum, bill) => sum + bill.net, 0);
  const category = [...categories.entries()]
    .sort((a, b) => b[1].net - a[1].net)
    .map(([label, entry]) => ({ label, items: entry.items, share: netAll ? entry.net / netAll : 0, avgPrice: entry.items ? rupees(entry.net / entry.items) : 0, discounts: rupees(entry.discounts), net: rupees(entry.net) }));

  // By staff: the person who took the order.
  const staffTotals = new Map<string, { orders: number; bills: number; net: number; discounts: number }>();
  for (const bill of period.bills) {
    const entry = staffTotals.get(bill.staffId) ?? { orders: 0, bills: 0, net: 0, discounts: 0 };
    entry.orders += bill.orderCount;
    entry.bills += 1;
    entry.net += bill.net;
    entry.discounts += bill.discountPaise;
    staffTotals.set(bill.staffId, entry);
  }
  const people = staffTotals.size
    ? await prisma.user.findMany({
        where: { id: { in: [...staffTotals.keys()] } },
        select: { id: true, name: true, memberships: { select: { staffRole: { select: { name: true } } }, take: 1 } },
      })
    : [];
  const nameOf = new Map(people.map((person) => [person.id, `${person.name}${person.memberships[0]?.staffRole?.name ? ` (${person.memberships[0].staffRole.name.toLowerCase()})` : ""}`]));
  const staff = [...staffTotals.entries()]
    .sort((a, b) => b[1].net - a[1].net)
    .map(([id, entry]) => ({ label: nameOf.get(id) ?? "Someone", orders: entry.orders, share: netAll ? entry.net / netAll : 0, avgBill: entry.bills ? rupees(entry.net / entry.bills) : 0, discounts: rupees(entry.discounts), net: rupees(entry.net) }));

  return {
    day: day.map((row) => ({ ...row, dineIn: rupees(row.dineIn), online: rupees(row.online), discounts: rupees(row.discounts), net: rupees(row.net) })),
    category,
    staff,
    firstColumn: isToday ? "Time" : "Day",
  };
}

/**
 * Everything the Sales page shows for one outlet (or all), a range and a
 * comparison: the four numbers, money flow, time of day, busy slots,
 * channels, payments and the breakdown tables.
 */
export async function getSalesBoard(actor: AnalyticsActor, query: SalesQuery) {
  const scope = await branchScope(actor, query.branch);
  const settings = salesSettings(scope.settings);
  const range = resolveRange(query, scope.today);
  const cmp = compareRange(range, query.range, query.compare);

  let cmpIds = scope.ids;
  let cmpLabel = cmp.label;
  if (query.compare !== "previous" && query.compare !== "last_year") {
    const other = scope.all.find((branch) => branch.id === query.compare);
    if (!other) throw new AnalyticsError("BRANCH_ACCESS_DENIED", "You can't compare with this outlet", 403);
    cmpIds = [other.id];
    cmpLabel = other.name;
  }

  // Busy slots use at least the last 4 weeks so every weekday has data.
  const heatFrom = range.days >= 7 ? range.from : addDays(range.to, -27);
  const [current, previous, heatPeriod] = await Promise.all([
    loadPeriod(scope.ids, range.from, range.to, scope.timezone, query.channel, settings.commission),
    loadPeriod(cmpIds, cmp.from, cmp.to, scope.timezone, query.channel, settings.commission),
    range.days >= 7 ? null : loadPeriod(scope.ids, heatFrom, range.to, scope.timezone, query.channel, settings.commission),
  ]);

  const names = scope.picked.map((branch) => branch.name);
  return {
    outlets: [
      ...scope.all.map((branch) => ({ id: branch.id, name: branch.name })),
      ...(scope.all.length > 1 ? [{ id: "all", name: scope.all.length === 2 ? "Both outlets" : "All outlets" }] : []),
    ],
    outletName: query.branch === "all" ? (scope.all.length === 2 ? "Both outlets" : "All outlets") : names[0]!,
    compareOutlets: query.branch === "all" ? [] : scope.all.filter((branch) => branch.id !== query.branch).map((branch) => ({ id: branch.id, name: branch.name })),
    range: { ...range, today: scope.today },
    compare: { from: cmp.from, to: cmp.to, label: cmpLabel },
    settings,
    current: summarize(current),
    previous: summarize(previous),
    dayparts: { labels: DAYPARTS, current: dayparts(current), previous: dayparts(previous) },
    heat: heatmap(heatPeriod ?? current, heatFrom, range.to),
    channels: channelRows(current),
    payments: paymentRows(current),
    breakdown: await breakdowns(current, range, query.range === "today"),
  };
}

/** Saves commission rates and the accountant's email for the outlet(s). */
export async function saveSalesSettings(actor: AnalyticsActor, branch: string, input: SalesSettings) {
  const scope = await branchScope(actor, branch);
  for (const picked of scope.picked) {
    const settings = settingsOf(picked.settings);
    await prisma.branch.update({ where: { id: picked.id }, data: { settings: { ...settings, sales: input } } });
  }
  return { settings: input };
}
