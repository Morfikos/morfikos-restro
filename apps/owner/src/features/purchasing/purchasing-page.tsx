import { useEffect, useMemo, useState } from "react";
import { Avatar, Badge, Button, ChipSelect, EmptyState, IconTile, Menu, PageHeader, Pagination, ProgressBar, Select, Tabs, TextField, Toast, Toggle } from "@morfikos/design-system";
import { Link } from "react-router";
import { useAuthStore } from "@/stores/auth-store";
import { PAID_LABEL, REPEAT_LABEL, STATUS, type PoStatus, type PurchaseOrder, type PurchasingBoard, errorMessage, money, qty, shortDate, usePurchasingActions, usePurchasingBoard, whenLabel } from "./api";
import { CancelDialog, CreateOrderDialog, type Draft, ImportDialog, PaidDialog, PriceDialog, ReceiveDialog, StandingDialog, SupplierDialog, ViewOrderDialog } from "./po-dialogs";
import "./purchasing.css";

const TABS = ["Orders", "Suppliers", "Payments", "Standing orders"] as const;
type Tab = (typeof TABS)[number];
type SortKey = "no" | "sup" | "amt" | "fill" | "st";
const STATUS_FILTER: Record<string, PoStatus[] | null> = { All: null, Open: ["sent", "partial", "late"], Late: ["late"], Draft: ["draft"], Received: ["received"], Cancelled: ["cancelled"] };
const SKIP_KEY = "morfikos-purchasing-skip";

type Dialog = { kind: "supplier"; supplier: PurchasingBoard["suppliers"][number] | "new" } | { kind: "create"; draft: Draft } | { kind: "view" | "receive" | "cancel" | "paid"; order: PurchaseOrder } | { kind: "price" | "standing" | "import" } | null;

/** Suppliers skipped today in "Suggested orders" (kept for the day). */
function loadSkips(): string[] {
    try {
        const saved = JSON.parse(localStorage.getItem(SKIP_KEY) ?? "{}") as { day?: string; ids?: string[] };
        return saved.day === new Date().toDateString() ? (saved.ids ?? []) : [];
    } catch {
        return [];
    }
}

/**
 * Purchasing & suppliers (design board 33): what to order, what is
 * arriving and what you owe. Orders, Suppliers, Payments and Standing
 * orders tabs.
 */
export const PurchasingPage = () => {
    const branchId = useAuthStore((state) => state.branchId);
    const { data: board, isPending, error, refetch } = usePurchasingBoard();
    const actions = usePurchasingActions();

    const [tab, setTab] = useState<Tab>("Orders");
    const [query, setQuery] = useState("");
    const [statusFilter, setStatusFilter] = useState("All");
    const [supplierFilter, setSupplierFilter] = useState("All suppliers");
    const [filterOpen, setFilterOpen] = useState(false);
    const [due, setDue] = useState("Any time");
    const [minAmount, setMinAmount] = useState("");
    const [maxAmount, setMaxAmount] = useState("");
    const [perPage, setPerPage] = useState(8);
    const [page, setPage] = useState(1);
    const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "no", dir: -1 });
    const [menuFor, setMenuFor] = useState<string | null>(null);
    const [skips, setSkips] = useState<string[]>(loadSkips);
    const [dialog, setDialog] = useState<Dialog>(null);
    const [toast, setToast] = useState<{ title: string; description?: string; tone?: "danger" } | null>(null);
    const [busy, setBusy] = useState<string | null>(null);

    useEffect(() => {
        if (!toast) return;
        const timer = window.setTimeout(() => setToast(null), 4500);
        return () => window.clearTimeout(timer);
    }, [toast]);
    useEffect(() => {
        if (!menuFor) return;
        const close = () => setMenuFor(null);
        window.addEventListener("click", close);
        return () => window.removeEventListener("click", close);
    }, [menuFor]);

    const orders = useMemo(() => board?.orders ?? [], [board]);

    if (!branchId) return <EmptyState state="locked" title="No branch selected" description="Pick an outlet first." variant="card" />;
    if (isPending) return <EmptyState state="loading" title="Loading purchasing" variant="plain" />;
    if (error || !board) {
        return (
            <div className="p-8">
                <EmptyState state="error" title="Couldn’t load purchasing" description={errorMessage(error)} actionLabel="Try again" actionIcon="refresh" onAction={() => void refetch()} variant="card" />
            </div>
        );
    }

    const say = (title: string, description?: string) => setToast({ title, description });
    const fail = (caught: unknown) => setToast({ title: "That didn’t work", description: errorMessage(caught), tone: "danger" });
    const done = (title: string, description?: string) => {
        setDialog(null);
        if (title === "That didn’t work") setToast({ title, description, tone: "danger" });
        else say(title, description);
    };
    const newOrder = (supplierId: string, lines: Draft["lines"], source: Draft["source"] = "manual", editId?: string, extra?: Partial<Draft>) =>
        setDialog({ kind: "create", draft: { supplierId, lines, source, editId, ...extra } });
    const linesOf = (order: PurchaseOrder) => order.lines.map((line) => ({ inventoryItemId: line.inventoryItemId, quantity: String(qty(line.ordered)), unitCost: String(qty(line.unitCost)) }));
    const remind = async (order: PurchaseOrder) => {
        const popup = window.open("", "_blank");
        try {
            const link = await actions.share(order.id, "remind");
            if (popup) popup.location.href = link.url;
            say(`Reminder sent to ${order.supplier?.name ?? "supplier"}`, "On WhatsApp");
        } catch (caught) {
            popup?.close();
            fail(caught);
        }
    };
    const sendDraft = async (order: PurchaseOrder) => {
        setBusy(`send-${order.id}`);
        const popup = window.open("", "_blank");
        try {
            const result = await actions.send.mutateAsync(order.id);
            if (popup && result.whatsappUrl) popup.location.href = result.whatsappUrl;
            else popup?.close();
            say(`${order.number} sent to ${order.supplier?.name ?? "supplier"}`, "On WhatsApp");
        } catch (caught) {
            popup?.close();
            fail(caught);
        } finally {
            setBusy(null);
        }
    };

    // ── Stats ─────────────────────────────────────────────────────────
    const s = board.stats;
    const weekDiff = s.openedThisWeek - s.openedLastWeek;
    const spendPct = s.spentLastMonthSoFar ? Math.round((s.spentThisMonth / s.spentLastMonthSoFar - 1) * 100) : null;
    const lastMonth = new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1).toLocaleString("en-IN", { month: "short" });
    const stats = [
        { key: "open", label: "Open orders", value: String(s.openCount), caption: `${money(s.openValue)} on order`, delta: `${weekDiff >= 0 ? "+" : "−"}${Math.abs(weekDiff)} vs last week`, tone: "neutral" as const, go: () => (setTab("Orders"), setStatusFilter("Open"), setDue("Any time"), setPage(1)) },
        { key: "due", label: "Arriving today", value: String(s.arrivingToday), caption: s.late ? `${s.late} running late` : "All on time", delta: s.late ? `${s.late} late` : "On time", tone: s.late ? ("danger" as const) : ("success" as const), go: () => (setTab("Orders"), setStatusFilter("All"), setDue("Due today"), setFilterOpen(true), setPage(1)) },
        {
            key: "spent",
            label: "Spent this month",
            value: money(s.spentThisMonth),
            caption: "Tap to see what you owe",
            delta: spendPct === null ? "First month" : `${spendPct >= 0 ? "+" : "−"}${Math.abs(spendPct)}% vs ${lastMonth}`,
            tone: spendPct !== null && spendPct > 0 ? ("warning" as const) : ("success" as const),
            go: () => setTab("Payments"),
        },
        {
            key: "price",
            label: "Price increases",
            value: String(s.priceIncreases),
            caption: board.rises.length ? board.rises.slice(0, 2).map((rise) => `${rise.name} +${rise.percent}%`).join(", ") : "No price went up this month",
            delta: "Tap for details",
            tone: "warning" as const,
            go: () => setDialog({ kind: "price" }),
        },
    ];

    // ── Orders tab ────────────────────────────────────────────────────
    const statuses = STATUS_FILTER[statusFilter];
    const min = parseFloat(minAmount) || 0;
    const max = parseFloat(maxAmount) || Infinity;
    const isToday = (order: PurchaseOrder) => board.today.some((entry) => entry.id === order.id);
    const filtered = orders
        .filter(
            (order) =>
                (!statuses || statuses.includes(order.status)) &&
                (supplierFilter === "All suppliers" || order.supplier?.name === supplierFilter) &&
                (!query.trim() || `${order.number} ${order.supplier?.name ?? ""} ${order.notes ?? ""} ${order.lines.map((line) => line.name).join(" ")}`.toLowerCase().includes(query.trim().toLowerCase())) &&
                order.total >= min &&
                order.total <= max &&
                (due === "Any time" || (due === "Due today" ? isToday(order) : order.status === "late")),
        )
        .sort((a, b) => {
            const value = (order: PurchaseOrder) => ({ no: order.poNumber, sup: order.supplier?.name ?? "", amt: order.total, fill: order.fill, st: STATUS[order.status].label })[sort.key];
            const x = value(a);
            const y = value(b);
            return (x > y ? 1 : x < y ? -1 : 0) * sort.dir;
        });
    const pages = Math.max(1, Math.ceil(filtered.length / perPage));
    const pageNow = Math.min(page, pages);
    const rows = filtered.slice((pageNow - 1) * perPage, pageNow * perPage);
    const sortBy = (key: SortKey) => setSort((current) => ({ key, dir: current.key === key ? (current.dir === 1 ? -1 : 1) : 1 }));
    const sortIcon = (key: SortKey) => (sort.key === key ? (sort.dir > 0 ? "chevron-up" : "chevron-down") : "chevrons-up-down");
    const activeFilters = [supplierFilter !== "All suppliers", due !== "Any time", Boolean(minAmount || maxAmount)].filter(Boolean).length;
    const clearAll = () => (setQuery(""), setStatusFilter("All"), setSupplierFilter("All suppliers"), setDue("Any time"), setMinAmount(""), setMaxAmount(""), setPage(1));

    const payLine = (order: PurchaseOrder) => {
        if (order.storedStatus === "cancelled") return { text: "—", tone: "rds-c-muted" };
        if (order.paidAt) return { text: `Paid · ${PAID_LABEL[order.paidMethod ?? ""] ?? ""}`, tone: "rds-c-muted" };
        if (order.owes && order.payDueAt) return { text: order.overdue ? `Overdue · ${shortDate(order.payDueAt)}` : `Pay by ${shortDate(order.payDueAt)}`, tone: order.overdue ? "pu-danger" : "rds-c-muted" };
        return { text: order.paymentTerms ?? "—", tone: "rds-c-muted" };
    };
    const dueLine = (order: PurchaseOrder) =>
        order.storedStatus === "received" ? `Arrived ${order.receivedAt ? whenLabel(order.receivedAt) : ""}` : order.storedStatus === "cancelled" ? "Not delivered" : order.storedStatus === "draft" ? "Not sent yet" : order.status === "late" ? `Late · due ${whenLabel(order.expectedAt)}` : whenLabel(order.expectedAt);

    // ── Suggested ─────────────────────────────────────────────────────
    const suggested = board.suggested.filter((entry) => !skips.includes(entry.supplierId));
    const skip = (supplierId: string) => {
        const next = [...skips, supplierId];
        setSkips(next);
        localStorage.setItem(SKIP_KEY, JSON.stringify({ day: new Date().toDateString(), ids: next }));
    };

    // ── Payments ──────────────────────────────────────────────────────
    const pay = board.payments;
    const overdueNames = pay.owed.filter((order) => order.overdue).map((order) => order.supplier?.name ?? "");

    return (
        <div className="flex min-w-0 flex-col gap-6" style={{ padding: 32, boxSizing: "border-box", color: "var(--ink)", fontFamily: "var(--font-sans)" }}>
            <div className="flex flex-wrap items-end gap-4">
                <div className="min-w-0" style={{ flex: "1 1 420px" }}>
                    <PageHeader eyebrow="Profit" title="Purchasing & suppliers" subtitle="What to order, what is arriving, and what you owe" />
                </div>
                <div className="rds-pagehead-actions" style={{ alignItems: "center" }}>
                    <Button variant="ghost" icon="upload-cloud" onClick={() => setDialog({ kind: "import" })}>
                        Import
                    </Button>
                    <Button variant="primary" icon="plus" disabled={!board.suppliers.length} onClick={() => newOrder(board.suppliers[0]?.id ?? "", [])}>
                        Create purchase order
                    </Button>
                </div>
            </div>

            <div className="pu-stats">
                {stats.map((stat) => (
                    <button key={stat.key} type="button" className="pu-stat" onClick={stat.go}>
                        <div className="rds-kv rds-kv-center">
                            <span className="rds-t-small rds-c-muted">{stat.label}</span>
                            <Badge tone={stat.tone} size="sm">
                                {stat.delta}
                            </Badge>
                        </div>
                        <span className="rds-t-stat tnum">{stat.value}</span>
                        <span className="rds-t-caption rds-c-muted">{stat.caption}</span>
                    </button>
                ))}
            </div>

            {(board.today.length > 0 || board.drafts.length > 0) && (
                <div className="pu-box" style={{ gap: 0, padding: "4px 16px" }}>
                    {board.drafts.map((order) => (
                        <div key={order.id} className="pu-strip-row">
                            <Badge tone="warning" dot size="sm">
                                Ready to send
                            </Badge>
                            <div className="rds-stack-0 rds-grow" style={{ minWidth: 0 }}>
                                <span className="rds-t-small" style={{ fontWeight: 600 }}>
                                    {order.supplier?.name} · {order.number}
                                </span>
                                <span className="rds-t-caption rds-c-muted">
                                    Standing order for {whenLabel(order.expectedAt)} · {order.lines.map((line) => `${line.name} ${qty(line.ordered)} ${line.unit}`).join(", ")}
                                </span>
                            </div>
                            <Button variant="secondary" size="sm" icon="link" loading={busy === `send-${order.id}`} onClick={() => void sendDraft(order)}>
                                Send on WhatsApp
                            </Button>
                        </div>
                    ))}
                    {board.today.map((order) => {
                        const late = order.status === "late";
                        return (
                            <div key={order.id} className="pu-strip-row">
                                <Badge tone={late ? "danger" : "primary"} dot size="sm">
                                    {late ? "Late" : "Due today"}
                                </Badge>
                                <div className="rds-stack-0 rds-grow" style={{ minWidth: 0 }}>
                                    <span className="rds-t-small" style={{ fontWeight: 600 }}>
                                        {order.supplier?.name} · {order.number}
                                    </span>
                                    <span className="rds-t-caption rds-c-muted">
                                        {late ? `Late · due ${whenLabel(order.expectedAt).replace("Today ", "")}` : `Due ${whenLabel(order.expectedAt).replace("Today ", "")}`} ·{" "}
                                        {order.lines
                                            .filter((line) => line.received < line.ordered)
                                            .map((line) => `${line.name} ${qty(line.ordered - line.received)} ${line.unit}`)
                                            .join(", ")}
                                    </span>
                                </div>
                                {late ? (
                                    <Button variant="ghost" size="sm" icon="bell" onClick={() => void remind(order)}>
                                        Remind on WhatsApp
                                    </Button>
                                ) : order.supplier?.phone ? (
                                    <a className="rds-btn rds-btn-ghost rds-btn-sm" style={{ textDecoration: "none" }} href={`tel:${order.supplier.phone}`}>
                                        Call
                                    </a>
                                ) : null}
                                <Button variant="secondary" size="sm" icon="package" onClick={() => setDialog({ kind: "receive", order })}>
                                    Receive
                                </Button>
                            </div>
                        );
                    })}
                </div>
            )}

            {suggested.length > 0 && (
                <div className="rds-stack-2" style={{ gap: 10 }}>
                    <div className="rds-kv rds-kv-center">
                        <div className="rds-stack-0">
                            <span className="rds-t-title">Suggested orders</span>
                            <span className="rds-t-caption rds-c-muted">From low stock in Recipes & stock · covers the next 3 days</span>
                        </div>
                        <Link to="/recipes-stock" className="rds-btn rds-btn-ghost rds-btn-sm" style={{ textDecoration: "none" }}>
                            See stock
                        </Link>
                    </div>
                    <div className="pu-grid">
                        {suggested.map((group) => (
                            <div key={group.supplierId} className="pu-box">
                                <div className="rds-kv rds-kv-center">
                                    <span className="rds-t-heading">{group.supplier}</span>
                                    <span className="rds-t-small tnum" style={{ fontWeight: 600 }}>
                                        {money(group.total)}
                                    </span>
                                </div>
                                <span className="rds-t-small rds-c-muted">{group.items.map((item) => `${item.name} ${item.quantity} ${item.unit}`).join(" · ")}</span>
                                <div className="flex gap-2">
                                    <Button
                                        variant="primary"
                                        size="sm"
                                        icon="receipt"
                                        onClick={() => newOrder(group.supplierId, group.items.map((item) => ({ inventoryItemId: item.inventoryItemId, quantity: String(item.quantity), unitCost: String(qty(item.unitCost)) })), "suggested")}
                                    >
                                        Create PO
                                    </Button>
                                    <Button variant="ghost" size="sm" onClick={() => skip(group.supplierId)}>
                                        Skip
                                    </Button>
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            <div className="rds-stack-2" style={{ gap: 16 }}>
                <div className="flex items-center gap-3">
                    <Tabs items={[...TABS]} value={tab} onChange={(value) => (setTab(value as Tab), setMenuFor(null))} variant="soft" />
                </div>

                {tab === "Orders" && (
                    <div className="rds-card" style={{ boxSizing: "border-box", gap: 16 }}>
                        <div className="flex flex-wrap items-center gap-3">
                            <div style={{ flex: "1 1 260px", maxWidth: 360 }}>
                                <TextField placeholder="Search PO, supplier or item" icon="search" value={query} onChange={(event) => (setQuery(event.target.value), setPage(1))} />
                            </div>
                            <ChipSelect items={Object.keys(STATUS_FILTER)} value={statusFilter} onChange={(value: string) => (setStatusFilter(value || "All"), setPage(1))} size="sm" />
                            <span className="rds-grow" />
                            <div style={{ width: 170 }}>
                                <Select options={["All suppliers", ...board.suppliers.map((supplier) => supplier.name)]} value={supplierFilter} onChange={(value) => (setSupplierFilter(value), setPage(1))} />
                            </div>
                            <Button variant="secondary" icon="filter" onClick={() => setFilterOpen((open) => !open)}>
                                {activeFilters ? `Filters · ${activeFilters}` : "Filters"}
                            </Button>
                        </div>
                        {filterOpen && (
                            <div className="rds-card rds-card-muted" style={{ boxSizing: "border-box", width: "100%", padding: "14px 16px", gap: 14 }}>
                                <div className="rds-kv rds-kv-center">
                                    <span className="rds-t-heading">More filters</span>
                                    <Button variant="ghost" size="sm" icon="x" onClick={clearAll}>
                                        Clear all
                                    </Button>
                                </div>
                                <div className="grid items-start" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "16px 24px" }}>
                                    <ChipSelect label="Delivery" items={["Any time", "Due today", "Late"]} value={due} onChange={(value: string) => (setDue(value || "Any time"), setPage(1))} size="sm" />
                                    <div className="grid grid-cols-2 gap-3">
                                        <TextField label="Min amount" prefix="₹" inputMode="numeric" value={minAmount} onChange={(event) => (setMinAmount(event.target.value.replace(/[^\d.]/g, "")), setPage(1))} placeholder="0" />
                                        <TextField label="Max amount" prefix="₹" inputMode="numeric" value={maxAmount} onChange={(event) => (setMaxAmount(event.target.value.replace(/[^\d.]/g, "")), setPage(1))} placeholder="Any" />
                                    </div>
                                    <Select label="Rows per page" options={["8 rows", "15 rows", "30 rows"]} value={`${perPage} rows`} onChange={(value) => (setPerPage(parseInt(value, 10)), setPage(1))} />
                                </div>
                            </div>
                        )}
                        <div className="po-wrap">
                            <div className="po-row po-head">
                                {(
                                    [
                                        ["no", "PO · date"],
                                        ["sup", "Supplier"],
                                        ["amt", "Amount"],
                                        ["fill", "Received"],
                                        ["st", "Status"],
                                    ] as [SortKey, string][]
                                ).map(([key, label]) => (
                                    <div key={key} className="flex items-center">
                                        <Button variant="ghost" size="sm" trailingIcon={sortIcon(key)} onClick={() => sortBy(key)}>
                                            {label}
                                        </Button>
                                    </div>
                                ))}
                                <span />
                            </div>
                            {rows.map((order) => {
                                const status = STATUS[order.status];
                                const payInfo = payLine(order);
                                const canReceive = order.storedStatus === "sent" || order.storedStatus === "partial";
                                const items = [
                                    { label: "View details", icon: "search" as const, onClick: () => (setMenuFor(null), setDialog({ kind: "view", order })) },
                                    ...(order.storedStatus === "draft"
                                        ? [{ label: "Edit and send", icon: "edit" as const, onClick: () => (setMenuFor(null), newOrder(order.supplier?.id ?? "", linesOf(order), order.source as Draft["source"], order.id, { terms: order.paymentTerms ?? undefined, notes: order.notes ?? undefined })) }]
                                        : []),
                                    { label: "Duplicate as new PO", icon: "plus" as const, onClick: () => (setMenuFor(null), newOrder(order.supplier?.id ?? "", linesOf(order), "reorder", undefined, { terms: order.paymentTerms ?? undefined })) },
                                    ...(order.storedStatus !== "draft"
                                        ? [
                                              {
                                                  label: "Send on WhatsApp",
                                                  icon: "link" as const,
                                                  onClick: () => {
                                                      setMenuFor(null);
                                                      const popup = window.open("", "_blank");
                                                      actions
                                                          .share(order.id, "order")
                                                          .then((link) => {
                                                              if (popup) popup.location.href = link.url;
                                                              say(`${order.number} shared with ${order.supplier?.name ?? "supplier"}`, "On WhatsApp");
                                                          })
                                                          .catch((caught) => (popup?.close(), fail(caught)));
                                                  },
                                              },
                                          ]
                                        : []),
                                    { label: "Print", icon: "printer" as const, onClick: () => (setMenuFor(null), setDialog({ kind: "view", order })) },
                                    ...(canReceive || order.storedStatus === "draft"
                                        ? [{ label: order.storedStatus === "draft" ? "Delete draft" : "Cancel order", icon: "x" as const, danger: true, onClick: () => (setMenuFor(null), setDialog({ kind: "cancel", order })) }]
                                        : []),
                                ];
                                return (
                                    <div key={order.id} className={`po-row ${menuFor === order.id ? "menu-open" : ""}`}>
                                        <div className="rds-stack-0">
                                            <span className="rds-t-heading tnum">{order.number}</span>
                                            <span className="rds-t-caption rds-c-muted">{shortDate(order.createdAt)}</span>
                                        </div>
                                        <div className="flex min-w-0 items-center gap-2.5">
                                            <Avatar name={order.supplier?.name ?? "?"} size="sm" variant="soft" />
                                            <div className="rds-stack-0" style={{ minWidth: 0 }}>
                                                <span className="rds-t-small po-ellipsis">{order.supplier?.name ?? "No supplier"}</span>
                                                <span className="rds-t-caption rds-c-muted po-ellipsis">{order.lines.map((line) => line.name).join(", ")}</span>
                                            </div>
                                        </div>
                                        <div className="rds-stack-0">
                                            <span className="rds-t-heading tnum">{money(order.total)}</span>
                                            <span className={`rds-t-caption ${payInfo.tone}`}>{payInfo.text}</span>
                                        </div>
                                        <div className="rds-stack-1" style={{ minWidth: 0 }}>
                                            <div className="rds-kv">
                                                <span className="rds-t-small">
                                                    {order.lines.length} {order.lines.length === 1 ? "item" : "items"}
                                                </span>
                                                <span className="rds-t-caption rds-c-muted tnum">{order.fill}%</span>
                                            </div>
                                            <ProgressBar value={order.fill} tone={order.fill >= 100 ? "success" : order.fill > 0 ? "warning" : undefined} label="Received" />
                                        </div>
                                        <div className="rds-stack-0" style={{ alignItems: "flex-start", gap: 4 }}>
                                            <Badge tone={status.tone} dot size="sm">
                                                {status.label}
                                            </Badge>
                                            <span className="rds-t-caption rds-c-muted">{dueLine(order)}</span>
                                        </div>
                                        <div className="flex items-center justify-end gap-1">
                                            {canReceive ? (
                                                <Button variant="secondary" size="sm" onClick={() => setDialog({ kind: "receive", order })}>
                                                    Receive
                                                </Button>
                                            ) : (
                                                <Button variant="ghost" size="sm" onClick={() => setDialog({ kind: "view", order })}>
                                                    View
                                                </Button>
                                            )}
                                            <Button
                                                variant="ghost"
                                                size="sm"
                                                icon="more-horizontal"
                                                label="More actions"
                                                onClick={(event) => {
                                                    event.stopPropagation();
                                                    setMenuFor(menuFor === order.id ? null : order.id);
                                                }}
                                            />
                                        </div>
                                        {menuFor === order.id && (
                                            <div className="po-menu" onClick={(event) => event.stopPropagation()}>
                                                <Menu items={items} label="PO actions" />
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                            {rows.length === 0 && (
                                <div style={{ padding: "24px 16px" }}>
                                    {orders.length === 0 ? (
                                        <EmptyState
                                            state="empty"
                                            title="Create your first order"
                                            description={board.suppliers.length ? "Pick a supplier and items, and send the order on WhatsApp." : "Add a supplier first (Import, or Recipes & stock → Add ingredient)."}
                                            actionLabel={board.suppliers.length ? "Create purchase order" : "Import suppliers"}
                                            onAction={() => (board.suppliers.length ? newOrder(board.suppliers[0]!.id, []) : setDialog({ kind: "import" }))}
                                            variant="plain"
                                        />
                                    ) : (
                                        <EmptyState state="no-results" title="No orders match" description="Change the search or filters." actionLabel="Clear filters" onAction={clearAll} variant="plain" />
                                    )}
                                </div>
                            )}
                        </div>
                        <div className="flex flex-wrap items-center gap-4">
                            <span className="rds-t-caption rds-c-muted rds-grow">
                                {filtered.length} {filtered.length === 1 ? "order" : "orders"}
                            </span>
                            <Pagination page={pageNow} pages={pages} total={filtered.length} onChange={setPage} />
                        </div>
                    </div>
                )}

                {tab === "Suppliers" && (
                    <div className="rds-stack-2" style={{ gap: 20 }}>
                        <div className="rds-kv rds-kv-center">
                            <span className="rds-t-caption rds-c-muted">Phone, payment terms and delivery time are used for orders, Call and WhatsApp.</span>
                            <Button variant="secondary" size="sm" icon="plus" onClick={() => setDialog({ kind: "supplier", supplier: "new" })}>
                                Add supplier
                            </Button>
                        </div>
                        <div className="pu-grid">
                            {board.suppliers.map((supplier) => {
                                const last = orders.find((order) => order.id === supplier.lastOrderId);
                                return (
                                    <div key={supplier.id} className="pu-box">
                                        <div className="flex items-center gap-3">
                                            <Avatar name={supplier.name} size="md" variant="soft" />
                                            <div className="rds-stack-0 rds-grow" style={{ minWidth: 0 }}>
                                                <span className="rds-t-heading">{supplier.name}</span>
                                                <span className="rds-t-caption rds-c-muted">{supplier.itemsNote ?? "Supplier"}</span>
                                            </div>
                                            <Badge tone={supplier.onTime === null ? "neutral" : supplier.onTime >= 95 ? "success" : supplier.onTime >= 90 ? "neutral" : "warning"} size="sm">
                                                {supplier.onTime === null ? "No deliveries yet" : `${supplier.onTime}% on time`}
                                            </Badge>
                                        </div>
                                        <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))", padding: "10px 0", borderTop: "1px solid var(--border)", borderBottom: "1px solid var(--border)" }}>
                                            <div className="rds-stack-0">
                                                <span className="rds-t-caption rds-c-muted">This month</span>
                                                <span className="rds-t-small tnum" style={{ fontWeight: 600 }}>
                                                    {money(supplier.spendThisMonth)}
                                                </span>
                                            </div>
                                            <div className="rds-stack-0">
                                                <span className="rds-t-caption rds-c-muted">Prices</span>
                                                <span className={`rds-t-small tnum ${supplier.priceChange >= 5 ? "pu-danger" : ""}`} style={{ fontWeight: 600 }}>
                                                    {supplier.priceChange ? `${supplier.priceChange > 0 ? "+" : ""}${supplier.priceChange}%` : "No change"}
                                                </span>
                                            </div>
                                            <div className="rds-stack-0">
                                                <span className="rds-t-caption rds-c-muted">Terms</span>
                                                <span className="rds-t-small">{supplier.paymentTerms ?? "—"}</span>
                                            </div>
                                        </div>
                                        <span className="rds-t-caption rds-c-muted">
                                            {supplier.items} {supplier.items === 1 ? "item" : "items"}
                                            {supplier.phone ? ` · ${supplier.phone}` : ""}
                                        </span>
                                        <div className="flex gap-2">
                                            <Button variant="secondary" size="sm" icon="refresh" disabled={!last} onClick={() => last && newOrder(supplier.id, linesOf(last), "reorder", undefined, { terms: last.paymentTerms ?? undefined })}>
                                                Reorder last PO
                                            </Button>
                                            {supplier.phone && (
                                                <a className="rds-btn rds-btn-ghost rds-btn-sm" style={{ textDecoration: "none" }} href={`tel:${supplier.phone}`}>
                                                    Call
                                                </a>
                                            )}
                                            <Button variant="ghost" size="sm" icon="edit" onClick={() => setDialog({ kind: "supplier", supplier })}>
                                                Edit
                                            </Button>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                        {board.suppliers.length === 0 && <EmptyState icon="users" title="No suppliers yet" description="Add one here, or import your list from Excel." actionLabel="Add supplier" onAction={() => setDialog({ kind: "supplier", supplier: "new" })} variant="card" />}
                        <div className="pu-box">
                            <div className="rds-stack-0">
                                <span className="rds-t-title">Compare suppliers</span>
                                <span className="rds-t-caption rds-c-muted">Same item, more than one supplier · last price paid and delivery time</span>
                            </div>
                            {board.compare.map((entry) => (
                                <div key={entry.inventoryItemId} className="pu-line" style={{ alignItems: "flex-start" }}>
                                    <span className="rds-t-small" style={{ fontWeight: 600, width: 160, flex: "0 0 160px" }}>
                                        {entry.name} · per {entry.unit}
                                    </span>
                                    <div className="flex flex-auto flex-wrap gap-3">
                                        {entry.options.map((option, index) => (
                                            <div key={option.supplierId} className={`pu-opt ${index === 0 ? "best" : ""}`}>
                                                <div className="rds-stack-0 rds-grow">
                                                    <span className="rds-t-small">{option.supplier}</span>
                                                    <span className="rds-t-caption rds-c-muted">{option.delivery}</span>
                                                </div>
                                                <span className="rds-t-small tnum" style={{ fontWeight: 600 }}>
                                                    {money(option.price)}
                                                </span>
                                                {index === 0 && (
                                                    <Badge tone="success" size="sm">
                                                        Cheapest
                                                    </Badge>
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            ))}
                            {board.compare.length === 0 && <span className="rds-t-small rds-c-muted">Buy the same item from two suppliers to compare them here.</span>}
                        </div>
                    </div>
                )}

                {tab === "Payments" && (
                    <div className="rds-stack-2" style={{ gap: 16 }}>
                        <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
                            {[
                                { label: "You owe", value: money(pay.owedTotal), detail: `${pay.owed.length} ${pay.owed.length === 1 ? "bill" : "bills"}`, tone: "" },
                                { label: "Overdue", value: money(pay.overdueTotal), detail: overdueNames.length ? [...new Set(overdueNames)].join(", ") : "Nothing overdue", tone: overdueNames.length ? "pu-danger" : "" },
                                { label: "Due this week", value: money(pay.dueThisWeek.reduce((sum, order) => sum + order.total, 0)), detail: `${pay.dueThisWeek.length} ${pay.dueThisWeek.length === 1 ? "bill" : "bills"}`, tone: "" },
                            ].map((stat) => (
                                <div key={stat.label} className="pu-box" style={{ gap: 2 }}>
                                    <span className="rds-t-caption rds-c-muted">{stat.label}</span>
                                    <span className={`rds-t-stat tnum ${stat.tone}`}>{stat.value}</span>
                                    <span className="rds-t-caption rds-c-muted">{stat.detail}</span>
                                </div>
                            ))}
                        </div>
                        <div className="pu-box" style={{ padding: "4px 16px", gap: 0 }}>
                            {pay.owed.map((order) => {
                                const thisWeek = pay.dueThisWeek.some((entry) => entry.id === order.id);
                                return (
                                    <div key={order.id} className="pu-strip-row" style={{ padding: "12px 0" }}>
                                        <Avatar name={order.supplier?.name ?? "?"} size="sm" variant="soft" />
                                        <div className="rds-stack-0 rds-grow" style={{ minWidth: 0 }}>
                                            <span className="rds-t-small" style={{ fontWeight: 600 }}>
                                                {order.supplier?.name}
                                            </span>
                                            <span className="rds-t-caption rds-c-muted">
                                                {order.number} · {order.paymentTerms}
                                                {order.storedStatus === "partial" ? " · partly received" : order.storedStatus === "sent" ? " · not delivered yet" : ""}
                                            </span>
                                        </div>
                                        <span className="rds-t-heading tnum" style={{ width: 110, textAlign: "right" }}>
                                            {money(order.total)}
                                        </span>
                                        <div style={{ width: 130 }}>
                                            <Badge tone={order.overdue ? "danger" : thisWeek ? "warning" : "neutral"} dot size="sm">
                                                {order.payDueAt ? `${order.overdue ? "Overdue" : "Due"} ${shortDate(order.payDueAt)}` : "Due on delivery"}
                                            </Badge>
                                        </div>
                                        <Button variant="secondary" size="sm" onClick={() => setDialog({ kind: "paid", order })}>
                                            Mark as paid
                                        </Button>
                                    </div>
                                );
                            })}
                            {pay.owed.length === 0 && (
                                <div style={{ padding: "20px 0" }}>
                                    <EmptyState state="success" title="All suppliers are paid" description="Nothing is owed right now." variant="plain" />
                                </div>
                            )}
                        </div>
                    </div>
                )}

                {tab === "Standing orders" && (
                    <div className="rds-stack-2" style={{ gap: 12 }}>
                        <div className="rds-kv rds-kv-center">
                            <span className="rds-t-caption rds-c-muted">Made automatically at 6 pm the evening before, ready to send on WhatsApp. Pause any time.</span>
                            <Button variant="secondary" size="sm" icon="plus" disabled={!board.suppliers.length || !board.ingredients.length} onClick={() => setDialog({ kind: "standing" })}>
                                New standing order
                            </Button>
                        </div>
                        <div className="pu-box" style={{ padding: "4px 16px", gap: 0 }}>
                            {board.standing.map((entry) => (
                                <div key={entry.id} className="pu-strip-row" style={{ padding: "12px 0" }}>
                                    <IconTile icon="refresh" size="sm" />
                                    <div className="rds-stack-0 rds-grow" style={{ minWidth: 0 }}>
                                        <span className="rds-t-small" style={{ fontWeight: 600 }}>
                                            {entry.item.name} · {qty(entry.quantity)} {entry.item.unit}
                                        </span>
                                        <span className="rds-t-caption rds-c-muted">
                                            {entry.supplier.name} · {REPEAT_LABEL[entry.repeat] ?? entry.repeat}
                                            {entry.active ? "" : " · paused"}
                                        </span>
                                    </div>
                                    <span className="rds-t-small tnum" style={{ width: 100, textAlign: "right" }}>
                                        {money(entry.amount)}
                                    </span>
                                    <Toggle
                                        checked={entry.active}
                                        label={`${entry.item.name} standing order`}
                                        onChange={(value) =>
                                            actions.toggleStanding.mutate({ id: entry.id, active: value }, { onSuccess: () => say(`${entry.item.name} standing order ${value ? "resumed" : "paused"}`), onError: fail })
                                        }
                                    />
                                    <Button variant="ghost" size="sm" icon="trash" label="Delete standing order" onClick={() => actions.deleteStanding.mutate(entry.id, { onSuccess: () => say("Standing order removed"), onError: fail })} />
                                </div>
                            ))}
                            {board.standing.length === 0 && (
                                <div style={{ padding: "20px 0" }}>
                                    <EmptyState icon="refresh" title="No standing orders" description="Milk every morning, bread on Mon, Wed, Fri… set it once and tomorrow’s order is ready each evening." variant="plain" />
                                </div>
                            )}
                        </div>
                    </div>
                )}
            </div>

            <CreateOrderDialog draft={dialog?.kind === "create" ? dialog.draft : null} board={board} onClose={() => setDialog(null)} onDone={(title, description) => (done(title, description), setTab("Orders"), setStatusFilter("All"), setPage(1))} />
            <ViewOrderDialog order={dialog?.kind === "view" ? dialog.order : null} onClose={() => setDialog(null)} onReceive={(order) => setDialog({ kind: "receive", order })} onDone={(title, description) => (title === "That didn’t work" ? fail(new Error(description)) : say(title, description))} />
            <ReceiveDialog order={dialog?.kind === "receive" ? dialog.order : null} onClose={() => setDialog(null)} onDone={done} />
            <CancelDialog order={dialog?.kind === "cancel" ? dialog.order : null} onClose={() => setDialog(null)} onDone={done} />
            <PaidDialog order={dialog?.kind === "paid" ? dialog.order : null} onClose={() => setDialog(null)} onDone={done} />
            <PriceDialog isOpen={dialog?.kind === "price"} board={board} onClose={() => setDialog(null)} />
            <StandingDialog isOpen={dialog?.kind === "standing"} board={board} onClose={() => setDialog(null)} onDone={done} />
            <ImportDialog isOpen={dialog?.kind === "import"} onClose={() => setDialog(null)} onDone={done} />
            <SupplierDialog supplier={dialog?.kind === "supplier" ? dialog.supplier : null} onClose={() => setDialog(null)} onDone={done} />

            {toast && (
                <div style={{ position: "fixed", right: 24, bottom: 24, zIndex: 30, width: "min(380px, calc(100% - 32px))" }}>
                    <Toast title={toast.title} description={toast.description ?? null} icon={toast.tone === "danger" ? "alert-circle" : "check-circle"} tone={toast.tone ?? "success"} actionLabel={null} onClose={() => setToast(null)} />
                </div>
            )}
        </div>
    );
};

