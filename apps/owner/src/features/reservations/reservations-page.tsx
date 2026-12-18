import { useEffect, useState } from "react";
import { Avatar, Badge, Button, Checkbox, EmptyState, Menu, type MenuProps, PageHeader, Select, Tabs, TextField, Toast } from "@morfikos/design-system";
import { Link, useNavigate } from "react-router";
import { RdsModal } from "@/components/rds-modal";
import { useAuthStore } from "@/stores/auth-store";
import {
    ACTIVE,
    type Booking,
    type BookingStatus,
    type Enquiry,
    EVENING_LABEL,
    LUNCH_LABEL,
    REMINDER_LABEL,
    type ReservationBoard,
    STATUS_FROM_LABEL,
    STATUS_LABEL,
    STATUS_TONE,
    T0,
    addDays,
    dayDiff,
    dayInfo,
    errorMessage,
    fetchFile,
    phoneLabel,
    saveBlob,
    tl,
    useReservationActions,
    useReservationBoard,
    withWhatsApp,
} from "./api";
import { AddWalkInDialog, type BookingDraft, BookingDialog, CancelDialog, EnquiryFormDialog, SeatWalkInDialog, SettingsDialog, freeAt, seatsOf, tableName } from "./booking-dialogs";
import { EnquiriesView, eventDay } from "./enquiries-view";
import { TableTimeline, WeekCalendar } from "./rv-views";
import "./reservations.css";

type View = "Bookings" | "Waitlist" | "Enquiries";
type Layout = "Week" | "List" | "By table";
type QuickFilter = "" | "next" | "late" | "seated";
type Dialog =
    | { kind: "form"; draft: BookingDraft }
    | { kind: "cancel"; booking: Booking }
    | { kind: "seat"; entryId: string; table: string }
    | { kind: "walkin" | "settings" | "enquiryForm" }
    | { kind: "reminders"; messages: { id: string; name: string; url: string }[] }
    | null;

const NEXT: Partial<Record<BookingStatus, [string, "secondary" | "primary" | "ghost", BookingStatus, string]>> = {
    pending: ["Confirm", "secondary", "booked", "confirmed"],
    booked: ["Arrived", "secondary", "arrived", "arrived"],
    arrived: ["Seat", "primary", "seated", "seated"],
    seated: ["Left", "ghost", "left", "left · table is free"],
};
const SLOT_OPTS = ["All day", "Lunch", "Evening"];
const STATUS_OPTS = ["All statuses", ...(["pending", "booked", "arrived", "seated", "left", "no_show", "cancelled"] as BookingStatus[]).map((key) => STATUS_LABEL[key])];
const slotOf = (booking: Booking) => (booking.time < 16 * 60 ? "Lunch" : "Evening");
const clampTime = (minutes: number) => Math.max(T0, Math.min(22 * 60 + 30, Math.round(minutes / 15) * 15));

/**
 * Reservations (design board 18): bookings by week, day list or table,
 * the walk-in waitlist and party & catering enquiries.
 */
export const ReservationsPage = () => {
    const branchId = useAuthStore((state) => state.branchId);
    const [today, setToday] = useState<string | null>(null);
    const [week, setWeek] = useState(0);
    const from = week === 0 || !today ? null : addDays(today, week * 7);
    const { data: board, isPending, error, refetch } = useReservationBoard(from);
    useEffect(() => {
        if (board?.today && board.today !== today) setToday(board.today);
    }, [board?.today, today]);

    if (!branchId) return <EmptyState state="locked" title="No branch selected" description="Pick an outlet first." variant="card" />;
    if (isPending && !board) return <EmptyState state="loading" title="Loading reservations" variant="plain" />;
    if (error || !board) {
        return (
            <div className="p-8">
                <EmptyState state="error" title="Couldn’t load reservations" description={errorMessage(error)} actionLabel="Try again" actionIcon="refresh" onAction={() => void refetch()} variant="card" />
            </div>
        );
    }
    return <Board board={board} week={week} setWeek={setWeek} />;
};

const Board = ({ board, week, setWeek }: { board: ReservationBoard; week: number; setWeek: (week: number) => void }) => {
    const actions = useReservationActions();
    const navigate = useNavigate();
    const [day, setDay] = useState(0);
    const [view, setView] = useState<View>("Bookings");
    const [layout, setLayout] = useState<Layout>("Week");
    const [query, setQuery] = useState("");
    const [slot, setSlot] = useState("All day");
    const [statusFilter, setStatusFilter] = useState("All statuses");
    const [quick, setQuick] = useState<QuickFilter>("");
    const [selected, setSelected] = useState<string[]>([]);
    const [menuFor, setMenuFor] = useState<string | null>(null);
    const [dialog, setDialog] = useState<Dialog>(null);
    const [toast, setToast] = useState<{ title: string; description?: string; tone?: "danger" } | null>(null);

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

    const say = (title: string, description?: string) => setToast({ title, description });
    const fail = (caught: unknown) => setToast({ title: "That didn’t work", description: errorMessage(caught), tone: "danger" });
    const done = (title: string, description?: string) => {
        setDialog(null);
        say(title, description);
    };

    const { today, nowMinutes: now, settings, tables } = board;
    const bookings = board.bookings;
    const isToday = day === 0;
    const date = dayInfo(today, day).date;
    const seats = tables.reduce((sum, table) => sum + table.seats, 0);
    const dayList = bookings.filter((booking) => booking.date === date);
    const live = dayList.filter((booking) => booking.status !== "cancelled" && booking.status !== "no_show");
    const lateBy = (booking: Booking) => (isToday && (booking.status === "booked" || booking.status === "pending") ? now - booking.time : -1);
    const QF: Record<Exclude<QuickFilter, "">, (booking: Booking) => boolean> = {
        next: (booking) => isToday && booking.time >= now && booking.time <= now + 60 && ACTIVE.includes(booking.status),
        late: (booking) => lateBy(booking) >= 15,
        seated: (booking) => booking.status === "seated" || booking.status === "arrived",
    };
    const q = query.trim().toLowerCase();
    const matches = (booking: Booking) => !q || [booking.name, booking.phone, booking.table, booking.note, booking.occasion, booking.allergies].join(" ").toLowerCase().includes(q);
    const rows = dayList
        .filter((booking) => (slot === "All day" || slotOf(booking) === slot) && (statusFilter === "All statuses" || booking.status === STATUS_FROM_LABEL[statusFilter]) && (!quick || QF[quick](booking)) && matches(booking))
        .sort((a, b) => a.time - b.time);
    const anyFilter = Boolean(q) || slot !== "All day" || statusFilter !== "All statuses" || Boolean(quick);

    // ─── Stats ─────────────────────────────────────────────────────────
    const caps = (["Lunch", "Evening"] as const).map((name) => {
        const covers = live.filter((booking) => slotOf(booking) === name).reduce((sum, booking) => sum + booking.guests, 0);
        const pct = seats ? Math.min(100, Math.round((covers / seats) * 100)) : 0;
        const hot = pct >= 80;
        return {
            l: `${name} · ${name === "Lunch" ? LUNCH_LABEL[settings.lunchSlot] : EVENING_LABEL[settings.eveningSlot]}`,
            v: `${covers} / ${seats} seats`,
            pct,
            bar: hot ? "rv-c-danger" : pct >= 60 ? "rv-c-warning" : "rv-c-primary",
            hot,
            cap: hot ? "Nearly full — take walk-ins on the waitlist" : `${Math.max(0, seats - covers)} seats left`,
        };
    });
    const nextN = dayList.filter(QF.next);
    const lateN = dayList.filter(QF.late);
    const seatN = dayList.filter(QF.seated);
    const noShows = bookings.filter((booking) => booking.status === "no_show" && dayDiff(booking.date, today) >= 0 && dayDiff(booking.date, today) < 7).length;
    const pickQuick = (key: Exclude<QuickFilter, "">) => {
        setQuick(quick === key ? "" : key);
        setView("Bookings");
        setLayout("List");
        setDay(0);
        if (week !== 0) setWeek(0);
    };
    const stats = [
        { l: isToday ? "Covers today" : "Covers", v: live.reduce((sum, booking) => sum + booking.guests, 0), cap: `${live.length} bookings`, key: "" as QuickFilter, hot: false },
        { l: "Arriving next hour", v: nextN.length, cap: `${nextN.reduce((sum, booking) => sum + booking.guests, 0)} guests by ${tl(now + 60)}`, key: "next" as QuickFilter, hot: false },
        { l: "Late 15+ min", v: lateN.length, cap: lateN.length ? "Call or release the table" : "Everyone on time", key: "late" as QuickFilter, hot: lateN.length > 0 },
        { l: "Seated / arrived", v: seatN.length, cap: `${seatN.reduce((sum, booking) => sum + booking.guests, 0)} guests in`, key: "seated" as QuickFilter, hot: false },
    ];

    // ─── Week & day ────────────────────────────────────────────────────
    const goWeek = (next: number) => {
        setWeek(next);
        setDay(next * 7);
        setSelected([]);
    };
    const goToday = () => {
        setWeek(0);
        setDay(0);
        setSelected([]);
    };
    const dayStrip = Array.from({ length: 7 }, (_, i) => {
        const offset = week * 7 + i;
        const info = dayInfo(today, offset);
        const count = bookings.filter((booking) => booking.date === info.date && (ACTIVE.includes(booking.status) || booking.status === "left")).length;
        return { offset, l: info.l + (count ? ` · ${count}` : "") };
    });

    // ─── Actions ───────────────────────────────────────────────────────
    const openForm = (booking?: Booking, preset?: BookingDraft["preset"]) => {
        setMenuFor(null);
        setDialog({ kind: "form", draft: { booking, preset } });
    };
    const setStatus = async (booking: Booking, status: BookingStatus, message: string, detail?: string) => {
        setMenuFor(null);
        try {
            const sends = (booking.status === "pending" && status === "booked") || status === "cancelled";
            await withWhatsApp(sends && Boolean(booking.phone), () => actions.status.mutateAsync({ id: booking.id, status }));
            say(`${booking.name} ${message}`, detail);
        } catch (caught) {
            fail(caught);
        }
    };
    const sendMessage = async (booking: Booking, kind: "confirmation" | "reminder" | "replied") => {
        setMenuFor(null);
        try {
            await withWhatsApp(kind !== "replied" && Boolean(booking.phone), () => actions.message.mutateAsync({ id: booking.id, kind }));
            if (kind === "confirmation") say(`Confirmation resent to ${booking.name}`, `${phoneLabel(booking.phone)} · WhatsApp`);
            else if (kind === "reminder") say(`Reminder sent to ${booking.name}`, `${tl(booking.time)} · ${booking.table}`);
            else say(`${booking.name} confirmed`, "Marked as replied on WhatsApp");
        } catch (caught) {
            fail(caught);
        }
    };
    const markDeposit = async (booking: Booking) => {
        setMenuFor(null);
        try {
            await actions.deposit.mutateAsync({ id: booking.id, paid: true });
            say(`Deposit paid · ${booking.name}`, booking.depositLabel ?? undefined);
        } catch (caught) {
            fail(caught);
        }
    };
    const moveTo = async (booking: Booking, target: { date: string; time: number; tableIds: string[] }, where: string) => {
        const clash = bookings.find(
            (other) =>
                other.id !== booking.id &&
                other.date === target.date &&
                ACTIVE.includes(other.status) &&
                other.tableIds.some((id) => target.tableIds.includes(id)) &&
                target.time < other.time + other.dur &&
                other.time < target.time + booking.dur,
        );
        if (clash) return say("Can’t move there", `${tableName(tables, target.tableIds)} is booked by ${clash.name} at ${tl(clash.time)}`);
        if (target.date === booking.date && target.time === booking.time && target.tableIds.join() === booking.tableIds.join()) return;
        try {
            await withWhatsApp(Boolean(booking.phone), () => actions.move.mutateAsync({ id: booking.id, ...target }));
            say(`Moved ${booking.name}`, `${where} · ${tl(target.time)} · ${tableName(tables, target.tableIds)}${booking.phone ? " · WhatsApp update ready" : ""}`);
        } catch (caught) {
            fail(caught);
        }
    };
    const moveDay = (booking: Booking, offset: number, minutes: number) => void moveTo(booking, { date: dayInfo(today, offset).date, time: clampTime(minutes), tableIds: booking.tableIds }, dayInfo(today, offset).l);
    const moveTable = (booking: Booking, tableId: string, minutes: number) => {
        const tableIds = booking.tableIds.length > 1 && booking.tableIds.includes(tableId) ? booking.tableIds : [tableId];
        if (seatsOf(tables, tableIds) < booking.guests) return say(`${tableName(tables, tableIds)} is too small`, `${booking.guests} guests need ${booking.guests}+ seats`);
        void moveTo(booking, { date: booking.date, time: Math.max(T0, Math.min(T0 + 11 * 60 - 60, Math.round(minutes / 15) * 15)), tableIds }, dayInfo(today, day).l);
    };
    const remind = async (ids: string[], label: string) => {
        if (!ids.length) return say("No one to remind", label);
        try {
            const result = await actions.remind.mutateAsync(ids);
            setSelected([]);
            if (result.messages.length) setDialog({ kind: "reminders", messages: result.messages });
            say(`Reminders sent to ${result.count} guests`, `${label} · WhatsApp`);
        } catch (caught) {
            fail(caught);
        }
    };
    const download = async (ids: string[]) => {
        try {
            saveBlob(await fetchFile(actions.exportPath(date, ids)), ids.length ? "bookings-selected.csv" : `bookings-${date}.csv`);
            say(`Exported ${ids.length || dayList.length} bookings`, ids.length ? "CSV downloaded" : `${dayInfo(today, day).l} · CSV downloaded`);
        } catch (caught) {
            fail(caught);
        }
    };
    const shareDay = () => {
        const lines = live
            .filter((booking) => ACTIVE.includes(booking.status))
            .sort((a, b) => a.time - b.time)
            .map((booking) => `${tl(booking.time)} · ${booking.name} · ${booking.guests} · ${booking.table || "Any table"}${booking.occasion ? ` · ${booking.occasion}` : ""}${booking.allergies ? ` · ⚠ ${booking.allergies}` : ""}${booking.note ? ` · ${booking.note}` : ""}`);
        const text = `${board.restaurant} · bookings ${dayInfo(today, day).l} (${live.reduce((sum, booking) => sum + booking.guests, 0)} covers)\n\n${lines.join("\n") || "No bookings yet."}`;
        window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener");
        say("Shared with the floor team", `${dayInfo(today, day).l} list · pick the staff WhatsApp group`);
    };
    const remindable = dayList.filter((booking) => (booking.status === "booked" || booking.status === "pending") && (!isToday || booking.time > now));

    // ─── Waitlist ──────────────────────────────────────────────────────
    const bestFor = (guests: number) =>
        tables
            .filter((table) => !table.outOfService && table.seats >= guests && table.seats <= guests + 2)
            .map((table) => ({ id: table.id, name: table.name, seats: table.seats, at: freeAt(board, table.id) }))
            .filter((option): option is typeof option & { at: number } => option.at != null)
            .sort((a, b) => a.at - b.at || a.seats - b.seats)[0];
    const waitAction = async (work: () => Promise<unknown>, title: string, detail?: string) => {
        try {
            await work();
            say(title, detail);
        } catch (caught) {
            fail(caught);
        }
    };

    const views = [
        { value: "Bookings", label: "Bookings", count: live.length },
        { value: "Waitlist", label: "Waitlist", count: board.waitlist.length, dot: board.waitlist.some((entry) => (entry.notifiedMinutes ?? 0) >= 10) ? ("danger" as const) : undefined },
        { value: "Enquiries", label: "Event enquiries", count: board.enquiries.filter((enquiry) => enquiry.stage === "new").length },
    ];
    const showStrip = !(view === "Bookings" && layout === "Week");
    const allOn = rows.length > 0 && rows.every((booking) => selected.includes(booking.id));
    const someOn = rows.some((booking) => selected.includes(booking.id)) && !allOn;
    const reminderLabel = REMINDER_LABEL[settings.reminder];

    const bookFromEnquiry = (enquiry: Enquiry) => {
        const offset = enquiry.eventDate ? Math.max(0, dayDiff(today, enquiry.eventDate)) : 0;
        openForm(undefined, {
            dayOffset: offset,
            time: enquiry.type === "Corporate" || enquiry.type === "Catering" ? 780 : 1170,
            guests: enquiry.guests,
            name: enquiry.name,
            phone: enquiry.phone ? enquiry.phone.replace(/^\+91/, "") : "",
            occasion: enquiry.type === "Birthday" ? "Birthday" : enquiry.type === "Corporate" ? "Business" : "None",
            note: `${enquiry.title}${enquiry.eventDate ? ` · ${eventDay(enquiry.eventDate)}` : ""}`,
            source: "Enquiry",
            enquiryId: enquiry.id,
            preOrdered: true,
            deposit: enquiry.advancePercent ? `₹ ${enquiry.quote.advance.toLocaleString("en-IN")}` : "No deposit",
        });
    };

    return (
        <main style={{ boxSizing: "border-box", padding: 32, display: "flex", flexDirection: "column", gap: 32 }}>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-end", gap: 16 }}>
                <div style={{ flex: "1 1 420px", minWidth: 0 }}>
                    <PageHeader eyebrow="Guests" title="Reservations" subtitle="Bookings, the walk-in waitlist, and party & catering enquiries" />
                </div>
                <div className="rds-pagehead-actions" style={{ alignItems: "center" }}>
                    <Button variant="ghost" size="md" onClick={() => window.print()} icon="printer">
                        Print day
                    </Button>
                    <Button variant="ghost" size="md" onClick={shareDay} icon="link">
                        Share with floor
                    </Button>
                    <Button variant="secondary" size="md" onClick={() => setDialog({ kind: "settings" })} icon="settings">
                        Settings
                    </Button>
                    <Button variant="primary" size="md" onClick={() => openForm()} icon="plus">
                        New booking
                    </Button>
                </div>
            </div>

            {showStrip && (
                <div className="rv-noprint" style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <Button variant="ghost" size="sm" icon="chevron-left" label="Previous week" onClick={() => goWeek(week - 1)} />
                    <div className="rv-days rds-grow">
                        {dayStrip.map((entry) => (
                            <Button
                                key={entry.offset}
                                variant={entry.offset === day ? "primary" : "secondary"}
                                size="sm"
                                onClick={() => {
                                    setDay(entry.offset);
                                    setQuick("");
                                    setSelected([]);
                                }}
                            >
                                {entry.l}
                            </Button>
                        ))}
                    </div>
                    <Button variant="ghost" size="sm" icon="chevron-right" label="Next week" onClick={() => goWeek(week + 1)} />
                    <Button variant="secondary" size="sm" onClick={goToday} icon="calendar">
                        Today
                    </Button>
                </div>
            )}

            <div className="rv-stats">
                {stats.map((stat) => (
                    <div key={stat.l} className={`rv-stat ${quick && quick === stat.key ? "on" : ""}`}>
                        <span className="rds-t-small rds-c-muted">{stat.l}</span>
                        <span className={`rds-t-stat tnum ${stat.hot ? "rv-hot" : ""}`}>{stat.v}</span>
                        <div className="rds-kv rds-kv-center">
                            <span className="rds-t-caption rds-c-muted">{stat.cap}</span>
                            {stat.key && (
                                <Button variant="ghost" size="sm" onClick={() => pickQuick(stat.key as Exclude<QuickFilter, "">)}>
                                    {quick === stat.key ? "Show all" : "Show"}
                                </Button>
                            )}
                        </div>
                    </div>
                ))}
                <div className="rv-stat">
                    <span className="rds-t-small rds-c-muted">No-shows this week</span>
                    <span className={`rds-t-stat tnum ${noShows >= 3 ? "rv-hot" : ""}`}>{noShows}</span>
                    <div className="rds-kv rds-kv-center">
                        <span className="rds-t-caption rds-c-muted">Reminder {reminderLabel}</span>
                        <Button variant="ghost" size="sm" onClick={() => setDialog({ kind: "settings" })}>
                            Rules
                        </Button>
                    </div>
                </div>
                <div className="rv-stat" style={{ cursor: "default", gap: 10 }}>
                    <span className="rds-t-small rds-c-muted">Covers vs seats</span>
                    {caps.map((cap) => (
                        <div key={cap.l} className="rds-stack-0" style={{ gap: 4 }}>
                            <div className="rds-kv rds-kv-center">
                                <span className="rds-t-small" style={{ fontWeight: 600 }}>
                                    {cap.l}
                                </span>
                                <span className={`rds-t-small tnum ${cap.hot ? "rv-tone-danger" : "rv-tone-muted"}`}>{cap.v}</span>
                            </div>
                            <div className="rv-cap">
                                <div className={cap.bar} style={{ width: `${cap.pct}%` }} />
                            </div>
                            <span className={`rds-t-caption ${cap.hot ? "rv-tone-danger" : "rv-tone-muted"}`}>{cap.cap}</span>
                        </div>
                    ))}
                </div>
            </div>

            <div className="rds-card" style={{ boxSizing: "border-box", gap: 16 }}>
                <div className="rv-noprint" style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                    <Tabs
                        items={views}
                        value={view}
                        onChange={(value) => {
                            setView(value as View);
                            setMenuFor(null);
                        }}
                        variant="soft"
                    />
                    <span className="rds-grow" />
                    {view === "Bookings" && (
                        <Tabs
                            items={[
                                { value: "Week", label: "Week" },
                                { value: "List", label: "Day list" },
                                { value: "By table", label: "By table" },
                            ]}
                            value={layout}
                            onChange={(value) => {
                                setLayout(value as Layout);
                                setMenuFor(null);
                            }}
                            variant="soft"
                        />
                    )}
                </div>

                {view === "Bookings" && (
                    <div className="rv-noprint" style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <div style={{ flex: "1 1 260px", maxWidth: 420 }}>
                            <TextField placeholder="Search guest, phone, table or note" icon="search" value={query} onChange={(event) => setQuery(event.target.value)} />
                        </div>
                        <div style={{ width: 150 }}>
                            <Select options={SLOT_OPTS} value={slot} onChange={setSlot} />
                        </div>
                        <div style={{ width: 170 }}>
                            <Select options={STATUS_OPTS} value={statusFilter} onChange={setStatusFilter} />
                        </div>
                        {anyFilter && (
                            <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                    setQuery("");
                                    setSlot("All day");
                                    setStatusFilter("All statuses");
                                    setQuick("");
                                }}
                                icon="x"
                            >
                                Clear
                            </Button>
                        )}
                        <span className="rds-grow" />
                        {selected.length > 0 ? (
                            <>
                                <span className="rds-t-small" style={{ fontWeight: 600 }}>
                                    {selected.length} selected
                                </span>
                                <Button variant="secondary" size="sm" onClick={() => void remind(selected, "Selected bookings")} icon="bell" loading={actions.remind.isPending}>
                                    Send reminder
                                </Button>
                                <Button variant="secondary" size="sm" onClick={() => void download(selected)} icon="download">
                                    Export
                                </Button>
                                <Button variant="ghost" size="sm" onClick={() => setSelected([])} icon="x">
                                    Clear
                                </Button>
                            </>
                        ) : (
                            <>
                                <Button variant="secondary" size="sm" onClick={() => void remind(remindable.map((booking) => booking.id), dayInfo(today, day).l)} icon="bell" loading={actions.remind.isPending}>
                                    {`Remind all ${isToday ? "tonight" : dayInfo(today, day).l} (${remindable.length})`}
                                </Button>
                                <Button variant="ghost" size="sm" onClick={() => void download([])} icon="download">
                                    Export day
                                </Button>
                            </>
                        )}
                    </div>
                )}

                {view === "Bookings" && layout === "Week" && (
                    <WeekCalendar
                        board={board}
                        week={week}
                        day={day}
                        bookings={bookings.filter((booking) => (statusFilter === "All statuses" || booking.status === STATUS_FROM_LABEL[statusFilter]) && matches(booking))}
                        onPrev={() => goWeek(week - 1)}
                        onNext={() => goWeek(week + 1)}
                        onToday={goToday}
                        onPickDay={(offset) => {
                            setDay(offset);
                            setLayout("List");
                            setQuick("");
                        }}
                        onEmpty={(offset, minutes) => openForm(undefined, { dayOffset: offset, time: Math.max(T0, Math.min(22 * 60 + 30, Math.floor(minutes / 15) * 15)) })}
                        onOpen={(booking) => openForm(booking)}
                        onMove={moveDay}
                    />
                )}

                {view === "Bookings" && layout === "List" && (
                    <>
                        <div className="rv-wrap">
                            <div className="rv-row rv-b rv-head">
                                <div>
                                    <Checkbox
                                        checked={allOn}
                                        indeterminate={someOn}
                                        onChange={() => {
                                            const ids = rows.map((booking) => booking.id);
                                            setSelected(allOn ? selected.filter((id) => !ids.includes(id)) : Array.from(new Set([...selected, ...ids])));
                                        }}
                                    />
                                </div>
                                {["Time", "Guest", "Party", "Table", "Details", "Messages", "Status"].map((label) => (
                                    <span key={label} className="rds-t-small rv-th">
                                        {label}
                                    </span>
                                ))}
                                <span className="rds-t-small rv-th" style={{ textAlign: "right" }}>
                                    Actions
                                </span>
                            </div>
                            {rows.map((booking) => (
                                <BookingRow
                                    key={booking.id}
                                    booking={booking}
                                    birthdayToday={booking.occasion === "Birthday" && booking.date === today}
                                    late={lateBy(booking)}
                                    selected={selected.includes(booking.id)}
                                    menuOpen={menuFor === booking.id}
                                    reminderAt={settings.reminder === "none" ? "No reminder set" : `Reminder at ${reminderLabel.replace(" before", "")}`}
                                    onToggle={() => setSelected(selected.includes(booking.id) ? selected.filter((id) => id !== booking.id) : [...selected, booking.id])}
                                    onNext={(next) => void setStatus(booking, next[2], next[3], next[2] === "seated" ? `${booking.table} · ${booking.guests} guests` : next[2] === "booked" && booking.phone ? "WhatsApp ready to send" : undefined)}
                                    onEdit={() => openForm(booking)}
                                    onMore={() => setMenuFor(menuFor === booking.id ? null : booking.id)}
                                    menu={[
                                        { label: "Edit booking", icon: "edit", onClick: () => openForm(booking) },
                                        { label: "Resend confirmation", icon: "inbox", onClick: () => void sendMessage(booking, "confirmation") },
                                        ...(ACTIVE.includes(booking.status) && booking.status !== "seated"
                                            ? [
                                                  { label: "Send reminder now", icon: "bell" as const, onClick: () => void sendMessage(booking, "reminder") },
                                                  ...(booking.messageState === "confirmation_sent" || booking.messageState === "reminder_sent"
                                                      ? [{ label: "Guest replied ✓", icon: "check-circle" as const, onClick: () => void sendMessage(booking, "replied") }]
                                                      : []),
                                                  ...(booking.depositLabel && !booking.depositPaid ? [{ label: "Mark deposit paid", icon: "receipt" as const, onClick: () => void markDeposit(booking) }] : []),
                                                  { label: "Mark no-show", icon: "alert-circle" as const, onClick: () => void setStatus(booking, "no_show", "marked as no-show", booking.table ? `Table ${booking.table} is free` : undefined) },
                                                  {
                                                      label: "Cancel booking",
                                                      icon: "x" as const,
                                                      danger: true,
                                                      onClick: () => {
                                                          setMenuFor(null);
                                                          setDialog({ kind: "cancel", booking });
                                                      },
                                                  },
                                              ]
                                            : []),
                                        ...(booking.visits > 0 ? [{ label: "Open guest profile", icon: "user" as const, onClick: () => navigate("/customers") }] : []),
                                    ]}
                                />
                            ))}
                            {rows.length === 0 && (
                                <div style={{ padding: 24 }}>
                                    <EmptyState
                                        state="empty"
                                        icon="calendar"
                                        title="No bookings"
                                        description={anyFilter ? "Nothing matches these filters." : `No bookings on ${dayInfo(today, day).l} yet.`}
                                        actionLabel="New booking"
                                        onAction={() => openForm()}
                                        variant="plain"
                                    />
                                </div>
                            )}
                        </div>
                        <span className="rds-t-caption rds-c-muted">
                            Showing {rows.length} of {dayList.length} bookings · {dayInfo(today, day).l}
                        </span>
                    </>
                )}

                {view === "Bookings" && layout === "By table" && (
                    <TableTimeline
                        board={board}
                        date={date}
                        isToday={isToday}
                        bookings={bookings.filter((booking) => (statusFilter === "All statuses" || booking.status === STATUS_FROM_LABEL[statusFilter]) && matches(booking))}
                        onEmpty={(tableId, minutes) => {
                            const table = tables.find((entry) => entry.id === tableId);
                            openForm(undefined, { dayOffset: day, tableIds: [tableId], time: Math.max(T0, Math.min(22 * 60 + 30, Math.round(minutes / 15) * 15)), guests: Math.min(table?.seats ?? 2, 2) });
                        }}
                        onOpen={(booking) => openForm(booking)}
                        onMove={moveTable}
                    />
                )}

                {view === "Waitlist" && (
                    <>
                        <div className="rv-wrap">
                            <div className="rv-row rv-w rv-head">
                                {["Guest", "Party", "Waiting", "Quoted", "Best table"].map((label) => (
                                    <span key={label} className="rds-t-small rv-th">
                                        {label}
                                    </span>
                                ))}
                                <span className="rds-t-small rv-th" style={{ textAlign: "right" }}>
                                    Actions
                                </span>
                            </div>
                            {board.waitlist.map((entry) => {
                                const best = bestFor(entry.guests);
                                const quote = best ? Math.max(5, best.at - now) : 45;
                                const held = entry.notifiedMinutes != null;
                                const expired = held && entry.notifiedMinutes! >= 10;
                                const ready = best ? best.at <= now : false;
                                return (
                                    <div key={entry.id} className="rv-row rv-w">
                                        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                                            <Avatar name={entry.name} size="sm" variant="soft" />
                                            <div className="rds-stack-0" style={{ minWidth: 0, gap: 2 }}>
                                                <span className="rds-t-small rv-ell" style={{ fontWeight: 600 }}>
                                                    {entry.name}
                                                </span>
                                                <span className="rds-t-caption rds-c-muted">
                                                    {phoneLabel(entry.phone)} · {entry.source}
                                                </span>
                                            </div>
                                        </div>
                                        <span className="rds-t-small tnum">{entry.guests} guests</span>
                                        <span className={`rds-t-heading tnum ${entry.waitingMinutes >= quote && !best ? "rv-tone-danger" : ""}`}>{entry.waitingMinutes} min</span>
                                        <div className="rds-stack-0">
                                            <span className="rds-t-small tnum">{ready ? "Ready now" : `~${quote} min`}</span>
                                            <span className="rds-t-caption rds-c-muted">{best ? (ready ? `${best.name} is free` : `${best.name} frees ${tl(best.at)}`) : "No table fits soon"}</span>
                                        </div>
                                        <div style={{ display: "flex", gap: 4, flexWrap: "wrap", alignItems: "center" }}>
                                            <Badge tone={ready ? "success" : "neutral"} size="sm">
                                                {best ? `${best.name} · ${best.seats} seats` : "Wait for a table"}
                                            </Badge>
                                            {held && (
                                                <Badge tone={expired ? "danger" : "warning"} dot size="sm">
                                                    {expired ? `No reply · ${entry.notifiedMinutes} min` : `Holding · ${10 - entry.notifiedMinutes!} min left`}
                                                </Badge>
                                            )}
                                        </div>
                                        <div style={{ display: "flex", justifyContent: "flex-end", gap: 6 }}>
                                            <Button
                                                variant={expired ? "ghost" : "secondary"}
                                                size="sm"
                                                icon="bell"
                                                onClick={() =>
                                                    expired
                                                        ? void waitAction(() => actions.release.mutateAsync(entry.id), "Table released", `${entry.name} stays on the list`)
                                                        : void waitAction(
                                                              () => withWhatsApp(Boolean(entry.phone), () => actions.ready.mutateAsync({ id: entry.id, tableId: best?.id ?? null })),
                                                              `“Table ready” sent to ${entry.name}`,
                                                              `${best ? `${best.name} held` : "Next free table held"} for 10 min · WhatsApp`,
                                                          )
                                                }
                                            >
                                                {held ? (expired ? "Release table" : "Resend") : "Table ready"}
                                            </Button>
                                            <Button variant="primary" size="sm" onClick={() => setDialog({ kind: "seat", entryId: entry.id, table: best?.id ?? entry.heldTableId ?? "" })}>
                                                Seat now
                                            </Button>
                                            <Button
                                                variant="ghost"
                                                size="sm"
                                                icon="x"
                                                label="Remove from waitlist"
                                                onClick={() => void waitAction(() => actions.removeWait.mutateAsync(entry.id), `${entry.name} removed from the waitlist`)}
                                            />
                                        </div>
                                    </div>
                                );
                            })}
                            {board.waitlist.length === 0 && (
                                <div style={{ padding: 24 }}>
                                    <EmptyState state="success" title="Nobody waiting" description="Everyone on the list has been seated." variant="plain" />
                                </div>
                            )}
                        </div>
                        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                            <Button variant="secondary" size="sm" onClick={() => setDialog({ kind: "walkin" })} icon="user-plus">
                                Add walk-in
                            </Button>
                            <span className="rds-t-caption rds-c-muted">Quotes come from when a table that fits frees up. “Table ready” holds it for 10 min.</span>
                        </div>
                    </>
                )}

                {view === "Enquiries" && <EnquiriesView board={board} onDone={done} onFail={fail} onFormSettings={() => setDialog({ kind: "enquiryForm" })} onBook={bookFromEnquiry} />}
            </div>

            {dialog?.kind === "form" && <BookingDialog draft={dialog.draft} board={board} dayOffset={day} onClose={() => setDialog(null)} onDone={done} onFail={fail} />}
            {dialog?.kind === "cancel" && <CancelDialog booking={dialog.booking} onClose={() => setDialog(null)} onDone={done} onFail={fail} />}
            {dialog?.kind === "seat" &&
                (() => {
                    const entry = board.waitlist.find((item) => item.id === dialog.entryId);
                    return entry ? <SeatWalkInDialog entry={entry} board={board} initialTable={dialog.table} onClose={() => setDialog(null)} onDone={done} onFail={fail} /> : null;
                })()}
            {dialog?.kind === "walkin" && <AddWalkInDialog onClose={() => setDialog(null)} onDone={done} onFail={fail} />}
            {dialog?.kind === "settings" && <SettingsDialog settings={settings} onClose={() => setDialog(null)} onDone={done} onFail={fail} />}
            {dialog?.kind === "enquiryForm" && <EnquiryFormDialog form={board.enquiryForm} url={board.enquiryUrl} onClose={() => setDialog(null)} onDone={done} onFail={fail} />}
            {dialog?.kind === "reminders" && (
                <RdsModal isOpen onClose={() => setDialog(null)} className="w-full max-w-[480px] [&_.rds-dialog]:max-w-none! rv-dlg" title="Send the reminders" subtitle="Open each chat and tap send in WhatsApp" icon="bell" footer={null}>
                    <div className="rds-stack-2" style={{ gap: 8 }}>
                        {dialog.messages.map((message) => (
                            <div key={message.id} className="rds-kv rds-kv-center">
                                <span className="rds-t-small">{message.name}</span>
                                <a href={message.url} target="_blank" rel="noopener noreferrer" className="rds-btn rds-btn-secondary rds-btn-sm" style={{ textDecoration: "none", boxSizing: "border-box" }}>
                                    Open WhatsApp
                                </a>
                            </div>
                        ))}
                    </div>
                </RdsModal>
            )}

            {toast && (
                <div style={{ position: "fixed", right: 24, bottom: 24, zIndex: 60, width: "min(380px, calc(100% - 32px))" }}>
                    <Toast title={toast.title} description={toast.description ?? null} icon={toast.tone === "danger" ? "alert-circle" : "check-circle"} tone={toast.tone ?? "success"} actionLabel={null} onClose={() => setToast(null)} />
                </div>
            )}
        </main>
    );
};

// ─── Day list row ──────────────────────────────────────────────────────

type MenuItem = Exclude<NonNullable<MenuProps["items"]>[number], { divider: true }>;

const MESSAGES: Record<Booking["messageState"], (reminderAt: string) => [string, string][]> = {
    confirmation_sent: (reminderAt) => [
        ["Confirmation sent", "rv-tone-muted"],
        [reminderAt, "rv-tone-muted"],
    ],
    guest_confirmed: () => [
        ["Confirmation sent ✓", "rv-tone-muted"],
        ["Guest confirmed ✓", "rv-tone-success"],
    ],
    reminder_sent: () => [
        ["Reminder sent ✓", "rv-tone-muted"],
        ["No reply yet", "rv-tone-warning"],
    ],
    done: () => [["All messages sent", "rv-tone-muted"]],
};

interface RowProps {
    booking: Booking;
    birthdayToday: boolean;
    late: number;
    selected: boolean;
    menuOpen: boolean;
    reminderAt: string;
    menu: MenuItem[];
    onToggle: () => void;
    onNext: (next: NonNullable<(typeof NEXT)[BookingStatus]>) => void;
    onEdit: () => void;
    onMore: () => void;
}

const BookingRow = ({ booking, birthdayToday, late, selected, menuOpen, reminderAt, menu, onToggle, onNext, onEdit, onMore }: RowProps) => {
    const next = NEXT[booking.status];
    const tags: { t: string; tone: "primary" | "neutral" | "danger" | "warning" | "success"; v: "soft" | "outline" }[] = [
        ...(booking.occasion ? [{ t: booking.occasion, tone: "primary" as const, v: "soft" as const }] : []),
        ...booking.prefs.map((pref) => ({ t: pref, tone: "neutral" as const, v: "outline" as const })),
        ...(booking.highChair ? [{ t: "High chair", tone: "neutral" as const, v: "outline" as const }] : []),
        ...(booking.allergies || booking.guestAllergy ? [{ t: (booking.allergies || booking.guestAllergy)!, tone: "danger" as const, v: "soft" as const }] : []),
        ...(booking.depositLabel ? [{ t: `Deposit ${booking.depositLabel} ${booking.depositPaid ? "paid" : "pending"}`, tone: booking.depositPaid ? ("success" as const) : ("warning" as const), v: "soft" as const }] : []),
        ...(booking.preOrdered ? [{ t: "Pre-ordered", tone: "neutral" as const, v: "outline" as const }] : []),
    ];
    const faded = ["left", "cancelled", "no_show"].includes(booking.status);
    return (
        <div className="rv-row rv-b" style={{ background: menuOpen || selected ? "var(--surface-muted)" : "transparent", opacity: faded ? 0.6 : 1 }}>
            <div>
                <Checkbox checked={selected} onChange={onToggle} />
            </div>
            <div className="rds-stack-0">
                <span className="rds-t-heading tnum">{tl(booking.time)}</span>
                <span className="rds-t-caption rds-c-muted">
                    {booking.dur} min · {slotOf(booking)}
                </span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                <Avatar name={booking.name} size="sm" variant="soft" />
                <div className="rds-stack-0" style={{ minWidth: 0, gap: 2 }}>
                    <span className="rds-t-small rv-ell" style={{ fontWeight: 600 }}>
                        {booking.name}
                    </span>
                    <span className="rds-t-caption rds-c-muted">
                        {phoneLabel(booking.phone)} · {booking.source}
                    </span>
                    {booking.visits > 0 && (
                        <Link to="/customers" style={{ textDecoration: "none", width: "fit-content" }}>
                            <Badge tone="primary" size="sm">
                                {(booking.visits >= 5 ? `Regular · ${booking.visits} visits` : `${booking.visits} visits`) + (birthdayToday ? " · Birthday today" : "")}
                            </Badge>
                        </Link>
                    )}
                </div>
            </div>
            <span className="rds-t-small tnum">
                {booking.guests} {booking.guests === 1 ? "guest" : "guests"}
            </span>
            <span className="rds-t-small" style={{ fontWeight: 600 }}>
                {booking.table || "Any table"}
            </span>
            <div className="rds-stack-0" style={{ gap: 4, minWidth: 0 }}>
                <div className="rv-tags">
                    {tags.map((tag) => (
                        <Badge key={tag.t} tone={tag.tone} variant={tag.v} size="sm">
                            {tag.t}
                        </Badge>
                    ))}
                </div>
                <span className="rds-t-caption rds-c-muted rv-ell">{booking.note ?? ""}</span>
            </div>
            <div className="rds-stack-0" style={{ gap: 2 }}>
                {MESSAGES[booking.messageState](reminderAt).map(([text, tone]) => (
                    <span key={text} className={`rds-t-caption ${tone}`}>
                        {text}
                    </span>
                ))}
            </div>
            <div className="rds-stack-0" style={{ gap: 4 }}>
                <Badge tone={STATUS_TONE[booking.status]} dot size="sm">
                    {STATUS_LABEL[booking.status]}
                </Badge>
                {late >= 15 && (
                    <Badge tone="danger" size="sm">
                        {`Late ${late} min`}
                    </Badge>
                )}
            </div>
            <div className="rv-noprint" style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 4 }}>
                {next && (
                    <Button variant={next[1]} size="sm" onClick={() => onNext(next)}>
                        {next[0]}
                    </Button>
                )}
                <Button variant="ghost" size="sm" icon="edit" label="Edit booking" onClick={onEdit} />
                <Button
                    variant="ghost"
                    size="sm"
                    icon="more-horizontal"
                    label="More actions"
                    onClick={(event) => {
                        event.stopPropagation();
                        onMore();
                    }}
                />
            </div>
            {menuOpen && (
                <div className="rv-menu" onClick={(event) => event.stopPropagation()}>
                    <Menu items={menu} label="Booking actions" />
                </div>
            )}
        </div>
    );
};
