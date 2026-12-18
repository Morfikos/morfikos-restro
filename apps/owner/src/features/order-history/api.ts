import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { BillView, OrderDetail } from "@morfikos/pos";
import { ApiError, api } from "@/lib/api";
import { useAuthStore } from "@/stores/auth-store";

export type HistoryStatus = "in_progress" | "billed" | "completed" | "cancelled" | "refunded";
export type HistoryChannel = "pos_dine_in" | "pos_parcel" | "pos_delivery" | "qr_table" | "waiter_app";
export type HistoryPayment = "cash" | "upi" | "card" | "split" | "unpaid";
export type HistorySort = "number" | "time" | "customer" | "channel" | "amount" | "status";

/** The list filters (also what a saved view stores, minus the dates). */
export interface HistoryFilters {
    status?: HistoryStatus;
    channel?: HistoryChannel;
    payment?: HistoryPayment;
    staffId?: string;
    tableId?: string;
    minAmount?: number;
    maxAmount?: number;
    hasNote?: boolean;
    search?: string;
}

/** One order in the list. */
export interface HistoryRow {
    id: string;
    number: string;
    orderNumber: string;
    invoiceNumber: string | null;
    businessDate: string;
    createdAt: string;
    paidAt: string | null;
    customerName: string | null;
    customerPhone: string | null;
    channel: HistoryChannel;
    channelLabel: string;
    status: HistoryStatus;
    statusLabel: string;
    amount: number;
    refunded: number;
    payment: HistoryPayment;
    paymentMethods: string[];
    table: { id: string; name: string } | null;
    staff: { id: string; name: string; role: string } | null;
    itemCount: number;
    items: { name: string; quantity: number }[];
    hasNote: boolean;
    reviewedAt: string | null;
}

export interface HistorySummary {
    orders: number;
    inProgress: number;
    netRevenue: number;
    avgBill: number;
    completed: number;
    completedShare: number;
    cancelled: number;
    refunded: number;
    refundedAmount: number;
}

/** One order in full, for the side panel. */
export interface HistoryDetail extends HistoryRow {
    takenBy: string | null;
    note: string | null;
    allergyNote: string | null;
    cancelReason: string | null;
    order: OrderDetail;
    bill: BillView | null;
    invoice: { id: string; invoiceNumber: string; totalPaise: number; creditedPaise: number } | null;
    timeline: { at: string; title: string; detail: string; tone: "done" | "warning" | "danger" }[];
}

export interface SavedView {
    id: string;
    name: string;
    filters: HistoryFilters;
}

/** Date range as business dates (inclusive). */
export interface DateRange {
    from: string;
    to: string;
}

/**
 * Filters as URL query parameters.
 *
 * @param filters - The filters.
 * @returns The query.
 */
function toQuery(filters: HistoryFilters & Partial<DateRange>) {
    return {
        from: filters.from,
        to: filters.to,
        status: filters.status,
        channel: filters.channel,
        payment: filters.payment,
        staffId: filters.staffId,
        tableId: filters.tableId,
        minAmount: filters.minAmount,
        maxAmount: filters.maxAmount,
        hasNote: filters.hasNote ? "true" : undefined,
        search: filters.search?.trim() || undefined,
    };
}

/** The filtered, sorted, paged list. */
export function useOrderHistory(branchId: string | null, params: HistoryFilters & DateRange & { sort: HistorySort; dir: "asc" | "desc"; limit: number; offset: number }) {
    return useQuery({
        queryKey: ["order-history", branchId, params],
        queryFn: () =>
            api<{ total: number; orders: HistoryRow[] }>(`/branches/${branchId}/order-history`, {
                query: { ...toQuery(params), sort: params.sort, dir: params.dir, limit: params.limit, offset: params.offset },
            }),
        enabled: Boolean(branchId),
        placeholderData: keepPreviousData,
    });
}

/** The five numbers at the top. */
export function useOrderSummary(branchId: string | null, range: DateRange) {
    return useQuery({
        queryKey: ["order-history-summary", branchId, range],
        queryFn: () => api<HistorySummary>(`/branches/${branchId}/order-history/summary`, { query: { from: range.from, to: range.to } }),
        enabled: Boolean(branchId),
        placeholderData: keepPreviousData,
    });
}

/** One order for the side panel. */
export function useOrderHistoryDetail(branchId: string | null, orderId: string | null) {
    return useQuery({
        queryKey: ["order-history-detail", branchId, orderId],
        queryFn: () => api<HistoryDetail>(`/branches/${branchId}/order-history/${orderId}`),
        enabled: Boolean(branchId && orderId),
    });
}

/** The user's saved views. */
export function useSavedViews(branchId: string | null) {
    return useQuery({
        queryKey: ["order-history-views", branchId],
        queryFn: () => api<{ views: SavedView[] }>(`/branches/${branchId}/order-history/views`),
        enabled: Boolean(branchId),
        select: (data) => data.views,
    });
}

/** Staff of the organization, for the staff filter. */
export function useStaff() {
    return useQuery({
        queryKey: ["staff-list"],
        queryFn: () => api<{ users: { id: string; name: string; role: string }[] }>("/users", { query: { limit: 100 } }),
        select: (data) => data.users,
        staleTime: 10 * 60_000,
    });
}

/** Tables of the branch, for the table filter. */
export function useTables(branchId: string | null) {
    return useQuery({
        queryKey: ["tables", branchId],
        queryFn: () => api<{ tables: { id: string; name: string }[] }>("/tables", { query: { branchId, limit: 200 } }),
        enabled: Boolean(branchId),
        select: (data) => [...data.tables].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
        staleTime: 10 * 60_000,
    });
}

/** Actions on orders and views; each refreshes the page data afterwards. */
export function useOrderHistoryActions(branchId: string | null) {
    const queryClient = useQueryClient();
    const refresh = () => {
        void queryClient.invalidateQueries({ queryKey: ["order-history"] });
        void queryClient.invalidateQueries({ queryKey: ["order-history-summary"] });
        void queryClient.invalidateQueries({ queryKey: ["order-history-detail"] });
    };

    return {
        review: useMutation({
            mutationFn: (orderIds: string[]) => api<{ reviewed: number }>(`/branches/${branchId}/order-history/review`, { method: "POST", body: { orderIds } }),
            onSuccess: refresh,
        }),
        saveView: useMutation({
            mutationFn: (input: { name: string; filters: HistoryFilters }) => api<SavedView>(`/branches/${branchId}/order-history/views`, { method: "POST", body: input }),
            onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["order-history-views"] }),
        }),
        deleteView: useMutation({
            mutationFn: (viewId: string) => api(`/branches/${branchId}/order-history/views/${viewId}`, { method: "DELETE" }),
            onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["order-history-views"] }),
        }),
        refund: useMutation({
            mutationFn: (input: { invoiceId: string; amountPaise: number; reasonCode: string; managerPin: string }) =>
                api(`/branches/${branchId}/invoices/${input.invoiceId}/credit-notes`, {
                    method: "POST",
                    body: { amountPaise: input.amountPaise, reasonCode: input.reasonCode, managerPin: input.managerPin },
                }),
            onSuccess: refresh,
        }),
        cancel: useMutation({
            mutationFn: (input: { orderId: string; reason: string }) => api(`/orders/${input.orderId}/cancel`, { method: "POST", body: { reason: input.reason } }),
            onSuccess: refresh,
        }),
        /** Prints the bill on the branch's network printer; false when none is set (print here instead). */
        printOnPrinter: async (orderId: string): Promise<boolean> => {
            try {
                await api(`/branches/${branchId}/pos/print`, { method: "POST", body: { orderId, kind: "bill" } });
                return true;
            } catch (error) {
                if (error instanceof ApiError && (error.code === "PRINTER_NOT_SET" || error.code === "PRINTER_UNREACHABLE")) return false;
                throw error;
            }
        },
        getDetail: (orderId: string) => api<HistoryDetail>(`/branches/${branchId}/order-history/${orderId}`),
    };
}

/**
 * Downloads the export file (CSV or Excel) with the user's token.
 *
 * @param branchId - The branch.
 * @param format - "csv" or "excel".
 * @param filters - The filters and dates.
 * @param ids - Only these orders (selected rows), if given.
 */
export async function downloadExport(branchId: string, format: "csv" | "excel", filters: HistoryFilters & DateRange, ids?: string[]): Promise<void> {
    const { accessToken } = useAuthStore.getState();
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries({ ...toQuery(filters), format, ids: ids?.join(",") })) {
        if (value !== undefined && value !== "") params.set(key, String(value));
    }

    const response = await fetch(`${import.meta.env.VITE_API_URL ?? ""}/api/v1/branches/${branchId}/order-history/export?${params}`, {
        headers: { ...(accessToken && { Authorization: `Bearer ${accessToken}` }), "x-branch-id": branchId },
    });

    if (!response.ok) {
        throw new ApiError("The export couldn't be created", "EXPORT_FAILED", response.status);
    }

    const name = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1] ?? `orders.${format === "excel" ? "xls" : "csv"}`;
    const url = URL.createObjectURL(await response.blob());
    const link = Object.assign(document.createElement("a"), { href: url, download: name });
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
