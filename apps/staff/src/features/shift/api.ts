import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

/** Live (open shift) or frozen (closed shift) drawer numbers, in rupees. */
export interface ShiftSummary {
    openingCash: number;
    cashSales: number;
    upiSales: number;
    cardSales: number;
    totalSales: number;
    paymentsCount: number;
    settledBills: number;
    payIns: number;
    payOuts: number;
    cashExpenses: number;
    otherExpenses: number;
    expectedCash: number;
}

/** A shift's full view, from `GET /shifts/current` or `/shifts/:id`. */
export interface Shift {
    id: string;
    shiftNumber: number;
    businessDate: string;
    status: "open" | "closed";
    openedAt: string;
    closedAt: string | null;
    openingCash: number;
    countedCash: number | null;
    expectedCash: number | null;
    variance: number | null;
    openingNote: string | null;
    closingNote: string | null;
    staff: { id: string; name: string } | null;
    openedBy: { id: string; name: string } | null;
    summary: ShiftSummary;
    cashMovements: { id: string; type: "pay_in" | "pay_out"; amount: number; reason: string; createdAt: string; createdBy: { name: string } | null }[];
    expenses: { id: string; category: string; amount: number; description: string; paymentMode: string; createdAt: string }[];
}

export const EXPENSE_CATEGORIES = [
    { value: "supplies", label: "Supplies" },
    { value: "food_stock", label: "Food stock" },
    { value: "utilities", label: "Utilities" },
    { value: "maintenance", label: "Maintenance" },
    { value: "staff_welfare", label: "Staff welfare" },
    { value: "transport", label: "Transport" },
    { value: "marketing", label: "Marketing" },
    { value: "rent", label: "Rent" },
    { value: "other", label: "Other" },
];

/**
 * The signed-in user's open shift at the branch (null when none is open).
 *
 * @param branchId - The branch.
 * @returns The query.
 */
export function useCurrentShift(branchId: string | null) {
    return useQuery({
        queryKey: ["shift", "current", branchId],
        queryFn: () => api<Shift | null>("/shifts/current", { query: { branchId } }),
        enabled: Boolean(branchId),
        refetchInterval: 30_000,
    });
}

/** A shift in the list: the drawer numbers, without the sales breakdown. */
export type ShiftListItem = Pick<Shift, "id" | "shiftNumber" | "businessDate" | "status" | "openedAt" | "closedAt" | "openingCash" | "countedCash" | "expectedCash" | "variance" | "staff">;

/**
 * The branch's recent shifts (cashiers only see their own).
 *
 * @param branchId - The branch.
 * @returns The query.
 */
export function useRecentShifts(branchId: string | null) {
    return useQuery({
        queryKey: ["shift", "list", branchId],
        queryFn: () => api<{ shifts: ShiftListItem[] }>("/shifts", { query: { branchId, limit: 10 } }),
        enabled: Boolean(branchId),
        select: (data) => data.shifts,
    });
}

/**
 * Open, pay in/out, expense and close. Each refreshes the shift views.
 *
 * @returns The mutations.
 */
export function useShiftActions() {
    const queryClient = useQueryClient();
    const refresh = () => void queryClient.invalidateQueries({ queryKey: ["shift"] });

    return {
        open: useMutation({
            mutationFn: (input: { branchId: string; openingCash: number; note?: string }) => api<Shift>("/shifts/open", { method: "POST", body: input }),
            onSuccess: refresh,
        }),
        cashMovement: useMutation({
            mutationFn: ({ shiftId, ...body }: { shiftId: string; type: "pay_in" | "pay_out"; amount: number; reason: string }) =>
                api(`/shifts/${shiftId}/cash-movements`, { method: "POST", body }),
            onSuccess: refresh,
        }),
        expense: useMutation({
            mutationFn: (input: { branchId: string; shiftId: string; category: string; amount: number; description: string; paymentMode: string }) =>
                api("/expenses", { method: "POST", body: input }),
            onSuccess: refresh,
        }),
        close: useMutation({
            mutationFn: ({ shiftId, ...body }: { shiftId: string; countedCash: number; note?: string }) =>
                api<Shift>(`/shifts/${shiftId}/close`, { method: "POST", body }),
            onSuccess: refresh,
        }),
    };
}
