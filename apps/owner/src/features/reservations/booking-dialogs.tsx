import { useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Checkbox, ChipSelect, OptionCard, Select, TextField, Toggle } from "@morfikos/design-system";
import { Link } from "react-router";
import { RdsModal } from "@/components/rds-modal";
import {
    ACTIVE,
    type Booking,
    type BookingBody,
    type BookingStatus,
    type EnquiryForm,
    EVENING_LABEL,
    LUNCH_LABEL,
    NOSHOW_LABEL,
    REMINDER_LABEL,
    type ReservationBoard,
    type RvSettings,
    type RvTable,
    STATUS_FROM_LABEL,
    STATUS_LABEL,
    T0,
    type WaitEntry,
    dayDiff,
    dayInfo,
    phoneField,
    tl,
    useReservationActions,
    withWhatsApp,
} from "./api";

const W440 = "w-full max-w-[440px] [&_.rds-dialog]:max-w-none! rv-dlg";
const W480 = "w-full max-w-[480px] [&_.rds-dialog]:max-w-none! rv-dlg";
const W520 = "w-full max-w-[520px] [&_.rds-dialog]:max-w-none! rv-dlg";
const W560 = "w-full max-w-[560px] [&_.rds-dialog]:max-w-none! rv-dlg";
const W720 = "w-full max-w-[720px] [&_.rds-dialog]:max-w-none! rv-dlg";

export type Done = (title: string, description?: string) => void;
export type Fail = (caught: unknown) => void;

const footer = (onClose: () => void, label: string, onConfirm: () => void, loading: boolean, danger = false) => (
    <div className="flex w-full items-center justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
            {danger ? "Keep booking" : "Cancel"}
        </Button>
        <Button variant={danger ? "danger" : "primary"} loading={loading} onClick={onConfirm}>
            {label}
        </Button>
    </div>
);

// ─── Tables ────────────────────────────────────────────────────────────

/** Seats of one table or a joined set. */
export const seatsOf = (tables: RvTable[], ids: string[]) => ids.reduce((sum, id) => sum + (tables.find((table) => table.id === id)?.seats ?? 0), 0);
export const tableName = (tables: RvTable[], ids: string[]) => ids.map((id) => tables.find((table) => table.id === id)?.name ?? "?").join(" + ");

/** Do two bookings share a table at the same time on the same day? */
export function overlaps(a: { id: string; date: string; time: number; dur: number; tableIds: string[] }, b: Booking) {
    return (
        a.date === b.date &&
        a.id !== b.id &&
        ACTIVE.includes(b.status) &&
        a.tableIds.some((id) => b.tableIds.includes(id)) &&
        a.time < b.time + b.dur &&
        b.time < a.time + a.dur
    );
}

/**
 * Two tables pushed together for a big group: tables side by side on the
 * floor map (or next to each other in the list), alike in size, fewest
 * spare seats.
 */
export function joinOptions(tables: RvTable[], guests: number): string[][] {
    const usable = tables.filter((table) => !table.outOfService);
    const placed = usable.every((table) => table.x != null && table.y != null);
    const pairs: { ids: string[]; seats: number; distance: number; mismatch: number }[] = [];
    for (let i = 0; i < usable.length; i += 1) {
        for (let j = i + 1; j < usable.length; j += 1) {
            const a = usable[i]!;
            const b = usable[j]!;
            if (a.floorId !== b.floorId || a.seats + b.seats < guests) continue;
            const distance = placed ? Math.hypot(a.x! - b.x!, a.y! - b.y!) : j - i;
            pairs.push({ ids: [a.id, b.id], seats: a.seats + b.seats, distance, mismatch: Math.abs(a.seats - b.seats) });
        }
    }
    const nearest = Math.min(...pairs.map((pair) => pair.distance));
    return pairs
        .sort((a, b) => (placed ? a.distance - b.distance : 0) || a.mismatch - b.mismatch || (placed ? 0 : a.distance - b.distance) || a.seats - b.seats)
        .filter((pair) => placed || pair.distance <= Math.max(1, nearest))
        .slice(0, 3)
        .map((pair) => pair.ids);
}

// ─── Booking form ──────────────────────────────────────────────────────

export interface BookingDraft {
    booking?: Booking;
    /** Pre-filled from a click on an empty slot or an enquiry. */
    preset?: Partial<{ dayOffset: number; time: number; tableIds: string[]; guests: number; name: string; phone: string; occasion: string; note: string; source: string; enquiryId: string; preOrdered: boolean; deposit: string }>;
}

const PARTY = ["1", "2", "3", "4", "5", "6", "8", "10", "12"];
const DURS = ["60 min", "90 min", "120 min"];
const OCCASIONS = ["None", "Birthday", "Anniversary", "Business", "Date"];
const PREFS = ["Window", "Outdoor", "Quiet", "Near play area"];
const SOURCES = ["Phone", "WhatsApp", "Café page", "Walk-in", "Enquiry"];
const DEPOSITS = ["No deposit", "₹ 1,000", "₹ 2,000", "₹ 200 per guest"];
const STATUS_OPTIONS = ["pending", "booked", "arrived", "seated", "left", "no_show", "cancelled"].map((key) => STATUS_LABEL[key as BookingStatus]);

export const BookingDialog = ({ draft, board, dayOffset, onClose, onDone, onFail }: { draft: BookingDraft; board: ReservationBoard; dayOffset: number; onClose: () => void; onDone: Done; onFail: Fail }) => {
    const actions = useReservationActions();
    const { booking, preset } = draft;
    const today = board.today;
    const isEdit = Boolean(booking);
    const [form, setForm] = useState(() => ({
        phone: booking ? phoneField(booking.phone) : (preset?.phone ?? ""),
        name: booking?.name ?? preset?.name ?? "",
        guests: String(booking?.guests ?? preset?.guests ?? 2),
        day: String(booking ? dayDiff(today, booking.date) : (preset?.dayOffset ?? dayOffset)),
        time: String(booking?.time ?? preset?.time ?? (dayOffset === 0 ? 1230 : 1170)),
        dur: `${booking?.dur ?? board.settings.defaultDuration} min`,
        table: (booking?.tableIds ?? preset?.tableIds ?? []).join("+"),
        occ: booking?.occasion ?? preset?.occasion ?? "None",
        pref: booking?.prefs ?? [],
        alg: booking?.allergies ?? "",
        src: booking?.source ?? preset?.source ?? "Phone",
        hc: booking?.highChair ?? false,
        pre: booking?.preOrdered ?? preset?.preOrdered ?? false,
        dep: booking?.depositLabel ?? preset?.deposit ?? "No deposit",
        note: booking?.note ?? preset?.note ?? "",
        st: STATUS_LABEL[booking?.status ?? "booked"],
    }));
    const [error, setError] = useState("");
    const [known, setKnown] = useState<{ visits: number; note: string | null; allergies: string | null } | null>(null);
    const set = (key: keyof typeof form) => (value: unknown) => setForm((current) => ({ ...current, [key]: value && typeof value === "object" && "target" in (value as object) ? (value as { target: { value: string } }).target.value : value }));

    // A returning guest, once the phone looks complete.
    useEffect(() => {
        const digits = form.phone.replace(/\D/g, "");
        if (digits.length < 10) return setKnown(null);
        let live = true;
        const timer = window.setTimeout(() => {
            actions
                .lookupGuest(form.phone)
                .then(({ guest }) => {
                    if (!live) return;
                    setKnown(guest ? { visits: guest.visits, note: guest.note, allergies: guest.allergies } : null);
                    if (guest?.name) setForm((current) => (current.name ? current : { ...current, name: guest.name! }));
                })
                .catch(() => live && setKnown(null));
        }, 350);
        return () => {
            live = false;
            window.clearTimeout(timer);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [form.phone]);

    const g0 = parseInt(form.guests, 10) || 2;
    const d0 = parseInt(form.day, 10) || 0;
    const t0 = parseInt(form.time, 10) || 1170;
    const du0 = parseInt(form.dur, 10) || 90;
    const date = dayInfo(today, d0).date;
    const tableIds = form.table ? form.table.split("+") : [];
    const draftBooking = { id: booking?.id ?? "-", date, time: t0, dur: du0, tableIds };
    const seatsTotal = board.tables.reduce((sum, table) => sum + table.seats, 0);
    const bookings = board.bookings;

    const fitTables = useMemo(() => {
        const singles = board.tables.filter((table) => !table.outOfService && table.seats >= g0 && table.seats <= Math.max(g0 + 2, 4)).map((table) => [table.id]);
        const joins = g0 > 6 ? joinOptions(board.tables, g0) : [];
        const options = [...singles, ...joins];
        if (tableIds.length && !options.some((ids) => ids.join("+") === form.table)) options.unshift(tableIds);
        return options.map((ids) => {
            const key = ids.join("+");
            const clash = bookings.find((other) => overlaps({ ...draftBooking, tableIds: ids }, other));
            return {
                key,
                label: tableName(board.tables, ids) + (ids.length > 1 ? " (joined)" : ""),
                description: `${seatsOf(board.tables, ids)} seats · ${clash ? `busy · ${clash.name.split(" ")[0]} ${tl(clash.time)}` : `free ${tl(t0)}–${tl(t0 + du0)}`}`,
                busy: Boolean(clash),
            };
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [board.tables, bookings, g0, date, t0, du0, form.table]);

    const slotFull = (minutes: number) => {
        const covers = bookings.filter((other) => other.date === date && other.id !== draftBooking.id && ACTIVE.includes(other.status) && other.time < minutes + 90 && minutes < other.time + other.dur).reduce((sum, other) => sum + other.guests, 0);
        return seatsTotal > 0 && covers + g0 > seatsTotal * 0.85;
    };
    const timeOpts = Array.from({ length: 43 }, (_, i) => T0 + i * 15).map((minutes) => ({ value: String(minutes), label: tl(minutes) + (slotFull(minutes) ? " · full" : "") }));
    if (!timeOpts.some((option) => option.value === form.time)) timeOpts.unshift({ value: form.time, label: tl(t0) });
    const fullN = timeOpts.filter((option) => option.label.includes("full")).length;
    const dayOpts = Array.from({ length: 30 }, (_, i) => {
        const info = dayInfo(today, i);
        return { value: String(i), label: info.l + (i > 1 ? "" : `, ${info.dow} ${info.dt} ${info.mon}`) };
    });
    if (!dayOpts.some((option) => option.value === form.day)) dayOpts.unshift({ value: form.day, label: dayInfo(today, d0).l });
    const party = PARTY.includes(form.guests) ? PARTY : [...PARTY, form.guests].sort((a, b) => Number(a) - Number(b));

    const clash = tableIds.length ? bookings.find((other) => overlaps(draftBooking, other)) : undefined;
    const small = tableIds.length > 0 && seatsOf(board.tables, tableIds) < g0;
    const status = STATUS_FROM_LABEL[form.st] ?? "booked";
    const holdsTable = ACTIVE.includes(status);
    const clashLine = small
        ? `${tableName(board.tables, tableIds)} has ${seatsOf(board.tables, tableIds)} seats — too small for ${g0}.`
        : clash
          ? `${tableName(board.tables, tableIds)} is booked by ${clash.name} ${tl(clash.time)}–${tl(clash.time + clash.dur)}. Pick another table or time.`
          : "";
    const bigParty = g0 >= 8;
    const remindLabel = REMINDER_LABEL[board.settings.reminder].toLowerCase();

    const save = async () => {
        const name = form.name.trim();
        const missing = [!name ? "name" : "", !tableIds.length ? "table" : ""].filter(Boolean);
        if (missing.length) return setError(`Add the guest’s ${missing.join(" and ")} to save.`);
        if ((clash || small) && holdsTable) return;
        setError("");
        const body: BookingBody = {
            guestName: name,
            guestPhone: form.phone.trim(),
            guests: g0,
            date,
            time: t0,
            durationMinutes: du0,
            tableIds,
            source: form.src,
            occasion: form.occ === "None" ? null : form.occ,
            seatingPrefs: form.pref,
            allergies: form.alg.trim(),
            highChair: form.hc,
            preOrdered: bigParty && form.pre,
            depositLabel: bigParty && form.dep !== "No deposit" ? form.dep : null,
            note: form.note.trim(),
            ...(isEdit && { status }),
            ...(preset?.enquiryId && { enquiryId: preset.enquiryId }),
        };
        try {
            const hasPhone = body.guestPhone.replace(/\D/g, "").length >= 7;
            if (booking) {
                await withWhatsApp(hasPhone, () => actions.update.mutateAsync({ id: booking.id, body }));
                onDone(`Booking updated · ${name}`, `${g0} guests · ${tl(t0)} · ${tableName(board.tables, tableIds)}${hasPhone ? " · WhatsApp ready" : ""}`);
            } else {
                await withWhatsApp(hasPhone, () => actions.create.mutateAsync(body));
                onDone(`Booking saved for ${name}`, `${g0} guests · ${dayInfo(today, d0).l} ${tl(t0)} · ${tableName(board.tables, tableIds)}`);
            }
        } catch (caught) {
            onFail(caught);
        }
    };

    return (
        <RdsModal
            isOpen
            onClose={onClose}
            className={W720}
            title={isEdit ? "Edit booking" : "New booking"}
            subtitle={isEdit ? "The guest gets a WhatsApp with the changes" : `The guest gets a WhatsApp confirmation and a reminder ${remindLabel}`}
            icon="calendar"
            footer={footer(onClose, isEdit ? "Save changes" : "Save booking", () => void save(), actions.create.isPending || actions.update.isPending)}
        >
            <div className="rds-stack-2" style={{ gap: 18 }}>
                <div className="rds-stack-2" style={{ gap: 12 }}>
                    <span className="rds-t-heading">Guest</span>
                    <div className="rv-grid2">
                        <TextField label="Phone" value={form.phone} onChange={set("phone")} prefix="+91" placeholder="98xxx xxxxx" inputMode="tel" />
                        <TextField label="Guest name" value={form.name} onChange={set("name")} placeholder="e.g. Farah Khan" required />
                    </div>
                    {known && (
                        <div className="rv-known">
                            <Badge tone="primary" size="sm">
                                {known.visits >= 5 ? `Regular · ${known.visits} visits` : known.visits ? `${known.visits} visits` : "Booked before"}
                            </Badge>
                            <span className="rds-t-small rds-grow">{[known.allergies, known.note].filter(Boolean).join(" · ") || "Returning guest"}</span>
                            <Link to="/customers" className="rds-btn rds-btn-ghost rds-btn-sm" style={{ textDecoration: "none", boxSizing: "border-box" }}>
                                Profile
                            </Link>
                        </div>
                    )}
                    <ChipSelect label="Party size" items={party} value={form.guests} onChange={set("guests")} size="sm" />
                </div>
                <div className="rv-section">
                    <span className="rds-t-heading">When</span>
                    <div className="rv-grid2">
                        <Select label="Day" options={dayOpts} value={form.day} onChange={set("day")} icon="calendar" />
                        <Select label="Time" options={timeOpts} value={form.time} onChange={set("time")} icon="clock" />
                    </div>
                    <ChipSelect label="Table for" items={DURS} value={form.dur} onChange={set("dur")} size="sm" />
                    <span className="rds-t-caption rds-c-muted">{fullN ? `${fullN} times are full for ${g0} guests and marked “full”` : `All times open for ${g0} guests`}</span>
                </div>
                <div className="rv-section">
                    <span className="rds-t-heading">Table</span>
                    <div className="rv-grid2 tight">
                        {fitTables.map((option) => (
                            <OptionCard
                                key={option.key}
                                label={option.label}
                                description={option.description}
                                selected={form.table === option.key}
                                onSelect={() => set("table")(option.key)}
                                disabled={option.busy && form.table !== option.key}
                                dot={option.busy ? "danger" : "success"}
                            />
                        ))}
                    </div>
                    <span className="rds-t-caption rds-c-muted">
                        {fitTables.length
                            ? `Showing tables that fit ${g0} guests${g0 > 6 ? ", plus joined tables" : ""}. Smaller tables are hidden.`
                            : `No table fits ${g0} guests. Add tables on the Live floor page.`}
                    </span>
                </div>
                <div className="rv-section">
                    <span className="rds-t-heading">Details</span>
                    <ChipSelect label="Occasion" items={OCCASIONS} value={form.occ} onChange={set("occ")} size="sm" />
                    <ChipSelect label="Seating" items={PREFS} value={form.pref} onChange={set("pref")} multiple size="sm" />
                    <div className="rv-grid2">
                        <TextField label="Allergies" value={form.alg} onChange={set("alg")} placeholder="e.g. Nuts, gluten" />
                        <Select label="Source" options={SOURCES} value={form.src} onChange={set("src")} />
                    </div>
                    <div style={{ display: "flex", gap: 24, flexWrap: "wrap" }}>
                        <Checkbox label="High chair" checked={form.hc} onChange={set("hc")} />
                        {bigParty && <Checkbox label="Pre-order set menu" checked={form.pre} onChange={set("pre")} />}
                    </div>
                    {bigParty && <Select label="Deposit (big group)" options={DEPOSITS.includes(form.dep) ? DEPOSITS : [form.dep, ...DEPOSITS]} value={form.dep} onChange={set("dep")} />}
                    <TextField label="Note" value={form.note} onChange={set("note")} placeholder="Cake at 8, quiet corner…" />
                    {isEdit && <Select label="Status" options={STATUS_OPTIONS} value={form.st} onChange={set("st")} />}
                </div>
                {error && (
                    <Alert tone="danger" title="Missing details">
                        {error}
                    </Alert>
                )}
                {clashLine && holdsTable && (
                    <Alert tone="warning" title="Table overlaps another booking">
                        {clashLine}
                    </Alert>
                )}
            </div>
        </RdsModal>
    );
};

// ─── Cancel ────────────────────────────────────────────────────────────

export const CancelDialog = ({ booking, onClose, onDone, onFail }: { booking: Booking; onClose: () => void; onDone: Done; onFail: Fail }) => {
    const actions = useReservationActions();
    const cancel = async () => {
        try {
            await withWhatsApp(Boolean(booking.phone), () => actions.status.mutateAsync({ id: booking.id, status: "cancelled" }));
            onDone(`${booking.name}’s booking cancelled`, booking.phone ? "WhatsApp ready to send" : "No phone on the booking");
        } catch (caught) {
            onFail(caught);
        }
    };
    return (
        <RdsModal isOpen onClose={onClose} className={W440} size="sm" title={`Cancel ${booking.name}’s booking?`} icon="x" footer={footer(onClose, "Cancel booking", () => void cancel(), actions.status.isPending, true)}>
            <span className="rds-t-body rds-c-muted">
                {booking.guests} guests · {tl(booking.time)} · {booking.table || "Any table"}. They get a WhatsApp to let them know.
            </span>
        </RdsModal>
    );
};

// ─── Waitlist ──────────────────────────────────────────────────────────

/** When a table frees up today for a walk-in (null = booked soon). */
export function freeAt(board: ReservationBoard, tableId: string): number | null {
    const now = board.nowMinutes;
    const todays = board.bookings.filter((booking) => booking.date === board.today && booking.tableIds.includes(tableId));
    const sitting = todays.filter((booking) => (booking.status === "seated" || booking.status === "arrived") && booking.time <= now + 5);
    const at = sitting.length ? Math.max(...sitting.map((booking) => booking.time + booking.dur)) : now;
    const next = todays.filter((booking) => (booking.status === "booked" || booking.status === "pending") && booking.time < at + 75 && booking.time + booking.dur > at);
    return next.length ? null : Math.max(at, now);
}

export const SeatWalkInDialog = ({ entry, board, initialTable, onClose, onDone, onFail }: { entry: WaitEntry; board: ReservationBoard; initialTable: string; onClose: () => void; onDone: Done; onFail: Fail }) => {
    const actions = useReservationActions();
    const [table, setTable] = useState(initialTable);
    const options = board.tables
        .filter((option) => option.seats >= entry.guests && !option.outOfService)
        .map((option) => {
            const at = freeAt(board, option.id);
            const off = at == null || at > board.nowMinutes;
            return { ...option, off, description: `${option.seats} seats · ${off ? (at ? `free ${tl(at)}` : "booked soon") : "free now"}` };
        });
    const seat = async () => {
        if (!table) return;
        try {
            const result = await actions.seat.mutateAsync({ id: entry.id, tableId: table });
            onDone(`${entry.name} seated at ${result.table}`, "Moved from the waitlist");
        } catch (caught) {
            onFail(caught);
        }
    };
    return (
        <RdsModal isOpen onClose={onClose} className={W520} title={`Seat ${entry.name} · ${entry.guests} guests`} subtitle="Pick the table they’re sitting at" icon="users" footer={footer(onClose, "Seat here", () => void seat(), actions.seat.isPending)}>
            <div className="rds-stack-2" style={{ gap: 10 }}>
                <div className="rv-grid2 tight">
                    {options.map((option) => (
                        <OptionCard key={option.id} label={option.name} description={option.description} selected={table === option.id} onSelect={() => setTable(option.id)} disabled={option.off} />
                    ))}
                </div>
                <span className="rds-t-caption rds-c-muted">Tables smaller than {entry.guests} seats are hidden. Busy tables are greyed out.</span>
            </div>
        </RdsModal>
    );
};

export const AddWalkInDialog = ({ onClose, onDone, onFail }: { onClose: () => void; onDone: Done; onFail: Fail }) => {
    const actions = useReservationActions();
    const [form, setForm] = useState({ name: "", phone: "", guests: "2", source: "Walk-in", note: "" });
    const [error, setError] = useState("");
    const set = (key: keyof typeof form) => (value: unknown) => setForm((current) => ({ ...current, [key]: value && typeof value === "object" && "target" in (value as object) ? (value as { target: { value: string } }).target.value : value }));
    const add = async () => {
        if (!form.name.trim()) return setError("Add the guest’s name.");
        try {
            const hasPhone = form.phone.replace(/\D/g, "").length >= 7;
            const result = await withWhatsApp(hasPhone, () => actions.addWait.mutateAsync({ guestName: form.name.trim(), guestPhone: form.phone.trim(), guests: parseInt(form.guests, 10) || 2, source: form.source, note: form.note.trim() || undefined }));
            onDone(`${result.name} added to the waitlist`, hasPhone ? "Waitlist message ready on WhatsApp" : undefined);
        } catch (caught) {
            onFail(caught);
        }
    };
    return (
        <RdsModal isOpen onClose={onClose} className={W480} title="Add walk-in" subtitle="They get a WhatsApp when their table is ready" icon="user-plus" footer={footer(onClose, "Add to waitlist", () => void add(), actions.addWait.isPending)}>
            <div className="rds-stack-2" style={{ gap: 14 }}>
                <div className="rv-grid2">
                    <TextField label="Guest name" value={form.name} onChange={set("name")} placeholder="e.g. Meera Iyer" required error={error || undefined} />
                    <TextField label="Phone" value={form.phone} onChange={set("phone")} prefix="+91" placeholder="98xxx xxxxx" inputMode="tel" />
                </div>
                <ChipSelect label="Party size" items={PARTY} value={form.guests} onChange={set("guests")} size="sm" />
                <ChipSelect label="Came via" items={["Walk-in", "WhatsApp", "Phone"]} value={form.source} onChange={set("source")} size="sm" />
                <TextField label="Note" value={form.note} onChange={set("note")} placeholder="Prefers outdoor, has a pram…" />
            </div>
        </RdsModal>
    );
};

// ─── Settings ──────────────────────────────────────────────────────────

const invert = <K extends string>(labels: Record<K, string>) => Object.fromEntries(Object.entries(labels).map(([key, label]) => [label, key])) as Record<string, K>;

export const SettingsDialog = ({ settings, onClose, onDone, onFail }: { settings: RvSettings; onClose: () => void; onDone: Done; onFail: Fail }) => {
    const actions = useReservationActions();
    const [cfg, setCfg] = useState(settings);
    const set = <K extends keyof RvSettings>(key: K) => (value: RvSettings[K]) => setCfg((current) => ({ ...current, [key]: value }));
    const save = async () => {
        try {
            await actions.saveSettings.mutateAsync(cfg);
            onDone("Booking settings saved", cfg.onlineBooking ? `Online booking on · max ${cfg.maxOnlineParty}` : "Online booking is off");
        } catch (caught) {
            onFail(caught);
        }
    };
    const pick = <K extends keyof RvSettings>(key: K, labels: Record<string, string>) => ({
        options: Object.values(labels),
        value: labels[String(cfg[key])],
        onChange: (label: string) => set(key)(invert(labels)[label] as RvSettings[K]),
    });
    return (
        <RdsModal isOpen onClose={onClose} className={W560} title="Booking settings" icon="settings" footer={footer(onClose, "Save", () => void save(), actions.saveSettings.isPending)}>
            <div className="rds-stack-2" style={{ gap: 14 }}>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 12, cursor: "pointer" }}>
                    <Toggle label="Online booking" checked={cfg.onlineBooking} onChange={(value) => set("onlineBooking")(value)} />
                    <span className="rds-stack-0">
                        <span className="rds-t-small">Online booking</span>
                        <span className="rds-t-caption rds-c-muted">Café page and WhatsApp bot take bookings</span>
                    </span>
                </label>
                <div className="rv-grid2">
                    <Select label="Max party size online" options={["4 guests", "6 guests", "8 guests", "10 guests"]} value={`${cfg.maxOnlineParty} guests`} onChange={(value) => set("maxOnlineParty")(parseInt(value, 10))} />
                    <Select label="Guests can book up to" options={["7 days", "14 days", "30 days", "60 days"]} value={`${cfg.windowDays} days`} onChange={(value) => set("windowDays")(parseInt(value, 10))} />
                    <Select label="Lunch slot" {...pick("lunchSlot", LUNCH_LABEL)} />
                    <Select label="Evening slot" {...pick("eveningSlot", EVENING_LABEL)} />
                    <Select label="Default table time" options={DURS} value={`${cfg.defaultDuration} min`} onChange={(value) => set("defaultDuration")(parseInt(value, 10))} />
                    <Select label="Reminder" {...pick("reminder", REMINDER_LABEL)} />
                </div>
                <Select label="No-show rule" {...pick("noShowRule", NOSHOW_LABEL)} />
                <span className="rds-t-caption rds-c-muted">Bigger groups than the online max must call or WhatsApp you.</span>
            </div>
        </RdsModal>
    );
};

const TARGETS: Record<string, EnquiryForm["replyTargetMinutes"]> = { "1 hour": 60, "2 hours": 120, "4 hours": 240 };

export const EnquiryFormDialog = ({ form, url, onClose, onDone, onFail }: { form: EnquiryForm; url: string; onClose: () => void; onDone: Done; onFail: Fail }) => {
    const actions = useReservationActions();
    const [value, setValue] = useState(form);
    const save = async () => {
        if (!value.fields.length) return onFail(new Error("Ask for at least one detail."));
        try {
            await actions.saveForm.mutateAsync(value);
            onDone("Enquiry form saved", `Reply target ${Object.keys(TARGETS).find((key) => TARGETS[key] === value.replyTargetMinutes)}`);
        } catch (caught) {
            onFail(caught);
        }
    };
    return (
        <RdsModal isOpen onClose={onClose} className={W480} size="sm" title="Enquiry form" icon="settings" footer={footer(onClose, "Done", () => void save(), actions.saveForm.isPending)}>
            <div className="rds-stack-2" style={{ gap: 14 }}>
                <ChipSelect
                    label="Ask for"
                    items={["Name", "Phone", "Email", "Date", "Guests", "Budget", "Food preference", "Notes"]}
                    value={value.fields}
                    onChange={(fields: string[]) => setValue((current) => ({ ...current, fields: Array.from(new Set(["Name", "Phone", ...fields])) }))}
                    multiple
                    size="sm"
                />
                <ChipSelect label="Show the form on" items={["Café page", "Instagram link", "Google", "WhatsApp bot"]} value={value.places} onChange={(places: string[]) => setValue((current) => ({ ...current, places }))} multiple size="sm" />
                <Select
                    label="Reply target"
                    options={Object.keys(TARGETS)}
                    value={Object.keys(TARGETS).find((key) => TARGETS[key] === value.replyTargetMinutes)}
                    onChange={(label) => setValue((current) => ({ ...current, replyTargetMinutes: TARGETS[label] ?? 120 }))}
                />
                <span className="rds-t-caption rds-c-muted">{url.replace(/^https?:\/\//, "")}</span>
            </div>
        </RdsModal>
    );
};
