import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

/** A floor (dining area) of the branch. */
export interface Floor {
    id: string;
    name: string;
    sortOrder: number;
    isActive: boolean;
    tableCount: number;
}

/** Live table status, worked out by the API from the table's current order. */
export type TableStatus = "available" | "occupied" | "billed";

/** A table with its live status and current order. */
export interface Table {
    id: string;
    name: string;
    seats: number;
    floorId: string | null;
    floor: { id: string; name: string } | null;
    shape: "SQUARE" | "ROUND" | "RECTANGLE";
    sortOrder: number;
    isActive: boolean;
    currentStatus: TableStatus;
    activeOrder: {
        id: string;
        orderNumber: string;
        status: string;
        runningAmount: number;
        seatedAt: string;
    } | null;
}

/**
 * The branch's floors.
 *
 * @param branchId - The branch.
 * @returns The query.
 */
export function useFloors(branchId: string | null) {
    return useQuery({
        queryKey: ["floors", branchId],
        queryFn: () => api<{ floors: Floor[] }>("/floors", { query: { branchId } }),
        enabled: Boolean(branchId),
        select: (data) => data.floors.filter((floor) => floor.isActive).sort((a, b) => a.sortOrder - b.sortOrder),
        staleTime: 5 * 60_000,
    });
}

/**
 * The branch's active tables with live status, refreshed every 20 s.
 *
 * @param branchId - The branch.
 * @returns The query.
 */
export function useTables(branchId: string | null) {
    return useQuery({
        queryKey: ["tables", branchId],
        queryFn: () => api<{ tables: Table[] }>("/tables", { query: { branchId, isActive: true, limit: 200 } }),
        enabled: Boolean(branchId),
        select: (data) => [...data.tables].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, undefined, { numeric: true })),
        refetchInterval: 20_000,
    });
}
