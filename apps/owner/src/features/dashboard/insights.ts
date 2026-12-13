import { BellRinging01, Clock, PackageX, TrendUp01, Users01, Wallet02, Zap } from "@untitledui/icons";
import { formatHourRange, formatRupees, formatRupeesCompact } from "@/lib/format";
import type { HourBucket, ItemSales, LiveDashboard, PaymentRequestList, StockAlertList } from "./api";
import type { AttentionItem } from "./components/attention-list";
import type { Suggestion } from "./components/suggestions-card";

/**
 * Turns report data into "Needs your attention" items, biggest money at
 * risk first.
 *
 * @param data - Lapsed regulars, stock alerts, unconfirmed UPI payments and live counts.
 * @returns The attention items.
 */
export function buildAttentionItems(data: {
    lapsed?: { total: number; averageSpend: number };
    alerts?: StockAlertList;
    payments?: PaymentRequestList;
    live?: LiveDashboard["live"];
}): AttentionItem[] {
    const items: AttentionItem[] = [];

    if (data.lapsed && data.lapsed.total > 0) {
        items.push({
            id: "lapsed",
            icon: Users01,
            title: `${data.lapsed.total} regular${data.lapsed.total === 1 ? "" : "s"} haven't visited in 60 days`,
            detail: `They used to spend ~${formatRupees(data.lapsed.averageSpend)} a visit`,
            atRisk: Math.round(data.lapsed.total * data.lapsed.averageSpend),
            tone: "error",
            actionLabel: "Send offer",
            actionHref: "/campaigns",
        });
    }

    if (data.payments && data.payments.total > 0) {
        const amount = data.payments.requests.reduce((sum, request) => sum + request.amountPaise, 0) / 100;

        items.push({
            id: "upi",
            icon: Wallet02,
            title: `${data.payments.total} UPI payment${data.payments.total === 1 ? "" : "s"} waiting for confirmation`,
            detail: "Guests say they paid. Check your UPI app and confirm.",
            atRisk: amount,
            tone: "warning",
            actionLabel: "Confirm",
            actionHref: "/reconciliation",
        });
    }

    if (data.alerts && data.alerts.total > 0) {
        const outOfStock = data.alerts.alerts.filter((alert) => alert.type === "out_of_stock");
        const first = data.alerts.alerts[0];

        items.push({
            id: "stock",
            icon: PackageX,
            title:
                data.alerts.total === 1 && first
                    ? `${first.item.name} is ${first.type === "out_of_stock" ? "out of stock" : "running low"}`
                    : `${data.alerts.total} ingredients are low or out of stock`,
            detail: first
                ? `${first.item.name}: ${first.quantity} ${first.item.unit} left${outOfStock.length > 0 ? ` · ${outOfStock.length} out of stock` : ""}`
                : "Restock before service",
            atRisk: 0,
            tone: outOfStock.length > 0 ? "error" : "warning",
            actionLabel: "Order stock",
            actionHref: "/purchasing",
        });
    }

    const waiting = (data.live?.pendingQrOrders ?? 0) + (data.live?.openTableRequests ?? 0);

    if (waiting > 0) {
        items.push({
            id: "tables",
            icon: BellRinging01,
            title: `${waiting} table request${waiting === 1 ? "" : "s"} waiting`,
            detail: `${data.live?.pendingQrOrders ?? 0} QR orders to accept · ${data.live?.openTableRequests ?? 0} waiter calls`,
            atRisk: 0,
            tone: "warning",
            actionLabel: "View",
            actionHref: "/live-orders",
        });
    }

    return items.sort((a, b) => b.atRisk - a.atRisk);
}

/**
 * Works out simple, data-based suggestions: the quietest stretch between
 * busy hours, the dish growing fastest, and the busiest hour.
 *
 * @param data - Hourly and item sales for this and the comparison period.
 * @returns Up to three suggestions.
 */
export function buildSuggestions(data: {
    hourly?: HourBucket[];
    compareHourly?: HourBucket[];
    items?: ItemSales;
    compareItems?: ItemSales;
}): Suggestion[] {
    const suggestions: Suggestion[] = [];
    const open = (data.hourly ?? []).filter((bucket) => bucket.sales > 0);

    // Quietest two-hour window between the first and last trading hour.
    if (open.length >= 4) {
        const first = open[0]!.hour;
        const last = open[open.length - 1]!.hour;
        const byHour = new Map((data.hourly ?? []).map((bucket) => [bucket.hour, bucket.sales]));
        const average = open.reduce((sum, bucket) => sum + bucket.sales, 0) / open.length;
        let quietest: { hour: number; sales: number } | null = null;

        for (let hour = first + 1; hour < last - 1; hour += 1) {
            const sales = (byHour.get(hour) ?? 0) + (byHour.get(hour + 1) ?? 0);

            if (!quietest || sales < quietest.sales) {
                quietest = { hour, sales };
            }
        }

        if (quietest && quietest.sales / 2 < average * 0.6) {
            const dip = Math.round((1 - quietest.sales / 2 / average) * 100);

            suggestions.push({
                id: "quiet-hours",
                icon: Clock,
                title: `Run an offer ${formatHourRange(quietest.hour, quietest.hour + 2)}`,
                detail: `Sales dip ${dip}% in that slot. A happy-hour offer usually lifts it.`,
                actionLabel: "Make offer",
                actionHref: "/offers",
            });
        }
    }

    // Dish growing fastest vs the comparison period.
    if (data.items && data.compareItems) {
        const previous = new Map(data.compareItems.items.map((item) => [item.name, item.revenue]));
        const growing = data.items.items
            .map((item) => ({ item, before: previous.get(item.name) ?? 0 }))
            .filter(({ item, before }) => before > 0 && item.revenue > before && item.quantity >= 3)
            .map(({ item, before }) => ({ item, growth: ((item.revenue - before) / before) * 100 }))
            .sort((a, b) => b.growth - a.growth)[0];

        if (growing && growing.growth >= 10) {
            suggestions.push({
                id: "trending",
                icon: TrendUp01,
                title: `${growing.item.name} is up ${Math.round(growing.growth)}%`,
                detail: "Feature it at the top of the QR menu while it's trending.",
                actionLabel: "Feature",
                actionHref: "/menu",
            });
        }
    }

    // Busiest hour: make sure there are enough hands on the floor.
    const peak = open.reduce<HourBucket | null>((best, bucket) => (!best || bucket.sales > best.sales ? bucket : best), null);

    if (peak && open.length >= 2) {
        suggestions.push({
            id: "peak",
            icon: Zap,
            title: `Staff up for ${formatHourRange(peak.hour, peak.hour + 1)}`,
            detail: `Your busiest hour: ${formatRupeesCompact(peak.sales)} from ${peak.bills} bills.`,
            actionLabel: "Open shifts",
            actionHref: "/shift-control",
        });
    }

    return suggestions.slice(0, 3);
}
