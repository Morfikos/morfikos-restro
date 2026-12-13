import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { Alert, Badge, Button, ChipSelect, EmptyState, Icon, PageHeader, ProgressBar, TextField, Toggle } from "@morfikos/design-system";
import { RdsModal } from "@/components/rds-modal";
import { ApiError } from "@/lib/api";
import { useAuthStore } from "@/stores/auth-store";
import { type ChannelGroup, type LiveCard, type LiveStage, useLiveActions, useLiveBoard, useLiveOrdersStream, useNewOrderChime, useNow } from "./api";
import { cx } from "@/utils/cx";

const COLUMNS: { stage: LiveStage; title: string; subtitle: string; dot: string; empty: string }[] = [
    { stage: "new", title: "New", subtitle: "Accept within 2 min", dot: "bg-brand-solid", empty: "QR orders waiting for you appear here." },
    { stage: "cooking", title: "Cooking", subtitle: "In the kitchen · late orders first", dot: "bg-warning-solid", empty: "Nothing cooking right now." },
    { stage: "ready", title: "Ready", subtitle: "Serve, hand to the rider or call the token", dot: "bg-success-solid", empty: "Nothing waiting to go out." },
];

const CHANNEL_LABEL: Record<LiveCard["channel"], string> = { qr: "QR", waiter: "Waiter", counter: "Counter", pickup: "Pickup", delivery: "Delivery" };
const GROUP_LABEL: Record<ChannelGroup, string> = { tables: "QR & tables", pickup: "Pickup", delivery: "Delivery apps" };
const REJECT_REASONS = ["Item not available", "Kitchen is closing", "Duplicate order", "Table not found"];
const SOUND_KEY = "morfikos-live-orders-sound";

/**
 * Rupees, e.g. "₹ 4,174".
 *
 * @param rupees - The amount.
 * @returns The text.
 */
function money(rupees: number): string {
    return `₹ ${Math.round(rupees).toLocaleString("en-IN")}`;
}

/**
 * Minutes since a time.
 *
 * @param iso - The time.
 * @param now - The current time in ms.
 * @returns Whole minutes.
 */
function minutesSince(iso: string, now: number): number {
    return Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
}

/**
 * A readable message for a failed request.
 *
 * @param error - The error.
 * @returns The message.
 */
function errorMessage(error: unknown): string {
    return error instanceof ApiError ? error.message : "Something went wrong. Check your connection and try again.";
}

/**
 * Live orders, as in the "Owner · Live orders board" design: every
 * channel on one board (New → Cooking → Ready), updated instantly by a
 * Server-Sent Events stream, with the numbers that matter above it and the
 * kitchen load, channels and today's totals below.
 */
export const LiveOrdersPage = () => {
    const navigate = useNavigate();
    const branchId = useAuthStore((state) => state.branchId);
    const connected = useLiveOrdersStream(branchId);
    const board = useLiveBoard(branchId, connected);
    const actions = useLiveActions(branchId);
    const now = useNow(30_000);

    const [sound, setSound] = useState(() => localStorage.getItem(SOUND_KEY) !== "off");
    const [search, setSearch] = useState("");
    const [channel, setChannel] = useState<"all" | ChannelGroup>("all");
    const [attention, setAttention] = useState<"none" | "attention" | "late">("none");
    const [rejecting, setRejecting] = useState<LiveCard | null>(null);
    const [rejectReason, setRejectReason] = useState(REJECT_REASONS[0]!);
    const [dragging, setDragging] = useState<LiveCard | null>(null);
    const [dropTarget, setDropTarget] = useState<LiveStage | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => localStorage.setItem(SOUND_KEY, sound ? "on" : "off"), [sound]);
    useNewOrderChime(board.data?.cards, sound);

    // Lateness ticks on the client between refreshes.
    const cards = useMemo(
        () =>
            (board.data?.cards ?? []).map((card) => {
                const lateBy = minutesSince(card.placedAt, now) - card.targetMinutes;
                const late = card.stage !== "ready" && lateBy > 0;
                return { ...card, late, lateByMinutes: late ? lateBy : 0 };
            }),
        [board.data?.cards, now],
    );

    const needsAttention = (card: LiveCard) => card.late || Boolean(card.allergyNote?.trim());
    const query = search.trim().toLowerCase();
    const visible = cards.filter(
        (card) =>
            (channel === "all" || card.channelGroup === channel) &&
            (attention === "none" || (attention === "late" ? card.late : needsAttention(card))) &&
            (!query ||
                [card.number, card.orderNumber, card.tableName, card.guestName, card.tableName ? `table ${card.tableName}` : null]
                    .filter(Boolean)
                    .some((value) => value!.toLowerCase().includes(query))),
    );

    const run = (type: "accept" | "reject" | "ready" | "handover", card: LiveCard, reason?: string) => {
        setError(null);
        actions.mutate({ type, card, reason }, { onError: (caught) => setError(errorMessage(caught)) });
    };

    /** What dropping a card on a column does (only the next step is allowed). */
    const dropAction = (card: LiveCard, stage: LiveStage) =>
        card.stage === "new" && stage === "cooking" && card.kind === "qr" ? "accept" : card.stage === "cooking" && stage === "ready" ? "ready" : null;

    if (!branchId) {
        return (
            <div className="p-6 lg:p-8">
                <EmptyState state="locked" title="No branch selected" description="Pick a branch to see its live orders." variant="card" />
            </div>
        );
    }

    const stats = board.data?.stats;
    const countIn = (group: ChannelGroup) => cards.filter((card) => card.channelGroup === group).length;
    const attentionCount = cards.filter(needsAttention).length;
    const lateCount = cards.filter((card) => card.late).length;
    const oldest = cards.reduce<LiveCard | null>((first, card) => (!first || card.placedAt < first.placedAt ? card : first), null);

    return (
        <div className="flex flex-col gap-6 p-6 lg:p-8">
            <PageHeader
                eyebrow="Operations"
                title="Live orders"
                subtitle="Every channel in one board. Drag a card to move it, or use its button."
                actions={
                    <div className="flex flex-wrap items-center gap-4">
                        <label className="flex items-center gap-2 text-sm font-medium text-primary">
                            <Toggle label="Sound alerts" checked={sound} onChange={setSound} />
                            Sound alerts
                        </label>
                        <div className="w-72">
                            <TextField icon="search" placeholder="Order #, table, token or guest" aria-label="Search orders" value={search} onChange={(event) => setSearch(event.target.value)} />
                        </div>
                    </div>
                }
            />

            {/* Numbers */}
            <section className="grid grid-cols-2 gap-y-4 rounded-xl border border-secondary bg-primary p-5 shadow-sm md:grid-cols-5 md:divide-x md:divide-secondary">
                <Stat label="Active orders" value={String(cards.length)} caption={`${cards.filter((card) => card.stage === "new").length} waiting to be accepted`} loading={board.isPending} />
                <Stat
                    label="Late now"
                    value={String(lateCount)}
                    tone={lateCount > 0 ? "danger" : undefined}
                    caption="Past the channel target"
                    action={
                        lateCount > 0 ? (
                            <button type="button" className="text-sm font-semibold text-brand-secondary" onClick={() => setAttention(attention === "late" ? "none" : "late")}>
                                {attention === "late" ? "All" : "Show"}
                            </button>
                        ) : undefined
                    }
                    loading={board.isPending}
                />
                <Stat
                    label="Oldest open"
                    value={oldest ? `${minutesSince(oldest.placedAt, now)} min` : "—"}
                    caption={oldest ? [oldest.number, oldest.tableName ? `Table ${oldest.tableName}` : oldest.guestName].filter(Boolean).join(" · ") : "No open orders"}
                    loading={board.isPending}
                />
                <Stat
                    label="Avg ticket time"
                    value={stats?.avgTicketMinutes != null ? `${stats.avgTicketMinutes} min` : "—"}
                    caption="Placed to handed over, today"
                    loading={board.isPending}
                />
                <Stat label="Open value" value={money(stats?.openValue ?? 0)} caption="Not yet billed" loading={board.isPending} />
            </section>

            {/* Filters */}
            <div className="flex flex-wrap items-center gap-3">
                <ChipSelect
                    size="sm"
                    label=""
                    items={[
                        { value: "all", label: `All channels · ${cards.length}` },
                        { value: "tables", label: `QR & tables · ${countIn("tables")}` },
                        { value: "pickup", label: `Pickup · ${countIn("pickup")}` },
                        { value: "delivery", label: `Delivery apps · ${countIn("delivery")}` },
                    ]}
                    value={channel}
                    onChange={(value: "all" | ChannelGroup) => setChannel(value)}
                />
                <span className="hidden h-6 w-px bg-border-secondary sm:block" aria-hidden="true" />
                <Button size="sm" variant={attention === "attention" ? "primary" : "secondary"} icon="alert-triangle" onClick={() => setAttention(attention === "attention" ? "none" : "attention")}>
                    {`Needs attention · ${attentionCount}`}
                </Button>
                <span className="flex-1" />
                <Link to="/order-history" className="inline-flex items-center gap-1 text-sm font-semibold text-brand-secondary">
                    {stats?.handedOverToday ?? 0} handed over today · Order history <Icon name="arrow-right" size={16} />
                </Link>
                <Badge tone={connected ? "success" : "neutral"} dot size="sm">
                    {connected ? "Live" : "Reconnecting…"}
                </Badge>
            </div>

            {error && (
                <Alert tone="danger" title="Not done">
                    {error}
                </Alert>
            )}

            {/* Board */}
            {board.isError ? (
                <EmptyState
                    state="error"
                    title="Couldn't load live orders"
                    description={errorMessage(board.error)}
                    actionLabel="Try again"
                    actionIcon="refresh"
                    onAction={() => void board.refetch()}
                    variant="card"
                />
            ) : (
                <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
                    {COLUMNS.map((column) => {
                        const columnCards = visible.filter((card) => card.stage === column.stage);
                        const canDrop = dragging ? dropAction(dragging, column.stage) !== null : false;

                        return (
                            <section
                                key={column.stage}
                                aria-label={column.title}
                                className={cx(
                                    "flex min-w-0 flex-col gap-3 rounded-xl bg-tertiary p-4 transition duration-100 ease-linear",
                                    canDrop && "ring-2 ring-brand",
                                    canDrop && dropTarget === column.stage && "bg-brand-primary",
                                )}
                                onDragOver={(event) => {
                                    if (canDrop) {
                                        event.preventDefault();
                                        setDropTarget(column.stage);
                                    }
                                }}
                                onDragLeave={() => setDropTarget(null)}
                                onDrop={(event) => {
                                    event.preventDefault();
                                    const action = dragging && dropAction(dragging, column.stage);
                                    if (dragging && action) run(action, dragging);
                                    setDragging(null);
                                    setDropTarget(null);
                                }}
                            >
                                <div className="flex items-start justify-between gap-2 px-1">
                                    <div>
                                        <h2 className="flex items-center gap-2 text-base font-semibold text-primary">
                                            <span className={cx("size-2 rounded-full", column.dot)} aria-hidden="true" />
                                            {column.title}
                                        </h2>
                                        <p className="text-xs text-tertiary">{column.subtitle}</p>
                                    </div>
                                    <span className="text-sm text-tertiary tabular-nums">{columnCards.length}</span>
                                </div>

                                <div className="flex max-h-[34rem] flex-col gap-3 overflow-y-auto pr-1">
                                    {board.isPending ? (
                                        <div className="h-40 animate-pulse rounded-xl bg-primary" />
                                    ) : columnCards.length === 0 ? (
                                        <p className="rounded-xl border border-dashed border-primary p-6 text-center text-sm text-tertiary">
                                            {query || channel !== "all" || attention !== "none" ? "No orders match." : column.empty}
                                        </p>
                                    ) : (
                                        columnCards.map((card) => (
                                            <OrderTile
                                                key={card.id}
                                                card={card}
                                                now={now}
                                                busy={actions.isPending && actions.variables?.card.id === card.id}
                                                onAccept={() => run("accept", card)}
                                                onReject={() => {
                                                    setRejectReason(REJECT_REASONS[0]!);
                                                    setRejecting(card);
                                                }}
                                                onReady={() => run("ready", card)}
                                                onHandOver={() => run("handover", card)}
                                                onOpen={() => navigate(`/pos-billing?order=${card.id}`)}
                                                onDragStart={() => setDragging(card)}
                                                onDragEnd={() => {
                                                    setDragging(null);
                                                    setDropTarget(null);
                                                }}
                                            />
                                        ))
                                    )}
                                </div>
                            </section>
                        );
                    })}
                </div>
            )}

            {/* Below the board */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                <Panel title="Kitchen load" subtitle="Items cooking per station">
                    {(board.data?.kitchenLoad.length ?? 0) === 0 ? (
                        <p className="py-4 text-sm text-tertiary">The kitchen is clear. Stations show here while dishes are cooking.</p>
                    ) : (
                        <div className="flex flex-col gap-4">
                            {board.data!.kitchenLoad.map((station) => {
                                const share = station.items / station.capacity;
                                return (
                                    <ProgressBar
                                        key={station.station}
                                        label={station.name}
                                        valueLabel={`${station.items} of ${station.capacity} capacity`}
                                        value={Math.min(station.items, station.capacity)}
                                        max={station.capacity}
                                        tone={share >= 1 ? "danger" : share >= 0.75 ? "warning" : "success"}
                                    />
                                );
                            })}
                        </div>
                    )}
                </Panel>

                <Panel title="By channel" subtitle="Open orders and target time">
                    <div className="flex flex-col divide-y divide-secondary">
                        {(board.data?.channels ?? []).map((entry) => {
                            const open = countIn(entry.group);
                            const late = cards.filter((card) => card.channelGroup === entry.group && card.late).length;
                            return (
                                <div key={entry.group} className="flex items-center justify-between gap-2 py-3 text-sm">
                                    <span className="font-medium text-primary">{GROUP_LABEL[entry.group]}</span>
                                    <span className="text-tertiary">
                                        {open} open · <span className={late > 0 ? "text-error-primary" : undefined}>{late} late</span> · target {entry.targetMinutes} min
                                    </span>
                                </div>
                            );
                        })}
                    </div>
                </Panel>

                <Panel title="Today so far" subtitle="Since the start of the business day">
                    <div className="flex flex-col divide-y divide-secondary">
                        <TodayRow label="Handed over" value={board.data?.today.handedOver ?? 0} />
                        <TodayRow label="Rejected" value={board.data?.today.rejected ?? 0} tone="warning" />
                        <TodayRow label="Cancelled" value={board.data?.today.cancelled ?? 0} tone="warning" />
                        <TodayRow label="Allergy orders open" value={cards.filter((card) => card.allergyNote?.trim()).length} />
                    </div>
                </Panel>
            </div>

            <RdsModal
                isOpen={rejecting !== null}
                onClose={() => setRejecting(null)}
                title={`Reject ${rejecting?.number ?? ""}`}
                subtitle="The guest sees this reason on their phone."
                icon="x"
                size="sm"
                footer={[
                    <Button key="cancel" variant="secondary" onClick={() => setRejecting(null)}>
                        Keep order
                    </Button>,
                    <Button
                        key="reject"
                        variant="danger"
                        onClick={() => {
                            if (rejecting) run("reject", rejecting, rejectReason);
                            setRejecting(null);
                        }}
                    >
                        Reject order
                    </Button>,
                ]}
            >
                <ChipSelect label="Reason" items={REJECT_REASONS} value={rejectReason} onChange={(value: string) => setRejectReason(value)} />
            </RdsModal>
        </div>
    );
};

/** One number in the stats strip. */
const Stat = ({ label, value, caption, tone, action, loading }: { label: string; value: string; caption: string; tone?: "danger"; action?: React.ReactNode; loading?: boolean }) => (
    <div className="flex flex-col gap-1 px-4 first:pl-0">
        <span className="text-sm text-tertiary">{label}</span>
        {loading ? (
            <span className="h-7 w-16 animate-pulse rounded bg-tertiary" />
        ) : (
            <span className="flex items-baseline gap-3">
                <span className={cx("text-2xl font-semibold tabular-nums", tone === "danger" ? "text-error-primary" : "text-primary")}>{value}</span>
                {action}
            </span>
        )}
        <span className="truncate text-xs text-tertiary">{caption}</span>
    </div>
);

/** A white panel below the board. */
const Panel = ({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) => (
    <section className="flex flex-col gap-4 rounded-xl border border-secondary bg-primary p-6 shadow-sm">
        <div>
            <h2 className="text-base font-semibold text-primary">{title}</h2>
            <p className="text-sm text-tertiary">{subtitle}</p>
        </div>
        {children}
    </section>
);

/** A row of "Today so far". */
const TodayRow = ({ label, value, tone }: { label: string; value: number; tone?: "warning" }) => (
    <div className="flex items-center justify-between py-3 text-sm">
        <span className="text-secondary">{label}</span>
        <span className={cx("text-lg font-semibold tabular-nums", tone === "warning" && value > 0 ? "text-warning-primary" : "text-primary")}>{value}</span>
    </div>
);

interface OrderTileProps {
    card: LiveCard;
    now: number;
    busy: boolean;
    onAccept: () => void;
    onReject: () => void;
    onReady: () => void;
    onHandOver: () => void;
    onOpen: () => void;
    onDragStart: () => void;
    onDragEnd: () => void;
}

/**
 * One order on the board: number, channel, age, who/where, late badge,
 * dishes, note, total and the button that moves it on.
 */
const OrderTile = ({ card, now, busy, onAccept, onReject, onReady, onHandOver, onOpen, onDragStart, onDragEnd }: OrderTileProps) => {
    const [menuOpen, setMenuOpen] = useState(false);
    const age = minutesSince(card.placedAt, now);
    const draggable = (card.stage === "new" && card.kind === "qr") || card.stage === "cooking";
    const meta = [card.tableName ? `Table ${card.tableName}` : null, card.guestName, card.staffName].filter(Boolean).join(" · ");

    return (
        <article
            draggable={draggable}
            onDragStart={(event) => {
                event.dataTransfer.effectAllowed = "move";
                onDragStart();
            }}
            onDragEnd={onDragEnd}
            className={cx(
                "flex flex-col gap-3 rounded-xl border bg-primary p-4 shadow-xs",
                card.late ? "border-error" : "border-secondary",
                draggable && "cursor-grab active:cursor-grabbing",
                busy && "opacity-60",
            )}
            aria-label={`${card.number}, ${CHANNEL_LABEL[card.channel]}, ${age} minutes`}
        >
            <div className="flex items-center gap-2">
                <span className="text-lg font-semibold text-primary tabular-nums">{card.number}</span>
                <Badge variant="outline" size="sm">
                    {CHANNEL_LABEL[card.channel]}
                </Badge>
                {card.paid && (
                    <Badge tone="success" size="sm">
                        Paid
                    </Badge>
                )}
                <span className="flex-1" />
                <span className={cx("text-sm tabular-nums", card.late ? "font-semibold text-error-primary" : "text-tertiary")}>{age} min</span>
                <div className="relative">
                    <Button size="sm" variant="ghost" icon="more-horizontal" label="More" onClick={() => setMenuOpen((open) => !open)} />
                    {menuOpen && (
                        <div className="absolute top-full right-0 z-10 mt-1 w-48 rounded-lg border border-secondary bg-primary p-1 shadow-lg" onMouseLeave={() => setMenuOpen(false)}>
                            {card.kind === "order" ? (
                                <MenuButton label="Open in POS billing" onClick={onOpen} />
                            ) : (
                                <>
                                    <MenuButton label="Accept order" onClick={onAccept} />
                                    <MenuButton label="Reject order" onClick={onReject} />
                                </>
                            )}
                            {card.stage === "cooking" && <MenuButton label="Mark ready" onClick={onReady} />}
                            {card.stage === "ready" && <MenuButton label="Mark handed over" onClick={onHandOver} />}
                        </div>
                    )}
                </div>
            </div>

            {meta && <p className="-mt-1 text-sm text-tertiary">{meta}</p>}

            {(card.late || card.allergyNote) && (
                <div className="flex flex-wrap gap-2">
                    {card.late && (
                        <Badge tone="danger" icon="clock" size="sm">
                            {card.stage === "new" ? `Waiting · +${card.lateByMinutes} min` : `Late · +${card.lateByMinutes} min`}
                        </Badge>
                    )}
                    {card.allergyNote && (
                        <Badge tone="warning" icon="alert-triangle" size="sm">
                            {`Allergy: ${card.allergyNote}`}
                        </Badge>
                    )}
                </div>
            )}

            <ul className="flex flex-col gap-1 text-sm text-primary">
                {card.items.map((item, index) => (
                    <li key={index}>
                        {item.quantity}× {item.name}
                    </li>
                ))}
            </ul>

            {card.note && <p className="text-sm text-tertiary italic">“{card.note}”</p>}

            <div className="flex items-center gap-2 border-t border-secondary pt-3">
                <span className="text-base font-semibold text-primary tabular-nums">{money(card.total)}</span>
                <span className="flex-1" />
                {card.stage === "new" && card.kind === "qr" && (
                    <>
                        <Button size="sm" variant="ghost" disabled={busy} onClick={onReject}>
                            Reject
                        </Button>
                        <Button size="sm" disabled={busy} onClick={onAccept}>
                            Accept
                        </Button>
                    </>
                )}
                {card.stage === "cooking" && (
                    <Button size="sm" variant="secondary" disabled={busy} onClick={onReady}>
                        Mark ready
                    </Button>
                )}
                {card.stage === "ready" && (
                    <Button size="sm" variant="secondary" disabled={busy} onClick={onHandOver}>
                        Handed over
                    </Button>
                )}
            </div>
        </article>
    );
};

/** An item in a card's "···" menu. */
const MenuButton = ({ label, onClick }: { label: string; onClick: () => void }) => (
    <button type="button" className="w-full rounded-md px-3 py-2 text-left text-sm text-primary hover:bg-primary_hover" onClick={onClick}>
        {label}
    </button>
);
