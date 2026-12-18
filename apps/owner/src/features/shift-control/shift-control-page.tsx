import { useEffect, useState } from "react";
import { Alert, Avatar, Badge, Button, EmptyState, Icon, PageHeader, ProgressBar, Select, TextField, Toast } from "@morfikos/design-system";
import { Link, useNavigate } from "react-router";
import { useAuthStore } from "@/stores/auth-store";
import { type AlertAction, type DayReport, errorMessage, rupees, useShiftActions, useShiftBoard } from "./api";
import { CloseDayDialog, differenceLabel, MessageDialog, ReportDialog, TargetDialog } from "./shift-dialogs";
import "./shift-control.css";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** "10:00" → "10 am". */
function hourLabel(value: string): string {
    const [hours = 0, minutes = 0] = value.split(":").map(Number);
    const suffix = hours >= 12 ? "pm" : "am";
    const hour = hours % 12 === 0 ? 12 : hours % 12;
    return minutes ? `${hour}:${String(minutes).padStart(2, "0")} ${suffix}` : `${hour} ${suffix}`;
}

type ToastState = { title: string; description?: string; tone?: "danger" } | null;

/**
 * Shift control (design board 31): what needs attention, approvals, the
 * five live tiles, orders to watch, kitchen, timeline, staff on shift,
 * cash & drawer, tonight's bookings, handover notes and closing the day.
 * Refreshes every 30 seconds.
 */
export const ShiftControlPage = () => {
    const navigate = useNavigate();
    const branchId = useAuthStore((state) => state.branchId);
    const { data: board, isPending, error, refetch } = useShiftBoard();
    const actions = useShiftActions();

    const [toast, setToast] = useState<ToastState>(null);
    const [count, setCount] = useState("");
    const [note, setNote] = useState("");
    const [closeOpen, setCloseOpen] = useState(false);
    const [targetOpen, setTargetOpen] = useState(false);
    const [messageTo, setMessageTo] = useState<{ userId: string; name: string } | null>(null);
    const [report, setReport] = useState<DayReport | null>(null);
    const [busyKey, setBusyKey] = useState<string | null>(null);

    useEffect(() => {
        if (!toast) return;
        const timer = window.setTimeout(() => setToast(null), 4500);
        return () => window.clearTimeout(timer);
    }, [toast]);

    if (!branchId) return <EmptyState state="locked" title="No branch selected" description="Pick an outlet first." variant="card" />;
    if (isPending) return <EmptyState state="loading" title="Loading tonight’s shift" variant="plain" />;
    if (error || !board) {
        return (
            <div className="p-8">
                <EmptyState state="error" title="Couldn’t load the shift" description={errorMessage(error)} actionLabel="Try again" actionIcon="refresh" onAction={() => void refetch()} variant="card" />
            </div>
        );
    }

    const say = (title: string, description?: string) => setToast({ title, description });
    const fail = (caught: unknown) => setToast({ title: "That didn’t work", description: errorMessage(caught), tone: "danger" });

    /** Runs a mutation with a busy key, a success toast and an error toast. */
    const act = async <T,>(key: string, work: () => Promise<T>, done: (result: T) => [string, string?]) => {
        setBusyKey(key);
        try {
            const result = await work();
            const [title, description] = done(result);
            say(title, description);
        } catch (caught) {
            fail(caught);
        } finally {
            setBusyKey(null);
        }
    };

    const runAlert = (alertId: string, action: AlertAction, index: number) => {
        const key = `${alertId}-${index}`;
        switch (action.type) {
            case "rush":
                return act(key, () => actions.rush.mutateAsync(action.orderId), (result) => [`${result.number} rushed`, "Top of the kitchen screen"]);
            case "message":
                return act(
                    key,
                    () => actions.message.mutateAsync({ toUserId: action.toUserId, text: action.text, kind: action.kind, tableId: action.tableId, orderId: action.orderId, serviceRequestId: action.serviceRequestId }),
                    (result) => [`${firstName(result.to)} notified`, action.text],
                );
            case "cover":
                return act(key, () => actions.cover.mutateAsync({ fromUserId: action.fromUserId, toUserId: action.toUserId }), (result) => [`${firstName(result.to)} covers ${firstName(result.from)}’s tables`, `${result.tables} tables reassigned in the waiter app`]);
            case "tel":
                window.location.href = `tel:${action.phone}`;
                return say(`Calling ${action.phone}`);
            case "link":
                return navigate(action.href);
        }
    };

    const t = board.tiles;
    const pct = t.targetPaise ? Math.round((t.salesPaise / t.targetPaise) * 100) : 0;
    const weekday = WEEKDAYS[new Date(`${board.branch.businessDate}T12:00:00`).getDay()];
    const vsLastWeek = t.lastWeekPaise ? Math.round(((t.salesPaise - t.lastWeekPaise) / t.lastWeekPaise) * 100) : null;
    const closed = board.close.closed;
    const cash = board.cash;
    const onBreak = board.staff.filter((person) => person.onBreak).length;
    const sectionOptions = [...board.sections.map((floor) => ({ value: floor.id, label: floor.name })), ...(board.sections.length > 1 ? [{ value: "all", label: "Both" }] : [])];

    const tiles = [
        {
            label: "Sales vs target",
            go: "Sales →",
            to: "/sales",
            value: rupees(t.salesPaise),
            bar: t.targetPaise ? { value: Math.min(pct, 100), label: `${pct}% of ${rupees(t.targetPaise)}` } : null,
            caption: vsLastWeek === null ? `${t.orders} orders today` : `${vsLastWeek >= 0 ? "+" : ""}${vsLastWeek}% vs last ${weekday}`,
            tone: "",
        },
        { label: "Open tables", go: "Floor →", to: "/live-floor", value: `${t.openTables} of ${t.totalTables}`, caption: `${t.guests} guests · ${rupees(t.runningPaise)} running`, tone: "" },
        { label: "Late orders", go: "Live →", to: "/live-orders", value: String(t.lateOrders), caption: t.lateOrders ? "Past the channel target" : "All on time", tone: t.lateOrders ? "mg-bad" : "" },
        {
            label: "Staff on floor",
            go: "Staff →",
            to: "/staff",
            value: `${t.staffIn} of ${t.staffExpected}`,
            caption: t.notIn.length ? `${t.notIn.join(", ")} not clocked in` : t.staffExpected ? "Everyone is in" : "Nobody scheduled",
            tone: "",
        },
        {
            label: "Cash in drawer",
            go: "Close →",
            to: null,
            value: rupees(t.expectedCashPaise),
            caption: `Expected${t.drawerOpens ? ` · ${t.drawerOpens} drawer ${t.drawerOpens === 1 ? "open" : "opens"} without sale` : ""}`,
            tone: "",
        },
    ];

    const recordCount = () => {
        const paise = Math.round(Number(count.replace(/[^\d.]/g, "")) * 100);
        if (!paise) return say("Enter the counted amount");
        void act("count", () => actions.cashCount.mutateAsync(paise), (result) => {
            setCount("");
            return ["Count recorded", differenceLabel(result.differencePaise)];
        });
    };

    const addNote = () => {
        if (note.trim().length < 2) return;
        void act("note", () => actions.addNote.mutateAsync(note.trim()), () => {
            setNote("");
            return ["Note added", "The next shift sees it on this page"];
        });
    };

    return (
        <div className="flex min-w-0 flex-col gap-8" style={{ padding: 32, boxSizing: "border-box", color: "var(--ink)", fontFamily: "var(--font-sans)" }}>
            <div className="flex flex-wrap items-end gap-4">
                <div className="min-w-0" style={{ flex: "1 1 420px" }}>
                    <PageHeader
                        eyebrow="Shift control · tonight"
                        title="Run tonight’s shift"
                        subtitle={`${board.manager} · ${hourLabel(board.branch.opensAt)} – ${hourLabel(board.branch.closesAt)} · ${closed ? `Day closed at ${closed.at}` : "Live · updates every 30 s"}`}
                    />
                </div>
                <div className="rds-pagehead-actions" style={{ alignItems: "center" }}>
                    {closed ? (
                        <Button variant="secondary" icon="file-text" onClick={() => setReport(closed.report)}>
                            Day report
                        </Button>
                    ) : (
                        <Button variant="primary" icon="check-circle" onClick={() => setCloseOpen(true)}>
                            Close day
                        </Button>
                    )}
                </div>
            </div>

            {closed && (
                <Alert tone="success" title={`Day closed by ${closed.by} at ${closed.at}`}>
                    {closed.report ? `Sales ${rupees(closed.report.salesPaise)} · cash ${differenceLabel(closed.report.cash.differencePaise).toLowerCase()}.` : "The report is saved."}
                </Alert>
            )}

            <div className="mg-grid-top">
                <div className="rds-card" style={{ boxSizing: "border-box", gap: 4 }}>
                    <div className="flex items-start gap-2" style={{ paddingBottom: 6 }}>
                        <div className="rds-stack-0 rds-grow">
                            <span className="rds-t-title">Needs attention</span>
                            <span className="rds-t-caption rds-c-muted">{board.attention.length ? `${board.attention.length} ${board.attention.length === 1 ? "thing" : "things"}, most urgent first` : "Nothing urgent"}</span>
                        </div>
                    </div>
                    {board.attention.map((item) => (
                        <div key={item.id} className="mg-row">
                            <span className={`mg-dot ${item.tone}`} />
                            <div className="rds-stack-0 rds-grow" style={{ minWidth: 0 }}>
                                <span className="rds-t-small" style={{ fontWeight: 600 }}>
                                    {item.title}
                                </span>
                                <span className="rds-t-caption rds-c-muted">{item.detail}</span>
                            </div>
                            <div className="flex flex-none gap-1">
                                {item.actions.map((action, index) => (
                                    <Button key={action.label} variant={action.variant} size="sm" loading={busyKey === `${item.id}-${index}`} onClick={() => void runAlert(item.id, action, index)}>
                                        {action.label}
                                    </Button>
                                ))}
                            </div>
                        </div>
                    ))}
                    {board.attention.length === 0 && (
                        <div className="mg-row">
                            <span className="rds-t-small rds-c-muted">All clear. Nothing needs you right now.</span>
                        </div>
                    )}
                </div>

                <div className="rds-card" style={{ boxSizing: "border-box", gap: 4 }}>
                    <div className="flex items-start gap-2" style={{ paddingBottom: 6 }}>
                        <div className="rds-stack-0 rds-grow">
                            <span className="rds-t-title">Approvals</span>
                            <span className="rds-t-caption rds-c-muted">{board.approvals.length ? `${board.approvals.length} waiting for you` : "All handled"}</span>
                        </div>
                    </div>
                    {board.approvals.map((request) => (
                        <div key={request.id} className="mg-row">
                            <Avatar name={request.requestedBy} size="sm" variant="soft" />
                            <div className="rds-stack-0 rds-grow" style={{ minWidth: 0 }}>
                                <span className="rds-t-small" style={{ fontWeight: 600 }}>
                                    {request.title}
                                </span>
                                <span className="rds-t-caption rds-c-muted">
                                    {request.requestedBy}
                                    {request.reason ? ` · ${request.reason}` : ""}
                                </span>
                            </div>
                            <Button
                                variant="ghost"
                                size="sm"
                                loading={busyKey === `no-${request.id}`}
                                onClick={() => void act(`no-${request.id}`, () => actions.reject.mutateAsync(request.id), () => [`${capital(request.kind)} rejected`, `${firstName(request.requestedBy)} has been told`])}
                            >
                                Reject
                            </Button>
                            <Button
                                variant="primary"
                                size="sm"
                                loading={busyKey === `ok-${request.id}`}
                                onClick={() => void act(`ok-${request.id}`, () => actions.approve.mutateAsync(request.id), () => [`${capital(request.kind)} approved`, request.title])}
                            >
                                Approve
                            </Button>
                        </div>
                    ))}
                    {board.approvals.length === 0 && (
                        <div className="mg-row">
                            <span className="rds-t-small rds-c-muted">No requests waiting.</span>
                        </div>
                    )}
                </div>
            </div>

            <div className="mg-tiles">
                {tiles.map((tile) => {
                    const body = (
                        <>
                            <div className="rds-kv rds-kv-center">
                                <span className="rds-t-small rds-c-muted">{tile.label}</span>
                                <span className="rds-t-caption" style={{ color: "var(--primary-text)" }}>
                                    {tile.go}
                                </span>
                            </div>
                            <span className={`rds-t-stat tnum ${tile.tone}`}>{tile.value}</span>
                            {tile.bar && <ProgressBar value={tile.bar.value} label={tile.bar.label} tone="success" />}
                            <span className="rds-t-caption rds-c-muted">{tile.caption}</span>
                        </>
                    );
                    return tile.to ? (
                        <Link key={tile.label} className="mg-tile" to={tile.to}>
                            {body}
                        </Link>
                    ) : (
                        <button key={tile.label} type="button" className="mg-tile" onClick={() => setCloseOpen(true)}>
                            {body}
                        </button>
                    );
                })}
            </div>
            {!t.targetPaise && (
                <button type="button" className="au-link -mt-6 self-start" style={{ background: "none", border: 0, padding: 0, color: "var(--primary-text)", font: "600 13px/18px var(--font-sans)", cursor: "pointer", textDecoration: "underline" }} onClick={() => setTargetOpen(true)}>
                    Set a daily sales target
                </button>
            )}
            {t.targetPaise ? (
                <button type="button" className="-mt-6 self-start" style={{ background: "none", border: 0, padding: 0, color: "var(--ink-muted)", font: "500 12px/16px var(--font-sans)", cursor: "pointer", textDecoration: "underline" }} onClick={() => setTargetOpen(true)}>
                    Change daily target
                </button>
            ) : null}

            <div className="mg-grid-main">
                <div className="flex min-w-0 flex-col gap-5">
                    <div className="rds-card" style={{ boxSizing: "border-box", gap: 4 }}>
                        <div className="flex items-start gap-2" style={{ paddingBottom: 6 }}>
                            <div className="rds-stack-0 rds-grow">
                                <span className="rds-t-title">Orders to watch</span>
                                <span className="rds-t-caption rds-c-muted">{board.orders.length ? `${board.orders.length} at risk · live timers` : "Nothing at risk"}</span>
                            </div>
                            <Link to="/live-orders" className="rds-btn rds-btn-ghost rds-btn-sm" style={{ textDecoration: "none", boxSizing: "border-box" }}>
                                <Icon name="arrow-right" size={16} />
                                Live orders
                            </Link>
                        </div>
                        <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(250px, 1fr))", paddingTop: 6 }}>
                            {board.orders.map((order) => (
                                <div key={order.orderId} className={`mg-order ${order.late ? "late" : ""}`}>
                                    <div className="rds-kv rds-kv-center">
                                        <span className="rds-t-heading tnum">{order.number}</span>
                                        <span className={`rds-t-small tnum ${order.late ? "mg-late" : order.minutes >= order.targetMinutes * 0.75 ? "mg-near" : "mg-ok"}`} style={{ fontWeight: 600 }}>
                                            {order.minutes} min{order.late ? ` · ${order.lateBy} over` : ""}
                                        </span>
                                    </div>
                                    <span className="rds-t-caption rds-c-muted">{order.meta}</span>
                                    <span className="rds-t-small">{order.items}</span>
                                    {order.rushed && (
                                        <Badge tone="primary" size="sm">
                                            Rushed · top of kitchen queue
                                        </Badge>
                                    )}
                                    <div className="flex flex-wrap gap-1.5">
                                        {!order.rushed && (
                                            <Button variant="secondary" size="sm" loading={busyKey === `rush-${order.orderId}`} onClick={() => void act(`rush-${order.orderId}`, () => actions.rush.mutateAsync(order.orderId), () => [`${order.number} rushed`, "Top of the kitchen screen"])}>
                                                Rush
                                            </Button>
                                        )}
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            icon="bell"
                                            loading={busyKey === `call-${order.orderId}`}
                                            onClick={() => void act(`call-${order.orderId}`, () => actions.callWaiter.mutateAsync(order.orderId), (result) => [`Waiter called for ${order.number}`, `${result.to} · waiter app`])}
                                        >
                                            Call waiter
                                        </Button>
                                        <Link to="/live-orders" className="rds-btn rds-btn-ghost rds-btn-sm" style={{ textDecoration: "none", boxSizing: "border-box" }}>
                                            Open
                                        </Link>
                                    </div>
                                </div>
                            ))}
                        </div>
                        {board.orders.length === 0 && (
                            <div className="mg-row">
                                <span className="rds-t-small rds-c-muted">Every order is on time.</span>
                            </div>
                        )}
                    </div>

                    <div className="rds-card" style={{ boxSizing: "border-box", gap: 4 }}>
                        <div className="flex items-start gap-2" style={{ paddingBottom: 6 }}>
                            <div className="rds-stack-0 rds-grow">
                                <span className="rds-t-title">Kitchen</span>
                                <span className="rds-t-caption rds-c-muted">Live from the kitchen screen</span>
                            </div>
                        </div>
                        <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))", padding: "6px 0 10px" }}>
                            {[
                                { label: "In queue", value: String(board.kitchen.inQueue), tone: "" },
                                { label: "Avg prep time", value: board.kitchen.avgPrepMinutes === null ? "—" : `${board.kitchen.avgPrepMinutes} min`, tone: "" },
                                { label: "Over 15 min", value: String(board.kitchen.slow), tone: board.kitchen.slow ? "mg-bad" : "" },
                            ].map((stat) => (
                                <div key={stat.label} className="rds-stack-0">
                                    <span className="rds-t-caption rds-c-muted">{stat.label}</span>
                                    <span className={`rds-t-title tnum ${stat.tone}`}>{stat.value}</span>
                                </div>
                            ))}
                        </div>
                        <span className="rds-t-small rds-c-muted" style={{ fontWeight: 600 }}>
                            Sold out now
                        </span>
                        {board.kitchen.soldOut.map((dish) => (
                            <div key={dish.menuItemId} className="mg-row">
                                <span className="rds-t-small rds-grow">{dish.name}</span>
                                <span className="rds-t-caption rds-c-muted">
                                    {dish.since}
                                    {dish.auto ? " · stock ran out" : ""}
                                </span>
                                <Button
                                    variant="secondary"
                                    size="sm"
                                    loading={busyKey === `stock-${dish.menuItemId}`}
                                    onClick={() => void act(`stock-${dish.menuItemId}`, () => actions.backInStock.mutateAsync(dish.menuItemId), () => [`${dish.name} back in stock`, "On POS, QR menu and delivery apps"])}
                                >
                                    Back in stock
                                </Button>
                            </div>
                        ))}
                        {board.kitchen.soldOut.length === 0 && (
                            <div className="mg-row">
                                <span className="rds-t-small rds-c-muted">Everything is available.</span>
                            </div>
                        )}
                    </div>

                    <div className="rds-card" style={{ boxSizing: "border-box", gap: 4 }}>
                        <div className="flex items-start gap-2" style={{ paddingBottom: 6 }}>
                            <div className="rds-stack-0 rds-grow">
                                <span className="rds-t-title">Shift timeline</span>
                                <span className="rds-t-caption rds-c-muted">
                                    Today · {hourLabel(board.branch.opensAt)} – {hourLabel(board.branch.closesAt)}
                                </span>
                            </div>
                        </div>
                        {board.timeline.map((event, index) => (
                            <div key={`${event.at}-${index}`} className="mg-tl">
                                <span className="rds-t-caption rds-c-muted tnum" style={{ textAlign: "right" }}>
                                    {event.label}
                                </span>
                                <span className={`mg-dot ${event.done ? "done" : "todo"} ${event.next ? "next" : ""}`} />
                                <div className="rds-stack-0">
                                    <span className="rds-t-small" style={{ fontWeight: event.done ? 400 : 600 }}>
                                        {event.title}
                                    </span>
                                    <span className="rds-t-caption rds-c-muted">{event.detail}</span>
                                </div>
                            </div>
                        ))}
                    </div>
                </div>

                <div className="flex min-w-0 flex-col gap-5">
                    <div className="rds-card" style={{ boxSizing: "border-box", gap: 4 }}>
                        <div className="flex items-start gap-2" style={{ paddingBottom: 6 }}>
                            <div className="rds-stack-0 rds-grow">
                                <span className="rds-t-title">Staff on shift</span>
                                <span className="rds-t-caption rds-c-muted">
                                    {t.staffIn} of {t.staffExpected} in · {onBreak} on break
                                </span>
                            </div>
                            <Link to="/staff" className="rds-btn rds-btn-ghost rds-btn-sm" style={{ textDecoration: "none", boxSizing: "border-box" }}>
                                <Icon name="users" size={16} />
                                Manage
                            </Link>
                        </div>
                        {board.staff.map((person) => (
                            <div key={person.userId} className="mg-row">
                                <Avatar name={person.name} size="sm" variant="soft" />
                                <div className="rds-stack-0 rds-grow" style={{ minWidth: 0 }}>
                                    <span className="rds-t-small" style={{ fontWeight: 600 }}>
                                        {person.name}
                                    </span>
                                    <span className={`rds-t-caption ${person.tone === "warning" ? "mg-warn" : "rds-c-muted"}`}>{person.line}</span>
                                </div>
                                {person.isWaiter && sectionOptions.length > 0 && (
                                    <div style={{ width: 110 }}>
                                        <Select
                                            options={sectionOptions}
                                            value={person.section ?? undefined}
                                            placeholder="Section"
                                            onChange={(value) =>
                                                void act(`sec-${person.userId}`, () => actions.section.mutateAsync({ userId: person.userId, section: value }), (result) => [`${firstName(person.name)} now on ${result.section}`, `${result.tables} tables reassigned in the waiter app`])
                                            }
                                        />
                                    </div>
                                )}
                                {person.canBreak && (
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        loading={busyKey === `brk-${person.userId}`}
                                        onClick={() =>
                                            void act(`brk-${person.userId}`, () => actions.breaks.mutateAsync({ userId: person.userId, action: person.onBreak ? "end" : "start" }), () => [
                                                `${firstName(person.name)} ${person.onBreak ? "is back from break" : "is on break"}`,
                                                person.onBreak ? undefined : `Logged at ${new Date().toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}`,
                                            ])
                                        }
                                    >
                                        {person.onBreak ? "End break" : "Start break"}
                                    </Button>
                                )}
                                <Button variant="ghost" size="sm" icon="note" label="Message" onClick={() => setMessageTo({ userId: person.userId, name: person.name })} />
                            </div>
                        ))}
                        {board.staff.length === 0 && (
                            <div className="mg-row">
                                <span className="rds-t-small rds-c-muted">Nobody is scheduled or clocked in today.</span>
                            </div>
                        )}
                    </div>

                    <div className="rds-card" style={{ boxSizing: "border-box", gap: 4 }}>
                        <div className="flex items-start gap-2" style={{ paddingBottom: 6 }}>
                            <div className="rds-stack-0 rds-grow">
                                <span className="rds-t-title">Cash &amp; drawer</span>
                                <span className="rds-t-caption rds-c-muted">
                                    {cash.drawers.length
                                        ? cash.drawers.map((drawer) => `${drawer.name} · opened ${drawer.openedAtLabel} with ${rupees(drawer.openingPaise)}`).join(" · ")
                                        : "No drawer open · open a shift on the POS"}
                                </span>
                            </div>
                        </div>
                        {[
                            { label: "Expected in drawer", value: rupees(cash.expectedPaise), tone: "" },
                            { label: cash.lastCount ? `Last count (${cash.lastCount.at})` : "Last count", value: cash.lastCount ? rupees(cash.lastCount.countedPaise) : "Not counted yet", tone: "" },
                            {
                                label: "Difference at last count",
                                value: cash.lastCount ? (cash.lastCount.differencePaise === 0 ? "₹ 0" : `${cash.lastCount.differencePaise > 0 ? "+ " : "− "}${rupees(Math.abs(cash.lastCount.differencePaise))}`) : "—",
                                tone: cash.lastCount ? (cash.lastCount.differencePaise ? "mg-bad" : "mg-good") : "",
                            },
                            {
                                label: "Drawer opened without a sale",
                                value: cash.drawerOpens.count ? `${cash.drawerOpens.count} ${cash.drawerOpens.count === 1 ? "time" : "times"}${cash.drawerOpens.last ? ` · ${cash.drawerOpens.last}` : ""}` : "None",
                                tone: cash.drawerOpens.count ? "mg-warn" : "",
                            },
                        ].map((row) => (
                            <div key={row.label} className="rds-kv rds-kv-center" style={{ padding: "8px 0", borderTop: "1px solid var(--border)" }}>
                                <span className="rds-t-small">{row.label}</span>
                                <span className={`rds-t-heading tnum ${row.tone}`}>{row.value}</span>
                            </div>
                        ))}
                        <div className="flex items-end gap-2" style={{ paddingTop: 8 }}>
                            <div className="rds-grow">
                                <TextField label="Mid-shift count" prefix="₹" inputMode="numeric" value={count} onChange={(event) => setCount(event.target.value.replace(/[^\d.]/g, ""))} placeholder="Count the drawer" />
                            </div>
                            <Button variant="secondary" loading={busyKey === "count"} onClick={recordCount}>
                                Record
                            </Button>
                        </div>
                    </div>

                    <div className="rds-card" style={{ boxSizing: "border-box", gap: 4 }}>
                        <div className="flex items-start gap-2" style={{ paddingBottom: 6 }}>
                            <div className="rds-stack-0 rds-grow">
                                <span className="rds-t-title">Reservations tonight</span>
                                <span className="rds-t-caption rds-c-muted">
                                    {board.reservations.length} {board.reservations.length === 1 ? "booking" : "bookings"}
                                </span>
                            </div>
                            <Link to="/reservations" className="rds-btn rds-btn-ghost rds-btn-sm" style={{ textDecoration: "none", boxSizing: "border-box" }}>
                                <Icon name="arrow-right" size={16} />
                                All
                            </Link>
                        </div>
                        {board.reservations.map((booking) => (
                            <div key={booking.id} className="mg-row">
                                <span className="rds-t-small tnum" style={{ width: 64, fontWeight: 600 }}>
                                    {booking.at}
                                </span>
                                <div className="rds-stack-0 rds-grow">
                                    <span className="rds-t-small">{booking.name}</span>
                                    <span className="rds-t-caption rds-c-muted">{booking.detail}</span>
                                </div>
                                <Badge tone={booking.tone} size="sm">
                                    {booking.status}
                                </Badge>
                            </div>
                        ))}
                        {board.reservations.length === 0 && (
                            <div className="mg-row">
                                <span className="rds-t-small rds-c-muted">No bookings for the rest of today.</span>
                            </div>
                        )}
                    </div>

                    <div className="rds-card" style={{ boxSizing: "border-box", gap: 4 }}>
                        <div className="flex items-start gap-2" style={{ paddingBottom: 6 }}>
                            <div className="rds-stack-0 rds-grow">
                                <span className="rds-t-title">Handover notes</span>
                                <span className="rds-t-caption rds-c-muted">For the next shift and tomorrow’s opener</span>
                            </div>
                        </div>
                        {board.notes.map((entry) => (
                            <div key={entry.id} className="mg-row" style={{ alignItems: "flex-start" }}>
                                <div className="rds-stack-0 rds-grow">
                                    <span className="rds-t-small">{entry.text}</span>
                                    <span className="rds-t-caption rds-c-muted">{entry.by}</span>
                                </div>
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    icon="x"
                                    label="Remove note"
                                    loading={busyKey === `rm-${entry.id}`}
                                    onClick={() => void act(`rm-${entry.id}`, () => actions.removeNote.mutateAsync(entry.id), () => ["Note removed"])}
                                />
                            </div>
                        ))}
                        <div className="flex items-end gap-2" style={{ paddingTop: 8 }}>
                            <div className="rds-grow">
                                <TextField
                                    placeholder="e.g. AC in T5 not cooling"
                                    value={note}
                                    maxLength={500}
                                    onChange={(event) => setNote(event.target.value)}
                                    onKeyDown={(event) => {
                                        if (event.key === "Enter") addNote();
                                    }}
                                />
                            </div>
                            <Button variant="secondary" icon="plus" loading={busyKey === "note"} onClick={addNote}>
                                Add
                            </Button>
                        </div>
                    </div>
                </div>
            </div>

            <CloseDayDialog
                isOpen={closeOpen}
                board={board}
                onClose={() => setCloseOpen(false)}
                onClosed={(result) => {
                    setCloseOpen(false);
                    setReport(result);
                    say("Day closed", "The day report is saved");
                }}
            />
            <MessageDialog
                person={messageTo}
                onClose={() => setMessageTo(null)}
                onSent={(to) => {
                    setMessageTo(null);
                    say(`Message sent to ${firstName(to)}`, "In the staff app");
                }}
            />
            <TargetDialog
                isOpen={targetOpen}
                current={t.targetPaise}
                onClose={() => setTargetOpen(false)}
                onSaved={() => {
                    setTargetOpen(false);
                    say("Target saved");
                }}
            />
            <ReportDialog report={report} closedBy={closed?.by} onClose={() => setReport(null)} />

            {toast && (
                <div style={{ position: "fixed", right: 24, bottom: 24, zIndex: 30, width: "min(380px, calc(100% - 32px))" }}>
                    <Toast title={toast.title} description={toast.description ?? null} icon={toast.tone === "danger" ? "alert-circle" : "check-circle"} tone={toast.tone ?? "success"} actionLabel={null} onClose={() => setToast(null)} />
                </div>
            )}
        </div>
    );
};

function firstName(name: string): string {
    return name.trim().split(/\s+/)[0] ?? name;
}

function capital(value: string): string {
    return value.charAt(0).toUpperCase() + value.slice(1);
}
