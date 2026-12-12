import { Badge, Button, Select } from "@morfikos/design-system";
import { cx } from "@/utils/cx";
import type { LiveFloor, LiveTable } from "./api";
import { clockTime, duration, rupees, STATUS_LABEL, STATUS_TONE, tableNote } from "./format";

/** What the panel's buttons do; the page carries them out. */
export type TableAction =
    | "ask-bill"
    | "pos"
    | "seat"
    | "reserve"
    | "clean"
    | "block"
    | "unblock"
    | "show-qr"
    | "guests-arrived"
    | "cancel-reservation";

interface TablePanelProps {
    table: LiveTable;
    floorName: string;
    waiters: LiveFloor["waiters"];
    longStayMinutes: number;
    busy: TableAction | null;
    onAction: (action: TableAction) => void;
    onAssignWaiter: (waiterId: string | null) => void;
    onClose: () => void;
}

/** A label and value pair in the details grid. */
const Detail = ({ label, children }: { label: string; children: React.ReactNode }) => (
    <div className="flex flex-col gap-0.5">
        <span className="text-xs text-tertiary">{label}</span>
        <span className="text-sm text-primary">{children}</span>
    </div>
);

/**
 * The table panel from the design: status, seats, waiter, guests and
 * time, the running bill, and the actions for the table's state.
 */
export const TablePanel = ({ table, floorName, waiters, longStayMinutes, busy, onAction, onAssignWaiter, onClose }: TablePanelProps) => {
    const note = tableNote(table, longStayMinutes);
    const { order } = table;

    return (
        <aside className="flex flex-col gap-4 rounded-2xl border border-secondary bg-primary p-6 shadow-xs">
            <div className="flex items-start justify-between gap-2">
                <div className="flex flex-col gap-2">
                    <h2 className="text-xl font-semibold text-primary">Table {table.name}</h2>
                    <div className="flex flex-wrap gap-1.5">
                        <Badge tone={STATUS_TONE[table.status]} dot size="sm">
                            {STATUS_LABEL[table.status]}
                        </Badge>
                        {note && note.text !== STATUS_LABEL[table.status] && (
                            <Badge tone={note.tone === "danger" ? "danger" : note.tone === "warning" ? "warning" : "neutral"} size="sm">
                                {note.text}
                            </Badge>
                        )}
                    </div>
                </div>
                <Button variant="ghost" size="sm" icon="x" label="Close" onClick={onClose} />
            </div>

            <div className="grid grid-cols-2 gap-x-4 gap-y-3">
                <Detail label="Seats">
                    {table.seats} · {floorName}
                </Detail>
                <div className="flex flex-col gap-0.5">
                    <span className="text-xs text-tertiary">Waiter</span>
                    <Select
                        options={[{ value: "none", label: "Not assigned" }, ...waiters.map((waiter) => ({ value: waiter.id, label: waiter.name }))]}
                        value={table.waiter?.id ?? "none"}
                        onChange={(value) => onAssignWaiter(value === "none" ? null : value)}
                    />
                </div>
                {order ? (
                    <>
                        <Detail label="Guests">{order.guestCount ? `${order.guestCount} ${order.guestCount === 1 ? "guest" : "guests"}` : "Not noted"}</Detail>
                        <Detail label="Seated for">{duration(order.seatedMinutes)}</Detail>
                    </>
                ) : (
                    <>
                        <Detail label="Status">{STATUS_LABEL[table.status]}</Detail>
                        <Detail label="QR scans (30 days)">{table.qr.scans30d}</Detail>
                    </>
                )}
            </div>

            {order && (
                <div className="flex flex-col rounded-xl border border-secondary">
                    <ul className="flex max-h-60 flex-col divide-y divide-secondary overflow-y-auto px-3">
                        {order.items.length === 0 ? (
                            <li className="py-2.5 text-sm text-tertiary">No items yet</li>
                        ) : (
                            order.items.map((item, index) => (
                                <li key={index} className="flex justify-between gap-3 py-2.5 text-sm">
                                    <span className="text-primary">
                                        {item.quantity}× {item.name}
                                    </span>
                                    <span className="text-primary tabular-nums">{rupees(item.amount)}</span>
                                </li>
                            ))
                        )}
                    </ul>
                    <div className="flex justify-between border-t border-secondary px-3 py-3 font-semibold text-primary">
                        <span>Running bill</span>
                        <span className="tabular-nums">{rupees(order.amount)}</span>
                    </div>
                </div>
            )}

            {table.status === "reserved" && table.reservation && (
                <div className="rounded-xl bg-secondary p-3 text-sm">
                    <p className="font-semibold text-primary">Reserved for {clockTime(table.reservation.reservedFor)}</p>
                    <p className="text-tertiary">
                        {table.reservation.guestName} · {table.reservation.guests} {table.reservation.guests === 1 ? "guest" : "guests"}
                        {table.reservation.guestPhone ? ` · ${table.reservation.guestPhone}` : ""}
                    </p>
                    {table.reservation.note && <p className="mt-1 text-tertiary">{table.reservation.note}</p>}
                </div>
            )}

            {table.nextReservation && table.status !== "reserved" && (
                <p className="text-sm text-warning-primary">
                    Booked next {clockTime(table.nextReservation.reservedFor)} · {table.nextReservation.guestName}, {table.nextReservation.guests} guests
                </p>
            )}

            <div className={cx("grid gap-2", "grid-cols-2")}>
                {table.status === "eating" && (
                    <>
                        <Button icon="receipt" loading={busy === "ask-bill"} onClick={() => onAction("ask-bill")}>
                            Ask for the bill
                        </Button>
                        <Button variant="secondary" icon="arrow-right" onClick={() => onAction("pos")}>
                            Move / merge
                        </Button>
                        <Button variant="secondary" icon="users" onClick={() => onAction("pos")}>
                            Split bill
                        </Button>
                        <Button variant="ghost" icon="link" onClick={() => onAction("show-qr")}>
                            Show QR
                        </Button>
                    </>
                )}
                {table.status === "bill_asked" && (
                    <>
                        <Button icon="check" onClick={() => onAction("pos")}>
                            Mark paid & free
                        </Button>
                        <Button variant="secondary" icon="users" onClick={() => onAction("pos")}>
                            Split bill
                        </Button>
                        <Button variant="secondary" icon="arrow-right" onClick={() => onAction("pos")}>
                            Transfer bill
                        </Button>
                        <Button variant="ghost" icon="link" onClick={() => onAction("show-qr")}>
                            Show QR
                        </Button>
                    </>
                )}
                {table.status === "free" && (
                    <>
                        {table.needsCleaning && (
                            <Button icon="check" loading={busy === "clean"} onClick={() => onAction("clean")}>
                                Mark cleaned
                            </Button>
                        )}
                        <Button variant={table.needsCleaning ? "secondary" : "primary"} icon="users" onClick={() => onAction("seat")}>
                            Seat guests
                        </Button>
                        <Button variant="secondary" icon="calendar" onClick={() => onAction("reserve")}>
                            Reserve
                        </Button>
                        <Button variant="secondary" icon="x" loading={busy === "block"} onClick={() => onAction("block")}>
                            Block table
                        </Button>
                        <Button variant="ghost" icon="link" onClick={() => onAction("show-qr")}>
                            Show QR
                        </Button>
                    </>
                )}
                {table.status === "reserved" && (
                    <>
                        <Button icon="users" loading={busy === "guests-arrived"} onClick={() => onAction("guests-arrived")}>
                            Guests arrived · seat
                        </Button>
                        <Button variant="secondary" icon="x" loading={busy === "cancel-reservation"} onClick={() => onAction("cancel-reservation")}>
                            Cancel reservation
                        </Button>
                        <Button variant="ghost" icon="link" onClick={() => onAction("show-qr")}>
                            Show QR
                        </Button>
                    </>
                )}
                {table.status === "out_of_service" && (
                    <Button icon="refresh" loading={busy === "unblock"} onClick={() => onAction("unblock")}>
                        Back in service
                    </Button>
                )}
            </div>
        </aside>
    );
};

interface FloorNowProps {
    floorName: string;
    tables: LiveTable[];
    attention: LiveFloor["attention"];
    onOpen: (tableId: string) => void;
}

/** Seat-size groups for "Free now". */
const SEAT_GROUPS = [
    { label: "2 seats", match: (seats: number) => seats <= 2 },
    { label: "4 seats", match: (seats: number) => seats >= 3 && seats <= 4 },
    { label: "6 seats", match: (seats: number) => seats >= 5 && seats <= 6 },
    { label: "8+ seats", match: (seats: number) => seats >= 7 },
];

/**
 * "Floor now": occupancy, the tables that need attention, and which
 * free tables fit 2, 4 or 6 guests.
 */
export const FloorNow = ({ floorName, tables, attention, onOpen }: FloorNowProps) => {
    const occupied = tables.filter((table) => table.status === "eating" || table.status === "bill_asked").length;
    const free = tables.filter((table) => table.status === "free").length;
    const shownAttention = attention.filter((item) => tables.some((table) => table.id === item.tableId));

    const attentionText = (item: LiveFloor["attention"][number]) => {
        const table = tables.find((entry) => entry.id === item.tableId);
        if (item.kind === "long_stay" || item.kind === "bill_waiting" || item.kind === "guest_late") return `${item.label} · ${duration(item.minutes ?? 0)}`;
        if (item.kind === "booked_next" && table?.nextReservation) return `Booked next ${clockTime(table.nextReservation.reservedFor)}`;
        return item.label;
    };

    return (
        <aside className="flex flex-col gap-4 rounded-2xl border border-secondary bg-primary p-6 shadow-xs">
            <div>
                <h2 className="text-xl font-semibold text-primary">Floor now</h2>
                <p className="text-sm text-tertiary">
                    {floorName} · {occupied} occupied · {free} free
                </p>
            </div>

            <div className="flex flex-col">
                <span className="mb-1 text-sm font-semibold text-secondary">Needs attention</span>
                {shownAttention.length === 0 ? (
                    <p className="border-t border-secondary py-3 text-sm text-tertiary">All good right now.</p>
                ) : (
                    <ul className="flex flex-col divide-y divide-secondary border-t border-secondary">
                        {shownAttention.map((item) => (
                            <li key={`${item.tableId}-${item.kind}`} className="flex items-center justify-between gap-3 py-3">
                                <div>
                                    <p className="font-semibold text-primary">{item.tableName}</p>
                                    <p className={cx("text-sm", item.kind === "long_stay" ? "text-error-primary" : "text-warning-primary")}>{attentionText(item)}</p>
                                </div>
                                <Button size="sm" variant="secondary" onClick={() => onOpen(item.tableId)}>
                                    Open
                                </Button>
                            </li>
                        ))}
                    </ul>
                )}
            </div>

            <div className="flex flex-col gap-2 border-t border-secondary pt-3">
                <span className="text-sm font-semibold text-secondary">Free now</span>
                {SEAT_GROUPS.filter((group) => group.label !== "8+ seats" || tables.some((table) => group.match(table.seats))).map((group) => {
                    const matches = tables.filter((table) => table.status === "free" && group.match(table.seats));
                    return (
                        <div key={group.label} className="flex justify-between gap-3 text-sm">
                            <span className="text-primary">{group.label}</span>
                            <span className="text-right text-tertiary">
                                {matches.length === 0 ? "None free" : matches.map((table) => (table.needsCleaning ? `${table.name} (cleaning)` : table.name)).join(", ")}
                            </span>
                        </div>
                    );
                })}
            </div>
        </aside>
    );
};
