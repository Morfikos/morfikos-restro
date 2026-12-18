import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, api } from "@/lib/api";
import { useAuthStore } from "@/stores/auth-store";

type Variant = "primary" | "secondary" | "ghost";

/** A button on a "Needs attention" row; the page runs it. */
export type AlertAction =
    | { label: string; variant: Variant; type: "rush"; orderId: string }
    | { label: string; variant: Variant; type: "message"; toUserId: string; text: string; kind: "message" | "call"; tableId?: string; orderId?: string; serviceRequestId?: string }
    | { label: string; variant: Variant; type: "cover"; fromUserId: string; toUserId: string }
    | { label: string; variant: Variant; type: "tel"; phone: string }
    | { label: string; variant: Variant; type: "link"; href: string };

export interface DayReport {
    businessDate: string;
    salesPaise: number;
    orders: number;
    averagePaise: number;
    settledBills: number;
    discountsPaise: number;
    taxPaise: number;
    payments: Record<string, number>;
    voids: number;
    refunds: { count: number; amountPaise: number };
    cash: { expectedPaise: number; countedPaise: number; differencePaise: number };
    staffHours: { name: string; minutes: number }[];
    approvals: Record<string, number>;
    notes: string[];
}

export interface Drawer {
    shiftId: string;
    name: string;
    staffName: string;
    openedAt: string;
    openedAtLabel: string;
    openingPaise: number;
    expectedPaise: number;
}

/** Everything "Run tonight's shift" shows, from `GET /branches/:id/shift-control`. */
export interface ShiftBoard {
    generatedAt: string;
    branch: { id: string; name: string; opensAt: string; closesAt: string; businessDate: string };
    manager: string;
    attention: { id: string; tone: "danger" | "warning"; title: string; detail: string; actions: AlertAction[] }[];
    approvals: { id: string; kind: string; title: string; reason: string | null; amountPaise: number | null; requestedBy: string; createdAt: string }[];
    tiles: {
        salesPaise: number;
        targetPaise: number | null;
        lastWeekPaise: number;
        orders: number;
        openTables: number;
        totalTables: number;
        guests: number;
        runningPaise: number;
        lateOrders: number;
        staffIn: number;
        staffExpected: number;
        notIn: string[];
        expectedCashPaise: number;
        drawerOpens: number;
    };
    orders: {
        orderId: string;
        number: string;
        meta: string;
        items: string;
        minutes: number;
        targetMinutes: number;
        late: boolean;
        lateBy: number;
        rushed: boolean;
        waiter: { userId: string; name: string } | null;
        tableName: string | null;
    }[];
    kitchen: { inQueue: number; avgPrepMinutes: number | null; slow: number; soldOut: { menuItemId: string; name: string; since: string; auto: boolean }[] };
    timeline: { at: string; label: string; title: string; detail: string; done: boolean; next: boolean }[];
    staff: {
        userId: string;
        name: string;
        phone: string | null;
        role: string;
        isWaiter: boolean;
        code: string;
        line: string;
        tone: "muted" | "warning" | "success";
        section: string | null;
        tables: string[];
        canBreak: boolean;
        onBreak: boolean;
    }[];
    sections: { id: string; name: string }[];
    cash: {
        drawers: Drawer[];
        expectedPaise: number;
        lastCount: { countedPaise: number; differencePaise: number; at: string; by: string } | null;
        drawerOpens: { count: number; last: string | null };
    };
    reservations: { id: string; at: string; name: string; detail: string; status: string; tone: "primary" | "warning" | "success" }[];
    notes: { id: string; text: string; by: string; mine: boolean }[];
    close: {
        closed: { at: string; by: string; report: DayReport | null } | null;
        openBills: { billId: string; orderId: string | null; label: string }[];
        notHandedOver: { orderId: string; number: string; label: string; stage: string }[];
        stockCounted: boolean;
        drawers: Drawer[];
    };
}

/** Polls the board every 30 seconds ("Live · updates every 30 s"). */
export function useShiftBoard() {
    const branchId = useAuthStore((state) => state.branchId);
    return useQuery({
        queryKey: ["shift-control", branchId],
        queryFn: () => api<ShiftBoard>(`/branches/${branchId}/shift-control`),
        enabled: Boolean(branchId),
        refetchInterval: 30_000,
    });
}

/** Every action on the page; each refreshes the board. */
export function useShiftActions() {
    const queryClient = useQueryClient();
    const branchId = useAuthStore((state) => state.branchId);
    const organizationId = useAuthStore((state) => state.user?.organizations[0]?.id);
    const base = `/branches/${branchId}/shift-control`;
    const refresh = () => {
        void queryClient.invalidateQueries({ queryKey: ["shift-control", branchId] });
        void queryClient.invalidateQueries({ queryKey: ["live-orders"] });
    };
    const mutation = <TInput, TResult>(fn: (input: TInput) => Promise<TResult>) => useMutation({ mutationFn: fn, onSettled: refresh });

    return {
        rush: mutation((orderId: string) => api<{ number: string }>(`${base}/orders/${orderId}/rush`, { method: "POST" })),
        callWaiter: mutation((orderId: string) => api<{ to: string }>(`${base}/orders/${orderId}/call-waiter`, { method: "POST" })),
        message: mutation((body: { toUserId: string; text: string; kind?: "message" | "call"; tableId?: string; orderId?: string; serviceRequestId?: string }) =>
            api<{ to: string }>(`${base}/messages`, { method: "POST", body }),
        ),
        section: mutation((body: { userId: string; section: string }) => api<{ section: string; tables: number; name: string }>(`${base}/sections`, { method: "PUT", body })),
        cover: mutation((body: { fromUserId: string; toUserId: string }) => api<{ tables: number; from: string; to: string }>(`${base}/cover`, { method: "POST", body })),
        breaks: mutation((body: { userId: string; action: "start" | "end" }) => api<{ name: string }>(`${base}/breaks`, { method: "POST", body })),
        cashCount: mutation((countedPaise: number) => api<{ countedPaise: number; expectedPaise: number; differencePaise: number }>(`${base}/cash-counts`, { method: "POST", body: { countedPaise } })),
        addNote: mutation((text: string) => api(`${base}/notes`, { method: "POST", body: { text } })),
        removeNote: mutation((noteId: string) => api(`${base}/notes/${noteId}`, { method: "DELETE" })),
        target: mutation((targetPaise: number) => api(`${base}/target`, { method: "PUT", body: { targetPaise } })),
        stockCounted: mutation(() => api(`${base}/stock-counted`, { method: "POST" })),
        handOver: mutation(async (orderId: string) => {
            // Still cooking: mark ready first, then handed over.
            await api(`/branches/${branchId}/live-orders/${orderId}/ready`, { method: "POST" }).catch(() => undefined);
            return api(`/branches/${branchId}/live-orders/${orderId}/handover`, { method: "POST" });
        }),
        closeDay: mutation((body: { counts: { shiftId: string; countedPaise: number }[]; note?: string }) => api<DayReport>(`${base}/close-day`, { method: "POST", body })),
        backInStock: mutation((menuItemId: string) => api("/menu/items/bulk", { method: "POST", body: { action: "in_stock", itemIds: [menuItemId], branchId, organizationId } })),
        approve: mutation((approvalId: string) => api<{ title: string }>(`/approvals/${approvalId}/approve`, { method: "POST" })),
        reject: mutation((approvalId: string) => api<{ title: string }>(`/approvals/${approvalId}/reject`, { method: "POST" })),
    };
}

/** "₹ 48,620" from paise. */
export function rupees(paise: number): string {
    return `₹ ${Math.round(paise / 100).toLocaleString("en-IN")}`;
}

/** A readable message from any error. */
export function errorMessage(error: unknown): string {
    if (error instanceof ApiError) return error.message;
    if (error instanceof Error) return error.message;
    return "Something went wrong. Please try again.";
}
