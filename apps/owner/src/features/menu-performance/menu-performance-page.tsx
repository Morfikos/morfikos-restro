import { useEffect, useMemo, useState } from "react";
import { Badge, Button, ChipSelect, EmptyState, Icon, Menu, PageHeader, Pagination, Select, TextField, Toast } from "@morfikos/design-system";
import { Link, useNavigate } from "react-router";
import { RdsModal } from "@/components/rds-modal";
import { useAuthStore } from "@/stores/auth-store";
import { type ChannelKey, type DishPerf, type MenuPerformance, N, type Quadrant, Rn, errorMessage, fetchFile, saveBlob, useMenuActions, useMenuPerformance } from "./api";
import "./menu-performance.css";

const RANGE_OPTS = [
    { value: "7", label: "Last 7 days" },
    { value: "30", label: "Last 30 days" },
    { value: "90", label: "Last 90 days" },
];
const CHANNEL_OPTS = [
    { value: "all", label: "All channels" },
    { value: "dine_in", label: "Dine-in" },
    { value: "delivery", label: "Delivery apps" },
];
const VERDICTS = ["All", "Keep", "Promote", "Reprice", "Rethink"];
const SORTS = ["Most profit", "Most sold", "Best margin", "Trending up"] as const;
type Sort = (typeof SORTS)[number];
const SORT: Record<Sort, (a: DishPerf, b: DishPerf) => number> = {
    "Most profit": (a, b) => b.profit - a.profit,
    "Most sold": (a, b) => b.sold - a.sold,
    "Best margin": (a, b) => b.margin - a.margin,
    "Trending up": (a, b) => (b.trend ?? 1000) - (a.trend ?? 1000),
};
const TONE: Record<Quadrant, "success" | "warning" | "primary" | "danger"> = { Star: "success", Plowhorse: "warning", Puzzle: "primary", Dog: "danger" };
const QUADS: { q: Quadrant; e: string; t: string; d: string }[] = [
    { q: "Puzzle", e: "🧩", t: "Earns well, rarely ordered", d: "Few orders but good profit per plate" },
    { q: "Star", e: "⭐", t: "Stars", d: "Popular and earns well" },
    { q: "Dog", e: "🐢", t: "Low on both", d: "Few orders and low profit per plate" },
    { q: "Plowhorse", e: "🐴", t: "Popular, earns less", d: "Sells a lot but low profit per plate" },
];
const PER_PAGE = 8;

/**
 * Menu performance (design board 14): which dishes earn their place —
 * sales, cost per plate, profit and a verdict for every dish.
 */
export const MenuPerformancePage = () => {
    const branchId = useAuthStore((state) => state.branchId);
    const [days, setDays] = useState(30);
    const [channel, setChannel] = useState<ChannelKey>("all");
    const { data, isPending, error, refetch, isFetching } = useMenuPerformance(days, channel);

    if (!branchId) return <EmptyState state="locked" title="No branch selected" description="Pick an outlet first." variant="card" />;
    if (isPending && !data) return <EmptyState state="loading" title="Loading menu performance" variant="plain" />;
    if (error && !data) {
        return (
            <div className="p-8">
                <EmptyState state="error" title="Couldn’t load menu performance" description={errorMessage(error)} actionLabel="Try again" actionIcon="refresh" onAction={() => void refetch()} variant="card" />
            </div>
        );
    }
    return <Board data={data!} days={days} setDays={setDays} channel={channel} setChannel={setChannel} busy={isFetching} />;
};

interface BoardProps {
    data: MenuPerformance;
    days: number;
    setDays: (days: number) => void;
    channel: ChannelKey;
    setChannel: (channel: ChannelKey) => void;
    busy: boolean;
}

const Board = ({ data, days, setDays, channel, setChannel, busy }: BoardProps) => {
    const actions = useMenuActions();
    const navigate = useNavigate();
    const [query, setQuery] = useState("");
    const [verdict, setVerdict] = useState("All");
    const [category, setCategory] = useState("All categories");
    const [sort, setSort] = useState<Sort>("Most profit");
    const [page, setPage] = useState(1);
    const [menuFor, setMenuFor] = useState<string | null>(null);
    const [drawer, setDrawer] = useState<string | null>(null);
    const [reprice, setReprice] = useState<string | null>(null);
    const [toast, setToast] = useState<{ title: string; description?: string; tone?: "danger"; action?: { label: string; run: () => void } } | null>(null);

    useEffect(() => {
        if (!toast) return;
        const timer = window.setTimeout(() => setToast(null), 6000);
        return () => window.clearTimeout(timer);
    }, [toast]);
    useEffect(() => {
        if (!menuFor) return;
        const close = () => setMenuFor(null);
        window.addEventListener("click", close);
        return () => window.removeEventListener("click", close);
    }, [menuFor]);
    useEffect(() => setPage(1), [query, verdict, category, sort, days, channel]);

    const say = (title: string, description?: string, action?: { label: string; run: () => void }) => setToast({ title, description, action });
    const fail = (caught: unknown) => setToast({ title: "That didn’t work", description: errorMessage(caught), tone: "danger" });

    const base = data.dishes;
    const rangeL = `last ${days} days`;
    const chLabel = CHANNEL_OPTS.find((option) => option.value === channel)!.label;
    const avgUnit = data.averages.unit;
    const whyOf = (dish: DishPerf) => {
        if (dish.quadrant === "Star") return `Sells well and earns ${Rn(dish.unit)} a plate`;
        if (dish.quadrant === "Plowhorse") return `Sells a lot but earns ${Rn(dish.unit)} a plate (avg ${Rn(avgUnit)})${dish.flag?.kind === "cost" ? ` · ${dish.flag.text.toLowerCase()}` : ""}`;
        if (dish.quadrant === "Puzzle") return `Earns ${Rn(dish.unit)} a plate but few orders`;
        return `Few orders and ${Rn(dish.unit)} a plate`;
    };

    // Stats
    const best = [...base].sort((a, b) => b.sold - a.sold)[0];
    const top = [...base].sort((a, b) => b.profit - a.profit)[0];
    const look = base.filter((dish) => dish.quadrant === "Dog" || dish.flag);
    const costed = base.filter((dish) => dish.hasCost);
    const costedSold = costed.reduce((sum, dish) => sum + dish.sold, 0);
    const avgMargin = costedSold ? costed.reduce((sum, dish) => sum + dish.margin * dish.sold, 0) / costedSold : 0;
    const missingCost = base.length - costed.length;
    const stats = [
        { l: "Best seller", v: best && best.sold ? best.dish : "—", cap: best && best.sold ? `${N(best.sold)} sold · ${rangeL}` : `No sales · ${rangeL}` },
        { l: "Earns the most", v: top && top.profit > 0 ? top.dish : "—", cap: top && top.profit > 0 && data.totals.profit > 0 ? `${Rn(top.profit)} profit · ${Math.round((top.profit / data.totals.profit) * 100)}% of all` : "Add recipes to see profit" },
        {
            l: "Menu profit",
            v: Rn(data.totals.profit),
            cap: !costed.length
                ? "No recipe costs yet · add them for real profit"
                : `Avg margin ${Math.round(avgMargin * 100)}%${channel === "delivery" ? " after app commission" : ""}${missingCost ? ` · ${missingCost} without a recipe` : ""}`,
        },
        { l: "Needs a look", v: `${look.length} ${look.length === 1 ? "dish" : "dishes"}`, cap: look.length ? look.map((dish) => dish.dish).slice(0, 2).join(", ") + (look.length > 2 ? ` +${look.length - 2}` : "") : "All good" },
    ];

    // Watch list
    const appRate = Math.round((data.commission.swiggy + data.commission.zomato) / 2);
    const watch = [
        ...base
            .filter((dish) => dish.flag)
            // Sold out and cost rises first, then the quietest dishes; at most 5.
            .sort((a, b) => ["sold_out", "cost", "quiet"].indexOf(a.flag!.kind) - ["sold_out", "cost", "quiet"].indexOf(b.flag!.kind) || b.sold - a.sold)
            .slice(0, 5)
            .map((dish) => ({
                key: dish.id,
                e: dish.flag!.kind === "sold_out" ? "⛔" : dish.flag!.kind === "quiet" ? "🐢" : "💸",
                t: dish.dish,
                d: `${dish.flag!.text}${dish.flag!.kind === "sold_out" ? " · stock up or cap orders" : dish.flag!.kind === "quiet" ? " · promote or pause" : ` · reprice to ${Rn(dish.suggested)}`}`,
                cta: dish.flag!.kind === "cost" ? "Reprice" : "Open",
                go: () => (dish.flag!.kind === "cost" ? setReprice(dish.id) : setDrawer(dish.id)),
            })),
        ...(channel !== "delivery" && appRate > 0
            ? [{ key: "delivery", e: "🛵", t: "Delivery margins are lower", d: `Apps take ~${appRate}% · switch to “Delivery apps” to see real profit`, cta: "Show", go: () => setChannel("delivery") }]
            : []),
    ];

    // Table
    const q = query.trim().toLowerCase();
    const view = useMemo(
        () => base.filter((dish) => (verdict === "All" || dish.verdict === verdict) && (category === "All categories" || dish.category === category) && (!q || dish.dish.toLowerCase().includes(q))).sort(SORT[sort]),
        [base, verdict, category, q, sort],
    );
    const pages = Math.max(1, Math.ceil(view.length / PER_PAGE));
    const current = Math.min(page, pages);
    const rows = view.slice((current - 1) * PER_PAGE, current * PER_PAGE);

    // Actions
    const promote = (dish: DishPerf) => {
        setMenuFor(null);
        navigate(`/offers?dish=${dish.id}&discount=15`);
    };
    const toggleSpecial = async (dish: DishPerf) => {
        setMenuFor(null);
        try {
            await actions.special.mutateAsync({ id: dish.id, special: !dish.special });
            say(dish.special ? "Removed from specials" : `${dish.dish} is today’s special`, dish.special ? undefined : "Top of the QR menu and POS");
        } catch (caught) {
            fail(caught);
        }
    };
    const remove = async (dish: DishPerf) => {
        setMenuFor(null);
        setDrawer(null);
        try {
            await actions.onMenu.mutateAsync({ id: dish.id, available: false });
            say(`${dish.dish} removed from the menu`, "Hidden on POS, QR and delivery apps", {
                label: "Undo",
                run: () =>
                    void actions.onMenu
                        .mutateAsync({ id: dish.id, available: true })
                        .then(() => say(`${dish.dish} is back on the menu`))
                        .catch(fail),
            });
        } catch (caught) {
            fail(caught);
        }
    };
    const shareChef = () => {
        const list = (items: DishPerf[]) => items.map((dish) => `• ${dish.dish}`).join("\n") || "• —";
        const stars = base.filter((dish) => dish.quadrant === "Star").sort((a, b) => b.profit - a.profit).slice(0, 5);
        const fix = base.filter((dish) => dish.verdict === "Reprice" || dish.verdict === "Rethink").sort((a, b) => a.profit - b.profit).slice(0, 5);
        const soldOut = base.filter((dish) => dish.flag?.kind === "sold_out");
        const text = `Menu check · ${rangeL}\n\n⭐ Stars (keep them perfect):\n${list(stars)}\n\n🛠 Dishes to fix:\n${list(fix)}\n\n⛔ Sold out this week:\n${list(soldOut)}`;
        window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener");
        say("Ready to send to the chef on WhatsApp", "Stars, dishes to fix, and sold-out items");
    };
    const exportAll = async () => {
        try {
            saveBlob(await fetchFile(actions.exportPath(days, channel)), `menu-performance-last-${days}-days.xlsx`);
            say("Menu report downloaded", `${RANGE_OPTS.find((option) => option.value === String(days))!.label} · Excel`);
        } catch (caught) {
            fail(caught);
        }
    };

    const dishMenu = (dish: DishPerf) => [
        { label: "Open details", icon: "pie-chart" as const, onClick: () => (setMenuFor(null), setDrawer(dish.id)) },
        { label: "Reprice", icon: "edit" as const, onClick: () => (setMenuFor(null), setReprice(dish.id)) },
        { label: "Promote with an offer", icon: "percent" as const, onClick: () => promote(dish) },
        { label: dish.special ? "Remove from specials" : "Mark as special", icon: "check-circle" as const, onClick: () => void toggleSpecial(dish) },
        { label: "Remove from menu", icon: "trash" as const, danger: true, onClick: () => void remove(dish) },
    ];

    const drawerDish = base.find((dish) => dish.id === drawer) ?? null;
    const repriceDish = base.find((dish) => dish.id === reprice) ?? null;

    return (
        <main style={{ boxSizing: "border-box", padding: 32, display: "flex", flexDirection: "column", gap: 32, opacity: busy ? 0.75 : 1, transition: "opacity 120ms linear" }}>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-end", gap: 16 }}>
                <div style={{ flex: "1 1 420px", minWidth: 0 }}>
                    <PageHeader eyebrow="Overview" title="Menu performance" subtitle={`Which dishes earn their place · ${rangeL}${channel !== "all" ? ` · ${chLabel}` : ""}`} />
                </div>
                <div className="rds-pagehead-actions" style={{ alignItems: "center" }}>
                    <div style={{ width: 160 }}>
                        <Select options={RANGE_OPTS} value={String(days)} onChange={(value) => setDays(Number(value))} icon="calendar" />
                    </div>
                    <Button variant="secondary" size="md" onClick={shareChef} icon="inbox">
                        Share with chef
                    </Button>
                    <Button variant="secondary" size="md" onClick={() => void exportAll()} icon="download">
                        Export
                    </Button>
                    <Link to="/recipes-stock" className="rds-btn rds-btn-ghost rds-btn-md" style={{ textDecoration: "none", boxSizing: "border-box" }}>
                        <Icon name="edit" size={18} />
                        Recipe costs
                    </Link>
                </div>
            </div>

            <div className="mp-stats">
                {stats.map((stat) => (
                    <div key={stat.l} className="mp-stat">
                        <span className="rds-t-small rds-c-muted">{stat.l}</span>
                        <span className="rds-t-title">{stat.v}</span>
                        <span className="rds-t-caption rds-c-muted">{stat.cap}</span>
                    </div>
                ))}
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.5fr) minmax(0, 1fr)", gap: 16, alignItems: "stretch" }}>
                <div className="mp-panel">
                    <div className="rds-kv rds-kv-center">
                        <div className="rds-stack-0">
                            <span className="rds-t-title">Your menu at a glance</span>
                            <span className="rds-t-caption rds-c-muted">Every dish sorted by how often it sells and how much it earns per plate</span>
                        </div>
                        <span className="rds-t-caption rds-c-muted">{channel === "all" ? "All channels" : `${chLabel} only`}</span>
                    </div>
                    <div className="mp-quads">
                        <span className="mp-axis-y rds-t-caption rds-c-muted">Low profit per plate ← → High profit per plate</span>
                        {QUADS.map((quad) => {
                            const items = base.filter((dish) => dish.quadrant === quad.q).sort((a, b) => b.profit - a.profit);
                            return (
                                <div key={quad.q} className={`mp-quad ${quad.q}`}>
                                    <div className="rds-kv rds-kv-center">
                                        <span className="rds-t-small" style={{ fontWeight: 700 }}>
                                            {quad.e} {quad.t}
                                        </span>
                                        <Badge tone={TONE[quad.q]} size="sm">
                                            {{ Star: "Keep", Plowhorse: "Reprice", Puzzle: "Promote", Dog: "Rethink" }[quad.q]}
                                        </Badge>
                                    </div>
                                    <span className="rds-t-caption rds-c-muted">{quad.d}</span>
                                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                                        {items.map((dish) => (
                                            <Button key={dish.id} variant="secondary" size="sm" onClick={() => setDrawer(dish.id)}>
                                                {`${dish.dish} · ${N(dish.sold)}`}
                                            </Button>
                                        ))}
                                        {items.length === 0 && <span className="rds-t-caption rds-c-muted">No dishes here</span>}
                                    </div>
                                </div>
                            );
                        })}
                        <span />
                        <span className="mp-axis-x rds-t-caption rds-c-muted">Fewer orders ← → More orders</span>
                    </div>
                </div>
                <div className="mp-panel">
                    <span className="rds-t-title">Watch list</span>
                    {watch.map((item) => (
                        <div key={item.key} className="mp-watch">
                            <span style={{ fontSize: 16 }}>{item.e}</span>
                            <div className="rds-stack-0 rds-grow">
                                <span className="rds-t-small" style={{ fontWeight: 600 }}>
                                    {item.t}
                                </span>
                                <span className="rds-t-caption rds-c-muted">{item.d}</span>
                            </div>
                            <Button variant="ghost" size="sm" onClick={item.go}>
                                {item.cta}
                            </Button>
                        </div>
                    ))}
                    {watch.length === 0 && <span className="rds-t-caption rds-c-muted">Nothing to watch right now.</span>}
                </div>
            </div>

            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                <div style={{ flex: "0 1 240px" }}>
                    <TextField placeholder="Search dishes" icon="search" value={query} onChange={(event) => setQuery(event.target.value)} />
                </div>
                <ChipSelect items={VERDICTS} value={verdict} onChange={setVerdict} size="sm" />
                <span className="rds-grow" />
                <div style={{ width: 150 }}>
                    <Select options={["All categories", ...data.categories]} value={category} onChange={setCategory} />
                </div>
                <div style={{ width: 150 }}>
                    <Select options={CHANNEL_OPTS} value={channel} onChange={(value) => setChannel(value as ChannelKey)} />
                </div>
                <div style={{ width: 160 }}>
                    <Select options={[...SORTS]} value={sort} onChange={(value) => setSort(value as Sort)} />
                </div>
            </div>

            <div className="rds-card" style={{ boxSizing: "border-box", padding: 0, gap: 0, overflow: "visible" }}>
                <div style={{ overflowX: "auto" }}>
                    <div className="mp-row mp-head">
                        <span />
                        <span className="rds-t-small mp-th">Dish</span>
                        {["Sold", "Share", "Price", "Cost", "Margin", "Profit"].map((label) => (
                            <span key={label} className="rds-t-small mp-th" style={{ textAlign: "right" }}>
                                {label}
                            </span>
                        ))}
                        <span className="rds-t-small mp-th">Verdict</span>
                        <span />
                    </div>
                    {rows.map((dish) => (
                        <div key={dish.id} className={`mp-row ${menuFor === dish.id ? "on" : ""}`}>
                            <span className="mp-thumb" style={dish.image ? { backgroundImage: `url("${dish.image}")` } : undefined} />
                            <div className="rds-stack-0 mp-name" style={{ minWidth: 0, alignItems: "flex-start" }}>
                                <Button variant="ghost" size="sm" onClick={() => setDrawer(dish.id)}>
                                    {dish.dish}
                                </Button>
                                <span className="rds-t-caption rds-c-muted">
                                    {dish.category}
                                    {dish.special ? " · ⭐ special" : ""}
                                    {dish.flag && (
                                        <>
                                            {" · "}
                                            <span className="mp-flag">{dish.flag.text}</span>
                                        </>
                                    )}
                                </span>
                            </div>
                            <div className="rds-stack-0" style={{ alignItems: "flex-end" }}>
                                <span className="rds-t-small tnum">{N(dish.sold)}</span>
                                <span className={`rds-t-caption ${dish.trend === null || dish.trend >= 0 ? "mp-up" : "mp-down"}`}>{dish.trend === null ? "New" : `${dish.trend >= 0 ? "▲" : "▼"} ${Math.abs(dish.trend)}%`}</span>
                            </div>
                            <span className="rds-t-small tnum rds-c-muted" style={{ textAlign: "right" }}>
                                {data.totals.sold ? `${((dish.sold / data.totals.sold) * 100).toFixed(1)}%` : "0%"}
                            </span>
                            <span className="rds-t-small tnum" style={{ textAlign: "right" }}>
                                {Rn(dish.price)}
                            </span>
                            <span className="rds-t-small tnum rds-c-muted" style={{ textAlign: "right" }} title={dish.hasCost ? undefined : "No recipe yet — add it in Recipes & stock"}>
                                {dish.hasCost ? Rn(dish.cost) : "—"}
                            </span>
                            <span className="rds-t-small tnum" style={{ textAlign: "right" }} title={dish.hasCost ? undefined : "No recipe cost yet"}>
                                {dish.hasCost ? `${Math.round(dish.margin * 100)}%` : "—"}
                            </span>
                            <span className="rds-t-small tnum" style={{ textAlign: "right", fontWeight: 600 }}>
                                {Rn(dish.profit)}
                            </span>
                            <div className="rds-stack-0" style={{ gap: 2 }}>
                                <Badge tone={TONE[dish.quadrant]} size="sm">
                                    {dish.verdict}
                                </Badge>
                                <span className="rds-t-caption rds-c-muted">{whyOf(dish)}</span>
                            </div>
                            <div style={{ display: "flex", justifyContent: "flex-end" }}>
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    icon="more-horizontal"
                                    label="More"
                                    onClick={(event) => {
                                        event.stopPropagation();
                                        setMenuFor(menuFor === dish.id ? null : dish.id);
                                    }}
                                />
                            </div>
                            {menuFor === dish.id && (
                                <div className="mp-menu" onClick={(event) => event.stopPropagation()}>
                                    <Menu items={dishMenu(dish)} label="Dish actions" />
                                </div>
                            )}
                        </div>
                    ))}
                    {view.length === 0 && (
                        <div style={{ padding: 24 }}>
                            <EmptyState
                                state="no-results"
                                title={base.length ? "No dishes match" : "No dishes on this menu"}
                                description={base.length ? "Try another verdict, category or search." : "Add dishes in Menu to see how they perform."}
                                variant="plain"
                                actionLabel={base.length ? "Clear filters" : undefined}
                                onAction={() => {
                                    setQuery("");
                                    setVerdict("All");
                                    setCategory("All categories");
                                }}
                            />
                        </div>
                    )}
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 16px", borderTop: "1px solid var(--border)" }}>
                    <span className="rds-t-small rds-c-muted rds-grow">{view.length ? `Showing ${(current - 1) * PER_PAGE + 1}–${Math.min(view.length, current * PER_PAGE)} of ${view.length} dishes` : "Showing 0 dishes"}</span>
                    <Pagination page={current} pages={pages} total={view.length} onChange={setPage} />
                </div>
            </div>

            {drawerDish && <DishDrawer dish={drawerDish} why={whyOf(drawerDish)} onClose={() => setDrawer(null)} onReprice={() => setReprice(drawerDish.id)} onPromote={() => promote(drawerDish)} />}
            {repriceDish && (
                <RepriceDialog
                    dish={repriceDish}
                    rangeL={rangeL}
                    onClose={() => setReprice(null)}
                    onSaved={(price) => {
                        setReprice(null);
                        say(`${repriceDish.dish} now ${Rn(price)}`, "Updated on POS, QR and delivery apps");
                    }}
                    onFail={fail}
                />
            )}

            {toast && (
                <div style={{ position: "fixed", right: 24, bottom: 24, zIndex: 60, width: "min(380px, calc(100% - 32px))" }}>
                    <Toast
                        title={toast.title}
                        description={toast.description ?? null}
                        icon={toast.tone === "danger" ? "alert-circle" : "check-circle"}
                        tone={toast.tone ?? "success"}
                        actionLabel={toast.action?.label ?? null}
                        onAction={() => {
                            toast.action?.run();
                            setToast(null);
                        }}
                        onClose={() => setToast(null)}
                    />
                </div>
            )}
        </main>
    );
};

// ─── Dish drawer ───────────────────────────────────────────────────────

const DishDrawer = ({ dish, why, onClose, onReprice, onPromote }: { dish: DishPerf; why: string; onClose: () => void; onReprice: () => void; onPromote: () => void }) => {
    useEffect(() => {
        const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [onClose]);
    const weekMax = Math.max(1, ...dish.weeks);
    const chanTotal = dish.channels.reduce((sum, value) => sum + value, 0);
    const chanMax = Math.max(1, ...dish.channels);
    const kpis = [
        { l: "Sold", v: N(dish.sold) },
        { l: "Price", v: Rn(dish.price) },
        { l: "Cost", v: dish.hasCost ? Rn(dish.cost) : "—" },
        { l: "Per plate", v: Rn(dish.unit) },
        { l: "Margin", v: dish.hasCost ? `${Math.round(dish.margin * 100)}%` : "—" },
        { l: "Profit", v: Rn(dish.profit) },
    ];
    return (
        <>
            <div className="mp-scrim" onClick={onClose} />
            <aside className="mp-drawer" aria-label="Dish">
                <div className="mp-hero" style={dish.image ? { backgroundImage: `url("${dish.image}")` } : undefined}>
                    <div style={{ position: "absolute", top: 12, right: 12 }}>
                        <Button variant="secondary" size="sm" icon="x" label="Close" onClick={onClose} />
                    </div>
                </div>
                <div style={{ flex: "1 1 auto", minHeight: 0, overflowY: "auto", padding: "20px 24px", display: "flex", flexDirection: "column", gap: 18 }}>
                    <div className="rds-stack-0" style={{ gap: 4 }}>
                        <span className="rds-t-title">{dish.dish}</span>
                        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                            <Badge tone={TONE[dish.quadrant]} size="sm">
                                {dish.verdict}
                            </Badge>
                            <span className="rds-t-caption rds-c-muted">{why}</span>
                        </div>
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8 }}>
                        {kpis.map((kpi) => (
                            <div key={kpi.l} className="mp-stat" style={{ padding: "10px 12px" }}>
                                <span className="rds-t-caption rds-c-muted">{kpi.l}</span>
                                <span className="rds-t-heading tnum">{kpi.v}</span>
                            </div>
                        ))}
                    </div>
                    {!dish.hasCost && <span className="rds-t-caption mp-flag">No recipe yet, so cost is ₹ 0. Add it in Recipes & stock for real profit.</span>}
                    <div className="rds-stack-2" style={{ gap: 8 }}>
                        <span className="rds-t-heading">Sold per week</span>
                        <div className="mp-weeks">
                            {dish.weeks.map((value, i) => (
                                <div key={i} title={`Week ${i + 1} · ${N(value)}`} style={{ height: `${Math.max(2, Math.round((value / weekMax) * 100))}%`, opacity: i === dish.weeks.length - 1 ? 1 : 0.45 }} />
                            ))}
                        </div>
                    </div>
                    <div className="rds-stack-2" style={{ gap: 8 }}>
                        <span className="rds-t-heading">By channel</span>
                        {["Dine-in", "Pickup & QR", "Delivery apps"].map((label, i) => (
                            <div key={label} className="rds-stack-0" style={{ gap: 4 }}>
                                <div className="rds-kv">
                                    <span className="rds-t-small">{label}</span>
                                    <span className="rds-t-small tnum">{`${N(dish.channels[i]!)} · ${chanTotal ? Math.round((dish.channels[i]! / chanTotal) * 100) : 0}%`}</span>
                                </div>
                                <div className="mp-bar">
                                    <div style={{ width: `${(dish.channels[i]! / chanMax) * 100}%` }} />
                                </div>
                            </div>
                        ))}
                    </div>
                    <div className="rds-stack-2" style={{ gap: 6 }}>
                        <span className="rds-t-heading">Often ordered with</span>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                            {dish.together.length ? (
                                dish.together.map((name) => (
                                    <Badge key={name} variant="outline" size="sm">
                                        {name}
                                    </Badge>
                                ))
                            ) : (
                                <span className="rds-t-caption rds-c-muted">Not enough orders yet</span>
                            )}
                        </div>
                    </div>
                    <div className="rds-stack-2" style={{ gap: 6 }}>
                        <span className="rds-t-heading">What guests say</span>
                        <span className="rds-t-small">No ratings yet</span>
                        <span className="rds-t-caption rds-c-muted">Ratings and comments show here once guests leave feedback.</span>
                    </div>
                </div>
                <div style={{ padding: "16px 24px", borderTop: "1px solid var(--border)", display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                    <Button variant="secondary" size="md" onClick={onReprice} icon="edit" block>
                        Reprice
                    </Button>
                    <Button variant="primary" size="md" onClick={onPromote} icon="percent" block>
                        Promote
                    </Button>
                </div>
            </aside>
        </>
    );
};

// ─── Reprice ───────────────────────────────────────────────────────────

const RepriceDialog = ({ dish, rangeL, onClose, onSaved, onFail }: { dish: DishPerf; rangeL: string; onClose: () => void; onSaved: (price: number) => void; onFail: (caught: unknown) => void }) => {
    const actions = useMenuActions();
    const [value, setValue] = useState(String(dish.suggested));
    const price = parseInt(value, 10) || 0;
    const net = price * (1 - dish.commissionShare);
    const unit = net - dish.cost;
    const save = async () => {
        if (!price) return;
        try {
            await actions.reprice.mutateAsync({ id: dish.id, price });
            onSaved(price);
        } catch (caught) {
            onFail(caught);
        }
    };
    return (
        <RdsModal
            isOpen
            onClose={onClose}
            className="w-full max-w-[440px] [&_.rds-dialog]:max-w-none!"
            size="sm"
            title={`Reprice ${dish.dish}`}
            icon="edit"
            footer={
                <div className="flex w-full items-center justify-end gap-2">
                    <Button variant="secondary" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button loading={actions.reprice.isPending} disabled={!price || price === dish.price} onClick={() => void save()}>
                        Update price everywhere
                    </Button>
                </div>
            }
        >
            <div className="rds-stack-2" style={{ gap: 14 }}>
                <div className="rds-kv">
                    <span className="rds-t-small rds-c-muted">Now</span>
                    <span className="rds-t-small">{`${Rn(dish.price)} · ${Math.round(dish.margin * 100)}% margin`}</span>
                </div>
                <TextField label="New price" prefix="₹" inputMode="numeric" value={value} onChange={(event) => setValue(event.target.value.replace(/\D/g, ""))} hint={`Suggested ${Rn(dish.suggested)} · +8% or a 55% margin, whichever is higher`} />
                <div style={{ display: "flex", gap: 6 }}>
                    {[dish.suggested - 10, dish.suggested, dish.suggested + 20].map((option) => (
                        <Button key={option} variant="secondary" size="sm" onClick={() => setValue(String(option))}>
                            {Rn(option)}
                        </Button>
                    ))}
                </div>
                <div className="mp-after">
                    <span className="rds-t-small" style={{ fontWeight: 600 }}>
                        {price ? `Margin ${net > 0 ? Math.round((unit / net) * 100) : 0}% · ${Rn(unit)} a plate` : "Enter a price"}
                    </span>
                    {price > 0 && <span className="rds-t-caption rds-c-muted">{`At the same sales, profit goes from ${Rn(dish.profit)} to ${Rn(unit * dish.sold)} · ${rangeL}`}</span>}
                </div>
            </div>
        </RdsModal>
    );
};
