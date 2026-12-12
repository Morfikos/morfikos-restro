import { useEffect, useRef, useState } from "react";
import { Alert, Badge, Button, ChipSelect, OptionCard, Select, Tabs, TextField } from "@morfikos/design-system";
import { RdsModal } from "@/components/rds-modal";
import type { LiveFloorFloor, LiveTable, QrDesign, TableShape } from "./api";
import { buildQr, downloadQr } from "./qr";

/** A QR drawn in the branch's design, redrawn when anything changes. */
export const QrPreview = ({ link, design, initial, size, className }: { link: string; design: QrDesign; initial: string; size: number; className?: string }) => {
    const ref = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const element = ref.current;
        if (!element) return;
        element.innerHTML = "";
        buildQr(link, design, initial, size).append(element);
    }, [link, design, initial, size]);

    return <div ref={ref} className={className} style={{ width: size, height: size }} aria-label="QR code" role="img" />;
};

/** "Seat guests": how many are sitting down. */
export const SeatDialog = ({ table, onClose, onSeat }: { table: LiveTable | null; onClose: () => void; onSeat: (guests: number) => void }) => {
    const [guests, setGuests] = useState("2");

    useEffect(() => {
        if (table) setGuests(String(Math.min(2, table.seats)));
    }, [table]);

    const options = table ? Array.from({ length: Math.max(table.seats + 2, 4) }, (_, index) => String(index + 1)) : [];

    return (
        <RdsModal
            isOpen={table !== null}
            onClose={onClose}
            title={`Seat guests at ${table?.name ?? ""}`}
            subtitle="Opens POS billing on this table to take the order"
            icon="users"
            size="sm"
            footer={[
                <Button key="cancel" variant="secondary" onClick={onClose}>
                    Cancel
                </Button>,
                <Button key="seat" icon="check" onClick={() => onSeat(Number(guests))}>
                    Seat and take order
                </Button>,
            ]}
        >
            <ChipSelect label="Guests" size="sm" items={options} value={guests} onChange={(value: string) => setGuests(value)} />
            {table && Number(guests) > table.seats && <p className="mt-2 text-sm text-warning-primary">More guests than seats. Bring extra chairs.</p>}
        </RdsModal>
    );
};

/**
 * A local date and time for a datetime-local input.
 *
 * @param date - The instant.
 * @returns "YYYY-MM-DDTHH:mm".
 */
function localInput(date: Date): string {
    const pad = (value: number) => String(value).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** "Reserve": who's coming, when and how many. */
export const ReserveDialog = ({
    table,
    onClose,
    isSubmitting,
    error,
    onReserve,
}: {
    table: LiveTable | null;
    onClose: () => void;
    isSubmitting: boolean;
    error: string | null;
    onReserve: (input: { guestName: string; guestPhone?: string; guests: number; reservedFor: string; note?: string }) => void;
}) => {
    const [form, setForm] = useState({ name: "", phone: "", guests: "2", when: "", note: "" });
    const [touched, setTouched] = useState(false);

    useEffect(() => {
        if (table) {
            // Next half hour, at least 30 minutes from now.
            const next = new Date(Date.now() + 30 * 60_000);
            next.setMinutes(next.getMinutes() < 30 ? 30 : 60, 0, 0);
            setForm({ name: "", phone: "", guests: String(Math.min(2, table.seats)), when: localInput(next), note: "" });
            setTouched(false);
        }
    }, [table]);

    const errors = {
        name: form.name.trim() ? undefined : "Enter the guest's name",
        phone: !form.phone || /^\+?[0-9 -]{7,16}$/.test(form.phone.trim()) ? undefined : "Enter a valid phone number",
        guests: Number(form.guests) >= 1 ? undefined : "At least 1 guest",
        when: form.when && !Number.isNaN(new Date(form.when).getTime()) ? undefined : "Pick a date and time",
    };
    const show = (message?: string) => (touched ? message : undefined);

    return (
        <RdsModal
            isOpen={table !== null}
            onClose={onClose}
            title={`Reserve ${table?.name ?? ""}`}
            subtitle={table ? `${table.seats} seats` : undefined}
            icon="calendar"
            footer={[
                <Button key="cancel" variant="secondary" onClick={onClose}>
                    Cancel
                </Button>,
                <Button
                    key="reserve"
                    icon="check"
                    loading={isSubmitting}
                    onClick={() => {
                        setTouched(true);
                        if (Object.values(errors).some(Boolean)) return;
                        onReserve({
                            guestName: form.name.trim(),
                            ...(form.phone.trim() && { guestPhone: form.phone.trim() }),
                            guests: Number(form.guests),
                            reservedFor: new Date(form.when).toISOString(),
                            ...(form.note.trim() && { note: form.note.trim() }),
                        });
                    }}
                >
                    Reserve table
                </Button>,
            ]}
        >
            <div className="flex flex-col gap-4">
                <TextField label="Guest name" required value={form.name} error={show(errors.name)} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="e.g. Arjun Nair" />
                <div className="grid gap-4 sm:grid-cols-2">
                    <TextField label="Phone (optional)" inputMode="tel" value={form.phone} error={show(errors.phone)} onChange={(event) => setForm({ ...form, phone: event.target.value })} placeholder="98765 43210" />
                    <TextField label="Guests" required inputMode="numeric" value={form.guests} error={show(errors.guests)} onChange={(event) => setForm({ ...form, guests: event.target.value.replace(/\D/g, "").slice(0, 3) })} />
                </div>
                <TextField label="Date and time" required type="datetime-local" value={form.when} error={show(errors.when)} onChange={(event) => setForm({ ...form, when: event.target.value })} />
                <TextField label="Note (optional)" placeholder="e.g. Birthday, window seat" value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} />
                {error && <Alert tone="danger" title={error} />}
            </div>
        </RdsModal>
    );
};

/** "Show QR": the table's QR, link, and download. */
export const ShowQrDialog = ({ table, design, initial, onClose, onPrint }: { table: LiveTable | null; design: QrDesign; initial: string; onClose: () => void; onPrint: (table: LiveTable) => void }) => (
    <RdsModal
        isOpen={table !== null}
        onClose={onClose}
        title={`Table ${table?.name ?? ""} QR`}
        subtitle="Guests scan it to see the menu and order at this table"
        icon="link"
        size="sm"
        footer={[
            <Button key="print" variant="secondary" icon="printer" onClick={() => table && onPrint(table)}>
                Print sticker
            </Button>,
            <Button key="png" icon="download" onClick={() => table && void downloadQr(table.qr.url, design, initial, 1024, `table-${table.name}-qr`, "png")}>
                Download PNG
            </Button>,
        ]}
    >
        {table && (
            <div className="flex flex-col items-center gap-3">
                <QrPreview link={table.qr.url} design={design} initial={initial} size={220} />
                <p className="text-center text-sm break-all text-tertiary">{table.qr.url}</p>
                <Badge tone="neutral" size="sm">{`${table.qr.scans30d} scans in 30 days`}</Badge>
            </div>
        )}
    </RdsModal>
);

/** "Add tables": one table or several numbered ones. */
export const AddTablesDialog = ({
    isOpen,
    onClose,
    floors,
    defaultFloorId,
    suggestedNumber,
    isSubmitting,
    error,
    onAdd,
}: {
    isOpen: boolean;
    onClose: () => void;
    floors: LiveFloorFloor[];
    defaultFloorId: string | null;
    suggestedNumber: number;
    isSubmitting: boolean;
    error: string | null;
    onAdd: (
        input:
            | { mode: "one"; name: string; seats: number; floorId: string | null; shape: TableShape }
            | { mode: "several"; prefix: string; startNumber: number; count: number; seats: number; floorId: string | null; shape: TableShape },
    ) => void;
}) => {
    const [mode, setMode] = useState<"one" | "several">("one");
    const [form, setForm] = useState({ name: "", prefix: "T", start: "1", count: "4", seats: "2", floorId: "none", shape: "SQUARE" as TableShape });
    const [touched, setTouched] = useState(false);

    useEffect(() => {
        if (isOpen) {
            setMode("one");
            setForm({ name: `T${suggestedNumber}`, prefix: "T", start: String(suggestedNumber), count: "4", seats: "2", floorId: defaultFloorId ?? floors[0]?.id ?? "none", shape: "SQUARE" });
            setTouched(false);
        }
    }, [isOpen, defaultFloorId, floors, suggestedNumber]);

    const seats = Number(form.seats);
    const errors = {
        name: mode === "one" && !form.name.trim() ? "Enter a table label" : undefined,
        count: mode === "several" && !(Number(form.count) >= 1 && Number(form.count) <= 50) ? "1 to 50 tables" : undefined,
        start: mode === "several" && !(Number(form.start) >= 1) ? "From 1" : undefined,
        seats: seats >= 1 && seats <= 30 ? undefined : "1 to 30 seats",
    };
    const show = (message?: string) => (touched ? message : undefined);
    const floorId = form.floorId === "none" ? null : form.floorId;
    const preview = mode === "several" && Number(form.count) >= 1 ? `${form.prefix}${form.start} to ${form.prefix}${Number(form.start) + Number(form.count) - 1}` : null;

    return (
        <RdsModal
            isOpen={isOpen}
            onClose={onClose}
            title="Add tables"
            subtitle="They show on the live floor, POS and waiter app, each with its own QR"
            icon="plus"
            footer={[
                <Button key="cancel" variant="secondary" onClick={onClose}>
                    Cancel
                </Button>,
                <Button
                    key="add"
                    loading={isSubmitting}
                    onClick={() => {
                        setTouched(true);
                        if (Object.values(errors).some(Boolean)) return;
                        onAdd(
                            mode === "one"
                                ? { mode, name: form.name.trim(), seats, floorId, shape: form.shape }
                                : { mode, prefix: form.prefix.trim(), startNumber: Number(form.start), count: Number(form.count), seats, floorId, shape: form.shape },
                        );
                    }}
                >
                    {mode === "one" ? "Add table" : `Add ${form.count || 0} tables`}
                </Button>,
            ]}
        >
            <div className="flex flex-col gap-4">
                <Tabs
                    variant="soft"
                    fill
                    value={mode}
                    onChange={(value) => setMode(value as "one" | "several")}
                    items={[
                        { value: "one", label: "One table" },
                        { value: "several", label: "Several tables" },
                    ]}
                />
                {mode === "one" ? (
                    <div className="grid gap-4 sm:grid-cols-2">
                        <TextField label="Table label" required value={form.name} error={show(errors.name)} onChange={(event) => setForm({ ...form, name: event.target.value.slice(0, 30) })} placeholder="e.g. T9 or Window 1" />
                        <TextField label="Seats each" required inputMode="numeric" value={form.seats} error={show(errors.seats)} onChange={(event) => setForm({ ...form, seats: event.target.value.replace(/\D/g, "").slice(0, 2) })} />
                    </div>
                ) : (
                    <div className="grid gap-4 sm:grid-cols-4">
                        <TextField label="Prefix" value={form.prefix} onChange={(event) => setForm({ ...form, prefix: event.target.value.slice(0, 10) })} />
                        <TextField label="Start at" inputMode="numeric" value={form.start} error={show(errors.start)} onChange={(event) => setForm({ ...form, start: event.target.value.replace(/\D/g, "").slice(0, 4) })} />
                        <TextField label="How many" inputMode="numeric" value={form.count} error={show(errors.count)} onChange={(event) => setForm({ ...form, count: event.target.value.replace(/\D/g, "").slice(0, 2) })} />
                        <TextField label="Seats each" inputMode="numeric" value={form.seats} error={show(errors.seats)} onChange={(event) => setForm({ ...form, seats: event.target.value.replace(/\D/g, "").slice(0, 2) })} />
                    </div>
                )}
                {preview && <p className="-mt-2 text-sm text-tertiary">Creates {preview}</p>}
                <Select
                    label="Floor"
                    options={[...floors.map((floor) => ({ value: floor.id, label: floor.name })), { value: "none", label: "No floor yet" }]}
                    value={form.floorId}
                    onChange={(value) => setForm({ ...form, floorId: value })}
                />
                <div className="flex flex-col gap-2">
                    <span className="text-sm font-medium text-secondary">Shape</span>
                    <div className="grid grid-cols-3 gap-3">
                        <OptionCard label="Square" align="center" selected={form.shape === "SQUARE"} onSelect={() => setForm({ ...form, shape: "SQUARE" })} />
                        <OptionCard label="Round" align="center" selected={form.shape === "ROUND"} onSelect={() => setForm({ ...form, shape: "ROUND" })} />
                        <OptionCard label="Long" align="center" selected={form.shape === "RECTANGLE"} onSelect={() => setForm({ ...form, shape: "RECTANGLE" })} />
                    </div>
                </div>
                <p className="text-sm text-tertiary">A QR code is created automatically.</p>
                {error && <Alert tone="danger" title={error} />}
            </div>
        </RdsModal>
    );
};

/** "Manage floors": rename, delete empty ones, add new. */
export const FloorsDialog = ({
    isOpen,
    onClose,
    floors,
    error,
    onAdd,
    onRename,
    onDelete,
}: {
    isOpen: boolean;
    onClose: () => void;
    floors: LiveFloorFloor[];
    error: string | null;
    onAdd: (name: string) => Promise<void>;
    onRename: (floorId: string, name: string) => Promise<void>;
    onDelete: (floorId: string) => Promise<void>;
}) => {
    const [name, setName] = useState("");
    const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
    const [busy, setBusy] = useState<string | null>(null);

    const run = async (key: string, work: () => Promise<void>) => {
        setBusy(key);
        try {
            await work();
        } catch {
            // The error shows from the mutation.
        } finally {
            setBusy(null);
        }
    };

    return (
        <RdsModal isOpen={isOpen} onClose={onClose} title="Manage floors" icon="layout" footer={null}>
            <div className="flex flex-col gap-4">
                {floors.length > 0 && (
                    <ul className="flex flex-col divide-y divide-secondary rounded-xl border border-secondary">
                        {floors.map((floor) => (
                            <li key={floor.id} className="flex items-center gap-2 px-3 py-2.5">
                                {editing?.id === floor.id ? (
                                    <form
                                        className="flex flex-1 items-center gap-2"
                                        onSubmit={(event) => {
                                            event.preventDefault();
                                            if (!editing.name.trim()) return;
                                            void run(`rename-${floor.id}`, async () => {
                                                await onRename(floor.id, editing.name.trim());
                                                setEditing(null);
                                            });
                                        }}
                                    >
                                        <div className="flex-1">
                                            <TextField aria-label="Floor name" value={editing.name} onChange={(event) => setEditing({ ...editing, name: event.target.value })} />
                                        </div>
                                        <Button type="submit" size="sm" loading={busy === `rename-${floor.id}`}>
                                            Save
                                        </Button>
                                        <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                                            Cancel
                                        </Button>
                                    </form>
                                ) : (
                                    <>
                                        <button type="button" className="flex flex-1 flex-col text-left" onClick={() => setEditing({ id: floor.id, name: floor.name })} title="Rename">
                                            <span className="font-semibold text-primary hover:underline">{floor.name}</span>
                                            <span className="text-xs text-tertiary">
                                                {floor.tableCount} {floor.tableCount === 1 ? "table" : "tables"}
                                            </span>
                                        </button>
                                        <Button
                                            size="sm"
                                            variant="ghost"
                                            icon="trash"
                                            label={floor.tableCount > 0 ? `${floor.name} has tables` : `Delete ${floor.name}`}
                                            disabled={floor.tableCount > 0}
                                            loading={busy === `delete-${floor.id}`}
                                            onClick={() => void run(`delete-${floor.id}`, () => onDelete(floor.id))}
                                        />
                                    </>
                                )}
                            </li>
                        ))}
                    </ul>
                )}
                <form
                    className="flex items-end gap-2"
                    onSubmit={(event) => {
                        event.preventDefault();
                        if (!name.trim()) return;
                        void run("add", async () => {
                            await onAdd(name.trim());
                            setName("");
                        });
                    }}
                >
                    <div className="flex-1">
                        <TextField label="New floor or area" placeholder="e.g. Terrace" value={name} onChange={(event) => setName(event.target.value)} />
                    </div>
                    <Button type="submit" variant="secondary" icon="plus" disabled={!name.trim()} loading={busy === "add"}>
                        Add
                    </Button>
                </form>
                {error && <Alert tone="danger" title={error} />}
                <p className="text-sm text-tertiary">Floors with tables can't be deleted. Move or delete their tables first.</p>
            </div>
        </RdsModal>
    );
};
