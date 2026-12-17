import { useMemo, useState } from "react";
import { Alert, Badge, Button, EmptyState, OrderCard, PageHeader, StatCard, Tabs } from "@morfikos/design-system";
import { useMe } from "@/features/auth/api";
import { useNow } from "@/hooks/use-now";
import { ApiError } from "@/lib/api";
import { formatElapsed } from "@/lib/format";
import { useAuthStore } from "@/stores/auth-store";
import { type KitchenTicket, type KitchenTicketStatus, useBumpTicket, useKitchenStream, useKitchenTickets } from "./api";

/** The board's columns, in the order a ticket moves through them. */
const COLUMNS: { status: KitchenTicketStatus; title: string; empty: string }[] = [
    { status: "open", title: "New", empty: "New KOTs land here." },
    { status: "in_progress", title: "Preparing", empty: "Tickets you've started show here." },
    { status: "ready", title: "Ready", empty: "Finished tickets wait here for pickup." },
];

/** What the bump button does at each step. */
const NEXT_ACTION: Record<KitchenTicketStatus, string | null> = {
    open: "Start",
    in_progress: "Mark ready",
    ready: "Served",
    served: null,
};

const CHANNEL_LABELS: Record<string, string> = { dine_in: "Dine-in", takeaway: "Takeaway", delivery: "Delivery" };

/** Roles that can only watch the board (bumping is for the kitchen). */
const VIEW_ONLY_ROLES = ["waiter"];

/**
 * One dish as a line on the ticket: "2 × Dal Makhani (Large) + Butter — less spicy".
 *
 * @param item - The ticket item.
 * @returns The line text.
 */
function itemLine(item: KitchenTicket["items"][number]): string {
    let line = `${item.qty} × ${item.name}`;

    if (item.variantName) line += ` (${item.variantName})`;
    if (item.addons.length > 0) line += ` + ${item.addons.join(", ")}`;
    if (item.note) line += ` — ${item.note}`;
    if (item.ready) line += " · ready";

    return line;
}

/**
 * The line under the ticket number: where it goes and which order/round it is.
 *
 * @param ticket - The ticket.
 * @param showStation - Whether to name the station (when all stations are shown).
 * @returns e.g. "Table T2 · Tandoor · SMB-261204-001 · Round 2".
 */
function ticketMeta(ticket: KitchenTicket, showStation: boolean): string {
    const where = ticket.tableName ? `Table ${ticket.tableName}` : (ticket.customerName ?? CHANNEL_LABELS[ticket.channel] ?? "Counter");
    const parts = showStation ? [where, ticket.stationName, ticket.orderNumber] : [where, ticket.orderNumber];

    if (ticket.roundNo > 1) parts.push(`Round ${ticket.roundNo}`);
    if (ticket.rushed) parts.unshift("⚡ RUSHED · do this first");

    return parts.join(" · ");
}

/**
 * Allergy and order notes, shown in red on the ticket.
 *
 * @param ticket - The ticket.
 * @returns The note, or undefined when there is none.
 */
function ticketNote(ticket: KitchenTicket): string | undefined {
    const allergens = [...new Set(ticket.items.flatMap((item) => item.allergens))];
    const parts = [
        ticket.allergyNote && `Allergy: ${ticket.allergyNote}`,
        allergens.length > 0 && `Contains ${allergens.join(", ").replace(/_/g, " ")}`,
        ticket.orderNote,
    ].filter(Boolean);

    return parts.length > 0 ? parts.join(" · ") : undefined;
}

/**
 * Kitchen display: every open ticket in New / Preparing / Ready columns,
 * filterable by station, updated live from the kitchen stream. Kitchen staff
 * move a ticket on with one tap; waiters can watch but not bump.
 */
export const KitchenPage = () => {
    const branchId = useAuthStore((state) => state.branchId);
    const { data: me } = useMe();
    const live = useKitchenStream(branchId);
    const { data, isPending, isError, error, refetch } = useKitchenTickets(branchId, live);
    const bump = useBumpTicket();
    const now = useNow(30_000);
    const [station, setStation] = useState("all");
    /** Tickets whose bump is still on its way to the server. */
    const [pending, setPending] = useState<string[]>([]);

    const bumpTicket = (ticketId: string) => {
        setPending((ids) => [...ids, ticketId]);
        bump.mutate(ticketId, { onSettled: () => setPending((ids) => ids.filter((id) => id !== ticketId)) });
    };

    const canBump = !VIEW_ONLY_ROLES.includes(me?.user.role ?? "");
    const stations = data?.stations ?? [];
    // If the chosen station has no tickets left, fall back to all stations.
    const activeStation = station === "all" || stations.some((entry) => entry.station === station) ? station : "all";

    const tickets = useMemo(
        () => stations.filter((entry) => activeStation === "all" || entry.station === activeStation).flatMap((entry) => entry.tickets),
        [stations, activeStation],
    );

    const byStatus = (status: KitchenTicketStatus) =>
        tickets.filter((ticket) => ticket.status === status).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const lateCount = tickets.filter((ticket) => ticket.late).length;

    if (!branchId) {
        return (
            <div className="p-6 lg:p-8">
                <EmptyState state="locked" title="No branch selected" description="Your account isn't linked to a branch yet. Ask your manager to add you to one." variant="card" />
            </div>
        );
    }

    const bumpError = bump.error instanceof ApiError ? bump.error.message : bump.error ? "Couldn't update the ticket. Try again." : null;

    return (
        <div className="flex flex-col gap-6 p-6 lg:p-8">
            <PageHeader
                eyebrow="Kitchen display"
                title="Kitchen"
                subtitle="Live tickets from POS and QR orders, oldest first."
                actions={
                    <>
                        <Badge tone={live ? "success" : "neutral"} dot>
                            {live ? "Live" : "Reconnecting…"}
                        </Badge>
                        <Button variant="secondary" icon="refresh" onClick={() => void refetch()}>
                            Refresh
                        </Button>
                    </>
                }
            />

            {stations.length > 1 && (
                <Tabs
                    variant="soft"
                    value={activeStation}
                    onChange={setStation}
                    items={[
                        { value: "all", label: "All stations", count: data?.total ?? 0 },
                        ...stations.map((entry) => ({ value: entry.station, label: entry.name, count: entry.totalTickets })),
                    ]}
                />
            )}

            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <StatCard label="New" icon="bell" loading={isPending} value={String(byStatus("open").length)} caption="Waiting to be started" />
                <StatCard label="Preparing" icon="clock" loading={isPending} value={String(byStatus("in_progress").length)} caption="On the stove" />
                <StatCard label="Ready" icon="check-circle" loading={isPending} value={String(byStatus("ready").length)} caption="Waiting for pickup" />
                <StatCard label="Late" icon="alert-triangle" loading={isPending} value={String(lateCount)} caption={lateCount > 0 ? "Past their prep time" : "Everything on time"} />
            </div>

            {bumpError && (
                <Alert tone="danger" title="Ticket not updated">
                    {bumpError}
                </Alert>
            )}

            {isError ? (
                <EmptyState
                    state="error"
                    title="Couldn't load tickets"
                    description={error instanceof ApiError ? error.message : "Check your connection and try again."}
                    actionLabel="Try again"
                    actionIcon="refresh"
                    onAction={() => void refetch()}
                    variant="card"
                />
            ) : isPending ? (
                <EmptyState state="loading" title="Loading tickets" variant="plain" />
            ) : tickets.length === 0 ? (
                <EmptyState
                    icon="receipt"
                    title="No tickets right now"
                    description="When a waiter sends a KOT or a guest orders by QR, it appears here instantly."
                    variant="dashed"
                />
            ) : (
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
                    {COLUMNS.map((column) => {
                        const columnTickets = byStatus(column.status);

                        return (
                            <section key={column.status} aria-label={column.title} className="flex min-w-0 flex-col gap-4">
                                <div className="flex items-center gap-2">
                                    <h2 className="text-lg font-semibold text-primary">{column.title}</h2>
                                    <Badge size="sm">{columnTickets.length}</Badge>
                                </div>

                                {columnTickets.length === 0 ? (
                                    <p className="rounded-xl border border-dashed border-primary p-6 text-center text-sm text-tertiary">{column.empty}</p>
                                ) : (
                                    columnTickets.map((ticket) => {
                                        const action = NEXT_ACTION[ticket.status];
                                        const isBumping = pending.includes(ticket.id);

                                        return (
                                            <OrderCard
                                                key={ticket.id}
                                                variant="kitchen"
                                                orderId={`#${ticket.kotNumber}`}
                                                channel={CHANNEL_LABELS[ticket.channel] ?? ticket.channel}
                                                status={ticket.late ? "late" : ticket.status === "open" ? "new" : ticket.status === "in_progress" ? "preparing" : "ready"}
                                                timer={formatElapsed(ticket.createdAt, now)}
                                                meta={ticketMeta(ticket, activeStation === "all")}
                                                items={ticket.items.map(itemLine)}
                                                note={ticketNote(ticket)}
                                                actions={
                                                    canBump && action ? (
                                                        <Button
                                                            variant="secondary"
                                                            icon={ticket.status === "ready" ? "check" : ticket.status === "open" ? "arrow-right" : "check-circle"}
                                                            loading={isBumping}
                                                            disabled={isBumping}
                                                            onClick={() => bumpTicket(ticket.id)}
                                                        >
                                                            {action}
                                                        </Button>
                                                    ) : undefined
                                                }
                                            />
                                        );
                                    })
                                )}
                            </section>
                        );
                    })}
                </div>
            )}
        </div>
    );
};
