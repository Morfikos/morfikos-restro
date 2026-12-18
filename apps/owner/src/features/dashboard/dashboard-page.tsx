import { useMemo, useState } from "react";
import { parseDate } from "@internationalized/date";
import { BarChartSquare02, Stars02 } from "@untitledui/icons";
import { DateRangePicker } from "@/components/application/date-picker/date-range-picker";
import { ButtonGroup, ButtonGroupItem } from "@/components/base/button-group/button-group";
import { Button } from "@/components/base/buttons/button";
import { Select } from "@/components/base/select/select";
import { useMe } from "@/features/auth/api";
import { formatChange, formatPercent, formatRupeesCompact, percentChange } from "@/lib/format";
import { useAuthStore } from "@/stores/auth-store";
import {
    useFoodCost,
    useGuestMix,
    useHourlySales,
    useItemSales,
    useKitchenBoard,
    useLapsedGuests,
    useLiveDashboard,
    useOpenShifts,
    useSalesSummary,
    useStockAlerts,
    useTableCount,
    useUnconfirmedPayments,
} from "./api";
import { AttentionList } from "./components/attention-list";
import { KpiCard } from "./components/kpi-card";
import { OrdersByChannel } from "./components/orders-by-channel";
import { RightNowStrip } from "./components/right-now-strip";
import { SalesByHour } from "./components/sales-by-hour";
import { SuggestionsCard } from "./components/suggestions-card";
import { buildAttentionItems, buildSuggestions } from "./insights";
import { type DateRange, type PeriodKey, formatLongDate, getPeriodRanges, localToday } from "./period";

/** Food cost at or under this share of sales is healthy. */
const FOOD_COST_TARGET = 35;

const PERIODS: { id: PeriodKey; label: string }[] = [
    { id: "today", label: "Today" },
    { id: "week", label: "This week" },
    { id: "month", label: "This month" },
    { id: "custom", label: "Custom" },
];

/**
 * Greets by time of day.
 *
 * @returns "Good morning", "Good afternoon" or "Good evening".
 */
function greeting(): string {
    const hour = new Date().getHours();

    return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

/**
 * Picks the badge tone for a change where "up" is good.
 *
 * @param change - The change, or null.
 * @returns The tone.
 */
function tone(change: number | null): "positive" | "negative" | "neutral" {
    if (change === null || Math.round(change) === 0) return "neutral";

    return change > 0 ? "positive" : "negative";
}

/**
 * The owner's home dashboard: headline numbers for the chosen period
 * against a comparison period, what's happening right now, what needs
 * attention, suggestions, sales by hour and orders by channel.
 */
export const DashboardPage = () => {
    const { data: me } = useMe();
    const branchId = useAuthStore((state) => state.branchId);
    const setBranch = useAuthStore((state) => state.setBranch);

    const [period, setPeriod] = useState<PeriodKey>("today");
    const [customRange, setCustomRange] = useState<DateRange | undefined>();

    const live = useLiveDashboard();
    const today = live.data?.date ?? localToday();
    const ranges = useMemo(() => getPeriodRanges(period, today, customRange), [period, today, customRange]);

    const summary = useSalesSummary(ranges.current);
    const compareSummary = useSalesSummary(ranges.compare);
    const hourly = useHourlySales(ranges.current);
    const compareHourly = useHourlySales(ranges.compare);
    const items = useItemSales(ranges.current);
    const compareItems = useItemSales(ranges.compare);
    const foodCost = useFoodCost(ranges.current);
    const compareFoodCost = useFoodCost(ranges.compare);
    const guests = useGuestMix(ranges.current);
    const compareGuests = useGuestMix(ranges.compare);

    const lapsed = useLapsedGuests();
    const alerts = useStockAlerts();
    const payments = useUnconfirmedPayments();
    const tables = useTableCount();
    const shifts = useOpenShifts();
    const kitchen = useKitchenBoard();

    const attention = buildAttentionItems({ lapsed: lapsed.data, alerts: alerts.data, payments: payments.data, live: live.data?.live });
    const suggestions = buildSuggestions({
        hourly: hourly.data?.hourly,
        compareHourly: compareHourly.data?.hourly,
        items: items.data,
        compareItems: compareItems.data,
    });

    const firstName = me?.user.name.split(" ")[0] ?? "";
    const branchName = me?.user.branches.find((branch) => branch.id === branchId)?.name;

    // ── Sales & orders ────────────────────────────────────────────────────
    const totals = summary.data?.totals;
    const previous = compareSummary.data?.totals;
    const salesChange = totals && previous ? percentChange(totals.totalSales, previous.totalSales) : null;
    const ordersChange = totals && previous ? percentChange(totals.bills, previous.bills) : null;

    // ── Profit (sales minus food cost from recipes) ───────────────────────
    const cost = foodCost.data?.totals;
    const previousCost = compareFoodCost.data?.totals;
    const marginPercent = cost && cost.revenue > 0 ? (cost.grossMargin / cost.revenue) * 100 : null;
    const previousMargin = previousCost && previousCost.revenue > 0 ? (previousCost.grossMargin / previousCost.revenue) * 100 : null;
    const hasRecipes = Boolean(cost && cost.foodCost > 0);
    const discountPercent = totals && totals.grossSales > 0 ? (totals.discounts / totals.grossSales) * 100 : 0;

    // ── Repeat guests ─────────────────────────────────────────────────────
    const repeatPercent = guests.data && guests.data.total > 0 ? (guests.data.returning / guests.data.total) * 100 : null;
    const previousRepeat = compareGuests.data && compareGuests.data.total > 0 ? (compareGuests.data.returning / compareGuests.data.total) * 100 : null;

    // ── Right now ─────────────────────────────────────────────────────────
    const tickets = kitchen.data?.stations.flatMap((station) => station.tickets) ?? [];
    const averageTicketMinutes = tickets.length
        ? Math.round(tickets.reduce((sum, ticket) => sum + (Date.now() - new Date(ticket.createdAt).getTime()), 0) / tickets.length / 60_000)
        : 0;
    const lateTickets = tickets.filter((ticket) => ticket.late).length;
    const occupied = live.data?.live.occupiedTables ?? 0;
    const tableTotal = tables.data?.total ?? 0;

    const liveStats = [
        {
            label: "Live orders",
            value: String(live.data?.live.runningOrders ?? "—"),
            detail: `${formatRupeesCompact(live.data?.live.runningOrdersValue ?? 0)} running · ${live.data?.live.pendingQrOrders ?? 0} QR waiting`,
        },
        {
            label: "Tables in use",
            value: tableTotal ? `${occupied} / ${tableTotal}` : String(occupied),
            detail: tableTotal ? `${Math.round((occupied / tableTotal) * 100)}% full` : "Add tables to see occupancy",
        },
        {
            label: "Table requests",
            value: String(live.data?.live.openTableRequests ?? "—"),
            detail: `${live.data?.live.openQrSessions ?? 0} QR tables open`,
        },
        {
            label: "Kitchen",
            value: tickets.length ? `${averageTicketMinutes} min` : "Idle",
            detail: tickets.length ? `${tickets.length} tickets${lateTickets ? ` · ${lateTickets} late` : ""}` : "No tickets on the board",
        },
        {
            label: "Staff on shift",
            value: String(shifts.data?.total ?? "—"),
            detail: "Open cash drawers",
        },
    ];

    const now = new Date().toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
    const compareShort = ranges.compareLabel.replace(/^vs /, "");

    return (
        <div className="mx-auto max-w-7xl px-4 py-6 lg:px-8 lg:py-8">
            {/* ── Header ─────────────────────────────────────────────────── */}
            <header className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                <div>
                    <p className="text-xs font-semibold tracking-wider text-brand-secondary uppercase">Overview</p>
                    <h1 className="mt-1 text-display-sm font-semibold text-primary">
                        {greeting()}
                        {firstName ? `, ${firstName}` : ""}
                    </h1>
                    <p className="mt-1 text-sm text-tertiary">
                        {formatLongDate(today)} · {attention.length} thing{attention.length === 1 ? "" : "s"} need{attention.length === 1 ? "s" : ""} you today
                        {branchName ? ` · ${branchName}` : ""}
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                    {(me?.user.branches.length ?? 0) > 1 && (
                        <Select
                            aria-label="Branch"
                            size="sm"
                            className="w-44"
                            selectedKey={branchId}
                            onSelectionChange={(key) => key && setBranch(String(key))}
                            items={me?.user.branches.map((branch) => ({ id: branch.id, label: branch.name }))}
                        >
                            {(item) => <Select.Item id={item.id} label={item.label} />}
                        </Select>
                    )}
                    <Button size="sm" color="secondary" iconLeading={Stars02} href="/copilot">
                        Ask Copilot
                    </Button>
                    <Button size="sm" iconLeading={BarChartSquare02} href="/sales">
                        Full report
                    </Button>
                </div>
            </header>

            {/* ── Period ─────────────────────────────────────────────────── */}
            <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                    <ButtonGroup
                        size="sm"
                        selectedKeys={[period]}
                        onSelectionChange={(keys) => {
                            const [key] = [...keys];
                            if (key) setPeriod(key as PeriodKey);
                        }}
                        disallowEmptySelection
                    >
                        {PERIODS.map((entry) => (
                            <ButtonGroupItem key={entry.id} id={entry.id}>
                                {entry.label}
                            </ButtonGroupItem>
                        ))}
                    </ButtonGroup>

                    {period === "custom" && (
                        <DateRangePicker
                            aria-label="Custom range"
                            value={customRange ? { start: parseDate(customRange.from), end: parseDate(customRange.to) } : null}
                            onChange={(value) => value && setCustomRange({ from: value.start.toString(), to: value.end.toString() })}
                        />
                    )}
                </div>
                <p className="text-xs text-tertiary">Compared {ranges.compareLabel}</p>
            </div>

            {/* ── Headline numbers ───────────────────────────────────────── */}
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <KpiCard
                    label="Sales"
                    isLoading={summary.isLoading}
                    value={formatRupeesCompact(totals?.totalSales ?? 0)}
                    change={salesChange !== null ? formatChange(salesChange) : null}
                    changeTone={tone(salesChange)}
                    detail={`${compareShort}: ${formatRupeesCompact(previous?.totalSales ?? 0)}`}
                    progress={previous?.totalSales ? ((totals?.totalSales ?? 0) / previous.totalSales) * 100 : null}
                    footer={previous?.totalSales ? `${Math.round(((totals?.totalSales ?? 0) / previous.totalSales) * 100)}% of ${compareShort}` : "No sales to compare yet"}
                />
                <KpiCard
                    label="Orders"
                    isLoading={summary.isLoading}
                    value={String(totals?.bills ?? 0)}
                    change={ordersChange !== null ? formatChange(ordersChange) : null}
                    changeTone={tone(ordersChange)}
                    detail={`Avg bill ${formatRupeesCompact(totals?.averageBillValue ?? 0)} · ${compareShort}: ${previous?.bills ?? 0} orders`}
                    progress={previous?.bills ? ((totals?.bills ?? 0) / previous.bills) * 100 : null}
                    footer={`${totals?.itemsSold ?? 0} items sold`}
                />
                <KpiCard
                    label="Profit"
                    isLoading={foodCost.isLoading}
                    value={hasRecipes ? formatRupeesCompact(cost?.grossMargin ?? 0) : "—"}
                    change={marginPercent !== null && previousMargin !== null && hasRecipes ? formatChange(marginPercent - previousMargin, "pts") : null}
                    changeTone={tone(marginPercent !== null && previousMargin !== null ? marginPercent - previousMargin : null)}
                    detail={
                        hasRecipes
                            ? `Margin ${formatPercent(marginPercent ?? 0)} · food cost ${formatPercent(cost?.foodCostPercent ?? 0)} · discounts ${formatPercent(discountPercent)}`
                            : "Add recipes to your dishes to see food cost and profit"
                    }
                    progress={hasRecipes ? marginPercent : null}
                    footer={
                        hasRecipes
                            ? (cost?.foodCostPercent ?? 0) <= FOOD_COST_TARGET
                                ? `Food cost under ${FOOD_COST_TARGET}% ✓`
                                : `Food cost above ${FOOD_COST_TARGET}% target`
                            : undefined
                    }
                />
                <KpiCard
                    label="Repeat guests"
                    isLoading={guests.isLoading}
                    value={repeatPercent !== null ? formatPercent(Math.round(repeatPercent)) : "—"}
                    change={repeatPercent !== null && previousRepeat !== null ? formatChange(repeatPercent - previousRepeat, "pts") : null}
                    changeTone={tone(repeatPercent !== null && previousRepeat !== null ? repeatPercent - previousRepeat : null)}
                    detail={`${guests.data?.returning ?? 0} returning · ${guests.data?.newGuests ?? 0} new`}
                    progress={repeatPercent}
                    footer={repeatPercent === null ? "Capture guest phone numbers at billing to track visits" : `${compareShort}: ${previousRepeat !== null ? formatPercent(Math.round(previousRepeat)) : "—"}`}
                />
            </div>

            {/* ── Right now ──────────────────────────────────────────────── */}
            <div className="mt-6">
                <RightNowStrip time={now} stats={liveStats} />
            </div>

            {/* ── Attention & suggestions ────────────────────────────────── */}
            <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-[3fr_2fr]">
                <AttentionList items={attention} isLoading={lapsed.isLoading && alerts.isLoading} />
                <SuggestionsCard suggestions={suggestions} />
            </div>

            {/* ── Charts ─────────────────────────────────────────────────── */}
            <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-[3fr_2fr]">
                <SalesByHour current={hourly.data?.hourly ?? []} compare={compareHourly.data?.hourly ?? []} compareLabel={compareShort} />
                <OrdersByChannel
                    current={summary.data?.byOrderType ?? []}
                    compare={compareSummary.data?.byOrderType ?? []}
                    qrShare={summary.data?.bySource.find((row) => row.key === "qr")?.share ?? 0}
                    compareLabel={ranges.compareLabel}
                />
            </div>
        </div>
    );
};
