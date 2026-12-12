import { useEffect, useRef, useState } from "react";
import { Button } from "@morfikos/design-system";
import { cx } from "@/utils/cx";
import type { FloorObject, FloorObjectType, LiveFloorFloor, LiveTable, TableShape } from "./api";
import { mapSubtitle } from "./format";

/** Waiter dot colours (semantic tokens), by the waiter's place in the list. */
export const WAITER_DOTS = ["bg-brand-solid", "bg-success-solid", "bg-warning-solid", "bg-error-solid", "bg-secondary-solid"];

/** Table colours by status, from the design legend. */
const TABLE_STYLE: Record<LiveTable["status"], { box: string; chairUsed: string }> = {
    free: { box: "border-fg-success-primary bg-primary", chairUsed: "bg-success-solid" },
    eating: { box: "border-brand bg-primary", chairUsed: "bg-brand-solid" },
    bill_asked: { box: "border-fg-warning-primary bg-primary", chairUsed: "bg-warning-solid" },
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
    WINDOW: "",
    PLANT: "",
    STOOL: "",
    OTHER: "",
};

/**
 * How each object is painted on the map, from the floor-map tokens
 * (wood bar, tiled kitchen, plants, stools, door mat…).
 *
 * @param type - The object type.
 * @param scale - Map scale, so patterns keep their size.
 */
const objectLook = (type: FloorObjectType, scale: number): React.CSSProperties => {
    const wall = `${Math.max(3, 6 * scale)}px solid var(--map-wall)`;
    switch (type) {
        case "KITCHEN":
            return {
                borderLeft: wall,
                borderBottom: wall,
                backgroundColor: "var(--color-bg-primary)",
                backgroundImage: "repeating-conic-gradient(var(--color-bg-tertiary) 0 25%, var(--color-bg-primary) 0 50%)",
                backgroundSize: `${24 * scale}px ${24 * scale}px`,
            };
        case "WASHROOM":
            return { borderLeft: wall, borderTop: wall, backgroundColor: "var(--map-room)" };
        case "BAR_COUNTER":
            return { backgroundImage: "linear-gradient(135deg, var(--map-wood), var(--map-wood-dark))" };
        case "ENTRANCE":
            return { backgroundImage: `repeating-linear-gradient(90deg, var(--map-mat) 0 ${3 * scale}px, var(--map-floor-line) ${3 * scale}px ${6 * scale}px)` };
        case "PILLAR":
        case "WALL":
            return { backgroundColor: "var(--map-wall)" };
        case "WINDOW":
            return { backgroundColor: "var(--map-window)" };
        case "PLANT":
            return { backgroundColor: "var(--map-plant)", borderColor: "var(--map-plant-edge)" };
        case "STOOL":
            return { backgroundColor: "var(--map-stool)", borderColor: "var(--map-stool-edge)" };
        case "STAIRS":
            return { backgroundColor: "var(--map-room)", backgroundImage: `repeating-linear-gradient(0deg, var(--map-room) 0 ${10 * scale}px, var(--map-floor-line) ${10 * scale}px ${12 * scale}px)` };
        default:
            return {};
    }
};

/** Objects the editor can add, with a starting size (floor units). */
export const ADDABLE_OBJECTS: { type: FloorObjectType; label: string; width: number; height: number }[] = [
    { type: "KITCHEN", label: "Kitchen", width: 200, height: 220 },
    { type: "BAR_COUNTER", label: "Bar", width: 90, height: 260 },
    { type: "WASHROOM", label: "Restrooms", width: 200, height: 110 },
    { type: "ENTRANCE", label: "Entrance", width: 160, height: 40 },
    { type: "PILLAR", label: "Pillar", width: 40, height: 40 },
    { type: "PLANT", label: "Plant", width: 44, height: 44 },
    { type: "STOOL", label: "Bar stool", width: 30, height: 30 },
    { type: "WINDOW", label: "Window", width: 12, height: 260 },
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

/**
 * A ready-made café layout like the design: window on the left wall,
 * kitchen top-right, bar with stools, restrooms bottom-right, entrance at
 * the bottom, plants, and the tables arranged in rows in the dining area.
 *
 * @param floor - The floor (for its size).
 * @param placements - Current table placements (sizes are kept).
 * @returns Objects and new table placements, for the editor draft.
 */
export function cafeTemplate(floor: { width: number; height: number }, placements: Map<string, Placement>): { objects: FloorObject[]; placements: Map<string, Placement> } {
    const W = floor.width;
    const H = floor.height;
    const box = (type: FloorObjectType, x: number, y: number, width: number, height: number): FloorObject => ({
        type,
        label: null,
        positionX: Math.round(x * W),
        positionY: Math.round(y * H),
        width: Math.max(8, Math.round(width * W)),
        height: Math.max(8, Math.round(height * H)),
        rotation: 0,
    });
    const round = (type: FloorObjectType, x: number, y: number, size: number): FloorObject => ({
        type,
        label: null,
        positionX: Math.round(x * W),
        positionY: Math.round(y * H),
        width: size,
        height: size,
        rotation: 0,
    });
    const plant = Math.round(Math.min(W, H) * 0.055);
    const stool = Math.round(Math.min(W, H) * 0.038);

    const objects: FloorObject[] = [
        box("WINDOW", 0, 0.06, 0.008, 0.7),
        box("KITCHEN", 0.79, 0, 0.21, 0.34),
        box("BAR_COUNTER", 0.875, 0.42, 0.09, 0.4),
        ...[0.45, 0.55, 0.65, 0.75].map((y) => round("STOOL", 0.815, y, stool)),
        round("PLANT", 0.74, 0.4, plant),
        round("PLANT", 0.24, 0.87, plant),
        round("PLANT", 0.55, 0.87, plant),
        round("PLANT", 0.7, 0.87, plant),
        box("WALL", 0.79, 0.86, 0.008, 0.14),
        box("WASHROOM", 0.798, 0.86, 0.202, 0.14),
        box("ENTRANCE", 0.36, 0.93, 0.18, 0.07),
    ];

    // Tables: long and square ones first, round ones after, in rows.
    const left = 0.07 * W;
    const right = 0.72 * W;
    const ordered = [...placements.values()].sort((a, b) => Number(a.shape === "ROUND") - Number(b.shape === "ROUND"));
    const next = new Map<string, Placement>();
    let x = left;
    let y = 0.08 * H;
    let rowHeight = 0;
    for (const placement of ordered) {
        if (x + placement.width > right && x > left) {
            x = left;
            y += rowHeight + 90;
            rowHeight = 0;
        }
        next.set(placement.id, { ...placement, x: Math.round(x), y: Math.round(Math.min(y, H - placement.height - 20)) });
        x += placement.width + 70;
        rowHeight = Math.max(rowHeight, placement.height);
    }

    return { objects, placements: next };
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
        <div className="rounded-2xl p-2.5 shadow-sm" style={{ backgroundColor: "var(--map-wall)" }}>
            <div
                ref={frameRef}
                className={cx("relative w-full overflow-hidden rounded-lg", editing && "outline-2 outline-dashed outline-brand")}
                style={{
                    height: floor.height * scale,
                    backgroundColor: "var(--map-floor)",
                    // A photo of the floor if there is one, otherwise wooden boards.
                    backgroundImage: floor.backgroundImageUrl
                        ? `url(${floor.backgroundImageUrl})`
                        : `repeating-linear-gradient(90deg, var(--map-floor) 0 ${68 * scale}px, var(--map-floor-line) ${68 * scale}px ${72 * scale}px)`,
                    backgroundSize: floor.backgroundImageUrl ? "cover" : undefined,
                }}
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
                            "absolute flex items-center justify-center text-xs font-bold tracking-wider text-secondary",
                            object.type === "ENTRANCE" ? "overflow-visible rounded-t-md" : "overflow-hidden",
                            object.type === "BAR_COUNTER" && "rounded-lg text-white shadow-sm",
                            (object.type === "PILLAR" || object.type === "WALL" || object.type === "WINDOW") && "rounded-sm",
                            (object.type === "PLANT" || object.type === "STOOL") && "rounded-full border-2 shadow-xs",
                            object.type === "OTHER" && "rounded-md border border-dashed border-primary",
                            editing && "cursor-move",
                            editing && selectedObject === index && "ring-2 ring-brand",
                        )}
                        style={{
                            left: object.positionX * scale,
                            top: object.positionY * scale,
                            width: object.width * scale,
                            height: object.height * scale,
                            transform: object.rotation ? `rotate(${object.rotation}deg)` : undefined,
                            ...objectLook(object.type, scale),
                        }}
                    >
                        {object.type === "ENTRANCE" ? (
                            <span className="absolute bottom-full mb-2 whitespace-nowrap">{object.label || OBJECT_LABEL.ENTRANCE}</span>
                        ) : (
                            <span className="px-1">{object.label || OBJECT_LABEL[object.type]}</span>
                        )}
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
export const LayoutToolbar = ({ onAdd, onTemplate, canRemove, onRemove, onCancel, onSave, saving }: { onAdd: (type: FloorObjectType) => void; onTemplate: () => void; canRemove: boolean; onRemove: () => void; onCancel: () => void; onSave: () => void; saving: boolean }) => (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-brand bg-brand-primary p-3">
        <Button size="sm" icon="layout" onClick={onTemplate}>
            Café template
        </Button>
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
