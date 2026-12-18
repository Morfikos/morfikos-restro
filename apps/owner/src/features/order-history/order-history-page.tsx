import { useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Checkbox, ChipSelect, EmptyState, Icon, PageHeader, Select, Tabs, TextField, Toast } from "@morfikos/design-system";
import { printBill } from "@morfikos/pos";
import { RdsModal } from "@/components/rds-modal";
import { ApiError, api } from "@/lib/api";
import { useAuthStore } from "@/stores/auth-store";
import { cx } from "@/utils/cx";
import {
    type DateRange,
    downloadExport,
    type HistoryFilters,
    type HistoryRow,
    type HistorySort,
    useOrderHistory,
    useOrderHistoryActions,
    useOrderSummary,
    useSavedViews,
    useStaff,
    useTables,
} from "./api";
import { OrderDrawer, STATUS_TONE, money, when } from "./order-drawer";

type RangeKey = "today" | "yesterday" | "last7" | "month";
type OptionalColumn = "items" | "table" | "staff" | "payment";

const RANGES: { value: RangeKey; label: string }[] = [
    { value: "today", label: "Today" },
    { value: "yesterday", label: "Yesterday" },
    { value: "last7", label: "Last 7 days" },
    { value: "month", label: "This month" },
];

/** Built-in views, as on the design; saved views follow them. */
const BUILT_IN_VIEWS: { value: string; label: string; filters: HistoryFilters; range?: RangeKey }[] = [
    { value: "all", label: "All orders", filters: {} },
    { value: "cancelled-today", label: "Cancelled today", filters: { status: "cancelled" }, range: "today" },
    { value: "refunds-week", label: "Refunds this week", filters: { status: "refunded" }, range: "last7" },
    { value: "delivery-month", label: "Delivery apps this month", filters: { channel: "pos_delivery" }, range: "month" },
];

const STATUS_OPTIONS = [
    { value: "all", label: "All statuses" },
    { value: "in_progress", label: "In progress" },
    { value: "billed", label: "Bill printed" },
    { value: "completed", label: "Completed" },
    { value: "cancelled", label: "Cancelled" },
    { value: "refunded", label: "Refunded" },
];
const CHANNEL_OPTIONS = [
    { value: "all", label: "All channels" },
    { value: "pos_dine_in", label: "POS · Dine-in" },
    { value: "pos_parcel", label: "POS · Parcel" },
    { value: "pos_delivery", label: "POS · Delivery" },
    { value: "qr_table", label: "QR · Table" },
    { value: "waiter_app", label: "Waiter app" },
];
const PAYMENT_OPTIONS = [
    { value: "all", label: "All payments" },
    { value: "cash", label: "Cash" },
    { value: "upi", label: "UPI" },
    { value: "card", label: "Card" },
    { value: "split", label: "Split" },
    { value: "unpaid", label: "Unpaid" },
];
const AMOUNT_OPTIONS = [
    { value: "any", label: "Any amount" },
    { value: "under300", label: "Under ₹ 300" },
    { value: "300to600", label: "₹ 300–600" },
    { value: "over600", label: "Over ₹ 600" },
];
const COLUMN_OPTIONS: { value: OptionalColumn; label: string }[] = [
    { value: "items", label: "Items" },
    { value: "table", label: "Table" },
    { value: "staff", label: "Staff" },
    { value: "payment", label: "Payment" },
];
const COLUMNS_KEY = "morfikos-order-history-columns";

/** Channel badge colours (small soft badges, as on the design). */
const CHANNEL_TONE: Record<HistoryRow["channel"], "success" | "primary" | "neutral" | "warning"> = {
    qr_table: "success",
    waiter_app: "primary",
    pos_dine_in: "primary",
    pos_parcel: "neutral",
    pos_delivery: "warning",
};

/**
 * A date as YYYY-MM-DD in the browser's time zone.
 *
 * @param date - The date.
 * @returns The business date.
 */
function ymd(date: Date): string {
    const pad = (value: number) => String(value).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * The business dates of a range.
 *
 * @param key - Today, yesterday, last 7 days or this month.
 * @returns From and to (inclusive).
 */
function rangeDates(key: RangeKey): DateRange {
    const today = new Date();
    const daysAgo = (days: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - days);

    switch (key) {
        case "yesterday":
            return { from: ymd(daysAgo(1)), to: ymd(daysAgo(1)) };
        case "last7":
            return { from: ymd(daysAgo(6)), to: ymd(today) };
        case "month":
            return { from: ymd(new Date(today.getFullYear(), today.getMonth(), 1)), to: ymd(today) };
        default:
            return { from: ymd(today), to: ymd(today) };
    }
}

/**
 * The amount filter for a chip.
 *
 * @param key - The amount chip.
 * @returns Min and max amounts.
 */
function amountRange(key: string): Pick<HistoryFilters, "minAmount" | "maxAmount"> {
    if (key === "under300") return { maxAmount: 299.99 };
    if (key === "300to600") return { minAmount: 300, maxAmount: 600 };
    if (key === "over600") return { minAmount: 600.01 };
    return {};
}

/**
 * The amount chip for saved filters.
 *
 * @param filters - The filters.
 * @returns The chip value.
 */
function amountKey(filters: HistoryFilters): string {
    if (filters.maxAmount !== undefined && filters.minAmount === undefined) return "under300";
    if (filters.minAmount !== undefined && filters.maxAmount !== undefined) return "300to600";
    if (filters.minAmount !== undefined) return "over600";
    return "any";
}

/**
 * A readable message for a failed request.
 *
 * @param error - The error.
 * @returns The message.
 */
function errorMessage(error: unknown): string {
    return error instanceof ApiError ? error.message : "Something went wrong. Try again.";
}

/**
 * Order history, as in the "Owner · Order history" design: the numbers for
 * a date range, saved views, filters, columns, export, a list or card view
 * with bulk actions, and a side panel for each order.
 */
export const OrderHistoryPage = () => {
    const branchId = useAuthStore((state) => state.branchId);
    const [rangeKey, setRangeKey] = useState<RangeKey>("today");
    const [view, setView] = useState("all");
    const [filters, setFilters] = useState<HistoryFilters>({});
    const [searchText, setSearchText] = useState("");
    const [moreOpen, setMoreOpen] = useState(false);
    const [columnsOpen, setColumnsOpen] = useState(false);
    const [exportOpen, setExportOpen] = useState(false);
    const [layout, setLayout] = useState<"list" | "cards">("list");
    const [sort, setSort] = useState<{ by: HistorySort; dir: "asc" | "desc" }>({ by: "time", dir: "desc" });
    const [pageSize, setPageSize] = useState(10);
    const [page, setPage] = useState(0);
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [openOrder, setOpenOrder] = useState<string | null>(null);
    const [saveOpen, setSaveOpen] = useState(false);
    const [viewName, setViewName] = useState("");
    const [toast, setToast] = useState<{ title: string; description?: string } | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [columns, setColumns] = useState<OptionalColumn[]>(() => {
        try {
            return JSON.parse(localStorage.getItem(COLUMNS_KEY) ?? "[]") as OptionalColumn[];
        } catch {
            return [];
        }
    });

    const range = useMemo(() => rangeDates(rangeKey), [rangeKey]);
    const actions = useOrderHistoryActions(branchId);
    const savedViews = useSavedViews(branchId);
    const staff = useStaff();
    const tables = useTables(branchId);
    const summary = useOrderSummary(branchId, range);

    // Search waits for typing to pause.
    useEffect(() => {
        const timer = setTimeout(() => setFilters((current) => ({ ...current, search: searchText.trim() || undefined })), 350);
        return () => clearTimeout(timer);
    }, [searchText]);

    useEffect(() => localStorage.setItem(COLUMNS_KEY, JSON.stringify(columns)), [columns]);

    // A new filter starts from the first page with nothing selected.
    useEffect(() => {
        setPage(0);
        setSelected(new Set());
    }, [filters, range, sort, pageSize]);

    const list = useOrderHistory(branchId, { ...filters, ...range, sort: sort.by, dir: sort.dir, limit: pageSize, offset: page * pageSize });
    const rows = list.data?.orders ?? [];
    const total = list.data?.total ?? 0;
    const pages = Math.max(1, Math.ceil(total / pageSize));

    const notify = (title: string, description?: string) => {
        setToast({ title, description });
        setTimeout(() => setToast(null), 5000);
    };

    const setFilter = <K extends keyof HistoryFilters>(key: K, value: HistoryFilters[K] | undefined) => {
        setView("custom");
        setFilters((current) => ({ ...current, [key]: value }));
    };

    const applyView = (value: string) => {
        setView(value);
        const builtIn = BUILT_IN_VIEWS.find((entry) => entry.value === value);
        const saved = savedViews.data?.find((entry) => entry.id === value);
        const next = builtIn?.filters ?? saved?.filters ?? {};
        setFilters(next);
        setSearchText(next.search ?? "");
        if (builtIn?.range) setRangeKey(builtIn.range);
    };

    const toggleSort = (by: HistorySort) => setSort((current) => ({ by, dir: current.by === by && current.dir === "desc" ? "asc" : "desc" }));
    const toggleSelect = (id: string) =>
        setSelected((current) => {
            const next = new Set(current);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    const allOnPage = rows.length > 0 && rows.every((row) => selected.has(row.id));

    const exportAs = async (format: "csv" | "excel" | "pdf", ids?: string[]) => {
        if (!branchId) return;
        setExportOpen(false);
        setBusy(`export-${format}`);
        try {
            if (format === "pdf") await printPdf(branchId, { ...filters, ...range }, ids);
            else await downloadExport(branchId, format, { ...filters, ...range }, ids);
        } catch (error) {
            notify("Export failed", errorMessage(error));
        } finally {
            setBusy(null);
        }
    };

    const printSelected = async () => {
        setBusy("print");
        let printed = 0;
        try {
            for (const id of selected) {
                const detail = await actions.getDetail(id);
                if (!detail.bill) continue;
                if (!(await actions.printOnPrinter(id))) printBill(detail.order, detail.bill);
                printed += 1;
            }
            notify(`${printed} ${printed === 1 ? "bill" : "bills"} sent to print`, printed < selected.size ? "Orders without a bill were skipped." : undefined);
        } catch (error) {
            notify("Couldn't print", errorMessage(error));
        } finally {
            setBusy(null);
        }
    };

    const markReviewed = () =>
        actions.review.mutate([...selected], {
            onSuccess: (result) => {
                notify(`${result.reviewed} ${result.reviewed === 1 ? "order" : "orders"} marked reviewed`);
                setSelected(new Set());
            },
            onError: (error) => notify("Not marked", errorMessage(error)),
        });

    if (!branchId) {
        return (
            <div className="p-6 lg:p-8">
                <EmptyState state="locked" title="No branch selected" description="Pick a branch to see its orders." variant="card" />
            </div>
        );
    }

    const viewTabs = [
        ...BUILT_IN_VIEWS.map(({ value, label }) => ({ value, label })),
        ...(savedViews.data ?? []).map((entry) => ({ value: entry.id, label: entry.name })),
    ];
    const savedActive = savedViews.data?.find((entry) => entry.id === view);
    const stats = summary.data;
    const showColumn = (column: OptionalColumn) => columns.includes(column);
    const filtersActive = Object.values(filters).some((value) => value !== undefined);

    return (
        <div className="flex flex-col gap-6 p-6 lg:p-8">
            <PageHeader
                eyebrow="Orders"
                title="Order history"
                subtitle="Every order from the POS, tables, QR, pickup and delivery apps"
                actions={
                    <div className="flex items-center gap-2">
                        <div className="w-48">
                            <Select icon="calendar" options={RANGES} value={rangeKey} onChange={(value) => setRangeKey(value as RangeKey)} />
                        </div>
                        <Button
                            variant="secondary"
                            icon="refresh"
                            label="Refresh"
                            loading={list.isFetching || summary.isFetching}
                            onClick={() => {
                                void list.refetch();
                                void summary.refetch();
                            }}
                        />
                    </div>
                }
            />

            {/* Numbers */}
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
                <StatTile label="Orders" icon="shopping-bag" value={String(stats?.orders ?? 0)} caption={`${stats?.inProgress ?? 0} in progress`} loading={summary.isPending} />
                <StatTile label="Net revenue" icon="receipt" value={money(stats?.netRevenue ?? 0)} caption={`Avg bill ${money(stats?.avgBill ?? 0)}`} loading={summary.isPending} />
                <StatTile
                    label="Completed"
                    icon="check-circle"
                    value={String(stats?.completed ?? 0)}
                    caption={`${stats?.completedShare ?? 0}% of orders`}
                    onShow={() => setFilter("status", "completed")}
                    loading={summary.isPending}
                />
                <StatTile label="Cancelled" icon="x" value={String(stats?.cancelled ?? 0)} caption="Bills voided" onShow={() => setFilter("status", "cancelled")} loading={summary.isPending} />
                <StatTile
                    label="Refunded"
                    icon="refresh"
                    value={String(stats?.refunded ?? 0)}
                    caption={`${money(stats?.refundedAmount ?? 0)} returned`}
                    onShow={() => setFilter("status", "refunded")}
                    loading={summary.isPending}
                />
            </div>

            <section className="flex flex-col gap-4 rounded-xl border border-secondary bg-primary p-6 shadow-sm">
                {/* Views */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="overflow-x-auto">
                        <Tabs variant="soft" value={viewTabs.some((tab) => tab.value === view) ? view : "__none"} onChange={applyView} items={viewTabs} />
                    </div>
                    <div className="flex gap-2">
                        {savedActive && (
                            <Button
                                size="sm"
                                variant="ghost"
                                icon="trash"
                                onClick={() =>
                                    actions.deleteView.mutate(savedActive.id, {
                                        onSuccess: () => {
                                            applyView("all");
                                            notify(`View "${savedActive.name}" deleted`);
                                        },
                                    })
                                }
                            >
                                Delete view
                            </Button>
                        )}
                        <Button size="sm" variant="ghost" icon="plus" disabled={!filtersActive} onClick={() => setSaveOpen(true)}>
                            Save view
                        </Button>
                    </div>
                </div>

                {/* Filters */}
                <div className="flex flex-wrap items-end gap-3">
                    <div className="min-w-64 flex-[2]">
                        <TextField icon="search" placeholder="Search order #, customer, phone, item" aria-label="Search orders" value={searchText} onChange={(event) => setSearchText(event.target.value)} />
                    </div>
                    <div className="min-w-40 flex-1">
                        <Select options={STATUS_OPTIONS} value={filters.status ?? "all"} onChange={(value) => setFilter("status", value === "all" ? undefined : (value as HistoryFilters["status"]))} />
                    </div>
                    <div className="min-w-40 flex-1">
                        <Select options={CHANNEL_OPTIONS} value={filters.channel ?? "all"} onChange={(value) => setFilter("channel", value === "all" ? undefined : (value as HistoryFilters["channel"]))} />
                    </div>
                    <div className="min-w-36 flex-1">
                        <Select options={PAYMENT_OPTIONS} value={filters.payment ?? "all"} onChange={(value) => setFilter("payment", value === "all" ? undefined : (value as HistoryFilters["payment"]))} />
                    </div>
                    <div className="min-w-36 flex-1">
                        <Select
                            options={[{ value: "all", label: "All staff" }, ...(staff.data ?? []).map((member) => ({ value: member.id, label: member.name }))]}
                            value={filters.staffId ?? "all"}
                            onChange={(value) => setFilter("staffId", value === "all" ? undefined : value)}
                        />
                    </div>
                    <Button variant={moreOpen ? "primary" : "secondary"} icon="filter" onClick={() => setMoreOpen((open) => !open)}>
                        More
                    </Button>
                </div>

                {moreOpen && (
                    <div className="grid gap-4 rounded-xl bg-secondary p-4 md:grid-cols-[minmax(0,14rem)_1fr_auto] md:items-end">
                        <Select
                            label="Table"
                            options={[{ value: "all", label: "All tables" }, ...(tables.data ?? []).map((table) => ({ value: table.id, label: table.name }))]}
                            value={filters.tableId ?? "all"}
                            onChange={(value) => setFilter("tableId", value === "all" ? undefined : value)}
                        />
                        <ChipSelect
                            size="sm"
                            label="Amount"
                            items={AMOUNT_OPTIONS}
                            value={amountKey(filters)}
                            onChange={(value: string) => {
                                setView("custom");
                                setFilters((current) => ({ ...current, minAmount: undefined, maxAmount: undefined, ...amountRange(value) }));
                            }}
                        />
                        <Checkbox label="Has a note or complaint" checked={Boolean(filters.hasNote)} onChange={(value) => setFilter("hasNote", value || undefined)} />
                    </div>
                )}

                {/* Toolbar */}
                <div className="flex flex-wrap items-center gap-3">
                    <div className="relative">
                        <Button variant="secondary" icon="settings" onClick={() => setColumnsOpen((open) => !open)}>
                            Columns
                        </Button>
                        {columnsOpen && (
                            <Popover onClose={() => setColumnsOpen(false)}>
                                <span className="px-2 pb-1 text-xs text-tertiary">Optional columns</span>
                                {COLUMN_OPTIONS.map((column) => (
                                    <div key={column.value} className="px-2 py-1">
                                        <Checkbox
                                            label={column.label}
                                            checked={columns.includes(column.value)}
                                            onChange={(on) => setColumns((current) => (on ? [...current, column.value] : current.filter((entry) => entry !== column.value)))}
                                        />
                                    </div>
                                ))}
                            </Popover>
                        )}
                    </div>
                    <div className="relative">
                        <Button variant="secondary" icon="download" trailingIcon="chevron-down" loading={busy?.startsWith("export")} onClick={() => setExportOpen((open) => !open)}>
                            Export
                        </Button>
                        {exportOpen && (
                            <Popover onClose={() => setExportOpen(false)}>
                                {(["csv", "excel", "pdf"] as const).map((format) => (
                                    <button key={format} type="button" className="flex items-center gap-3 rounded-md px-3 py-2 text-left text-sm text-primary hover:bg-primary_hover" onClick={() => void exportAs(format)}>
                                        <Icon name="download" size={16} />
                                        {`Export ${total} filtered orders · ${format === "csv" ? "CSV" : format === "excel" ? "Excel" : "PDF"}`}
                                    </button>
                                ))}
                            </Popover>
                        )}
                    </div>
                    <Tabs
                        variant="soft"
                        value={layout}
                        onChange={(value) => setLayout(value as "list" | "cards")}
                        items={[
                            { value: "list", label: "List", icon: "menu" },
                            { value: "cards", label: "Cards", icon: "layout" },
                        ]}
                    />
                    {filtersActive && (
                        <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                                setFilters({});
                                setSearchText("");
                                setView("all");
                            }}
                        >
                            Clear filters
                        </Button>
                    )}
                </div>

                {/* Bulk actions */}
                {selected.size > 0 && (
                    <div className="flex flex-wrap items-center gap-3 rounded-xl bg-brand-primary px-4 py-3">
                        <span className="text-sm font-semibold text-brand-secondary">{selected.size} selected</span>
                        <span className="flex-1" />
                        <Button size="sm" variant="secondary" icon="download" loading={busy === "export-csv"} onClick={() => void exportAs("csv", [...selected])}>
                            Export CSV
                        </Button>
                        <Button size="sm" variant="secondary" icon="printer" loading={busy === "print"} onClick={() => void printSelected()}>
                            Print bills
                        </Button>
                        <Button size="sm" variant="secondary" icon="check" loading={actions.review.isPending} onClick={markReviewed}>
                            Mark reviewed
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
                            Clear
                        </Button>
                    </div>
                )}

                {list.isError ? (
                    <EmptyState state="error" title="Couldn't load orders" description={errorMessage(list.error)} actionLabel="Try again" actionIcon="refresh" onAction={() => void list.refetch()} variant="plain" />
                ) : layout === "list" ? (
                    <div className="overflow-x-auto rounded-xl border border-secondary">
                        <table className="w-full min-w-[56rem] text-sm">
                            <thead className="bg-secondary text-left text-tertiary">
                                <tr>
                                    <th className="w-12 px-4 py-3">
                                        <Checkbox
                                            label=""
                                            checked={allOnPage}
                                            indeterminate={!allOnPage && rows.some((row) => selected.has(row.id))}
                                            onChange={(on) =>
                                                setSelected((current) => {
                                                    const next = new Set(current);
                                                    rows.forEach((row) => (on ? next.add(row.id) : next.delete(row.id)));
                                                    return next;
                                                })
                                            }
                                        />
                                    </th>
                                    <SortHeader label="Order #" by="number" sort={sort} onSort={toggleSort} />
                                    <SortHeader label="Time" by="time" sort={sort} onSort={toggleSort} />
                                    <SortHeader label="Customer" by="customer" sort={sort} onSort={toggleSort} />
                                    <SortHeader label="Channel" by="channel" sort={sort} onSort={toggleSort} />
                                    {showColumn("items") && <th className="px-4 py-3 font-medium">Items</th>}
                                    {showColumn("table") && <th className="px-4 py-3 font-medium">Table</th>}
                                    {showColumn("staff") && <th className="px-4 py-3 font-medium">Staff</th>}
                                    {showColumn("payment") && <th className="px-4 py-3 font-medium">Payment</th>}
                                    <SortHeader label="Amount" by="amount" sort={sort} onSort={toggleSort} align="end" />
                                    <SortHeader label="Status" by="status" sort={sort} onSort={toggleSort} />
                                    <th className="px-4 py-3 text-right font-medium">Actions</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-secondary">
                                {list.isPending ? (
                                    Array.from({ length: 5 }, (_, index) => (
                                        <tr key={index}>
                                            <td colSpan={12} className="px-4 py-4">
                                                <div className="h-5 animate-pulse rounded bg-tertiary" />
                                            </td>
                                        </tr>
                                    ))
                                ) : rows.length === 0 ? (
                                    <tr>
                                        <td colSpan={12} className="px-4 py-12 text-center text-tertiary">
                                            No results found.
                                        </td>
                                    </tr>
                                ) : (
                                    rows.map((row) => (
                                        <tr key={row.id} className={cx("transition duration-100 ease-linear hover:bg-primary_hover", selected.has(row.id) && "bg-secondary")}>
                                            <td className="px-4 py-3">
                                                <Checkbox label="" checked={selected.has(row.id)} onChange={() => toggleSelect(row.id)} />
                                            </td>
                                            <td className="px-4 py-3">
                                                <button type="button" className="text-base font-semibold text-primary hover:underline" onClick={() => setOpenOrder(row.id)}>
                                                    {row.number}
                                                </button>
                                                {row.reviewedAt && <span className="ml-2 text-xs text-success-primary">Reviewed</span>}
                                            </td>
                                            <td className="px-4 py-3">
                                                <div className="text-primary">{when(row.createdAt).time}</div>
                                                <div className="text-xs text-tertiary">{when(row.createdAt).date}</div>
                                            </td>
                                            <td className="px-4 py-3">
                                                <div className="text-primary">{row.customerName ?? (row.table ? "Table guest" : "Counter guest")}</div>
                                                <div className="text-xs text-tertiary">{row.customerPhone ? formatPhone(row.customerPhone) : "No phone"}</div>
                                            </td>
                                            <td className="px-4 py-3">
                                                <Badge tone={CHANNEL_TONE[row.channel]} dot size="sm">
                                                    {row.channelLabel}
                                                </Badge>
                                            </td>
                                            {showColumn("items") && <td className="max-w-56 truncate px-4 py-3 text-tertiary">{row.items.map((item) => `${item.quantity}× ${item.name}`).join(", ")}</td>}
                                            {showColumn("table") && <td className="px-4 py-3 text-tertiary">{row.table?.name ?? "—"}</td>}
                                            {showColumn("staff") && <td className="px-4 py-3 text-tertiary">{row.staff?.name ?? "Guest"}</td>}
                                            {showColumn("payment") && <td className="px-4 py-3 text-tertiary capitalize">{row.payment}</td>}
                                            <td className="px-4 py-3 text-right text-base font-semibold text-primary tabular-nums">{money(row.amount)}</td>
                                            <td className="px-4 py-3">
                                                <Badge tone={STATUS_TONE[row.status]} dot size="sm">
                                                    {row.statusLabel}
                                                </Badge>
                                            </td>
                                            <td className="px-4 py-3">
                                                <div className="flex justify-end gap-1">
                                                    <Button size="sm" variant="ghost" icon="search" label={`Open ${row.number}`} onClick={() => setOpenOrder(row.id)} />
                                                    <Button size="sm" variant="ghost" icon="printer" label={`Print ${row.number}`} onClick={() => void printOne(row)} />
                                                </div>
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                ) : list.isPending ? (
                    <EmptyState state="loading" title="Loading orders" variant="plain" />
                ) : rows.length === 0 ? (
                    <EmptyState state="no-results" title="No results found" description="Try another date range, view or filter." variant="plain" />
                ) : (
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                        {rows.map((row) => (
                            <article key={row.id} className="flex flex-col gap-3">
                                <div className={cx("flex flex-1 flex-col gap-3 rounded-xl border bg-primary p-5", selected.has(row.id) ? "border-brand" : "border-secondary")}>
                                    <div className="flex items-center gap-2">
                                        <Checkbox label="" checked={selected.has(row.id)} onChange={() => toggleSelect(row.id)} />
                                        <span className="text-lg font-semibold text-primary">{row.number}</span>
                                        <Badge variant="outline" size="sm">
                                            {row.channelLabel}
                                        </Badge>
                                        <span className="flex-1" />
                                        <Badge tone={STATUS_TONE[row.status]} dot size="sm">
                                            {`${row.statusLabel} · ${when(row.paidAt ?? row.createdAt).time}`}
                                        </Badge>
                                    </div>
                                    <p className="text-sm text-tertiary">
                                        {[row.customerName ?? (row.table ? "Table guest" : "Counter guest"), row.table?.name, row.staff ? `${row.staff.name} · ${row.staff.role}` : "Guest QR"].filter(Boolean).join(" · ")}
                                    </p>
                                    <ul className="flex flex-col gap-1 text-sm text-primary">
                                        {row.items.slice(0, 4).map((item, index) => (
                                            <li key={index}>
                                                {item.quantity} × {item.name}
                                            </li>
                                        ))}
                                        {row.items.length > 4 && <li className="text-tertiary">+ {row.items.length - 4} more</li>}
                                    </ul>
                                    <div className="mt-auto border-t border-secondary pt-3 text-base font-semibold text-primary tabular-nums">{money(row.amount)}</div>
                                </div>
                                <div className="grid grid-cols-2 gap-2">
                                    <Button variant="secondary" icon="search" onClick={() => setOpenOrder(row.id)}>
                                        Open
                                    </Button>
                                    <Button variant="ghost" icon="printer" onClick={() => void printOne(row)}>
                                        Print
                                    </Button>
                                </div>
                            </article>
                        ))}
                    </div>
                )}

                {/* Pagination */}
                <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-tertiary">
                    <span>{total === 0 ? "Showing 0 of 0" : `Showing ${page * pageSize + 1}–${Math.min(total, (page + 1) * pageSize)} of ${total}`}</span>
                    <div className="flex items-center gap-3">
                        <div className="w-32">
                            <Select options={["10", "25", "50", "100"].map((size) => ({ value: size, label: `${size} rows` }))} value={String(pageSize)} onChange={(value) => setPageSize(Number(value))} />
                        </div>
                        <Button size="sm" variant="ghost" icon="chevron-left" label="Previous page" disabled={page === 0} onClick={() => setPage((current) => current - 1)} />
                        {Array.from({ length: pages }, (_, index) => index)
                            .filter((index) => index === 0 || index === pages - 1 || Math.abs(index - page) <= 1)
                            .map((index) => (
                                <Button key={index} size="sm" variant={index === page ? "primary" : "ghost"} onClick={() => setPage(index)}>
                                    {String(index + 1)}
                                </Button>
                            ))}
                        <Button size="sm" variant="ghost" icon="chevron-right" label="Next page" disabled={page >= pages - 1} onClick={() => setPage((current) => current + 1)} />
                        <span>{total} records</span>
                    </div>
                </div>
            </section>

            <OrderDrawer branchId={branchId} orderId={openOrder} onClose={() => setOpenOrder(null)} onToast={notify} />

            <RdsModal
                isOpen={saveOpen}
                onClose={() => setSaveOpen(false)}
                title="Save view"
                subtitle="Keeps these filters as a tab. The date range stays on the page."
                icon="plus"
                size="sm"
                footer={[
                    <Button key="cancel" variant="secondary" onClick={() => setSaveOpen(false)}>
                        Cancel
                    </Button>,
                    <Button
                        key="save"
                        loading={actions.saveView.isPending}
                        disabled={!viewName.trim()}
                        onClick={() =>
                            actions.saveView.mutate(
                                { name: viewName.trim(), filters },
                                {
                                    onSuccess: (saved) => {
                                        setSaveOpen(false);
                                        setViewName("");
                                        setView(saved.id);
                                        notify(`View "${saved.name}" saved`);
                                    },
                                    onError: (error) => notify("Not saved", errorMessage(error)),
                                },
                            )
                        }
                    >
                        Save view
                    </Button>,
                ]}
            >
                <TextField label="Name" placeholder="e.g. Unpaid parcels" value={viewName} onChange={(event) => setViewName(event.target.value)} />
            </RdsModal>

            {actions.review.isError && (
                <Alert tone="danger" title="Not marked reviewed">
                    {errorMessage(actions.review.error)}
                </Alert>
            )}

            {toast && (
                <div className="fixed right-6 bottom-6 z-50">
                    <Toast title={toast.title} description={toast.description ?? null} icon="check-circle" actionLabel={null} onClose={() => setToast(null)} />
                </div>
            )}
        </div>
    );

    /** Prints one order's bill from the list. */
    async function printOne(row: HistoryRow) {
        try {
            const detail = await actions.getDetail(row.id);
            if (!detail.bill) {
                notify("No bill yet", `${row.number} hasn't been billed.`);
                return;
            }
            if (!(await actions.printOnPrinter(row.id))) printBill(detail.order, detail.bill);
            notify(`Bill ${row.number} reprinted`, `${money(row.amount)} · ${row.customerName ?? "Guest"}`);
        } catch (error) {
            notify("Couldn't print", errorMessage(error));
        }
    }
};

/**
 * A phone as "+91 99001 22334".
 *
 * @param phone - The stored phone.
 * @returns The text.
 */
function formatPhone(phone: string): string {
    const match = /^\+91(\d{5})(\d{5})$/.exec(phone);
    return match ? `+91 ${match[1]} ${match[2]}` : phone;
}

/**
 * Prints the filtered (or selected) orders as a table, saved as PDF from
 * the print dialog.
 *
 * @param branchId - The branch.
 * @param filters - The filters and dates.
 * @param ids - Only these orders, if given.
 */
async function printPdf(branchId: string, filters: HistoryFilters & DateRange, ids?: string[]): Promise<void> {
    const rows: HistoryRow[] = [];
    for (let offset = 0; offset < 1000; offset += 100) {
        const page = await api<{ total: number; orders: HistoryRow[] }>(`/branches/${branchId}/order-history`, {
            query: { ...filters, hasNote: filters.hasNote ? "true" : undefined, limit: 100, offset, sort: "time", dir: "desc" },
        });
        rows.push(...page.orders);
        if (rows.length >= page.total || page.orders.length === 0) break;
    }
    const chosen = ids ? rows.filter((row) => ids.includes(row.id)) : rows;
    const esc = (value: unknown) => String(value ?? "").replace(/[&<>]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[char]!);
    const body = `<h1>Order history · ${esc(filters.from)}${filters.to !== filters.from ? ` to ${esc(filters.to)}` : ""}</h1><table><thead><tr><th>Order #</th><th>Time</th><th>Customer</th><th>Channel</th><th>Payment</th><th class="r">Amount</th><th>Status</th></tr></thead><tbody>${chosen
        .map(
            (row) =>
                `<tr><td>${esc(row.orderNumber)}</td><td>${esc(new Date(row.createdAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }))}</td><td>${esc(row.customerName ?? "Guest")}</td><td>${esc(row.channelLabel)}</td><td>${esc(row.payment)}</td><td class="r">₹${row.amount.toFixed(2)}</td><td>${esc(row.statusLabel)}</td></tr>`,
        )
        .join("")}</tbody></table><p>${chosen.length} orders · total ₹${chosen.reduce((sum, row) => sum + row.amount, 0).toFixed(2)}</p>`;

    const frame = document.createElement("iframe");
    frame.style.cssText = "position:fixed;width:0;height:0;border:0;visibility:hidden";
    document.body.appendChild(frame);
    const doc = frame.contentDocument!;
    doc.open();
    doc.write(
        `<!doctype html><html><head><meta charset="utf-8"><title>Order history</title><style>body{font:12px system-ui,sans-serif;color:#000}h1{font-size:16px}table{width:100%;border-collapse:collapse}th,td{border-bottom:1px solid #999;padding:4px 6px;text-align:left}.r{text-align:right}</style></head><body>${body}</body></html>`,
    );
    doc.close();
    setTimeout(() => {
        frame.contentWindow?.print();
        setTimeout(() => frame.remove(), 60_000);
    }, 100);
}

/** One of the five number cards. */
const StatTile = ({ label, icon, value, caption, onShow, loading }: { label: string; icon: "shopping-bag" | "receipt" | "check-circle" | "x" | "refresh"; value: string; caption: string; onShow?: () => void; loading?: boolean }) => (
    <article className="flex flex-col gap-2 rounded-xl border border-secondary bg-primary p-5 shadow-sm">
        <div className="flex items-center justify-between text-sm text-tertiary">
            <span>{label}</span>
            <Icon name={icon} size={18} />
        </div>
        {loading ? <span className="h-8 w-20 animate-pulse rounded bg-tertiary" /> : <span className="text-3xl font-semibold text-primary tabular-nums">{value}</span>}
        <div className="flex items-center justify-between gap-2 text-sm">
            <span className="truncate text-tertiary">{caption}</span>
            {onShow && (
                <button type="button" className="font-semibold text-secondary hover:text-primary" onClick={onShow}>
                    Show
                </button>
            )}
        </div>
    </article>
);

/** A sortable column header. */
const SortHeader = ({ label, by, sort, onSort, align }: { label: string; by: HistorySort; sort: { by: HistorySort; dir: "asc" | "desc" }; onSort: (by: HistorySort) => void; align?: "end" }) => (
    <th className={cx("px-4 py-3 font-medium", align === "end" && "text-right")} aria-sort={sort.by === by ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
        <button type="button" className={cx("inline-flex items-center gap-1 hover:text-primary", align === "end" && "flex-row-reverse")} onClick={() => onSort(by)}>
            {label}
            <Icon name={sort.by === by ? (sort.dir === "asc" ? "chevron-up" : "chevron-down") : "chevrons-up-down"} size={14} />
        </button>
    </th>
);

/** A small floating menu under a toolbar button. */
const Popover = ({ children, onClose }: { children: React.ReactNode; onClose: () => void }) => (
    <div className="absolute top-full left-0 z-20 mt-1 flex min-w-56 flex-col rounded-xl border border-secondary bg-primary p-2 shadow-lg" onMouseLeave={onClose}>
        {children}
    </div>
);
