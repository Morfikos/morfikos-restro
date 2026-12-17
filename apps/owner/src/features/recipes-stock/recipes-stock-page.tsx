import { useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Checkbox, EmptyState, Menu, OptionCard, PageHeader, Pagination, ProgressBar, Select, Tabs, TextField, Toast } from "@morfikos/design-system";
import { Link } from "react-router";
import { useAuthStore } from "@/stores/auth-store";
import {
    type Ingredient,
    type Recipe,
    STORAGE_LABEL,
    WASTE_LABEL,
    downloadFile,
    errorMessage,
    lasts,
    marginTone,
    money,
    round3,
    smallQuantity,
    suggest,
    useFirst,
    useStockActions,
    useStockBoard,
} from "./api";
import { AdjustDialog, DeleteDialog, HistoryDialog, ImportDialog, IngredientDialog, RecipeDialog, RestockDialog, TEMPLATES, WasteDialog } from "./stock-dialogs";
import "./recipes-stock.css";

const PER_PAGE = 8;
const TABS = ["Recipes", "Stock", "To buy", "Waste", "Count"] as const;
type Tab = (typeof TABS)[number];
type SortKey = "name" | "per" | "dishCost" | "stock" | "min" | "cost";
type Dialog =
    | { kind: "restock" | "adjust" | "history" | "edit" | "delete"; item: Ingredient }
    | { kind: "add" | "waste" | "import" }
    | { kind: "recipe"; template: string | null }
    | null;

const STATUS = {
    out: { tone: "danger", label: "Out of stock", icon: "alert-circle", text: "rs-danger" },
    low: { tone: "warning", label: "Low", icon: "alert-triangle", text: "rs-warning" },
    normal: { tone: "success", label: "Normal", icon: "check-circle", text: "rs-success" },
} as const;

/** "+3 pt vs last week". */
function delta(now: number, then: number, unit: string, lowerIsGood = false) {
    const diff = Math.round(now - then);
    const good = lowerIsGood ? diff <= 0 : diff >= 0;
    return { label: `${diff >= 0 ? "+" : "−"}${Math.abs(diff)}${unit} vs last week`, tone: diff === 0 ? "neutral" : good ? "success" : "warning" } as const;
}

/** "+4% vs last week" from two values. */
function percentDelta(now: number, then: number, lowerIsGood = false) {
    if (!then) return { label: "New this week", tone: "neutral" } as const;
    const pct = Math.round((now / then - 1) * 100);
    const good = lowerIsGood ? pct <= 0 : pct >= 0;
    return { label: `${pct >= 0 ? "+" : "−"}${Math.abs(pct)}% vs last week`, tone: pct === 0 ? "neutral" : good ? "success" : "warning" } as const;
}

/**
 * Recipes & stock (design board 32): what each dish costs and what is on
 * the shelf to make it. Recipes, Stock, To buy, Waste and Count tabs.
 */
export const RecipesStockPage = () => {
    const branchId = useAuthStore((state) => state.branchId);
    const { data: board, isPending, error, refetch } = useStockBoard();
    const actions = useStockActions();

    const [tab, setTab] = useState<Tab>("Recipes");
    const [picked, setPicked] = useState<string | null>(null);
    const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "name", dir: 1 });
    const [query, setQuery] = useState("");
    const [level, setLevel] = useState("All levels");
    const [storage, setStorage] = useState("All storage");
    const [supplier, setSupplier] = useState("All suppliers");
    const [usedIn, setUsedIn] = useState("Any dish");
    const [page, setPage] = useState(1);
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [menuFor, setMenuFor] = useState<string | null>(null);
    const [counts, setCounts] = useState<Record<string, string>>({});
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

    const byId = useMemo(() => new Map((board?.ingredients ?? []).map((item) => [item.id, item])), [board]);

    if (!branchId) return <EmptyState state="locked" title="No branch selected" description="Pick an outlet first." variant="card" />;
    if (isPending) return <EmptyState state="loading" title="Loading recipes & stock" variant="plain" />;
    if (error || !board) {
        return (
            <div className="p-8">
                <EmptyState state="error" title="Couldn’t load recipes & stock" description={errorMessage(error)} actionLabel="Try again" actionIcon="refresh" onAction={() => void refetch()} variant="card" />
            </div>
        );
    }

    const say = (title: string, description?: string) => setToast({ title, description });
    const fail = (caught: unknown) => setToast({ title: "That didn’t work", description: errorMessage(caught), tone: "danger" });
    const done = (title: string, description?: string) => {
        setDialog(null);
        say(title, description);
    };

    // ── Sorting ───────────────────────────────────────────────────────
    const sortBy = (key: SortKey) => setSort((current) => ({ key, dir: current.key === key ? (current.dir === 1 ? -1 : 1) : 1 }));
    const sortIcon = (key: SortKey) => (sort.key === key ? (sort.dir > 0 ? "chevron-up" : "chevron-down") : "chevrons-up-down");
    const sortValue = (item: Ingredient, extra?: { per?: number; dishCost?: number }) =>
        ({ name: item.name.toLowerCase(), stock: item.stock, min: item.min, cost: item.cost, per: extra?.per ?? 0, dishCost: extra?.dishCost ?? 0 })[sort.key];
    const compare = (a: string | number, b: string | number) => (a > b ? 1 : a < b ? -1 : 0) * sort.dir;

    // ── Recipes ───────────────────────────────────────────────────────
    const recipes = board.recipes;
    const current: Recipe | undefined = recipes.find((recipe) => recipe.menuItemId === picked) ?? recipes[0];

    // ── Numbers & alerts ──────────────────────────────────────────────
    const s = board.stats;
    const lowN = board.ingredients.filter((item) => item.status !== "normal").length;
    const stats = [
        {
            key: "margin",
            label: "Average margin",
            value: s.averageMargin === null ? "—" : `${s.averageMargin}%`,
            caption: `${recipes.length} recipes costed · tap to see`,
            delta: s.averageMargin === null || s.averageMarginWeekAgo === null ? null : delta(s.averageMargin, s.averageMarginWeekAgo, " pt"),
            go: () => setTab("Recipes"),
        },
        { key: "low", label: "Low or out", value: String(lowN), caption: lowN ? "Restock before tonight" : "All above threshold", delta: delta(lowN, s.lowOrOutWeekAgo, "", true), go: () => (setTab("Stock"), setLevel("Needs restock"), setPage(1)) },
        { key: "value", label: "Stock value", value: money(Math.round(s.stockValue)), caption: `${board.ingredients.length} ingredients on the shelf`, delta: { ...percentDelta(s.stockValue, s.stockValueWeekAgo), tone: "neutral" as const }, go: () => (setTab("Stock"), setLevel("All levels"), setPage(1)) },
        {
            key: "waste",
            label: "Waste this week",
            value: money(Math.round(s.wasteWeek)),
            caption: s.salesWeek ? `${((s.wasteWeek / s.salesWeek) * 100).toFixed(1)}% of sales` : "No sales this week",
            delta: percentDelta(s.wasteWeek, s.wasteLastWeek, true),
            go: () => setTab("Waste"),
        },
    ];

    const toggleSoldOut = async (dishIds: string[], names: string[], soldOut: boolean) => {
        setBusy("soldout");
        try {
            await actions.soldOut.mutateAsync({ itemIds: dishIds, soldOut });
            say(soldOut ? `${names.join(", ")} marked sold out` : `${names.join(", ")} back on the menu`, soldOut ? "Hidden on POS and QR until restocked" : "Visible on POS and QR again");
        } catch (caught) {
            fail(caught);
        } finally {
            setBusy(null);
        }
    };

    const alerts: { tone: "danger" | "warning"; tag: string; text: string; cta: string; act: () => void }[] = [];
    for (const item of board.ingredients.filter((entry) => entry.stock <= 0)) {
        const dishes = recipes.filter((recipe) => recipe.lines.some((line) => line.inventoryItemId === item.id));
        if (!dishes.length) continue;
        const allOut = dishes.every((dish) => dish.soldOut);
        alerts.push({
            tone: "danger",
            tag: "Out of stock",
            text: `${item.name} is out — ${dishes.map((dish) => dish.name).join(", ")} can’t be made. ${allOut ? "Hidden on POS & QR menu." : "Guests can still order it."}`,
            cta: allOut ? "Undo" : "Mark sold out on POS & QR",
            act: () => void toggleSoldOut(dishes.map((dish) => dish.menuItemId), dishes.map((dish) => dish.name), !allOut),
        });
    }
    const firsts = board.ingredients.filter(useFirst);
    if (firsts.length) {
        alerts.push({
            tone: "warning",
            tag: "Use first",
            text: `${firsts.map((item) => item.name).join(", ")} expire${firsts.length === 1 ? "s" : ""} within 2 days. Push ${firsts.length === 1 ? "it" : "them"} in today’s specials.`,
            cta: "See items",
            act: () => (setTab("Stock"), setLevel("Use first"), setPage(1)),
        });
    }

    // ── Stock tab ─────────────────────────────────────────────────────
    const usedSet = usedIn === "Any dish" ? null : new Set(recipes.find((recipe) => recipe.menuItemId === usedIn)?.lines.map((line) => line.inventoryItemId) ?? []);
    const supplierName = (item: Ingredient) => (item.isInHouse ? "In-house" : (item.supplier?.name ?? "No supplier"));
    const filtered = board.ingredients
        .filter(
            (item) =>
                (level === "All levels" || (level === "Needs restock" ? item.status !== "normal" : level === "Use first" ? useFirst(item) : item.status === "normal")) &&
                (storage === "All storage" || item.storage === storage) &&
                (supplier === "All suppliers" || supplierName(item) === supplier) &&
                (!usedSet || usedSet.has(item.id)) &&
                (!query.trim() || `${item.name} ${supplierName(item)}`.toLowerCase().includes(query.trim().toLowerCase())),
        )
        .sort((a, b) => compare(sortValue(a), sortValue(b)));
    const pages = Math.max(1, Math.ceil(filtered.length / PER_PAGE));
    const pageNow = Math.min(page, pages);
    const pageRows = filtered.slice((pageNow - 1) * PER_PAGE, pageNow * PER_PAGE);
    const allOn = pageRows.length > 0 && pageRows.every((item) => selected.has(item.id));
    const someOn = !allOn && pageRows.some((item) => selected.has(item.id));
    const selectedItems = board.ingredients.filter((item) => selected.has(item.id));
    const supplierFilters = ["All suppliers", ...new Set(board.ingredients.map(supplierName))];

    // ── To buy ────────────────────────────────────────────────────────
    const need = board.ingredients.filter((item) => !item.isInHouse && (item.stock < item.min || (item.daysLeft !== null && item.daysLeft < 2)) && suggest(item) > 0);
    const groups = new Map<string, Ingredient[]>();
    for (const item of need) groups.set(item.supplier?.id ?? "none", [...(groups.get(item.supplier?.id ?? "none") ?? []), item]);
    const today = new Date().toDateString();
    const buy = [...groups.entries()]
        .map(([supplierId, items]) => {
            const supplierRow = board.suppliers.find((entry) => entry.id === supplierId);
            const order = board.purchaseOrders.find((po) => po.supplierId === supplierId && new Date(po.createdAt).toDateString() === today);
            const urgent = items.some((item) => item.stock <= 0 || (item.daysLeft !== null && item.daysLeft < 1));
            return { supplierId, name: supplierRow?.name ?? "No supplier set", lead: supplierRow?.notes || "Next-day delivery", items, order, urgent, total: items.reduce((sum, item) => sum + suggest(item) * (item.prices.at(-1) ?? item.cost), 0) };
        })
        .sort((a, b) => Number(b.items.some((item) => item.stock <= 0)) - Number(a.items.some((item) => item.stock <= 0)) || b.items.length - a.items.length);

    const createPo = async (group: (typeof buy)[number]) => {
        if (group.order) return say(`PO-${group.order.poNumber} for ${group.name}`, "Open Purchasing to track the delivery");
        if (group.supplierId === "none") return say("Set a supplier first", "Edit the ingredients and pick their supplier");
        // Open the window now so the browser doesn't block it as a pop-up.
        const popup = window.open("", "_blank");
        setBusy(`po-${group.supplierId}`);
        try {
            const result = await actions.purchaseOrder.mutateAsync({
                supplierId: group.supplierId,
                lines: group.items.map((item) => ({ inventoryItemId: item.id, quantity: suggest(item), unitCost: Math.round((item.prices.at(-1) ?? item.cost) * 10000) / 10000 })),
                sendVia: "whatsapp",
            });
            if (result.whatsappUrl && popup) popup.location.href = result.whatsappUrl;
            else popup?.close();
            say(`Purchase order sent to ${result.supplier}`, `${group.items.length} items · about ${money(Math.round(result.total))}${result.supplierHasPhone ? "" : " · add the supplier’s phone to send it on WhatsApp"}`);
        } catch (caught) {
            popup?.close();
            fail(caught);
        } finally {
            setBusy(null);
        }
    };

    // ── Waste ─────────────────────────────────────────────────────────
    const byReason = new Map<string, number>();
    const byItem = new Map<string, { name: string; unit: string; quantity: number; value: number; reasons: Set<string> }>();
    for (const entry of board.waste) {
        const label = WASTE_LABEL[entry.reason] ?? "Other";
        byReason.set(label, (byReason.get(label) ?? 0) + entry.value);
        const row = byItem.get(entry.inventoryItemId) ?? { name: entry.name, unit: entry.unit, quantity: 0, value: 0, reasons: new Set<string>() };
        row.quantity += entry.quantity;
        row.value += entry.value;
        row.reasons.add(label);
        byItem.set(entry.inventoryItemId, row);
    }
    const reasons = [...byReason.entries()].sort((a, b) => b[1] - a[1]);
    const reasonMax = reasons[0]?.[1] || 1;
    const wasteTotal = s.wasteWeek;

    // ── Count ─────────────────────────────────────────────────────────
    const countedItems = board.ingredients.filter((item) => counts[item.id] !== undefined && counts[item.id] !== "" && Number.isFinite(parseFloat(counts[item.id]!)));
    const variance = countedItems.reduce((sum, item) => sum + (parseFloat(counts[item.id]!) - item.stock) * item.cost, 0);

    const saveCount = async () => {
        if (!countedItems.length) return say("Nothing to save", "Type a counted number first");
        setBusy("count");
        try {
            await actions.count.mutateAsync({ items: countedItems.map((item) => ({ inventoryItemId: item.id, countedQuantity: round3(parseFloat(counts[item.id]!)) })), notes: "Stock count" });
            setCounts({});
            say(`Count saved · ${countedItems.length} items`, `Variance ${variance < 0 ? "−" : "+"}${money(Math.abs(Math.round(variance)))}`);
        } catch (caught) {
            fail(caught);
        } finally {
            setBusy(null);
        }
    };

    // ── Row pieces ────────────────────────────────────────────────────
    const stockCell = (item: Ingredient) => {
        const status = STATUS[item.status];
        const life = lasts(item);
        return (
            <div className="rds-stack-0">
                <span className={`rds-t-heading tnum ${status.text}`}>
                    {round3(item.stock)} {item.unit}
                </span>
                <span className={`rds-t-caption ${life.tone === "danger" ? "rs-danger" : life.tone === "warning" ? "rs-warning" : "rds-c-muted"}`}>{life.label}</span>
            </div>
        );
    };
    const statusBadge = (item: Ingredient) => {
        const status = STATUS[item.status];
        return (
            <div>
                <Badge tone={status.tone} size="sm" icon={status.icon}>
                    {status.label}
                </Badge>
            </div>
        );
    };
    const rowActions = (item: Ingredient) => (
        <>
            <div className="st-acts">
                <Button variant="secondary" size="sm" icon="package" label="Restock" onClick={() => setDialog({ kind: "restock", item })} />
                <Button
                    variant="ghost"
                    size="sm"
                    icon="more-horizontal"
                    label="More actions"
                    onClick={(event) => {
                        event.stopPropagation();
                        setMenuFor(menuFor === item.id ? null : item.id);
                    }}
                />
            </div>
            {menuFor === item.id && (
                <div className="st-menu" onClick={(event) => event.stopPropagation()}>
                    <Menu
                        label="Ingredient actions"
                        items={[
                            { label: "Adjust stock", icon: "chevrons-up-down", onClick: () => (setMenuFor(null), setDialog({ kind: "adjust", item })) },
                            { label: "Price & stock history", icon: "clock", onClick: () => (setMenuFor(null), setDialog({ kind: "history", item })) },
                            { label: "Edit ingredient", icon: "edit", onClick: () => (setMenuFor(null), setDialog({ kind: "edit", item })) },
                            { label: "Delete", icon: "trash", danger: true, onClick: () => (setMenuFor(null), setDialog({ kind: "delete", item })) },
                        ]}
                    />
                </div>
            )}
        </>
    );
    const nameCell = (item: Ingredient, note?: string) => (
        <div className="rds-stack-0" style={{ minWidth: 0 }}>
            <span className="rds-t-heading st-ellipsis">{item.name}</span>
            <span className="rds-t-caption rds-c-muted st-ellipsis">
                {supplierName(item)} · {STORAGE_LABEL[item.storage]}
            </span>
            {note && <span className="rds-t-caption rs-note">{note}</span>}
        </div>
    );
    const firstNote = (item: Ingredient) => (useFirst(item) ? `Use first · expires ${item.expiresInDays! <= 1 ? "tomorrow" : `in ${item.expiresInDays} days`}` : undefined);

    return (
        <div className="flex min-w-0 flex-col gap-8" style={{ padding: 32, boxSizing: "border-box", color: "var(--ink)", fontFamily: "var(--font-sans)" }}>
            <div className="flex flex-wrap items-end gap-4">
                <div className="min-w-0" style={{ flex: "1 1 420px" }}>
                    <PageHeader eyebrow="Profit" title="Recipes & stock" subtitle="What each dish costs, and what is on the shelf to make it" />
                </div>
                <div className="rds-pagehead-actions" style={{ alignItems: "center" }}>
                    <Button variant="ghost" icon="upload-cloud" onClick={() => setDialog({ kind: "import" })}>
                        Import
                    </Button>
                    <Button variant="ghost" icon="trash" onClick={() => setDialog({ kind: "waste" })} disabled={!board.ingredients.length}>
                        Log waste
                    </Button>
                    <Button variant="secondary" icon="plus" onClick={() => setDialog({ kind: "add" })}>
                        Add ingredient
                    </Button>
                    <Button variant="primary" icon="plus" onClick={() => setDialog({ kind: "recipe", template: null })}>
                        Add recipe
                    </Button>
                </div>
            </div>

            <div className="rs-stats">
                {stats.map((stat) => (
                    <button key={stat.key} type="button" className="rs-stat" onClick={stat.go}>
                        <div className="rds-kv rds-kv-center">
                            <span className="rds-t-small rds-c-muted">{stat.label}</span>
                            {stat.delta && (
                                <Badge tone={stat.delta.tone} size="sm">
                                    {stat.delta.label}
                                </Badge>
                            )}
                        </div>
                        <span className="rds-t-stat tnum">{stat.value}</span>
                        <span className="rds-t-caption rds-c-muted">{stat.caption}</span>
                    </button>
                ))}
            </div>

            {alerts.map((alert) => (
                <div key={alert.text} className="rs-alert">
                    <Badge tone={alert.tone} dot size="sm">
                        {alert.tag}
                    </Badge>
                    <span className="rds-t-small rds-grow">{alert.text}</span>
                    <Button variant="secondary" size="sm" loading={busy === "soldout" && alert.tag === "Out of stock"} onClick={alert.act}>
                        {alert.cta}
                    </Button>
                </div>
            ))}

            <div className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center gap-3">
                    <Tabs
                        variant="soft"
                        value={tab}
                        onChange={(value) => setTab(value as Tab)}
                        items={[
                            { value: "Recipes", label: "Recipes", count: recipes.length },
                            { value: "Stock", label: "Stock", count: board.ingredients.length, dot: lowN ? "warning" : undefined },
                            { value: "To buy", label: "To buy", count: need.length, dot: buy.some((group) => group.urgent && !group.order) ? "danger" : undefined },
                            { value: "Waste", label: "Waste" },
                            { value: "Count", label: "Count" },
                        ]}
                    />
                </div>

                {tab === "Recipes" && (
                    <div className="rs-recipes">
                        <div className="rds-card" style={{ boxSizing: "border-box", gap: 12, padding: 16 }}>
                            <div className="rds-kv rds-kv-center" style={{ padding: "0 4px" }}>
                                <span className="rds-t-heading">Dishes</span>
                                <span className="rds-t-caption rds-c-muted">{recipes.length} recipes</span>
                            </div>
                            {recipes.length === 0 && (
                                <>
                                    <span className="rds-t-small rds-c-muted">No recipes yet. Start from a template:</span>
                                    {Object.entries(TEMPLATES).map(([name, template]) => (
                                        <OptionCard key={name} label={name} description={`${template.lines.length} ingredients · ₹ ${template.price}`} onSelect={() => setDialog({ kind: "recipe", template: name })} />
                                    ))}
                                </>
                            )}
                            <div className="rds-stack-2">
                                {recipes.map((recipe) => (
                                    <OptionCard
                                        key={recipe.menuItemId}
                                        label={recipe.name}
                                        description={`Cost ${money(recipe.cost)}${recipe.soldOut ? " · sold out" : ""}`}
                                        price={recipe.margin === null ? "No price" : `${recipe.margin}%`}
                                        selected={recipe.menuItemId === current?.menuItemId}
                                        onSelect={() => setPicked(recipe.menuItemId)}
                                        dot={recipe.margin === null ? undefined : marginTone(recipe.margin)}
                                    />
                                ))}
                            </div>
                        </div>

                        {current ? (
                            <RecipeDetail recipe={current} byId={byId} rowActions={rowActions} nameCell={nameCell} statusBadge={statusBadge} stockCell={stockCell} sortBy={sortBy} sortIcon={sortIcon} sort={sort} compare={compare} sortValue={sortValue} />
                        ) : (
                            <EmptyState
                                icon="file-text"
                                title="No recipe picked"
                                description={board.ingredients.length ? "Add a recipe to see what each dish costs." : "Add your ingredients first, then the recipes that use them."}
                                actionLabel={board.ingredients.length ? "Add recipe" : "Add ingredient"}
                                onAction={() => setDialog(board.ingredients.length ? { kind: "recipe", template: null } : { kind: "add" })}
                                variant="card"
                            />
                        )}
                    </div>
                )}

                {tab === "Stock" && (
                    <div className="rds-card" style={{ boxSizing: "border-box", gap: 16 }}>
                        <div className="flex flex-wrap items-center gap-3">
                            <div style={{ flex: "1 1 320px", maxWidth: 420 }}>
                                <TextField placeholder="Search ingredients or suppliers" icon="search" value={query} onChange={(event) => (setQuery(event.target.value), setPage(1))} />
                            </div>
                            <span className="rds-grow" />
                            <div style={{ width: 160 }}>
                                <Select options={["All levels", "Needs restock", "Use first", "Normal only"]} value={level} onChange={(value) => (setLevel(value), setPage(1))} />
                            </div>
                            <div style={{ width: 150 }}>
                                <Select options={[{ value: "All storage", label: "All storage" }, { value: "fridge", label: "Fridge" }, { value: "freezer", label: "Freezer" }, { value: "dry", label: "Dry" }]} value={storage} onChange={(value) => (setStorage(value), setPage(1))} />
                            </div>
                            <div style={{ width: 170 }}>
                                <Select options={supplierFilters} value={supplier} onChange={(value) => (setSupplier(value), setPage(1))} />
                            </div>
                            <div style={{ width: 190 }}>
                                <Select
                                    options={[{ value: "Any dish", label: "Used in any dish" }, ...recipes.map((recipe) => ({ value: recipe.menuItemId, label: `Used in ${recipe.name}` }))]}
                                    value={usedIn}
                                    onChange={(value) => (setUsedIn(value), setPage(1))}
                                />
                            </div>
                        </div>

                        {selected.size > 0 && (
                            <div className="flex items-center gap-2" style={{ padding: "8px 14px", borderRadius: "var(--radius-lg)", background: "var(--surface-muted)" }}>
                                <span className="rds-t-small rds-grow" style={{ fontWeight: 600 }}>
                                    {selected.size} selected
                                </span>
                                <Button
                                    variant="primary"
                                    size="sm"
                                    icon="package"
                                    loading={busy === "bulk-restock"}
                                    onClick={async () => {
                                        const list = selectedItems.filter((item) => suggest(item) > 0);
                                        if (!list.length) return say("Nothing to restock", "The selected items already cover 3 days");
                                        setBusy("bulk-restock");
                                        try {
                                            await actions.restockSuggested.mutateAsync(list.map((item) => ({ inventoryItemId: item.id, quantity: suggest(item) })));
                                            setSelected(new Set());
                                            say(`${list.length} items restocked`, "Each topped up to cover 3 days");
                                        } catch (caught) {
                                            fail(caught);
                                        } finally {
                                            setBusy(null);
                                        }
                                    }}
                                >
                                    Restock suggested
                                </Button>
                                <Button
                                    variant="secondary"
                                    size="sm"
                                    icon="receipt"
                                    loading={busy === "bulk-po"}
                                    onClick={async () => {
                                        const bySupplier = new Map<string, Ingredient[]>();
                                        for (const item of selectedItems) if (item.supplier && !item.isInHouse) bySupplier.set(item.supplier.id, [...(bySupplier.get(item.supplier.id) ?? []), item]);
                                        if (!bySupplier.size) return say("No supplier items selected", "Set a supplier on these ingredients first");
                                        setBusy("bulk-po");
                                        try {
                                            const names: string[] = [];
                                            for (const [supplierId, items] of bySupplier) {
                                                const result = await actions.purchaseOrder.mutateAsync({
                                                    supplierId,
                                                    lines: items.map((item) => ({ inventoryItemId: item.id, quantity: suggest(item) || Math.max(1, round3(item.min)), unitCost: Math.round((item.prices.at(-1) ?? item.cost) * 10000) / 10000 })),
                                                    sendVia: "none",
                                                });
                                                names.push(`PO-${result.poNumber} ${result.supplier}`);
                                            }
                                            setSelected(new Set());
                                            say("Added to purchase orders", names.join(", "));
                                        } catch (caught) {
                                            fail(caught);
                                        } finally {
                                            setBusy(null);
                                        }
                                    }}
                                >
                                    Add to purchase order
                                </Button>
                                <Button
                                    variant="secondary"
                                    size="sm"
                                    icon="download"
                                    onClick={() =>
                                        void downloadFile(`/branches/${branchId}/inventory/export?ids=${[...selected].join(",")}`, "stock.xlsx")
                                            .then(() => say("Export ready", `${selected.size} items · stock.xlsx`))
                                            .catch(fail)
                                    }
                                >
                                    Export
                                </Button>
                                <Button variant="ghost" size="sm" icon="x" onClick={() => setSelected(new Set())}>
                                    Clear
                                </Button>
                            </div>
                        )}

                        <div className="st-wrap">
                            <div className="st-row st-head" style={{ gridTemplateColumns: STOCK_COLS }}>
                                <div>
                                    <Checkbox
                                        checked={allOn}
                                        indeterminate={someOn}
                                        onChange={(value) =>
                                            setSelected((current) => {
                                                const next = new Set(current);
                                                for (const item of pageRows) {
                                                    if (value) next.add(item.id);
                                                    else next.delete(item.id);
                                                }
                                                return next;
                                            })
                                        }
                                    />
                                </div>
                                {(
                                    [
                                        ["name", "Ingredient"],
                                        ["stock", "Stock · lasts"],
                                        ["min", "Min"],
                                        ["cost", "Cost / unit"],
                                    ] as [SortKey, string][]
                                ).map(([key, label]) => (
                                    <div key={key} className="flex items-center">
                                        <Button variant="ghost" size="sm" trailingIcon={sortIcon(key)} onClick={() => sortBy(key)}>
                                            {label}
                                        </Button>
                                    </div>
                                ))}
                                <span className="rds-t-small" style={{ color: "var(--ink-muted)", fontWeight: 600 }}>
                                    Status
                                </span>
                                <span />
                            </div>
                            {pageRows.map((item) => (
                                <div key={item.id} className="st-row" style={{ gridTemplateColumns: STOCK_COLS }}>
                                    <div>
                                        <Checkbox
                                            checked={selected.has(item.id)}
                                            onChange={(value) =>
                                                setSelected((current) => {
                                                    const next = new Set(current);
                                                    if (value) next.add(item.id);
                                                    else next.delete(item.id);
                                                    return next;
                                                })
                                            }
                                        />
                                    </div>
                                    {nameCell(item, firstNote(item))}
                                    {stockCell(item)}
                                    <span className="rds-t-small tnum rds-c-muted">
                                        {round3(item.min)} {item.unit}
                                    </span>
                                    <span className="rds-t-small tnum">
                                        {money(item.cost)} / {item.unit}
                                    </span>
                                    {statusBadge(item)}
                                    {rowActions(item)}
                                </div>
                            ))}
                        </div>
                        {pageRows.length === 0 &&
                            (board.ingredients.length ? (
                                <EmptyState state="no-results" title="Nothing matches" description="Change the search or filters to see more items." variant="plain" />
                            ) : (
                                <EmptyState icon="package" title="No ingredients yet" description="Add them one by one, or import your list from Excel." actionLabel="Add ingredient" onAction={() => setDialog({ kind: "add" })} variant="plain" />
                            ))}
                        <div className="flex items-center gap-3">
                            <span className="rds-t-caption rds-c-muted rds-grow">
                                {filtered.length ? `Showing ${(pageNow - 1) * PER_PAGE + 1}–${Math.min(pageNow * PER_PAGE, filtered.length)} of ${filtered.length} ingredients` : "No ingredients"}
                            </span>
                            <Pagination page={pageNow} pages={pages} total={filtered.length} onChange={setPage} />
                        </div>
                    </div>
                )}

                {tab === "To buy" && (
                    <div className="rds-stack-2" style={{ gap: 12 }}>
                        <div className="rds-kv rds-kv-center">
                            <div className="rds-stack-0">
                                <span className="rds-t-title">What to buy today</span>
                                <span className="rds-t-caption rds-c-muted">Low, out, or lasting under 2 days · quantities cover the next 3 days</span>
                            </div>
                            <Link to="/purchasing" className="rds-btn rds-btn-ghost rds-btn-sm" style={{ textDecoration: "none" }}>
                                Open purchasing
                            </Link>
                        </div>
                        <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))" }}>
                            {buy.map((group) => (
                                <div key={group.supplierId} className="rs-panel">
                                    <div className="rds-kv rds-kv-center">
                                        <div className="rds-stack-0">
                                            <span className="rds-t-heading">{group.name}</span>
                                            <span className="rds-t-caption rds-c-muted">
                                                {group.items.length} {group.items.length > 1 ? "items" : "item"} · {group.lead}
                                            </span>
                                        </div>
                                        <Badge tone={group.order ? "success" : group.urgent ? "danger" : "warning"} size="sm">
                                            {group.order ? "PO sent" : group.urgent ? "Urgent" : "Due"}
                                        </Badge>
                                    </div>
                                    {group.items.map((item) => (
                                        <div key={item.id} className="rs-kv">
                                            <div className="rds-stack-0">
                                                <span className="rds-t-small" style={{ fontWeight: 600 }}>
                                                    {item.name}
                                                </span>
                                                <span className="rds-t-caption rds-c-muted">{item.stock <= 0 ? "Out now" : `Has ${round3(item.stock)} ${item.unit} · ${lasts(item).label.toLowerCase()}`}</span>
                                            </div>
                                            <span className="rds-t-small tnum">
                                                +{round3(suggest(item))} {item.unit}
                                            </span>
                                        </div>
                                    ))}
                                    <div className="rds-kv rds-kv-center" style={{ paddingTop: 6 }}>
                                        <span className="rds-t-small tnum" style={{ fontWeight: 700 }}>
                                            About {money(Math.round(group.total))}
                                        </span>
                                        <Button variant={group.order ? "secondary" : "primary"} size="sm" icon="receipt" loading={busy === `po-${group.supplierId}`} onClick={() => void createPo(group)}>
                                            {group.order ? "View PO" : "Create purchase order"}
                                        </Button>
                                    </div>
                                </div>
                            ))}
                        </div>
                        {buy.length === 0 && <EmptyState state="success" title="Nothing to buy today" description="Everything lasts at least 2 more days." variant="dashed" />}
                    </div>
                )}

                {tab === "Waste" && (
                    <div className="rs-waste">
                        <div className="rs-panel">
                            <span className="rds-t-title">Why it was wasted</span>
                            <span className="rds-t-small">
                                {reasons.length
                                    ? `Top cause: ${reasons[0]![0].toLowerCase()} — ${Math.round((reasons[0]![1] / (wasteTotal || 1)) * 100)}% of the loss. Prep smaller batches before 11 am and top up after lunch.`
                                    : "No waste logged this week."}
                            </span>
                            {reasons.map(([label, value]) => (
                                <div key={label} className="rds-stack-0" style={{ gap: 6, paddingTop: 6 }}>
                                    <div className="rds-kv">
                                        <span className="rds-t-small">{label}</span>
                                        <span className="rds-t-small tnum">
                                            <b>{money(Math.round(value))}</b>
                                        </span>
                                    </div>
                                    <div className="rs-bar">
                                        <div style={{ width: `${Math.round((value / reasonMax) * 100)}%` }} />
                                    </div>
                                </div>
                            ))}
                        </div>
                        <div className="rs-panel">
                            <div className="rds-kv rds-kv-center">
                                <span className="rds-t-title">This week · {money(Math.round(wasteTotal))}</span>
                                <Button variant="secondary" size="sm" icon="trash" onClick={() => setDialog({ kind: "waste" })} disabled={!board.ingredients.length}>
                                    Log waste
                                </Button>
                            </div>
                            {[...byItem.values()]
                                .sort((a, b) => b.value - a.value)
                                .map((row) => (
                                    <div key={row.name} className="rs-kv">
                                        <div className="rds-stack-0">
                                            <span className="rds-t-small" style={{ fontWeight: 600 }}>
                                                {row.name}
                                            </span>
                                            <span className="rds-t-caption rds-c-muted">
                                                {round3(row.quantity)} {row.unit} · {[...row.reasons].join(", ")}
                                            </span>
                                        </div>
                                        <span className="rds-t-small tnum" style={{ fontWeight: 600 }}>
                                            {money(Math.round(row.value))}
                                        </span>
                                    </div>
                                ))}
                            {byItem.size === 0 && <span className="rds-t-small rds-c-muted">Nothing logged this week.</span>}
                        </div>
                    </div>
                )}

                {tab === "Count" && (
                    <div className="rds-card" style={{ boxSizing: "border-box", padding: 0, gap: 0 }}>
                        <div className="flex items-center gap-3" style={{ padding: "14px 16px", borderBottom: "1px solid var(--border)" }}>
                            <div className="rds-stack-0 rds-grow">
                                <span className="rds-t-title">Stock count</span>
                                <span className="rds-t-caption rds-c-muted">Type what is on the shelf. Leave blank to keep the current number.</span>
                            </div>
                            <span className="rds-t-small" style={{ fontWeight: 600 }}>
                                {countedItems.length ? `${countedItems.length} counted · variance ${variance < 0 ? "−" : "+"}${money(Math.abs(Math.round(variance)))}` : "Nothing counted yet"}
                            </span>
                            <Button variant="primary" size="sm" icon="check" loading={busy === "count"} onClick={() => void saveCount()}>
                                Save count
                            </Button>
                        </div>
                        <div className="rs-count" style={{ background: "var(--surface-muted)" }}>
                            {["Ingredient", "Expected", "Counted", "Difference", "₹ variance"].map((label, index) => (
                                <span key={label} className="rds-t-small" style={{ color: "var(--ink-muted)", fontWeight: 600, textAlign: index > 2 ? "right" : undefined }}>
                                    {label}
                                </span>
                            ))}
                        </div>
                        {board.ingredients.map((item) => {
                            const raw = counts[item.id] ?? "";
                            const value = parseFloat(raw);
                            const has = raw !== "" && Number.isFinite(value);
                            const diff = has ? value - item.stock : 0;
                            return (
                                <div key={item.id} className="rs-count">
                                    <div className="rds-stack-0">
                                        <span className="rds-t-small" style={{ fontWeight: 600 }}>
                                            {item.name}
                                        </span>
                                        <span className="rds-t-caption rds-c-muted">{STORAGE_LABEL[item.storage]}</span>
                                    </div>
                                    <span className="rds-t-small tnum">
                                        {round3(item.stock)} {item.unit}
                                    </span>
                                    <TextField value={raw} suffix={item.unit} inputMode="decimal" placeholder="—" onChange={(event) => setCounts((current) => ({ ...current, [item.id]: event.target.value.replace(/[^\d.]/g, "") }))} />
                                    <span className={`rds-t-small tnum ${has && diff < 0 ? "rs-danger" : ""}`} style={{ textAlign: "right" }}>
                                        {has ? `${diff > 0 ? "+" : diff < 0 ? "−" : ""}${round3(Math.abs(diff))} ${item.unit}` : "—"}
                                    </span>
                                    <span className={`rds-t-small tnum ${has && diff < 0 ? "rs-danger" : ""}`} style={{ textAlign: "right" }}>
                                        {has && diff ? `${diff > 0 ? "+" : "−"}${money(Math.abs(diff * item.cost))}` : "—"}
                                    </span>
                                </div>
                            );
                        })}
                        {board.ingredients.length === 0 && (
                            <div style={{ padding: 16 }}>
                                <span className="rds-t-small rds-c-muted">No ingredients to count yet.</span>
                            </div>
                        )}
                    </div>
                )}
            </div>

            {dialog?.kind === "restock" && <RestockDialog item={dialog.item} board={board} onClose={() => setDialog(null)} onDone={done} />}
            {dialog?.kind === "adjust" && <AdjustDialog item={dialog.item} onClose={() => setDialog(null)} onDone={done} />}
            {dialog?.kind === "history" && <HistoryDialog item={dialog.item} onClose={() => setDialog(null)} />}
            <IngredientDialog mode={dialog?.kind === "add" ? "add" : dialog?.kind === "edit" ? "edit" : null} item={dialog?.kind === "edit" ? dialog.item : null} board={board} onClose={() => setDialog(null)} onDone={(title) => (done(title), dialog?.kind === "add" && setTab("Stock"))} />
            {dialog?.kind === "delete" && <DeleteDialog item={dialog.item} board={board} onClose={() => setDialog(null)} onDone={done} />}
            <WasteDialog isOpen={dialog?.kind === "waste"} board={board} onClose={() => setDialog(null)} onDone={done} />
            <RecipeDialog
                isOpen={dialog?.kind === "recipe"}
                board={board}
                template={dialog?.kind === "recipe" ? dialog.template : null}
                onClose={() => setDialog(null)}
                onDone={(title, description, menuItemId) => {
                    done(title, description);
                    setPicked(menuItemId);
                    setTab("Recipes");
                }}
            />
            <ImportDialog isOpen={dialog?.kind === "import"} onClose={() => setDialog(null)} onDone={(title, description) => say(title, description)} />

            {toast && (
                <div style={{ position: "fixed", right: 24, bottom: 24, zIndex: 30, width: "min(380px, calc(100% - 32px))" }}>
                    <Toast title={toast.title} description={toast.description ?? null} icon={toast.tone === "danger" ? "alert-circle" : "check-circle"} tone={toast.tone ?? "success"} actionLabel={null} onClose={() => setToast(null)} />
                </div>
            )}
        </div>
    );
};

const STOCK_COLS = "24px minmax(180px, 2fr) 120px 80px 100px 104px 76px";
const RECIPE_COLS = "minmax(130px, 1.6fr) 70px 90px 100px 96px 76px";

interface DetailProps {
    recipe: Recipe;
    byId: Map<string, Ingredient>;
    rowActions: (item: Ingredient) => React.ReactNode;
    nameCell: (item: Ingredient, note?: string) => React.ReactNode;
    statusBadge: (item: Ingredient) => React.ReactNode;
    stockCell: (item: Ingredient) => React.ReactNode;
    sortBy: (key: SortKey) => void;
    sortIcon: (key: SortKey) => "chevron-up" | "chevron-down" | "chevrons-up-down";
    sort: { key: SortKey; dir: 1 | -1 };
    compare: (a: string | number, b: string | number) => number;
    sortValue: (item: Ingredient, extra?: { per?: number; dishCost?: number }) => string | number;
}

/** The selected dish: price, cost, can make now, cost split, ingredient table, margin and warnings. */
const RecipeDetail = ({ recipe, byId, rowActions, nameCell, statusBadge, stockCell, sortBy, sortIcon, compare, sortValue }: DetailProps) => {
    const lines = recipe.lines.map((line) => ({ ...line, item: byId.get(line.inventoryItemId) })).filter((line): line is typeof line & { item: Ingredient } => Boolean(line.item));
    const total = recipe.cost || 1;
    const parts = [...lines].sort((a, b) => b.cost - a.cost);
    const margin = recipe.margin ?? 0;
    const tone = marginTone(margin);
    const rows = [...lines].sort((a, b) => compare(sortValue(a.item, { per: a.quantity, dishCost: a.cost }), sortValue(b.item, { per: b.quantity, dishCost: b.cost })));
    const short = lines.filter((line) => line.quantity > 0 && Math.floor(line.item.stock / line.quantity) < 10).map((line) => line.item.name);
    const risen = lines
        .map((line) => line.item)
        .filter((item) => item.prices.length > 1 && item.prices.at(-1)! > item.prices[0]! * 1.03)
        .sort((a, b) => b.prices.at(-1)! / b.prices[0]! - a.prices.at(-1)! / a.prices[0]!)[0];
    const top = parts[0];

    return (
        <div className="rds-card" style={{ boxSizing: "border-box", gap: 20, minWidth: 0 }}>
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="rds-stack-0">
                    <span className="rds-t-title">{recipe.name}</span>
                    <span className="rds-t-small rds-c-muted">
                        {recipe.category} · {recipe.lines.length} ingredients{recipe.soldOut ? " · sold out on POS & QR" : ""}
                    </span>
                </div>
                <div className="flex gap-6">
                    {[
                        ["Price", recipe.price ? money(recipe.price) : "Not priced here"],
                        ["Cost to make", money(recipe.cost)],
                        ["Can make now", `${recipe.canMake} dishes`],
                    ].map(([label, value]) => (
                        <div key={label} className="rds-stack-0">
                            <span className="rds-t-caption rds-c-muted">{label}</span>
                            <span className="rds-t-heading tnum">{value}</span>
                        </div>
                    ))}
                </div>
            </div>

            <div className="rds-stack-2" style={{ gap: 8 }}>
                <span className="rds-t-small" style={{ fontWeight: 600 }}>
                    Where the cost goes
                </span>
                <div className="rs-split">
                    {parts.map((part, index) => (
                        <span key={part.inventoryItemId} className={`rs-c${Math.min(index, 5)}`} title={part.item.name} style={{ width: `${Math.max(1, (part.cost / total) * 100).toFixed(1)}%` }} />
                    ))}
                </div>
                <div className="flex flex-wrap" style={{ gap: 14 }}>
                    {parts.map((part, index) => (
                        <span key={part.inventoryItemId} className="rds-t-caption rds-c-muted inline-flex items-center gap-1.5">
                            <span className={`rs-swatch rs-c${Math.min(index, 5)}`} />
                            {part.item.name} {Math.round((part.cost / total) * 100)}%
                        </span>
                    ))}
                </div>
            </div>

            <div className="st-wrap">
                <div className="st-row st-head" style={{ gridTemplateColumns: RECIPE_COLS }}>
                    {(
                        [
                            ["name", "Ingredient"],
                            ["per", "Per dish"],
                            ["dishCost", "Cost in dish"],
                            ["stock", "Stock · lasts"],
                        ] as [SortKey, string][]
                    ).map(([key, label]) => (
                        <div key={key} className="flex items-center">
                            <Button variant="ghost" size="sm" trailingIcon={sortIcon(key)} onClick={() => sortBy(key)}>
                                {label}
                            </Button>
                        </div>
                    ))}
                    <span className="rds-t-small" style={{ color: "var(--ink-muted)", fontWeight: 600 }}>
                        Status
                    </span>
                    <span />
                </div>
                {rows.map((line) => {
                    const item = line.item;
                    const note = item.yieldPercent < 100 ? `${item.yieldPercent}% usable after trimming · cost adjusted` : item.isInHouse ? "Made in-house · sub-recipe" : undefined;
                    return (
                        <div key={line.inventoryItemId} className="st-row" style={{ gridTemplateColumns: RECIPE_COLS }}>
                            {nameCell(item, note)}
                            <span className="rds-t-small tnum">{smallQuantity(line.quantity, item.unit)}</span>
                            <div className="rds-stack-0">
                                <span className="rds-t-small tnum" style={{ fontWeight: 600 }}>
                                    {money(line.cost)}
                                </span>
                                <span className="rds-t-caption rds-c-muted tnum">
                                    {money(item.cost)} / {item.unit}
                                </span>
                            </div>
                            {stockCell(item)}
                            {statusBadge(item)}
                            {rowActions(item)}
                        </div>
                    );
                })}
            </div>

            <div className="rds-stack-2">
                <ProgressBar value={Math.max(0, margin)} label="Margin" valueLabel={recipe.margin === null ? "—" : `${margin}%`} tone={tone} />
                <span className="rds-t-caption rds-c-muted">
                    {recipe.price ? `Selling price ${money(recipe.price)} · cost to make ${money(recipe.cost)} · you keep ${money(recipe.price - recipe.cost)}` : "Set this dish’s price for the outlet in Menu to see the margin."}
                </span>
            </div>
            {recipe.margin !== null && margin < 45 && top && (
                <Alert tone="warning" title="Margin is below 45%">
                    {`Raise the price to ${money(Math.ceil(recipe.cost / 0.45 / 10) * 10)} or use less ${top.item.name.toLowerCase()} to reach 55%.`}
                </Alert>
            )}
            {risen && (
                <div className="flex items-center gap-3" style={{ padding: "12px 14px", borderRadius: "var(--radius-md)", background: "var(--surface-muted)" }}>
                    <Badge tone="warning" size="sm">
                        Cost went up
                    </Badge>
                    <span className="rds-t-small rds-grow">
                        {`${risen.name} went from ${money(risen.prices[0]!)} to ${money(risen.prices.at(-1)!)} / ${risen.unit} over the last ${risen.prices.length} deliveries. Margin was ${recipe.marginWeekAgo ?? margin}%, now ${margin}%.`}
                    </span>
                    <Link to="/menu" className="rds-btn rds-btn-secondary rds-btn-sm" style={{ textDecoration: "none" }}>
                        Reprice
                    </Link>
                </div>
            )}
            {short.length > 0 && (
                <Alert tone="danger" title="Not enough stock">
                    {`${short.join(", ")} ${short.length > 1 ? "are" : "is"} low. Restock to keep ${recipe.name} on the menu.`}
                </Alert>
            )}
        </div>
    );
};
