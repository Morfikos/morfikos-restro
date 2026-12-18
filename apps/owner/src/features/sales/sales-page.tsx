import { Fragment, useEffect, useMemo, useState } from "react";
import { Badge, Button, EmptyState, Menu, PageHeader, Pagination, Select, Tabs, TextField, Toast } from "@morfikos/design-system";
import { DateRangePicker } from "@/components/date-range-picker";
import { RdsModal } from "@/components/rds-modal";
import { useAuthStore } from "@/stores/auth-store";
import { type BreakdownKey, Lk, N, Rn, type RangeKey, type SalesBoard, type SalesParams, downloadReport, errorMessage, pct, saveBlob, shortDate, useSalesBoard, useSaveSalesSettings } from "./api";
import "./sales.css";

const RANGES: { value: RangeKey; label: string }[] = [
    { value: "today", label: "Today" },
    { value: "week", label: "This week" },
    { value: "30d", label: "Last 30 days" },
    { value: "custom", label: "Custom" },
];
const BREAKDOWNS: { value: BreakdownKey; label: string }[] = [
    { value: "day", label: "By day" },
    { value: "category", label: "By category" },
    { value: "staff", label: "By staff" },
];
const PER_PAGE = 8;
const HOURS = ["8a", "10a", "12p", "2p", "4p", "6p", "8p", "10p"];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * Sales (design board 13): money in by time of day, channel and payment,
 * compared with another period or outlet, with a breakdown and exports.
 */
export const SalesPage = () => {
    const branchId = useAuthStore((state) => state.branchId);
    const [params, setParams] = useState<SalesParams | null>(null);
    useEffect(() => {
        if (branchId && !params) setParams({ branch: branchId, range: "week", compare: "previous" });
    }, [branchId, params]);
    const { data: board, isPending, error, refetch, isFetching } = useSalesBoard(params);

    if (!branchId) return <EmptyState state="locked" title="No branch selected" description="Pick an outlet first." variant="card" />;
    if (!params || (isPending && !board)) return <EmptyState state="loading" title="Loading sales" variant="plain" />;
    if (error && !board) {
        return (
            <div className="p-8">
                <EmptyState state="error" title="Couldn’t load sales" description={errorMessage(error)} actionLabel="Try again" actionIcon="refresh" onAction={() => void refetch()} variant="card" />
            </div>
        );
    }
    return <Board board={board!} params={params} setParams={setParams} busy={isFetching} />;
};

const Board = ({ board, params, setParams, busy }: { board: SalesBoard; params: SalesParams; setParams: (params: SalesParams) => void; busy: boolean }) => {
    const [picker, setPicker] = useState(false);
    const [exportOpen, setExportOpen] = useState(false);
    const [breakdown, setBreakdown] = useState<BreakdownKey>("day");
    const [page, setPage] = useState(1);
    const [settingsFor, setSettingsFor] = useState<null | "rates" | "email">(null);
    const [toast, setToast] = useState<{ title: string; description?: string; tone?: "danger" } | null>(null);

    useEffect(() => {
        if (!toast) return;
        const timer = window.setTimeout(() => setToast(null), 4500);
        return () => window.clearTimeout(timer);
    }, [toast]);
    useEffect(() => {
        if (!exportOpen) return;
        const close = () => setExportOpen(false);
        window.addEventListener("click", close);
        return () => window.removeEventListener("click", close);
    }, [exportOpen]);
    useEffect(() => setPage(1), [breakdown, params]);

    const update = (patch: Partial<SalesParams>) => setParams({ ...params, ...patch });
    const say = (title: string, description?: string) => setToast({ title, description });
    const fail = (caught: unknown) => setToast({ title: "That didn’t work", description: errorMessage(caught), tone: "danger" });

    const c = board.current;
    const p = board.previous;
    const isPrevious = params.compare === "previous";
    const cmpShort = board.compare.label;
    const rangeLabel = params.range === "custom" && params.from && params.to ? `${shortDate(params.from)} – ${shortDate(params.to)}` : board.range.label;
    const channel = params.channel ?? "";
    const avg = c.orders ? c.net / c.orders : 0;
    const prevAvg = p.orders ? p.net / p.orders : 0;
    const tone = (a: number, b: number) => (!b && !a ? "neutral" : a >= b ? "success" : "danger");

    const stats = [
        { l: "Net sales", v: Lk(c.net), delta: pct(c.net, p.net), tone: tone(c.net, p.net), cap: `vs ${Lk(p.net)} ${cmpShort}` },
        { l: "Orders", v: N(c.orders), delta: pct(c.orders, p.orders), tone: tone(c.orders, p.orders), cap: `vs ${N(p.orders)} ${cmpShort}` },
        { l: "Average bill", v: Rn(avg), delta: pct(avg, prevAvg), tone: tone(avg, prevAvg), cap: `vs ${Rn(prevAvg)}` },
        { l: "Discounts given", v: Lk(c.discounts), delta: c.gross ? `${((c.discounts / c.gross) * 100).toFixed(1)}%` : "0%", tone: "neutral", cap: `of gross sales · refunds ${Lk(c.refunds)}` },
    ];
    const flow = [
        { l: "Gross", v: Lk(c.gross), op: "−" },
        { l: "Discounts", v: Lk(c.discounts), op: "−" },
        { l: "Refunds", v: Lk(c.refunds), op: "=" },
        { l: "Net sales", v: Lk(c.net), op: "·" },
        { l: "GST collected", v: Lk(c.tax), op: "·" },
        { l: "Tips", v: Lk(c.tips), op: "" },
    ];

    // By time of day
    const dp = board.dayparts;
    const dpMax = Math.max(1, ...dp.current, ...dp.previous);
    const peak = dp.current.indexOf(Math.max(...dp.current));
    const dpTotal = dp.current.reduce((sum, value) => sum + value, 0);
    const evening = dpTotal ? Math.round(((dp.current[5]! + dp.current[6]! + dp.current[7]!) / dpTotal) * 100) : 0;
    const prevLabel = isPrevious ? cap(cmpShort) : board.compare.label ? cap(board.compare.label) : "Compare";

    // Busy slots
    const heatMax = Math.max(1, ...board.heat.flat());
    const kLabel = (value: number) => (value >= 1000 ? `${Math.round(value / 1000)}k` : value > 0 ? String(Math.round(value)) : "");

    const chanMax = Math.max(1, ...board.channels.map((row) => row.sales));
    const payMax = Math.max(0.0001, ...board.payments.map((row) => row.share));

    // Breakdown
    const table = useMemo(() => {
        if (breakdown === "day") {
            return {
                cols: [board.breakdown.firstColumn, "Orders", "Dine-in", "Online", "Discounts", "Net sales"],
                rows: board.breakdown.day.map((row) => [row.label, N(row.orders), Lk(row.dineIn), Lk(row.online), Lk(row.discounts), Lk(row.net)]),
                total: ["Total", N(c.orders), Lk(board.breakdown.day.reduce((s, r) => s + r.dineIn, 0)), Lk(board.breakdown.day.reduce((s, r) => s + r.online, 0)), Lk(c.discounts), Lk(c.net)],
            };
        }
        if (breakdown === "category") {
            return {
                cols: ["Category", "Items sold", "Share", "Avg price", "Discounts", "Net sales"],
                rows: board.breakdown.category.map((row) => [row.label, N(row.items), `${Math.round(row.share * 100)}%`, Rn(row.avgPrice), Lk(row.discounts), Lk(row.net)]),
                total: ["Total", N(board.breakdown.category.reduce((s, r) => s + r.items, 0)), "100%", Rn(avg), Lk(c.discounts), Lk(c.net)],
            };
        }
        return {
            cols: ["Staff", "Orders", "Share", "Avg bill", "Discounts", "Net sales"],
            rows: board.breakdown.staff.map((row) => [row.label, N(row.orders), `${Math.round(row.share * 100)}%`, Rn(row.avgBill), Lk(row.discounts), Lk(row.net)]),
            total: ["Total", N(c.orders), "100%", Rn(avg), Lk(c.discounts), Lk(c.net)],
        };
    }, [board, breakdown, c, avg]);
    const pages = Math.max(1, Math.ceil(table.rows.length / PER_PAGE));
    const current = Math.min(page, pages);
    const shown = table.rows.slice((current - 1) * PER_PAGE, current * PER_PAGE);

    // Exports
    const download = async (kind: "export.xlsx" | "summary.pdf") => {
        const file = await downloadReport(kind, params);
        saveBlob(file.blob, file.name);
        return file.name;
    };
    const emailAccountant = async (email: string) => {
        try {
            const [excel, pdf] = await Promise.all([download("export.xlsx"), download("summary.pdf")]);
            const subject = `Sales · ${board.outletName} · ${rangeLabel}`;
            const body = `Hi,\n\nPlease find the sales report for ${board.outletName} (${board.range.from} to ${board.range.to}).\n\nNet sales ${Lk(c.net)} · ${N(c.orders)} orders · GST ${Lk(c.tax)}.\n\nAttached: ${excel} and ${pdf} (saved in your Downloads).\n`;
            window.location.href = `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
            say(`Email ready for ${email}`, "Excel + PDF downloaded · attach them in your mail app");
        } catch (caught) {
            fail(caught);
        }
    };
    const exportMenu = [
        { label: "Excel (all rows)", icon: "download" as const, onClick: () => void download("export.xlsx").then(() => say("Sales report downloaded", `${board.outletName} · ${rangeLabel} · Excel`), fail) },
        { label: "PDF summary", icon: "file-text" as const, onClick: () => void download("summary.pdf").then(() => say("PDF summary ready", "2 pages · charts + totals"), fail) },
        {
            label: "Email to accountant",
            icon: "inbox" as const,
            onClick: () => (board.settings.accountantEmail ? void emailAccountant(board.settings.accountantEmail) : setSettingsFor("email")),
        },
    ];

    const compareOptions = [
        { value: "previous", label: "Previous period" },
        { value: "last_year", label: "Same period last year" },
        ...board.compareOutlets.map((outlet) => ({ value: outlet.id, label: outlet.name })),
    ];

    return (
        <main style={{ boxSizing: "border-box", padding: 32, display: "flex", flexDirection: "column", gap: 32, opacity: busy ? 0.75 : 1, transition: "opacity 120ms linear" }}>
            <div style={{ position: "relative" }}>
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-end", gap: 16 }}>
                    <div style={{ flex: "1 1 420px", minWidth: 0 }}>
                        <PageHeader eyebrow="Overview" title="Sales" subtitle={`${board.outletName} · ${rangeLabel}${channel ? ` · ${channel} only` : ""} · money in, by time of day and channel`} />
                    </div>
                    <div className="rds-pagehead-actions" style={{ alignItems: "center" }}>
                        <div style={{ width: 180 }}>
                            <Select
                                options={board.outlets.map((outlet) => ({ value: outlet.id, label: outlet.name }))}
                                value={params.branch}
                                onChange={(value) => update({ branch: value, compare: params.compare !== "previous" && params.compare !== "last_year" && (value === "all" || value === params.compare) ? "previous" : params.compare })}
                            />
                        </div>
                        <Button
                            variant="secondary"
                            size="md"
                            icon="download"
                            onClick={(event) => {
                                event.stopPropagation();
                                setExportOpen(!exportOpen);
                            }}
                        >
                            Export
                        </Button>
                    </div>
                </div>
                {exportOpen && (
                    <div className="sl-export" onClick={(event) => event.stopPropagation()}>
                        <Menu items={exportMenu.map((item) => ({ ...item, onClick: () => (setExportOpen(false), item.onClick()) }))} label="Export" />
                    </div>
                )}
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                <Tabs
                    items={RANGES}
                    value={picker ? "custom" : params.range}
                    onChange={(value) => {
                        if (value === "custom") return setPicker(true);
                        setPicker(false);
                        update({ range: value as RangeKey });
                    }}
                    variant="soft"
                />
                {params.range === "custom" && !picker && (
                    <Button variant="secondary" size="sm" icon="calendar" onClick={() => setPicker(true)}>
                        {rangeLabel}
                    </Button>
                )}
                <span className="rds-grow" />
                <span className="rds-t-small rds-c-muted">Compare</span>
                <div style={{ width: 200 }}>
                    <Select options={compareOptions} value={params.compare} onChange={(value) => update({ compare: value })} />
                </div>
                {channel && (
                    <Button variant="secondary" size="sm" icon="x" onClick={() => update({ channel: undefined })}>
                        {`${channel} only`}
                    </Button>
                )}
            </div>
            {picker && (
                <div style={{ maxWidth: 640 }}>
                    <DateRangePicker
                        today={board.range.today}
                        from={params.range === "custom" ? params.from : undefined}
                        to={params.range === "custom" ? params.to : undefined}
                        onCancel={() => setPicker(false)}
                        onApply={(from, to) => {
                            setPicker(false);
                            update({ range: "custom", from, to });
                            say(`Showing ${shortDate(from)} – ${shortDate(to)}`);
                        }}
                    />
                </div>
            )}

            <div className="sl-stats">
                {stats.map((stat) => (
                    <div key={stat.l} className="sl-stat">
                        <div className="rds-kv rds-kv-center">
                            <span className="rds-t-small rds-c-muted">{stat.l}</span>
                            <Badge tone={stat.tone as "success" | "danger" | "neutral"} size="sm">
                                {stat.delta}
                            </Badge>
                        </div>
                        <span className="rds-t-stat tnum">{stat.v}</span>
                        <span className="rds-t-caption rds-c-muted">{stat.cap}</span>
                    </div>
                ))}
            </div>
            <div className="sl-flow">
                {flow.map((item) => (
                    <Fragment key={item.l}>
                        <span className="rds-t-small">
                            <span className="rds-c-muted">{item.l}</span> <b className="tnum">{item.v}</b>
                        </span>
                        <span className="rds-t-small rds-c-muted">{item.op}</span>
                    </Fragment>
                ))}
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.4fr) minmax(0, 1fr)", gap: 16, alignItems: "stretch" }}>
                <div className="sl-panel">
                    <div className="rds-kv rds-kv-center">
                        <div className="rds-stack-0">
                            <span className="rds-t-title">By time of day</span>
                            <span className="rds-t-caption rds-c-muted">{dpTotal ? `Peak ${dp.labels[peak]} · evenings bring ${evening}% of sales` : "No sales in this period yet"}</span>
                        </div>
                        <div style={{ display: "flex", gap: 12 }}>
                            <span className="rds-t-caption rds-c-muted sl-key">
                                <span className="sl-key-cur" />
                                {rangeLabel}
                            </span>
                            <span className="rds-t-caption rds-c-muted sl-key">
                                <span className="sl-key-prev" />
                                {prevLabel}
                            </span>
                        </div>
                    </div>
                    <div className="sl-chart">
                        {dp.labels.map((label, i) => (
                            <div key={label} className="sl-col" title={`${label} · ${Lk(dp.current[i]!)} · ${cmpShort} ${Lk(dp.previous[i]!)}`}>
                                <span className="rds-t-caption tnum" style={{ fontWeight: 600 }}>
                                    {Lk(dp.current[i]!)}
                                </span>
                                <div className="sl-col-bars">
                                    <div className={`sl-b ${i === peak && dpTotal ? "peak" : ""}`} style={{ height: `${((dp.current[i]! / dpMax) * 100).toFixed(1)}%` }} />
                                    {dp.previous[i]! > 0 && <span className="sl-prev" style={{ bottom: `${((dp.previous[i]! / dpMax) * 100).toFixed(1)}%` }} />}
                                </div>
                                <span className="rds-t-caption rds-c-muted">{label}</span>
                            </div>
                        ))}
                    </div>
                </div>
                <div className="sl-panel">
                    <div className="rds-stack-0">
                        <span className="rds-t-title">Busy slots</span>
                        <span className="rds-t-caption rds-c-muted">Average sales by day and hour · darker = busier</span>
                    </div>
                    <div className="sl-heat">
                        <span />
                        {HOURS.map((hour) => (
                            <span key={hour}>{hour}</span>
                        ))}
                        {board.heat.map((row, day) => (
                            <Fragment key={DAYS[day]}>
                                <span className="day">{DAYS[day]}</span>
                                {row.map((value, slot) => {
                                    const percent = Math.round(Math.min(100, (value / heatMax) * 100));
                                    return (
                                        <span key={slot} className={percent > 55 ? "hot" : ""} title={`${DAYS[day]} ${HOURS[slot]} · ~${Lk(value)}`} style={{ background: `color-mix(in srgb, var(--primary) ${percent}%, var(--surface-muted))` }}>
                                            {kLabel(value)}
                                        </span>
                                    );
                                })}
                            </Fragment>
                        ))}
                    </div>
                </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.6fr) minmax(0, 1fr)", gap: 16, alignItems: "stretch" }}>
                <div className="sl-panel">
                    <div className="rds-kv rds-kv-center">
                        <span className="rds-t-title">By channel</span>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                            <span className="rds-t-caption rds-c-muted">Click a channel to filter the page</span>
                            <Button variant="ghost" size="sm" onClick={() => setSettingsFor("rates")}>
                                Commission %
                            </Button>
                        </span>
                    </div>
                    <div className="sl-row sl-ch head">
                        <span className="rds-t-small sl-th">Channel</span>
                        {["Sales", "Orders", "Avg bill", "Commission", "Net"].map((label) => (
                            <span key={label} className="rds-t-small sl-th" style={{ textAlign: "right" }}>
                                {label}
                            </span>
                        ))}
                    </div>
                    {board.channels.map((row) => (
                        <div key={row.channel} className={`sl-row sl-ch ${channel === row.channel ? "on" : ""}`} role="button" tabIndex={0} onClick={() => update({ channel: channel === row.channel ? undefined : row.channel })} onKeyDown={(event) => event.key === "Enter" && update({ channel: channel === row.channel ? undefined : row.channel })}>
                            <div className="rds-stack-0" style={{ gap: 4 }}>
                                <span className="rds-t-small" style={{ fontWeight: 600 }}>
                                    {row.channel}
                                </span>
                                <div className="sl-bar thin">
                                    <div style={{ width: `${Math.round((row.sales / chanMax) * 100)}%` }} />
                                </div>
                            </div>
                            <span className="rds-t-small tnum" style={{ textAlign: "right" }}>
                                {Lk(row.sales)}
                            </span>
                            <span className="rds-t-small tnum" style={{ textAlign: "right" }}>
                                {N(row.orders)}
                            </span>
                            <span className="rds-t-small tnum" style={{ textAlign: "right" }}>
                                {Rn(row.avgBill)}
                            </span>
                            <span className="rds-t-small tnum rds-c-muted" style={{ textAlign: "right" }}>
                                {row.hasCommission && row.commission ? Lk(row.commission) : "—"}
                            </span>
                            <span className="rds-t-small tnum" style={{ textAlign: "right", fontWeight: 600 }}>
                                {Lk(row.net)}
                            </span>
                        </div>
                    ))}
                </div>
                <div className="sl-panel">
                    <span className="rds-t-title">How guests paid</span>
                    {board.payments.map((row) => (
                        <div key={row.label} className="rds-stack-0" style={{ gap: 6 }}>
                            <div className="rds-kv">
                                <span className="rds-t-small">{row.label}</span>
                                <span className="rds-t-small tnum">
                                    <b>{Lk(row.amount)}</b> <span className="rds-c-muted">{Math.round(row.share * 100)}%</span>
                                </span>
                            </div>
                            <div className="sl-bar">
                                <div style={{ width: `${Math.round((row.share / payMax) * 100)}%` }} />
                            </div>
                        </div>
                    ))}
                </div>
            </div>

            <div className="rds-card" style={{ boxSizing: "border-box", padding: 0, gap: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 16px", borderBottom: "1px solid var(--border)" }}>
                    <span className="rds-t-title rds-grow">Breakdown</span>
                    <Tabs items={BREAKDOWNS} value={breakdown} onChange={(value) => setBreakdown(value as BreakdownKey)} variant="soft" />
                </div>
                <div className="sl-t head">
                    {table.cols.map((label, i) => (
                        <span key={label} className="rds-t-small sl-th" style={{ textAlign: i ? "right" : "left" }}>
                            {label}
                        </span>
                    ))}
                </div>
                {shown.map((row, index) => (
                    <div key={`${row[0]}-${index}`} className="sl-t">
                        {row.map((cell, i) => (
                            <span key={i} className="rds-t-small tnum" style={{ textAlign: i ? "right" : "left", fontWeight: i === 5 ? 600 : 400 }}>
                                {cell}
                            </span>
                        ))}
                    </div>
                ))}
                {table.rows.length === 0 && (
                    <div style={{ padding: 24 }}>
                        <EmptyState state="empty" icon="pie-chart" title="No sales yet" description="Settled bills in this period show up here." variant="plain" />
                    </div>
                )}
                <div className="sl-t total">
                    {table.total.map((cell, i) => (
                        <span key={i} className="rds-t-small tnum" style={{ textAlign: i ? "right" : "left", fontWeight: 700 }}>
                            {cell}
                        </span>
                    ))}
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 16px", borderTop: "1px solid var(--border)" }}>
                    <span className="rds-t-small rds-c-muted rds-grow">{table.rows.length ? `Showing ${(current - 1) * PER_PAGE + 1}–${Math.min(table.rows.length, current * PER_PAGE)} of ${table.rows.length}` : "Showing 0"}</span>
                    <Pagination page={current} pages={pages} total={table.rows.length} onChange={setPage} />
                </div>
            </div>

            {settingsFor && (
                <SalesSettingsDialog
                    board={board}
                    branch={params.branch}
                    mode={settingsFor}
                    onClose={() => setSettingsFor(null)}
                    onSaved={(email) => {
                        setSettingsFor(null);
                        if (settingsFor === "email" && email) void emailAccountant(email);
                        else say("Sales settings saved", "Commission rates update the channel table");
                    }}
                    onFail={fail}
                />
            )}

            {toast && (
                <div style={{ position: "fixed", right: 24, bottom: 24, zIndex: 60, width: "min(380px, calc(100% - 32px))" }}>
                    <Toast title={toast.title} description={toast.description ?? null} icon={toast.tone === "danger" ? "alert-circle" : "check-circle"} tone={toast.tone ?? "success"} actionLabel={null} onClose={() => setToast(null)} />
                </div>
            )}
        </main>
    );
};

/** Commission % per delivery app and the accountant's email. */
const SalesSettingsDialog = ({ board, branch, mode, onClose, onSaved, onFail }: { board: SalesBoard; branch: string; mode: "rates" | "email"; onClose: () => void; onSaved: (email: string) => void; onFail: (caught: unknown) => void }) => {
    const save = useSaveSalesSettings();
    const [form, setForm] = useState({ swiggy: String(board.settings.commission.swiggy), zomato: String(board.settings.commission.zomato), own: String(board.settings.commission.own), email: board.settings.accountantEmail ?? "" });
    const [problem, setProblem] = useState("");
    const set = (key: keyof typeof form) => (event: { target: { value: string } }) => setForm((current) => ({ ...current, [key]: key === "email" ? event.target.value : event.target.value.replace(/[^\d.]/g, "") }));
    const submit = async () => {
        if (mode === "email" && !/^\S+@\S+\.\S+$/.test(form.email.trim())) return setProblem("Enter the accountant’s email");
        try {
            await save.mutateAsync({ branch, body: { commission: { swiggy: Number(form.swiggy) || 0, zomato: Number(form.zomato) || 0, own: Number(form.own) || 0 }, accountantEmail: form.email.trim() } });
            onSaved(form.email.trim());
        } catch (caught) {
            onFail(caught);
        }
    };
    return (
        <RdsModal
            isOpen
            onClose={onClose}
            className="w-full max-w-[460px] [&_.rds-dialog]:max-w-none!"
            size="sm"
            title={mode === "email" ? "Email to accountant" : "Delivery app commission"}
            subtitle={mode === "email" ? "We download the Excel and PDF and open your mail app" : "Used for the commission and net columns"}
            icon={mode === "email" ? "inbox" : "percent"}
            footer={
                <div className="flex w-full items-center justify-end gap-2">
                    <Button variant="secondary" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button loading={save.isPending} onClick={() => void submit()}>
                        {mode === "email" ? "Save & email" : "Save"}
                    </Button>
                </div>
            }
        >
            <div className="rds-stack-2" style={{ gap: 14 }}>
                {mode === "email" && <TextField label="Accountant’s email" placeholder="accounts@yourcafe.in" value={form.email} onChange={set("email")} error={problem || undefined} inputMode="email" />}
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 12 }}>
                    <TextField label="Swiggy" suffix="%" value={form.swiggy} onChange={set("swiggy")} inputMode="decimal" />
                    <TextField label="Zomato" suffix="%" value={form.zomato} onChange={set("zomato")} inputMode="decimal" />
                    <TextField label="Own delivery" suffix="%" value={form.own} onChange={set("own")} inputMode="decimal" />
                </div>
                {mode === "rates" && <TextField label="Accountant’s email (for Export → Email)" placeholder="accounts@yourcafe.in" value={form.email} onChange={set("email")} inputMode="email" />}
            </div>
        </RdsModal>
    );
};
