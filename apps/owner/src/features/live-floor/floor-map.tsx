import { useEffect, useRef, useState } from "react";
import { Button } from "@morfikos/design-system";
import { cx } from "@/utils/cx";
import type { FloorObject, FloorObjectType, LiveFloorFloor, LiveTable, TableShape } from "./api";
import { mapSubtitle } from "./format";

/** Waiter dot colours (semantic tokens), by the waiter's place in the list. */
export const WAITER_DOTS = ["bg-brand-solid", "bg-success-solid", "bg-warning-solid", "bg-error-solid", "bg-secondary-solid"];

/** Table colours by status, from the design legend. */
const TABLE_STYLE: Record<LiveTable["status"], { box: string; chairUsed: string }> = {
    free: { box: "border-success-solid bg-primary", chairUsed: "bg-success-solid" },
    eating: { box: "border-brand bg-brand-primary", chairUsed: "bg-brand-solid" },
    bill_asked: { box: "border-warning-solid bg-warning-primary", chairUsed: "bg-warning-solid" },
    reserved: { box: "border-fg-tertiary bg-primary", chairUsed: "bg-tertiary" },
    out_of_service: { box: "border-secondary bg-tertiary text-tertiary", chairUsed: "bg-quaternary" },
};

/** Object looks: kitchen, bar, restrooms, entrance… */
const OBJECT_LABEL: Record<FloorObjectType, string> = {
    KITCHEN: "KITCHEN",
    BAR_COUNTER: "BAR",
    WASHROOM: "RESTROOMS",
    ENTRANCE: "ENTRANCE",
    PILLAR: "",
    WALL: "",
    STAIRS: "STAIRS",
    WINDOW: "WINDOW",
    OTHER: "",
};

/** Objects the editor can add, with a starting size (floor units). */
export const ADDABLE_OBJECTS: { type: FloorObjectType; label: string; width: number; height: number }[] = [
    { type: "KITCHEN", label: "Kitchen", width: 200, height: 220 },
    { type: "BAR_COUNTER", label: "Bar", width: 90, height: 260 },
    { type: "WASHROOM", label: "Restrooms", width: 200, height: 110 },
    { type: "ENTRANCE", label: "Entrance", width: 160, height: 40 },
    { type: "PILLAR", label: "Pillar", width: 40, height: 40 },
    { type: "WALL", label: "Wall", width: 300, height: 16 },
];

/** Where a table sits on the map (placed, or a grid spot until it is). */
export interface Placement {
    id: string;
    x: number;
    y: number;
    width: number;
    height: number;
    shape: TableShape;
}

/**
 * Where each table goes: its saved position, or the next free grid spot.
 *
 * @param tables - Tables on this floor.
 * @param floor - The floor (for its size).
 * @returns Placement by table ID.
 */
export function placeTables(tables: LiveTable[], floor: { width: number; height: number }): Map<string, Placement> {
    const placements = new Map<string, Placement>();
    let slot = 0;
    const columns = Math.max(1, Math.floor((floor.width - 60) / 170));

    for (const table of tables) {
        // Big enough to read on the map.
        const width = table.shape === "RECTANGLE" ? Math.max(table.width, 170) : Math.max(table.width, 110);
        const height = Math.max(table.height, table.shape === "RECTANGLE" ? 100 : 110);

        if (table.positionX !== null && table.positionY !== null) {
            placements.set(table.id, { id: table.id, x: table.positionX, y: table.positionY, width, height, shape: table.shape });
        } else {
            placements.set(table.id, { id: table.id, x: 60 + (slot % columns) * 170, y: 60 + Math.floor(slot / columns) * 170, width, height, shape: table.shape });
            slot += 1;
        }
    }

    return placements;
}

/** Chairs around a table: where they sit and whether someone is in them. */
function chairs(placement: Placement, seats: number, used: number) {
    const list: { left: number; top: number; used: boolean; vertical: boolean }[] = [];
    const size = 14;
    const gap = 6;

    if (placement.shape === "ROUND") {
        for (let index = 0; index < seats; index += 1) {
            const angle = (index / seats) * Math.PI * 2 - Math.PI / 2;
            const radius = placement.width / 2 + gap + size / 2;
            list.push({
                left: placement.width / 2 + Math.cos(angle) * radius - size / 2,
                top: placement.height / 2 + Math.sin(angle) * radius - size / 2,
                used: index < used,
                vertical: false,
            });
        }
        return list;
    }

    // Square / long tables: chairs along the top and bottom (sides when 1 seat).
    const top = Math.ceil(seats / 2);
    const bottom = seats - top;
    const row = (count: number, y: number, offset: number) => {
        for (let index = 0; index < count; index += 1) {
            const spacing = placement.width / count;
            list.push({ left: spacing * index + spacing / 2 - 12, top: y, used: offset + index < used, vertical: false });
        }
    };
    row(top, -size - gap + 4, 0);
    row(bottom, placement.height + gap - 4, top);
    return list;
}

interface FloorMapProps {
    floor: LiveFloorFloor;
    tables: LiveTable[];
    /** Waiter IDs in legend order (for the dot colour). */
    waiterOrder: string[];
    selectedId: string | null;
    onSelect: (table: LiveTable) => void;
    /** Hide tables that don't match the filters (still drawn faintly). */
    isDimmed: (table: LiveTable) => boolean;
    editing: boolean;
    /** Editor state (positions and objects being changed). */
    draft?: { placements: Map<string, Placement>; objects: FloorObject[] };
    onDraftChange?: (draft: { placements: Map<string, Placement>; objects: FloorObject[] }) => void;
    selectedObject?: number | null;
    onSelectObject?: (index: number | null) => void;
}

/**
 * The floor map: walls, kitchen, bar, entrance and each table with its
 * chairs, coloured by status. In edit mode tables and objects can be dragged.
 */
export const FloorMap = ({ floor, tables, waiterOrder, selectedId, onSelect, isDimmed, editing, draft, onDraftChange, selectedObject, onSelectObject }: FloorMapProps) => {
    const frameRef = useRef<HTMLDivElement>(null);
    const [scale, setScale] = useState(1);
    const dragRef = useRef<{ kind: "table" | "object"; key: string | number; startX: number; startY: number; originX: number; originY: number; moved: boolean } | null>(null);

    // Scale the floor (in floor units) to the frame's width.
    useEffect(() => {
        const element = frameRef.current;
        if (!element) return;
        const observer = new ResizeObserver(() => setScale(element.clientWidth / floor.width));
        observer.observe(element);
        return () => observer.disconnect();
    }, [floor.width]);

    const placements = draft?.placements ?? placeTables(tables, floor);
    const objects = draft?.objects ?? floor.objects;

    const startDrag = (event: React.PointerEvent, kind: "table" | "object", key: string | number, originX: number, originY: number) => {
        if (!editing) return;
        event.preventDefault();
        (event.target as HTMLElement).setPointerCapture?.(event.pointerId);
        dragRef.current = { kind, key, startX: event.clientX, startY: event.clientY, originX, originY, moved: false };
        if (kind === "object") onSelectObject?.(key as number);
    };

    const onMove = (event: React.PointerEvent) => {
        const drag = dragRef.current;
        if (!drag || !draft || !onDraftChange) return;
        const dx = (event.clientX - drag.startX) / scale;
        const dy = (event.clientY - drag.startY) / scale;
        if (Math.abs(dx) + Math.abs(dy) > 2) drag.moved = true;
        const clampX = (value: number, width: number) => Math.min(Math.max(0, value), floor.width - width);
        const clampY = (value: number, height: number) => Math.min(Math.max(0, value), floor.height - height);

        if (drag.kind === "table") {
            const current = draft.placements.get(drag.key as string);
            if (!current) return;
            const next = new Map(draft.placements);
            next.set(current.id, { ...current, x: Math.round(clampX(drag.originX + dx, current.width)), y: Math.round(clampY(drag.originY + dy, current.height)) });
            onDraftChange({ ...draft, placements: next });
        } else {
            const index = drag.key as number;
            const object = draft.objects[index];
            if (!object) return;
            const next = [...draft.objects];
            next[index] = { ...object, positionX: Math.round(clampX(drag.originX + dx, object.width)), positionY: Math.round(clampY(drag.originY + dy, object.height)) };
            onDraftChange({ ...draft, objects: next });
        }
    };

    const endDrag = () => {
        dragRef.current = null;
    };

    return (
        <div className="rounded-2xl bg-secondary-solid p-2.5 shadow-sm">
            <div
                ref={frameRef}
                className={cx("relative w-full overflow-hidden rounded-lg bg-secondary", editing && "outline-2 outline-dashed outline-brand")}
                style={{ height: floor.height * scale, backgroundImage: floor.backgroundImageUrl ? `url(${floor.backgroundImageUrl})` : undefined, backgroundSize: "cover" }}
                onPointerMove={onMove}
                onPointerUp={endDrag}
                onPointerLeave={endDrag}
                onClick={(event) => event.target === event.currentTarget && onSelectObject?.(null)}
            >
                {objects.map((object, index) => (
                    <div
                        key={object.id ?? `new-${index}`}
                        onPointerDown={(event) => startDrag(event, "object", index, object.positionX, object.positionY)}
                        className={cx(
                            "absolute flex items-center justify-center overflow-hidden text-xs font-semibold tracking-wider text-secondary",
                            object.type === "KITCHEN" && "border-2 border-primary bg-primary",
                            object.type === "BAR_COUNTER" && "rounded-lg bg-quaternary",
                            object.type === "WASHROOM" && "border-2 border-primary bg-tertiary",
                            object.type === "ENTRANCE" && "rounded-sm bg-quaternary",
                            (object.type === "PILLAR" || object.type === "WALL") && "rounded-sm bg-secondary-solid",
                            !["KITCHEN", "BAR_COUNTER", "WASHROOM", "ENTRANCE", "PILLAR", "WALL"].includes(object.type) && "rounded-md border border-dashed border-primary",
                            editing && "cursor-move",
                            editing && selectedObject === index && "ring-2 ring-brand",
                        )}
                        style={{
                            left: object.positionX * scale,
                            top: object.positionY * scale,
                            width: object.width * scale,
                            height: object.height * scale,
                            transform: object.rotation ? `rotate(${object.rotation}deg)` : undefined,
                            // Kitchen tiles: a checker pattern made from theme colours.
                            ...(object.type === "KITCHEN" && {
                                backgroundImage: "repeating-conic-gradient(var(--color-bg-tertiary) 0 25%, var(--color-bg-primary) 0 50%)",
                                backgroundSize: `${24 * scale}px ${24 * scale}px`,
                            }),
                        }}
                    >
                        <span className={cx("rounded px-1", object.type === "KITCHEN" && "bg-primary")}>{object.label || OBJECT_LABEL[object.type]}</span>
                    </div>
                ))}

                {tables.map((table) => {
                    const placement = placements.get(table.id);
                    if (!placement) return null;
                    const style = TABLE_STYLE[table.status];
                    const used = table.order?.guestCount ?? (table.order ? table.seats : 0);
                    const waiterIndex = table.waiter ? waiterOrder.indexOf(table.waiter.id) : -1;
                    const round = placement.shape === "ROUND";

                    return (
                        <button
                            key={table.id}
                            type="button"
                            onPointerDown={(event) => startDrag(event, "table", table.id, placement.x, placement.y)}
                            onClick={() => {
                                if (editing && dragRef.current?.moved) return;
                                if (!editing) onSelect(table);
                            }}
                            aria-label={`Table ${table.name}`}
                            className={cx("absolute outline-hidden", editing ? "cursor-move" : "cursor-pointer", isDimmed(table) && "opacity-30")}
                            style={{ left: placement.x * scale, top: placement.y * scale, width: placement.width * scale, height: placement.height * scale }}
                        >
                            <span className="absolute inset-0" style={{ transform: `scale(${scale})`, transformOrigin: "top left", width: placement.width, height: placement.height }}>
                                {chairs(placement, table.seats, used).map((chair, index) => (
                                    <span
                                        key={index}
                                        className={cx("absolute rounded-full border border-primary", chair.used ? cx(style.chairUsed, "border-transparent") : "bg-primary", round ? "size-3.5" : "h-3 w-6 rounded-md")}
                                        style={{ left: chair.left, top: chair.top }}
                                    />
                                ))}
                                <span
                                    className={cx(
                                        "absolute inset-0 border-2 shadow-xs transition duration-100 ease-linear",
                                        round ? "rounded-full" : "rounded-lg",
                                        style.box,
                                        selectedId === table.id && "ring-4 ring-brand/30",
                                    )}
                                />
                                {waiterIndex >= 0 && <span className={cx("absolute -top-1 -right-1 size-3 rounded-full border-2 border-primary", WAITER_DOTS[waiterIndex % WAITER_DOTS.length])} />}
                            </span>
                            {/* Text stays readable at any map size. */}
                            <span className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-1 text-center leading-tight">
                                <span className="text-md font-semibold text-primary">{table.name}</span>
                                <span className={cx("text-xs", table.status === "eating" && (table.order?.seatedMinutes ?? 0) >= 75 ? "text-error-primary" : "text-tertiary")}>{mapSubtitle(table)}</span>
                            </span>
                        </button>
                    );
                })}

                {tables.length === 0 && objects.length === 0 && (
                    <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-tertiary">No tables on this floor yet. Add tables, then arrange them with Edit layout.</div>
                )}
            </div>
        </div>
    );
};

/** The editor's toolbar: add objects, remove the selected one. */
export const LayoutToolbar = ({ onAdd, canRemove, onRemove, onCancel, onSave, saving }: { onAdd: (type: FloorObjectType) => void; canRemove: boolean; onRemove: () => void; onCancel: () => void; onSave: () => void; saving: boolean }) => (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-brand bg-brand-primary p-3">
        <span className="text-sm font-semibold text-brand-secondary">Drag tables and areas. Add:</span>
        {ADDABLE_OBJECTS.map((object) => (
            <Button key={object.type} size="sm" variant="secondary" icon="plus" onClick={() => onAdd(object.type)}>
                {object.label}
            </Button>
        ))}
        <Button size="sm" variant="ghost" icon="trash" disabled={!canRemove} onClick={onRemove}>
            Remove selected
        </Button>
        <span className="flex-1" />
        <Button size="sm" variant="secondary" onClick={onCancel}>
            Cancel
        </Button>
        <Button size="sm" icon="check" loading={saving} onClick={onSave}>
            Save layout
        </Button>
    </div>
);
