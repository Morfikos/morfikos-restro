import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { Badge, Button, EmptyState, PageHeader, Select, Tabs, Toast } from "@morfikos/design-system";
import { type OrderDetail, printBill } from "@morfikos/pos";
import { useLiveOrdersStream } from "@/features/live-orders/api";
import { ApiError, api } from "@/lib/api";
import { useAuthStore } from "@/stores/auth-store";
import { cx } from "@/utils/cx";
import { type FloorObject, type FloorObjectType, type LiveStatus, type LiveTable, type QrDesign, useLiveFloor, useLiveFloorActions, useQrDesign } from "./api";
import { AddTablesDialog, FloorsDialog, ReserveDialog, SeatDialog, ShowQrDialog } from "./floor-dialogs";
import { ADDABLE_OBJECTS, cafeTemplate, FloorMap, LayoutToolbar, type Placement, placeTables, WAITER_DOTS } from "./floor-map";
import { CARD_STATUS_LABEL, duration, rupees, STATUS_LABEL, STATUS_TONE, tableNote } from "./format";
import { printStickers, QrDesignerTab, TablesQrTab } from "./qr-tabs";
import { FloorNow, type TableAction, TablePanel } from "./table-panel";

type PageTab = "floor" | "tables" | "designer";
type View = "map" | "cards" | "list";

const STATUSES: LiveStatus[] = ["free", "eating", "bill_asked", "reserved", "out_of_service"];
const VIEW_KEY = "morfikos-floor-view";

/** Legend chip colours (same as the map). */
const LEGEND_SWATCH: Record<LiveStatus, string> = {
    free: "border-fg-success-primary bg-primary",
    eating: "border-brand bg-primary",
    bill_asked: "border-fg-warning-primary bg-primary",
    reserved: "border-fg-tertiary bg-primary",
    out_of_service: "border-secondary bg-tertiary",
};

/**
 * A readable message for a failed request.
 *
 * @param error - The error.
 * @returns The message.
 */
function errorMessage(error: unknown): string | null {
    if (!error) return null;
    return error instanceof ApiError ? error.message : "Something went wrong. Check your connection and try again.";
}

/** One of the five number cards. */
const Stat = ({ label, value, caption, danger, loading }: { label: string; value: string; caption: string; danger?: boolean; loading?: boolean }) => (
    <article className="flex flex-col gap-1 rounded-xl border border-secondary bg-primary p-4 shadow-xs">
        <span className="text-sm text-tertiary">{label}</span>
        {loading ? <span className="h-7 w-16 animate-pulse rounded bg-tertiary" /> : <span className={cx("text-xl font-semibold tabular-nums", danger ? "text-error-primary" : "text-primary")}>{value}</span>}
        <span className="text-sm text-tertiary">{caption}</span>
    </article>
);

/** A small drawing of a table for the Cards view. */
const MiniTable = ({ table }: { table: LiveTable }) => {
    const used = table.order?.guestCount ?? (table.order ? table.seats : 0);
    const top = Math.ceil(table.seats / 2);
    const bottom = table.seats - top;
    const active = table.status === "eating" || table.status === "bill_asked";
    const chair = (index: number) => cx("h-2 w-7 rounded-full", index < used ? (table.status === "bill_asked" ? "bg-warning-solid" : "bg-brand-solid") : "bg-tertiary");
    const box = cx(
        "border-2",
        active ? "border-brand bg-brand-primary" : table.status === "out_of_service" ? "border-secondary bg-tertiary" : "border-secondary bg-secondary",
        table.shape === "ROUND" ? "size-20 rounded-full" : table.shape === "RECTANGLE" || table.seats > 4 ? "h-16 w-36 rounded-lg" : "size-20 rounded-lg",
    );

    return (
        <div className="flex flex-col items-center gap-2 py-3">
            <div className="flex gap-3">{Array.from({ length: top }, (_, index) => <span key={index} className={chair(index)} />)}</div>
            <div className={box} />
            <div className="flex gap-3">{Array.from({ length: bottom }, (_, index) => <span key={index} className={chair(top + index)} />)}</div>
        </div>
    );
};

/**
 * Tables & space, as in the "Owner · Tables and space" design: the live
 * floor (map, cards, list) with the table panel and "Floor now", the
 * table QR codes, and the QR designer.
 */
export const LiveFloorPage = () => {
    const branchId = useAuthStore((state) => state.branchId);
    const navigate = useNavigate();
    const live = useLiveFloor(branchId);
    const qr = useQrDesign(branchId);
    const actions = useLiveFloorActions(branchId);
    useLiveOrdersStream(branchId, ["live-floor"]);

    const [tab, setTab] = useState<PageTab>("floor");
    const [view, setView] = useState<View>(() => (localStorage.getItem(VIEW_KEY) as View | null) ?? "map");
    const [floorFilter, setFloorFilter] = useState<string | null>(null);
    const [statusFilter, setStatusFilter] = useState<"all" | LiveStatus>("all");
    const [waiterFilter, setWaiterFilter] = useState("all");
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [busy, setBusy] = useState<TableAction | null>(null);
    const [seatFor, setSeatFor] = useState<LiveTable | null>(null);
    const [reserveFor, setReserveFor] = useState<LiveTable | null>(null);
    const [qrFor, setQrFor] = useState<LiveTable | null>(null);
    const [addOpen, setAddOpen] = useState(false);
    const [floorsOpen, setFloorsOpen] = useState(false);
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState<{ placements: Map<string, Placement>; objects: FloorObject[] } | null>(null);
    const [selectedObject, setSelectedObject] = useState<number | null>(null);
    const [toast, setToast] = useState<{ title: string; description?: string } | null>(null);

    const data = live.data;
    const design: QrDesign | null = qr.data?.design ?? null;
    const restaurant = data?.branch.restaurant ?? qr.data?.restaurant ?? "Menu";

    const notify = (title: string, description?: string) => {
        setToast({ title, description });
        setTimeout(() => setToast(null), 4000);
    };

    // The floor shown on the map: the chosen one, or the first.
    const floor = data ? (data.floors.find((entry) => entry.id === floorFilter) ?? (floorFilter === "all" ? null : data.floors[0] ?? null)) : null;
    const floorTables = useMemo(() => {
        if (!data) return [];
        if (floorFilter === "all") return data.tables;
        return floor ? data.tables.filter((table) => table.floorId === floor.id) : data.tables.filter((table) => !table.floorId);
    }, [data, floor, floorFilter]);
    const unplaced = data?.tables.filter((table) => !table.floorId) ?? [];

    const matches = (table: LiveTable) => (statusFilter === "all" || table.status === statusFilter) && (waiterFilter === "all" || table.waiter?.id === waiterFilter);
    const visibleTables = floorTables.filter(matches);
    const selected = data?.tables.find((table) => table.id === selectedId) ?? null;
    const waiterOrder = data?.waiters.map((waiter) => waiter.id) ?? [];

    // Numbers for the shown floor (sales: all floors).
    const inUse = floorTables.filter((table) => table.status === "eating" || table.status === "bill_asked");
    const countable = floorTables.filter((table) => table.status !== "out_of_service");
    const guests = inUse.reduce((sum, table) => sum + (table.order?.guestCount ?? 0), 0);
    const seats = countable.reduce((sum, table) => sum + table.seats, 0);
    const running = inUse.reduce((sum, table) => sum + (table.order?.amount ?? 0), 0);
    const avgSitting = inUse.length ? Math.round(inUse.reduce((sum, table) => sum + (table.order?.seatedMinutes ?? 0), 0) / inUse.length) : 0;
    const longStays = inUse.filter((table) => (table.order?.seatedMinutes ?? 0) >= (data?.thresholds.longStayMinutes ?? 75)).length;
    const floorName = floorFilter === "all" ? "All floors" : (floor?.name ?? "Unplaced tables");

    const goToPos = (params: Record<string, string>) => navigate(`/pos-billing?${new URLSearchParams(params)}`);

    const run = async (action: TableAction, work: () => Promise<unknown>, done?: string) => {
        setBusy(action);
        try {
            await work();
            if (done) notify(done);
        } catch (error) {
            notify("Not done", errorMessage(error) ?? undefined);
        } finally {
            setBusy(null);
        }
    };

    const onAction = (table: LiveTable, action: TableAction) => {
        switch (action) {
            case "pos":
                if (table.order) goToPos({ order: table.order.id });
                break;
            case "ask-bill":
                if (!table.order) return;
                void run(
                    action,
                    async () => {
                        const orderId = table.order!.id;
                        const bill = await actions.askBill.mutateAsync(orderId);
                        // Print it: network printer if set up, else the browser.
                        if (!(await actions.printOnPrinter(orderId))) {
                            printBill(await api<OrderDetail>(`/orders/${orderId}`), bill);
                        }
                    },
                    `Bill created for ${table.name}`,
                );
                break;
            case "seat":
                setSeatFor(table);
                break;
            case "reserve":
                setReserveFor(table);
                break;
            case "clean":
                void run(action, () => actions.updateTable.mutateAsync({ tableId: table.id, cleaned: true }), `${table.name} is clean`);
                break;
            case "block":
                void run(action, () => actions.updateTable.mutateAsync({ tableId: table.id, outOfService: true }), `${table.name} blocked`);
                break;
            case "unblock":
                void run(action, () => actions.updateTable.mutateAsync({ tableId: table.id, outOfService: false }), `${table.name} back in service`);
                break;
            case "show-qr":
                setQrFor(table);
                break;
            case "guests-arrived":
                if (!table.reservation) return;
                void run(action, async () => {
                    await actions.updateReservation.mutateAsync({ reservationId: table.reservation!.id, status: "seated" });
                    goToPos({ table: table.id, guests: String(table.reservation!.guests) });
                });
                break;
            case "cancel-reservation":
                if (!table.reservation) return;
                void run(action, () => actions.updateReservation.mutateAsync({ reservationId: table.reservation!.id, status: "cancelled" }), "Reservation cancelled");
                break;
        }
    };

    const startEditing = () => {
        if (!floor) return;
        // Tables without a floor can be placed on this one.
        const editable = [...floorTables, ...unplaced.filter((table) => !floorTables.includes(table))];
        setDraft({ placements: placeTables(editable, floor), objects: floor.objects.map((object) => ({ ...object })) });
        setSelectedObject(null);
        setEditing(true);
        setSelectedId(null);
    };

    const addObject = (type: FloorObjectType) => {
        if (!draft || !floor) return;
        const preset = ADDABLE_OBJECTS.find((entry) => entry.type === type)!;
        setDraft({
            ...draft,
            objects: [
                ...draft.objects,
                {
                    type,
                    label: null,
                    positionX: Math.max(0, floor.width / 2 - preset.width / 2),
                    positionY: Math.max(0, floor.height / 2 - preset.height / 2),
                    width: preset.width,
                    height: preset.height,
                    rotation: 0,
                },
            ],
        });
        setSelectedObject(draft.objects.length);
    };

    const saveLayout = () => {
        if (!draft || !floor) return;
        actions.saveLayout.mutate(
            {
                floorId: floor.id,
                tables: [...draft.placements.values()].map((placement) => ({
                    id: placement.id,
                    positionX: placement.x,
                    positionY: placement.y,
                    width: placement.width,
                    height: placement.height,
                    rotation: 0,
                    shape: placement.shape,
                })),
                objects: draft.objects,
            },
            {
                onSuccess: () => {
                    setEditing(false);
                    setDraft(null);
                    notify("Layout saved");
                },
                onError: (error) => notify("Layout not saved", errorMessage(error) ?? undefined),
            },
        );
    };

    if (!branchId) {
        return (
            <div className="p-6 lg:p-8">
                <EmptyState state="locked" title="No branch selected" description="Pick a branch to see its floor." variant="card" />
            </div>
        );
    }

    const statusCounts = STATUSES.map((status) => ({ status, count: floorTables.filter((table) => table.status === status).length }));
    const suggestedNumber =
        Math.max(0, ...(data?.tables ?? []).map((table) => Number(/(\d+)$/.exec(table.name)?.[1] ?? 0))) + 1;

    return (
        <div className="flex flex-col gap-6 p-6 lg:p-8">
            <PageHeader
                eyebrow="Floor & table management"
                title="Tables & space"
                subtitle="Live floor map, table sessions, QR codes and their design"
                actions={
                    <>
                        <Button variant="secondary" icon="receipt" onClick={() => navigate("/pos-billing")}>
                            Open POS billing
                        </Button>
                        <Button icon="plus" onClick={() => setAddOpen(true)}>
                            Add tables
                        </Button>
                    </>
                }
            />

            <Tabs
                variant="soft"
                value={tab}
                onChange={(value) => setTab(value as PageTab)}
                items={[
                    { value: "floor", label: "Live floor", icon: "layout" },
                    { value: "tables", label: "Tables & QR", icon: "link", count: data?.tables.length },
                    { value: "designer", label: "QR designer", icon: "edit" },
                ]}
            />

            {live.isError ? (
                <EmptyState state="error" title="Couldn't load the floor" description={errorMessage(live.error) ?? undefined} actionLabel="Try again" actionIcon="refresh" onAction={() => void live.refetch()} variant="card" />
            ) : !data ? (
                <EmptyState state="loading" title="Loading the floor" variant="plain" />
            ) : tab === "tables" ? (
                design && <TablesQrTab floor={data} design={design} onToast={notify} onAddTables={() => setAddOpen(true)} onOpenDesigner={() => setTab("designer")} />
            ) : tab === "designer" ? (
                qr.data && (
                    <QrDesignerTab
                        saved={qr.data.design}
                        isDefault={qr.data.isDefault}
                        restaurant={restaurant}
                        link={qr.data.mainMenuUrl}
                        saving={actions.saveQrDesign.isPending}
                        onSave={(next) => actions.saveQrDesign.mutate(next, { onSuccess: () => notify("Design saved", "Applies to every QR"), onError: (error) => notify("Not saved", errorMessage(error) ?? undefined) })}
                        onReset={() => actions.saveQrDesign.mutate(null, { onSuccess: () => notify("Design reset to brand") })}
                        onToast={notify}
                    />
                )
            ) : (
                <>
                    <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
                        <Stat label="Occupied" value={`${inUse.length} / ${countable.length}`} caption="tables in use" />
                        <Stat label="Guests seated" value={String(guests)} caption={`${seats} seats on ${floorFilter === "all" ? "all floors" : "this floor"}`} />
                        <Stat label="Running bills" value={rupees(running)} caption={`${inUse.length} open ${inUse.length === 1 ? "table" : "tables"}`} />
                        <Stat
                            label="Avg sitting time"
                            value={inUse.length ? duration(avgSitting) : "—"}
                            caption={longStays ? `${longStays === 1 ? "One table" : `${longStays} tables`} over ${data.thresholds.longStayMinutes} min` : "No long stays"}
                            danger={longStays > 0}
                        />
                        <Stat label="Sales today" value={rupees(data.salesToday)} caption="All floors" />
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                        <div className="w-40">
                            <Select
                                icon="layout"
                                options={[...data.floors.map((entry) => ({ value: entry.id, label: entry.name })), ...(unplaced.length ? [{ value: "none", label: "No floor" }] : []), { value: "all", label: "All floors" }]}
                                value={floorFilter ?? floor?.id ?? "all"}
                                onChange={(value) => {
                                    setFloorFilter(value);
                                    setEditing(false);
                                    setDraft(null);
                                }}
                            />
                        </div>
                        <div className="w-44">
                            <Select
                                options={[
                                    { value: "all", label: `All statuses · ${floorTables.length}` },
                                    ...statusCounts.map((entry) => ({ value: entry.status, label: `${STATUS_LABEL[entry.status]} · ${entry.count}` })),
                                ]}
                                value={statusFilter}
                                onChange={(value) => setStatusFilter(value as "all" | LiveStatus)}
                            />
                        </div>
                        <div className="w-40">
                            <Select icon="user" options={[{ value: "all", label: "All waiters" }, ...data.waiters.map((waiter) => ({ value: waiter.id, label: waiter.name }))]} value={waiterFilter} onChange={setWaiterFilter} />
                        </div>
                        <span className="flex-1" />
                        <Tabs
                            variant="soft"
                            value={view}
                            onChange={(value) => {
                                setView(value as View);
                                localStorage.setItem(VIEW_KEY, value);
                            }}
                            items={[
                                { value: "map", label: "Map", icon: "layout" },
                                { value: "cards", label: "Cards", icon: "menu" },
                                { value: "list", label: "List", icon: "file-text" },
                            ]}
                        />
                        {view === "map" && floor && floorFilter !== "all" && !editing && (
                            <Button variant="secondary" icon="edit" onClick={startEditing}>
                                Edit layout
                            </Button>
                        )}
                        <Button variant="secondary" icon="settings" onClick={() => setFloorsOpen(true)}>
                            Floors
                        </Button>
                    </div>

                    {editing && (
                        <LayoutToolbar
                            onAdd={addObject}
                            onTemplate={() => {
                                if (!draft || !floor) return;
                                setDraft(cafeTemplate(floor, draft.placements));
                                setSelectedObject(null);
                            }}
                            canRemove={selectedObject !== null}
                            onRemove={() => {
                                if (!draft || selectedObject === null) return;
                                setDraft({ ...draft, objects: draft.objects.filter((_, index) => index !== selectedObject) });
                                setSelectedObject(null);
                            }}
                            onCancel={() => {
                                setEditing(false);
                                setDraft(null);
                            }}
                            onSave={saveLayout}
                            saving={actions.saveLayout.isPending}
                        />
                    )}

                    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
                        <div className="flex min-w-0 flex-col gap-4">
                            {data.tables.length === 0 ? (
                                <EmptyState icon="layout" title="No tables yet" description="Add your tables. Each gets its own QR code for ordering." actionLabel="Add tables" actionIcon="plus" onAction={() => setAddOpen(true)} variant="card" />
                            ) : view === "map" && floor && floorFilter !== "all" ? (
                                <>
                                    {!editing && floor.objects.length === 0 && (
                                        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-secondary bg-primary px-4 py-3">
                                            <span className="flex-1 text-sm text-secondary">This floor has no kitchen, bar or walls yet. Start from the café template, then drag things to match your space.</span>
                                            <Button size="sm" variant="secondary" icon="edit" onClick={startEditing}>
                                                Set up the map
                                            </Button>
                                        </div>
                                    )}
                                    <FloorMap
                                        floor={floor}
                                        tables={editing && draft ? data.tables.filter((table) => draft.placements.has(table.id)) : floorTables}
                                        waiterOrder={waiterOrder}
                                        selectedId={selectedId}
                                        onSelect={(table) => setSelectedId(table.id)}
                                        isDimmed={(table) => !editing && !matches(table)}
                                        editing={editing}
                                        draft={draft ?? undefined}
                                        onDraftChange={setDraft}
                                        selectedObject={selectedObject}
                                        onSelectObject={setSelectedObject}
                                    />
                                    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-tertiary">
                                        {STATUSES.map((status) => (
                                            <span key={status} className="inline-flex items-center gap-2">
                                                <span className={cx("size-4 rounded border-2", LEGEND_SWATCH[status])} />
                                                {STATUS_LABEL[status]}
                                            </span>
                                        ))}
                                        <span className="inline-flex items-center gap-2">
                                            <span className="h-2 w-5 rounded-full bg-brand-solid" />
                                            Chair in use
                                        </span>
                                        {data.waiters
                                            .filter((waiter) => data.tables.some((table) => table.waiter?.id === waiter.id))
                                            .map((waiter) => (
                                                <span key={waiter.id} className="inline-flex items-center gap-2">
                                                    <span className={cx("size-3 rounded-full", WAITER_DOTS[waiterOrder.indexOf(waiter.id) % WAITER_DOTS.length])} />
                                                    {waiter.name}'s tables
                                                </span>
                                            ))}
                                    </div>
                                </>
                            ) : view === "list" ? (
                                <ul className="flex flex-col divide-y divide-secondary rounded-xl border border-secondary bg-primary">
                                    {visibleTables.map((table) => {
                                        const note = tableNote(table, data.thresholds.longStayMinutes);
                                        const floorLabel = data.floors.find((entry) => entry.id === table.floorId)?.name ?? "No floor";
                                        return (
                                            <li key={table.id} className={cx("flex flex-wrap items-center gap-4 px-4 py-3", selectedId === table.id && "bg-secondary")}>
                                                <div className="min-w-56 flex-1">
                                                    <p className="font-semibold text-primary">{table.name}</p>
                                                    <p className="text-sm text-tertiary">
                                                        {[
                                                            `${table.seats} seats`,
                                                            floorLabel,
                                                            table.waiter?.name,
                                                            table.order?.guestCount && `${table.order.guestCount} guests`,
                                                            table.order && duration(table.order.seatedMinutes),
                                                        ]
                                                            .filter(Boolean)
                                                            .join(" · ")}
                                                    </p>
                                                </div>
                                                <span className="w-24 text-right font-semibold text-primary tabular-nums">{table.order ? rupees(table.order.amount) : ""}</span>
                                                <span className={cx("w-44 text-sm", note?.tone === "danger" ? "text-error-primary" : note?.tone === "warning" ? "text-warning-primary" : "text-tertiary")}>{note?.text ?? ""}</span>
                                                <Badge tone={STATUS_TONE[table.status]} dot size="sm">
                                                    {STATUS_LABEL[table.status]}
                                                </Badge>
                                                <Button size="sm" variant="secondary" onClick={() => setSelectedId(table.id)}>
                                                    Open
                                                </Button>
                                            </li>
                                        );
                                    })}
                                    {visibleTables.length === 0 && <li className="px-4 py-8 text-center text-sm text-tertiary">No tables match.</li>}
                                </ul>
                            ) : (
                                <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-4">
                                    {visibleTables.map((table) => {
                                        const note = tableNote(table, data.thresholds.longStayMinutes);
                                        return (
                                            <div key={table.id} className="flex flex-col gap-2">
                                                <button
                                                    type="button"
                                                    onClick={() => setSelectedId(table.id)}
                                                    className={cx(
                                                        "flex flex-col rounded-xl border bg-primary p-4 text-left shadow-xs transition duration-100 ease-linear hover:bg-primary_hover",
                                                        selectedId === table.id ? "border-brand ring-1 ring-brand" : "border-secondary",
                                                    )}
                                                >
                                                    <div className="flex items-center justify-between gap-2">
                                                        <span className="font-semibold text-primary">{table.name}</span>
                                                        <Badge tone={STATUS_TONE[table.status]} dot size="sm">
                                                            {CARD_STATUS_LABEL[table.status]}
                                                        </Badge>
                                                    </div>
                                                    <MiniTable table={table} />
                                                    <div className="flex items-center justify-between gap-2 text-sm">
                                                        <span className="text-tertiary">
                                                            {table.order ? `${table.order.guestCount ? `${table.order.guestCount} guests · ` : ""}${duration(table.order.seatedMinutes)}` : `${table.seats} seats`}
                                                        </span>
                                                        {table.order && <span className="font-semibold text-primary tabular-nums">{rupees(table.order.amount)}</span>}
                                                    </div>
                                                </button>
                                                {note && (
                                                    <span className="self-start">
                                                        <Badge tone={note.tone === "danger" ? "danger" : note.tone === "warning" ? "warning" : "neutral"} size="sm">
                                                            {note.text}
                                                        </Badge>
                                                    </span>
                                                )}
                                            </div>
                                        );
                                    })}
                                    {visibleTables.length === 0 && <p className="col-span-full py-8 text-center text-sm text-tertiary">No tables match.</p>}
                                </div>
                            )}
                        </div>

                        <div className="flex flex-col gap-4">
                            {selected ? (
                                <TablePanel
                                    table={selected}
                                    floorName={data.floors.find((entry) => entry.id === selected.floorId)?.name ?? "No floor"}
                                    waiters={data.waiters}
                                    longStayMinutes={data.thresholds.longStayMinutes}
                                    busy={busy}
                                    onAction={(action) => onAction(selected, action)}
                                    onAssignWaiter={(waiterId) =>
                                        actions.updateTable.mutate(
                                            { tableId: selected.id, waiterId },
                                            { onSuccess: () => notify(waiterId ? `${selected.name} assigned` : `${selected.name} unassigned`), onError: (error) => notify("Not saved", errorMessage(error) ?? undefined) },
                                        )
                                    }
                                    onClose={() => setSelectedId(null)}
                                />
                            ) : (
                                <FloorNow floorName={floorName} tables={floorTables} attention={data.attention} onOpen={setSelectedId} />
                            )}
                        </div>
                    </div>
                </>
            )}

            <SeatDialog
                table={seatFor}
                onClose={() => setSeatFor(null)}
                onSeat={(count) => {
                    if (!seatFor) return;
                    goToPos({ table: seatFor.id, guests: String(count) });
                }}
            />

            <ReserveDialog
                table={reserveFor}
                onClose={() => {
                    setReserveFor(null);
                    actions.reserve.reset();
                }}
                isSubmitting={actions.reserve.isPending}
                error={errorMessage(actions.reserve.error)}
                onReserve={(input) =>
                    reserveFor &&
                    actions.reserve.mutate(
                        { tableId: reserveFor.id, ...input },
                        {
                            onSuccess: () => {
                                notify(`${reserveFor.name} reserved`, `${input.guestName} · ${input.guests} guests`);
                                setReserveFor(null);
                            },
                        },
                    )
                }
            />

            {design && (
                <ShowQrDialog
                    table={qrFor}
                    design={design}
                    initial={restaurant.slice(0, 1)}
                    onClose={() => setQrFor(null)}
                    onPrint={(table) => void printStickers([{ title: `Table ${table.name}`, link: table.qr.url }], design, restaurant, 5).then(() => notify("Sticker sent to printer"))}
                />
            )}

            <AddTablesDialog
                isOpen={addOpen}
                onClose={() => {
                    setAddOpen(false);
                    actions.addTables.reset();
                }}
                floors={data?.floors ?? []}
                defaultFloorId={floor?.id ?? null}
                suggestedNumber={suggestedNumber}
                isSubmitting={actions.addTables.isPending}
                error={errorMessage(actions.addTables.error)}
                onAdd={(input) =>
                    actions.addTables.mutate(input, {
                        onSuccess: (result) => {
                            notify(`${result.tables.length} ${result.tables.length === 1 ? "table" : "tables"} added`, "Use Edit layout to place them on the map");
                            setAddOpen(false);
                        },
                    })
                }
            />

            <FloorsDialog
                isOpen={floorsOpen}
                onClose={() => {
                    setFloorsOpen(false);
                    actions.createFloor.reset();
                    actions.renameFloor.reset();
                    actions.deleteFloor.reset();
                }}
                floors={data?.floors ?? []}
                error={errorMessage(actions.createFloor.error ?? actions.renameFloor.error ?? actions.deleteFloor.error)}
                onAdd={async (name) => {
                    await actions.createFloor.mutateAsync({ name, sortOrder: data?.floors.length ?? 0 });
                }}
                onRename={async (floorId, name) => {
                    await actions.renameFloor.mutateAsync({ floorId, name });
                }}
                onDelete={async (floorId) => {
                    await actions.deleteFloor.mutateAsync(floorId);
                    if (floorFilter === floorId) setFloorFilter(null);
                }}
            />

            {toast && (
                <div className="fixed right-6 bottom-6 z-50">
                    <Toast title={toast.title} description={toast.description ?? null} icon="check-circle" actionLabel={null} onClose={() => setToast(null)} />
                </div>
            )}
        </div>
    );
};

