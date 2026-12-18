import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Badge, Button, Icon } from "@morfikos/design-system";
import { Link } from "react-router";
import { type Booking, type BookingStatus, type ReservationBoard, SPAN, T0, STATUS_LABEL, dayInfo, tl, weekNumber } from "./api";

const H = 56;
const PX = (minutes: number) => Math.round(((minutes - T0) / 60) * H);
const COLOR: Partial<Record<BookingStatus, string>> = { booked: "rv-c-primary", pending: "rv-c-warning", arrived: "rv-c-warning", seated: "rv-c-success", left: "rv-c-muted" };
const WEEK_COLOR: Partial<Record<BookingStatus, string>> = { booked: "rv-c-primary", pending: "rv-c-warning", arrived: "rv-c-warning", seated: "rv-c-success", left: "rv-c-ink" };

export const LEGEND = [
    { l: "Confirmed", c: "rv-c-primary" },
    { l: "Pending / arrived", c: "rv-c-warning" },
    { l: "Seated", c: "rv-c-success" },
    { l: "Now", c: "rv-c-danger" },
];

export const Legend = ({ hint, children }: { hint: string; children?: React.ReactNode }) => (
    <div className="rv-noprint" style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center" }}>
        {LEGEND.map((item) => (
            <span key={item.l} className="rds-t-caption rds-c-muted" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <span className={`rv-legend ${item.c}`} />
                {item.l}
            </span>
        ))}
        <span className="rds-t-caption rds-c-muted">{hint}</span>
        {children}
    </div>
);

/**
 * Press-and-drag on a booking: a short press is a click, a drag drops it
 * where the pointer is released.
 */
function useDrag(onClick: (id: string) => void, onDrop: (id: string, x: number, y: number, grab: { dx: number; dy: number }) => void) {
    const [dragId, setDragId] = useState<string | null>(null);
    const state = useRef<{ id: string; x: number; y: number; dx: number; dy: number; moved: boolean } | null>(null);

    const start = (id: string) => (event: ReactPointerEvent<HTMLElement>) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        const rect = event.currentTarget.getBoundingClientRect();
        state.current = { id, x: event.clientX, y: event.clientY, dx: event.clientX - rect.left, dy: event.clientY - rect.top, moved: false };
        const move = (e: PointerEvent) => {
            const current = state.current;
            if (current && !current.moved && Math.abs(e.clientX - current.x) + Math.abs(e.clientY - current.y) > 6) {
                current.moved = true;
                setDragId(current.id);
            }
        };
        const up = (e: PointerEvent) => {
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
            const current = state.current;
            state.current = null;
            setDragId(null);
            if (!current) return;
            if (!current.moved) return onClick(current.id);
            onDrop(current.id, e.clientX, e.clientY, { dx: current.dx, dy: current.dy });
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
    };
    return { dragId, start };
}

// ─── Week ──────────────────────────────────────────────────────────────

interface WeekProps {
    board: ReservationBoard;
    week: number;
    day: number;
    bookings: Booking[];
    onPrev: () => void;
    onNext: () => void;
    onToday: () => void;
    onPickDay: (offset: number) => void;
    onEmpty: (offset: number, minutes: number) => void;
    onOpen: (booking: Booking) => void;
    onMove: (booking: Booking, offset: number, minutes: number) => void;
}

export const WeekCalendar = ({ board, week, day, bookings, onPrev, onNext, onToday, onPickDay, onEmpty, onOpen, onMove }: WeekProps) => {
    const byId = new Map(bookings.map((booking) => [booking.id, booking]));
    const { dragId, start } = useDrag(
        (id) => byId.get(id) && onOpen(byId.get(id)!),
        (id, x, y, grab) => {
            const booking = byId.get(id);
            const column = document.elementFromPoint(x, y)?.closest<HTMLElement>(".rv-daycol[data-day]");
            if (!booking || !column) return;
            const rect = column.getBoundingClientRect();
            onMove(booking, Number(column.dataset.day), T0 + ((y - grab.dy - rect.top) / H) * 60);
        },
    );

    const days = Array.from({ length: 7 }, (_, i) => {
        const offset = week * 7 + i;
        const info = dayInfo(board.today, offset);
        const events = bookings.filter((booking) => booking.date === info.date && booking.status !== "cancelled" && booking.status !== "no_show").sort((a, b) => a.time - b.time || b.dur - a.dur);

        // Overlapping bookings share the column (2 lanes, then "+N more").
        const placed: { booking: Booking; lane: number; lanes: number }[] = [];
        const more: { top: number; label: string }[] = [];
        let cluster: { booking: Booking; lane: number }[] = [];
        let clusterEnd = -1;
        const laneEnds: number[] = [];
        const flush = () => {
            const lanes = Math.min(2, Math.max(1, ...cluster.map((entry) => entry.lane + 1)));
            const hidden = cluster.filter((entry) => entry.lane >= 2);
            cluster.filter((entry) => entry.lane < 2).forEach((entry) => placed.push({ ...entry, lanes }));
            if (hidden.length) more.push({ top: PX(Math.min(...hidden.map((entry) => entry.booking.time))) + 2, label: `+${hidden.length} more` });
            cluster = [];
        };
        for (const booking of events) {
            if (booking.time >= clusterEnd && cluster.length) {
                flush();
                laneEnds.length = 0;
            }
            let lane = laneEnds.findIndex((end) => end <= booking.time);
            if (lane < 0) {
                lane = laneEnds.length;
                laneEnds.push(0);
            }
            laneEnds[lane] = booking.time + booking.dur;
            cluster.push({ booking, lane });
            clusterEnd = Math.max(clusterEnd, booking.time + booking.dur);
        }
        if (cluster.length) flush();
        const covers = events.reduce((sum, booking) => sum + booking.guests, 0);
        return { offset, info, events, placed, more, sub: events.length ? `${events.length} · ${covers} covers` : "No bookings" };
    });

    const first = dayInfo(board.today, week * 7);
    const last = dayInfo(board.today, week * 7 + 6);
    const badge = dayInfo(board.today, day >= week * 7 && day < week * 7 + 7 ? day : week * 7);
    const total = days.reduce((sum, entry) => sum + entry.events.length, 0);
    const hours = Array.from({ length: 11 }, (_, i) => {
        const hour = 12 + i;
        return { l: `${hour % 12 || 12} ${hour < 12 ? "AM" : "PM"}`, top: i * H + (i === 0 ? 8 : 0) };
    });

    return (
        <>
            <div className="rv-cal">
                <div className="rv-calhead">
                    <div className="rv-datebadge">
                        <span className="m">{badge.mon.toUpperCase()}</span>
                        <span className="n">{badge.dt}</span>
                    </div>
                    <div className="rds-stack-0 rds-grow" style={{ gap: 2 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            <span className="rds-t-title">
                                {first.month} {first.year}
                            </span>
                            <Badge variant="outline" size="sm">
                                {`Week ${weekNumber(first.date)}`}
                            </Badge>
                        </div>
                        <span className="rds-t-small rds-c-muted">
                            {first.mon} {first.dt} – {last.mon} {last.dt}, {last.year}
                        </span>
                    </div>
                    <span className="rds-t-small rds-c-muted">{total} bookings this week</span>
                    <div className="rv-seg">
                        <Button variant="ghost" size="sm" icon="chevron-left" label="Previous week" onClick={onPrev} />
                        <Button variant="ghost" size="sm" onClick={onToday}>
                            Today
                        </Button>
                        <Button variant="ghost" size="sm" icon="chevron-right" label="Next week" onClick={onNext} />
                    </div>
                </div>
                <div className="rv-wk-head">
                    <span />
                    {days.map((entry) => (
                        <div key={entry.offset} className={`rv-wk-dh ${entry.offset === day ? "sel" : ""}`} onClick={() => onPickDay(entry.offset)}>
                            <span className="rds-t-caption rds-c-muted" style={{ fontWeight: 600 }}>
                                {entry.info.dow.toUpperCase()}
                            </span>
                            <span className={`rv-dnum ${entry.offset === 0 ? "today" : ""}`}>{entry.info.dt}</span>
                            <span className="rds-t-caption rds-c-muted">{entry.sub}</span>
                        </div>
                    ))}
                </div>
                <div className="rv-wk-body">
                    <div className="rv-wk-gut">
                        {hours.map((hour) => (
                            <span key={hour.l} style={{ top: hour.top }}>
                                {hour.l}
                            </span>
                        ))}
                    </div>
                    {days.map((entry) => (
                        <div
                            key={entry.offset}
                            className={`rv-daycol ${entry.offset === day ? "sel" : ""}`}
                            data-day={entry.offset}
                            onPointerDown={(event) => {
                                if (event.target !== event.currentTarget) return;
                                const rect = event.currentTarget.getBoundingClientRect();
                                onEmpty(entry.offset, T0 + ((event.clientY - rect.top) / H) * 60 - 15);
                            }}
                        >
                            {entry.offset === 0 && board.nowMinutes >= T0 && board.nowMinutes <= T0 + SPAN && <div className="rv-wk-now" style={{ top: PX(board.nowMinutes) }} />}
                            {entry.placed.map(({ booking, lane, lanes }) => (
                                <div
                                    key={booking.id}
                                    className={`rv-ev ${WEEK_COLOR[booking.status] ?? "rv-c-primary"}`}
                                    title={`${booking.name} · ${tl(booking.time)}–${tl(booking.time + booking.dur)} · ${booking.guests} guests · ${booking.table || "Any table"} · ${STATUS_LABEL[booking.status]}`}
                                    onPointerDown={start(booking.id)}
                                    style={{
                                        top: PX(booking.time) + 1,
                                        height: Math.max(26, Math.round((booking.dur / 60) * H) - 3),
                                        left: `calc(${((lane / lanes) * 100).toFixed(2)}% + 2px)`,
                                        width: `calc(${(100 / lanes).toFixed(2)}% - 4px)`,
                                        opacity: dragId === booking.id ? 0.4 : booking.status === "left" ? 0.6 : 1,
                                    }}
                                >
                                    <span className="rv-ev-t">{booking.name}</span>
                                    <span className="rv-ev-s">
                                        {tl(booking.time).replace(/ (am|pm)$/, "")}–{tl(booking.time + booking.dur)}
                                    </span>
                                    <span className="rv-ev-s">
                                        {booking.guests} guests · {booking.table || "Any table"}
                                        {booking.occasion ? ` · ${booking.occasion}` : ""}
                                    </span>
                                </div>
                            ))}
                            {entry.more.map((item) => (
                                <span key={item.top} className="rv-more" style={{ top: item.top }} onPointerDown={(event) => (event.stopPropagation(), onPickDay(entry.offset))}>
                                    {item.label}
                                </span>
                            ))}
                        </div>
                    ))}
                </div>
            </div>
            <Legend hint="Drag a booking to another day or time · click it to edit · click an empty slot to book · click a date for that day’s list" />
        </>
    );
};

// ─── By table ──────────────────────────────────────────────────────────

interface TimelineProps {
    board: ReservationBoard;
    date: string;
    isToday: boolean;
    bookings: Booking[];
    onEmpty: (tableId: string, minutes: number) => void;
    onOpen: (booking: Booking) => void;
    onMove: (booking: Booking, tableId: string, minutes: number) => void;
}

export const TableTimeline = ({ board, date, isToday, bookings, onEmpty, onOpen, onMove }: TimelineProps) => {
    const byId = new Map(bookings.map((booking) => [booking.id, booking]));
    const position = (track: HTMLElement, x: number) => {
        const rect = track.getBoundingClientRect();
        return T0 + ((x - rect.left) / rect.width) * SPAN;
    };
    const { dragId, start } = useDrag(
        (id) => byId.get(id) && onOpen(byId.get(id)!),
        (id, x, y, grab) => {
            const booking = byId.get(id);
            const track = document.elementFromPoint(x, y)?.closest<HTMLElement>(".rv-track[data-tbl]");
            if (!booking || !track) return;
            onMove(booking, track.dataset.tbl!, position(track, x - grab.dx));
        },
    );
    const live = bookings.filter((booking) => booking.date === date && booking.status !== "cancelled" && booking.status !== "no_show");
    const hours = Array.from({ length: 11 }, (_, i) => {
        const hour = 12 + i;
        return { l: `${hour % 12 || 12}${hour < 12 ? " am" : " pm"}`, left: (((i + 0.5) / 11) * 100).toFixed(2) };
    });

    return (
        <>
            <div className="rv-wrap">
                <div style={{ minWidth: 980 }}>
                    <div className="rv-tl-row rv-head">
                        <span className="rds-t-small rv-th">Table</span>
                        <div className="rv-track rv-track-head">
                            {hours.map((hour) => (
                                <span key={hour.l} className="rds-t-caption rds-c-muted" style={{ position: "absolute", left: `${hour.left}%`, top: "50%", transform: "translate(-50%, -50%)" }}>
                                    {hour.l}
                                </span>
                            ))}
                        </div>
                        <span className="rds-t-small rv-th" style={{ textAlign: "right" }}>
                            Bookings
                        </span>
                    </div>
                    {board.tables.map((table) => {
                        const items = live.filter((booking) => booking.tableIds.includes(table.id)).sort((a, b) => a.time - b.time);
                        return (
                            <div key={table.id} className="rv-tl-row">
                                <div className="rds-stack-0">
                                    <span className="rds-t-heading">{table.name}</span>
                                    <span className="rds-t-caption rds-c-muted">
                                        {table.seats} seats{table.outOfService ? " · out of service" : ""}
                                    </span>
                                </div>
                                <div
                                    className="rv-track"
                                    data-tbl={table.id}
                                    onPointerDown={(event) => {
                                        if (event.target !== event.currentTarget) return;
                                        onEmpty(table.id, position(event.currentTarget, event.clientX) - 30);
                                    }}
                                >
                                    {isToday && <span className="rv-now" style={{ left: `${(((board.nowMinutes - T0) / SPAN) * 100).toFixed(2)}%` }} />}
                                    {items.map((booking) => (
                                        <div
                                            key={booking.id}
                                            className={`rv-blk ${COLOR[booking.status] ?? "rv-c-muted"}`}
                                            title={`${tl(booking.time)}–${tl(booking.time + booking.dur)} · ${booking.name} · ${booking.guests} guests · ${STATUS_LABEL[booking.status]}`}
                                            onPointerDown={start(booking.id)}
                                            style={{
                                                left: `${Math.max(0, ((booking.time - T0) / SPAN) * 100).toFixed(2)}%`,
                                                width: `${((booking.dur / SPAN) * 100).toFixed(2)}%`,
                                                opacity: dragId === booking.id ? 0.4 : booking.status === "left" ? 0.55 : 1,
                                            }}
                                        >
                                            {tl(booking.time).replace(" pm", "").replace(" am", "")} · {booking.name.split(" ")[0]} · {booking.guests}
                                        </div>
                                    ))}
                                </div>
                                <span className="rds-t-small rds-c-muted tnum" style={{ textAlign: "right" }}>
                                    {items.length ? `${items.length} ${items.length === 1 ? "booking" : "bookings"}` : "Free"}
                                </span>
                            </div>
                        );
                    })}
                </div>
            </div>
            <Legend hint="Drag a booking to move it to another table or time · click a booking to edit · click an empty slot to book it">
                <span className="rds-grow" />
                <Link to="/live-floor" className="rds-btn rds-btn-ghost rds-btn-sm" style={{ textDecoration: "none", boxSizing: "border-box" }}>
                    <Icon name="layout" size={16} />
                    Open live floor
                </Link>
            </Legend>
        </>
    );
};
