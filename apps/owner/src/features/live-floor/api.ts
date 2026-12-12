import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { BillView } from "@morfikos/pos";
import { api } from "@/lib/api";

export type LiveStatus = "free" | "eating" | "bill_asked" | "reserved" | "out_of_service";
export type TableShape = "SQUARE" | "ROUND" | "RECTANGLE";
export type FloorObjectType = "WALL" | "BAR_COUNTER" | "ENTRANCE" | "KITCHEN" | "WASHROOM" | "PILLAR" | "STAIRS" | "WINDOW" | "PLANT" | "STOOL" | "OTHER";

/** A booking shown on a table. */
export interface Reservation {
    id: string;
    tableId: string | null;
    guestName: string;
    guestPhone: string | null;
    guests: number;
    reservedFor: string;
    durationMinutes: number;
    note: string | null;
}

/** A table with everything the live floor shows. */
export interface LiveTable {
    id: string;
    name: string;
    seats: number;
    shape: TableShape;
    floorId: string | null;
    positionX: number | null;
    positionY: number | null;
    width: number;
    height: number;
    rotation: number;
    waiter: { id: string; name: string } | null;
    status: LiveStatus;
    needsCleaning: boolean;
    cleaningSince: string | null;
    order: {
        id: string;
        orderNumber: string;
        number: string;
        status: string;
        guestCount: number | null;
        amount: number;
        seatedAt: string;
        seatedMinutes: number;
        takenBy: string | null;
        billId: string | null;
        billAskedAt: string | null;
        billWaitingMinutes: number | null;
        items: { name: string; quantity: number; amount: number }[];
    } | null;
    reservation: Reservation | null;
    nextReservation: Reservation | null;
    qr: { code: string; url: string; scans30d: number; lastScannedAt: string | null };
}

/** A floor object on the map (kitchen, bar, entrance…). */
export interface FloorObject {
    id?: string;
    type: FloorObjectType;
    label: string | null;
    positionX: number;
    positionY: number;
    width: number;
    height: number;
    rotation: number;
}

export interface LiveFloorFloor {
    id: string;
    name: string;
    width: number;
    height: number;
    backgroundImageUrl: string | null;
    objects: FloorObject[];
    tableCount: number;
}

export interface AttentionItem {
    tableId: string;
    tableName: string;
    kind: "long_stay" | "bill_waiting" | "guest_late" | "booked_next" | "needs_cleaning";
    label: string;
    minutes: number | null;
}

export interface LiveFloor {
    branch: { id: string; name: string; restaurant: string };
    now: string;
    floors: LiveFloorFloor[];
    tables: LiveTable[];
    waiters: { id: string; name: string; role: string }[];
    attention: AttentionItem[];
    salesToday: number;
    mainQr: { url: string; scans30d: number };
    thresholds: { longStayMinutes: number; billWaitMinutes: number };
}

/** The branded QR look. */
export interface QrDesign {
    dotStyle: "square" | "dots" | "rounded" | "classy" | "classy-rounded" | "extra-rounded";
    eyeFrame: "sharp" | "soft" | "round";
    eyeBall: "sharp" | "soft" | "round";
    qrColor: string;
    eyeColor: string;
    background: string;
    quietZone: "none" | "standard" | "wide";
    showInitial: boolean;
}

/**
 * The live floor, refreshed every 30 s and on live events.
 *
 * @param branchId - The branch.
 * @returns The query.
 */
export function useLiveFloor(branchId: string | null) {
    return useQuery({
        queryKey: ["live-floor", branchId],
        queryFn: () => api<LiveFloor>(`/branches/${branchId}/live-floor`),
        enabled: Boolean(branchId),
        refetchInterval: 30_000,
    });
}

/**
 * The saved QR design.
 *
 * @param branchId - The branch.
 * @returns The query.
 */
export function useQrDesign(branchId: string | null) {
    return useQuery({
        queryKey: ["qr-design", branchId],
        queryFn: () => api<{ design: QrDesign; isDefault: boolean; restaurant: string; mainMenuUrl: string }>(`/branches/${branchId}/qr-design`),
        enabled: Boolean(branchId),
        staleTime: 5 * 60_000,
    });
}

/**
 * Live floor changes; each refreshes the floor afterwards.
 *
 * @param branchId - The branch.
 * @returns The mutations.
 */
export function useLiveFloorActions(branchId: string | null) {
    const queryClient = useQueryClient();
    const refresh = () => void queryClient.invalidateQueries({ queryKey: ["live-floor", branchId] });

    const updateTable = useMutation({
        mutationFn: (input: { tableId: string; waiterId?: string | null; outOfService?: boolean; cleaned?: true }) => {
            const { tableId, ...body } = input;
            return api(`/branches/${branchId}/live-floor/tables/${tableId}`, { method: "PATCH", body });
        },
        onSettled: refresh,
    });

    const addTables = useMutation({
        mutationFn: (
            input:
                | { mode: "one"; name: string; seats: number; floorId: string | null; shape: TableShape }
                | { mode: "several"; prefix: string; startNumber: number; count: number; seats: number; floorId: string | null; shape: TableShape },
        ) => api<{ tables: { id: string; name: string }[] }>(`/branches/${branchId}/live-floor/tables`, { method: "POST", body: input }),
        onSettled: refresh,
    });

    const reserve = useMutation({
        mutationFn: (input: { tableId: string | null; guestName: string; guestPhone?: string; guests: number; reservedFor: string; note?: string }) =>
            api(`/branches/${branchId}/reservations`, { method: "POST", body: input }),
        onSettled: refresh,
    });

    const updateReservation = useMutation({
        mutationFn: (input: { reservationId: string; status?: "seated" | "cancelled" | "no_show"; tableId?: string | null }) => {
            const { reservationId, ...body } = input;
            return api(`/branches/${branchId}/reservations/${reservationId}`, { method: "PATCH", body });
        },
        onSettled: refresh,
    });

    /** Creates the bill for a running order ("Ask for the bill"). */
    const askBill = useMutation({
        mutationFn: (orderId: string) => api<BillView>(`/branches/${branchId}/bills`, { method: "POST", body: { orderIds: [orderId] } }),
        onSettled: refresh,
    });

    const createFloor = useMutation({
        mutationFn: (input: { name: string; sortOrder: number }) => api<{ id: string }>("/floors", { method: "POST", body: { branchId, ...input } }),
        onSettled: refresh,
    });

    const renameFloor = useMutation({
        mutationFn: (input: { floorId: string; name: string }) => api(`/floors/${input.floorId}`, { method: "PUT", body: { name: input.name } }),
        onSettled: refresh,
    });

    const deleteFloor = useMutation({
        mutationFn: (floorId: string) => api(`/floors/${floorId}`, { method: "DELETE" }),
        onSettled: refresh,
    });

    /** Saves the map: table positions and the floor's objects. */
    const saveLayout = useMutation({
        mutationFn: (input: {
            floorId: string;
            tables: { id: string; positionX: number; positionY: number; width: number; height: number; rotation: number; shape: TableShape }[];
            objects: FloorObject[];
        }) =>
            api(`/floors/${input.floorId}/layout`, {
                method: "PUT",
                body: { tables: input.tables, objects: input.objects.map(({ id: _id, ...object }) => object) },
            }),
        onSettled: refresh,
    });

    const saveQrDesign = useMutation({
        mutationFn: (design: QrDesign | null) => api(`/branches/${branchId}/qr-design`, { method: "PUT", body: design ?? { reset: true } }),
        onSettled: () => void queryClient.invalidateQueries({ queryKey: ["qr-design", branchId] }),
    });

    /** Prints a bill on the network printer; false when there's none. */
    const printOnPrinter = async (orderId: string): Promise<boolean> => {
        try {
            await api(`/branches/${branchId}/pos/print`, { method: "POST", body: { orderId, kind: "bill" } });
            return true;
        } catch {
            return false;
        }
    };

    return { updateTable, addTables, reserve, updateReservation, askBill, createFloor, renameFloor, deleteFloor, saveLayout, saveQrDesign, printOnPrinter };
}
