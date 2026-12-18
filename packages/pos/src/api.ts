import { useQuery, useQueryClient } from "@tanstack/react-query";
import { usePos } from "./context";
import type { BillView, CartLine, DeliveryApp, KotTicket, MenuItem, OrderDetail, OrderRow, OrderType, PosPrinter, PosSettings, Table, UpiQr } from "./types";

/** The API's page size limit. */
const PAGE = 100;

/** Defaults until the branch's settings load (same as the API's). */
export const DEFAULT_SETTINGS: PosSettings = {
    autoPrintKot: true,
    printCustomerCopy: false,
    phoneRequiredForParcel: false,
    roundOff: true,
    customItemGstRate: 5,
    serviceChargeRate: 5,
    billPrinter: "browser",
    printers: [],
};

/**
 * Today's date in the browser's time zone, as YYYY-MM-DD.
 *
 * @returns The date.
 */
export function todayDate(): string {
    const now = new Date();
    const pad = (value: number) => String(value).padStart(2, "0");

    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * A readable message for a failed request.
 *
 * @param error - The error.
 * @returns The message to show.
 */
export function errorMessage(error: unknown): string {
    return error instanceof Error && error.message ? error.message : "Something went wrong. Check your connection and try again.";
}

/**
 * The machine-readable code of an API error (e.g. MANAGER_APPROVAL_REQUIRED).
 *
 * @param error - The error.
 * @returns The code, if any.
 */
/** An "Ask manager" request and its answer. */
export interface ApprovalView {
    id: string;
    kind: string;
    status: "pending" | "approving" | "approved" | "rejected" | "cancelled" | "failed";
    title: string;
    error: string | null;
    decidedBy: string | null;
}

export function errorCode(error: unknown): string | undefined {
    return typeof error === "object" && error !== null && "code" in error ? String((error as { code: unknown }).code) : undefined;
}

/** Every active dish with its branch price (all pages). */
export function useMenu() {
    const { api, branchId } = usePos();

    return useQuery({
        queryKey: ["pos", "menu", branchId],
        queryFn: async () => {
            const items: MenuItem[] = [];

            for (let offset = 0; ; offset += PAGE) {
                const page = await api<{ total: number; items: MenuItem[] }>("/menu/items", { query: { branchId, isActive: true, limit: PAGE, offset } });
                items.push(...page.items);
                if (items.length >= page.total || page.items.length === 0) break;
            }

            return items;
        },
        staleTime: 60_000,
    });
}

/** The branch's active tables with live status. */
export function useTables() {
    const { api, branchId } = usePos();

    return useQuery({
        queryKey: ["tables", branchId],
        queryFn: () => api<{ tables: Table[] }>("/tables", { query: { branchId, isActive: true, limit: 200 } }),
        select: (data) => [...data.tables].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, undefined, { numeric: true })),
        refetchInterval: 20_000,
    });
}

/** Open and billed (unpaid) orders, newest first. */
export function useRunningOrders() {
    const { api, branchId } = usePos();

    return useQuery({
        queryKey: ["orders", "running", branchId],
        queryFn: async () => {
            const lists = await Promise.all(
                (["OPEN", "BILLED"] as const).map((status) => api<{ orders: OrderRow[] }>("/orders", { query: { branchId, status, limit: 100 } })),
            );

            return lists.flatMap((list) => list.orders).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        },
        refetchInterval: 20_000,
    });
}

/** Orders paid today, newest first. */
export function useSettledToday(enabled: boolean) {
    const { api, branchId } = usePos();

    return useQuery({
        queryKey: ["orders", "settled", branchId, todayDate()],
        queryFn: () => api<{ orders: OrderRow[] }>("/orders", { query: { branchId, status: "COMPLETED", businessDate: todayDate(), limit: 100 } }),
        select: (data) => data.orders,
        enabled,
    });
}

/** One order's full view. */
export function useOrder(orderId: string | null) {
    const { api } = usePos();

    return useQuery({
        queryKey: ["order", orderId],
        queryFn: () => api<OrderDetail>(`/orders/${orderId}`),
        enabled: Boolean(orderId),
    });
}

/** One bill's full view (server totals after discount, service charge and GST). */
export function useBill(billId: string | null) {
    const { api, branchId } = usePos();

    return useQuery({
        queryKey: ["bill", billId],
        queryFn: () => api<BillView>(`/branches/${branchId}/bills/${billId}`),
        enabled: Boolean(billId),
    });
}

/** The branch's POS settings. */
export function usePosSettings() {
    const { api, branchId } = usePos();

    return useQuery({
        queryKey: ["pos", "settings", branchId],
        queryFn: () => api<PosSettings>(`/branches/${branchId}/pos-settings`),
        staleTime: 5 * 60_000,
    });
}

/** IDs of the branch's best-selling dishes (last 30 days). */
export function useBestsellers() {
    const { api, branchId } = usePos();

    return useQuery({
        queryKey: ["pos", "bestsellers", branchId],
        queryFn: () => api<{ items: { menuItemId: string; quantity: number }[] }>(`/branches/${branchId}/pos/bestsellers`),
        select: (data) => new Set(data.items.map((item) => item.menuItemId)),
        staleTime: 10 * 60_000,
    });
}

/**
 * The counter UPI QR for the amount due (from the branch's UPI ID).
 *
 * @param amountPaise - The amount; no QR below ₹1.
 * @param enabled - Only while UPI is the chosen method.
 * @returns The query; error code UPI_NOT_SET when no UPI ID is saved.
 */
export function useUpiQr(amountPaise: number, enabled: boolean) {
    const { api, branchId } = usePos();

    return useQuery({
        queryKey: ["pos", "upi-qr", branchId, amountPaise],
        queryFn: () => api<UpiQr>(`/branches/${branchId}/pos/upi-qr`, { query: { amountPaise } }),
        enabled: enabled && amountPaise >= 100,
        retry: false,
        staleTime: 10 * 60_000,
    });
}

/** The branch's UPI settings (used for the counter QR). */
export interface UpiSettings {
    upiEnabled: boolean;
    upiVpa: string | null;
    payeeName: string | null;
}

/** The branch's UPI ID and payee name. */
export function useUpiSettings(enabled: boolean) {
    const { api, branchId } = usePos();

    return useQuery({
        queryKey: ["pos", "upi-settings", branchId],
        queryFn: () => api<UpiSettings>(`/branches/${branchId}/payment-settings`),
        enabled,
        retry: false,
    });
}

/** A guest found by phone, for the "returning guest" hint. */
export interface GuestMatch {
    id: string;
    name: string | null;
    phone: string;
    totalVisits: number;
    loyaltyPoints: number;
}

/**
 * Looks up a guest by their 10-digit phone number.
 *
 * @param phoneDigits - The digits typed (lookup starts at 10).
 * @returns The query; data is the guest or null.
 */
export function useGuestLookup(phoneDigits: string) {
    const { api } = usePos();

    return useQuery({
        queryKey: ["pos", "guest", phoneDigits],
        queryFn: async () => {
            const data = await api<{ guests?: GuestMatch[]; items?: GuestMatch[] }>("/guests", { query: { search: phoneDigits, limit: 1 } });
            return (data.guests ?? data.items ?? [])[0] ?? null;
        },
        enabled: phoneDigits.length === 10,
        retry: false,
        staleTime: 60_000,
    });
}

/** Item lines in the shape the orders API takes. */
function toOrderLines(lines: CartLine[]) {
    return lines.map((line) =>
        line.menuItemId
            ? {
                  menuItemId: line.menuItemId,
                  ...(line.variantId && { variantId: line.variantId }),
                  ...(line.addonIds?.length && { addonIds: line.addonIds }),
                  quantity: line.quantity,
                  ...(line.note.trim() && { note: line.note.trim() }),
              }
            : {
                  customName: line.name,
                  customPrice: line.unitPrice,
                  gst: line.gstRate,
                  quantity: line.quantity,
                  ...(line.note.trim() && { note: line.note.trim() }),
              },
    );
}

/** Everything the counter can do, as plain async calls (each refreshes the screens after). */
export function usePosActions() {
    const { api, branchId } = usePos();
    const queryClient = useQueryClient();

    const refresh = (orderId?: string) => {
        void queryClient.invalidateQueries({ queryKey: ["orders"] });
        void queryClient.invalidateQueries({ queryKey: ["tables"] });
        void queryClient.invalidateQueries({ queryKey: ["kitchen-tickets"] });
        void queryClient.invalidateQueries({ queryKey: ["shift"] });
        void queryClient.invalidateQueries({ queryKey: ["bill"] });
        if (orderId) void queryClient.invalidateQueries({ queryKey: ["order", orderId] });
    };

    const keep = <T extends { order: OrderDetail }>(result: T) => {
        queryClient.setQueryData(["order", result.order.id], result.order);
        refresh(result.order.id);
        return result;
    };

    return {
        refresh,

        createOrder: async (input: {
            orderType: OrderType;
            deliveryApp?: DeliveryApp;
            tableId?: string;
            guestCount?: number;
            customerName?: string;
            customerPhone?: string;
            note?: string;
            lines: CartLine[];
            sendKot: boolean;
        }) =>
            keep(
                await api<{ order: OrderDetail; kot: KotTicket | null }>("/orders", {
                    method: "POST",
                    body: {
                        branchId,
                        orderType: input.orderType,
                        ...(input.orderType === "DELIVERY" && input.deliveryApp && { deliveryApp: input.deliveryApp }),
                        ...(input.tableId && { tableId: input.tableId }),
                        ...(input.tableId && input.guestCount && { guestCount: input.guestCount }),
                        ...(input.customerName && { customerName: input.customerName }),
                        ...(input.customerPhone && { customerPhone: input.customerPhone }),
                        ...(input.note && { note: input.note }),
                        items: toOrderLines(input.lines),
                        action: input.sendKot ? "KOT" : "HOLD",
                    },
                }),
            ),

        addItems: async (orderId: string, lines: CartLine[], sendKot: boolean) =>
            keep(await api<{ order: OrderDetail; kot: KotTicket | null }>(`/orders/${orderId}/items`, { method: "POST", body: { items: toOrderLines(lines), sendKot } })),

        sendKot: async (orderId: string) => keep(await api<{ order: OrderDetail; kot: KotTicket | null }>(`/orders/${orderId}/kot`, { method: "POST" })),

        updateOrder: async (orderId: string, changes: { customerName?: string | null; customerPhone?: string | null; note?: string | null; orderType?: OrderType; tableId?: string | null }) => {
            const order = await api<OrderDetail>(`/orders/${orderId}`, { method: "PUT", body: changes });
            queryClient.setQueryData(["order", order.id], order);
            refresh(order.id);
            return order;
        },

        updateItem: async (orderId: string, itemId: string, changes: { quantity?: number; note?: string | null }) => {
            await api(`/orders/${orderId}/items/${itemId}`, { method: "PATCH", body: changes });
            refresh(orderId);
        },

        removeItem: async (orderId: string, itemId: string, reason?: string, managerPin?: string) => {
            await api(`/orders/${orderId}/items/${itemId}`, { method: "DELETE", body: { ...(reason && { reason }), ...(managerPin && { managerPin }) } });
            refresh(orderId);
        },

        /** "Ask manager": sends a discount / void / comp request to Shift control. */
        askManager: async (body: Record<string, unknown>) => api<ApprovalView>("/approvals", { method: "POST", body }),

        /** The answer to an "Ask manager" request. */
        getApproval: async (approvalId: string) => api<ApprovalView>(`/approvals/${approvalId}`),

        /** Takes an "Ask manager" request back. */
        cancelApproval: async (approvalId: string) => api(`/approvals/${approvalId}/cancel`, { method: "POST" }),

        cancelOrder: async (orderId: string, reason: string) => {
            await api(`/orders/${orderId}/cancel`, { method: "POST", body: { reason } });
            refresh(orderId);
        },

        transferOrder: async (orderId: string, tableId: string, swap: boolean) => {
            await api(`/orders/${orderId}/transfer`, { method: "POST", body: { tableId, swap } });
            refresh(orderId);
        },

        mergeOrder: async (orderId: string, targetOrderId: string) => {
            await api(`/orders/${orderId}/merge`, { method: "POST", body: { targetOrderId } });
            refresh(orderId);
            refresh(targetOrderId);
        },

        findOrCreateGuest: async (input: { organizationId: string | null; phone: string; name?: string }) =>
            api<{ id: string }>("/guests", {
                method: "POST",
                body: { ...(input.organizationId && { organizationId: input.organizationId }), phone: input.phone, ...(input.name && { name: input.name }) },
            }),

        createBill: async (orderId: string, guestId?: string) => {
            const bill = await api<BillView>(`/branches/${branchId}/bills`, { method: "POST", body: { orderIds: [orderId], ...(guestId && { guestId }) } });
            refresh(orderId);
            return bill;
        },

        setServiceCharge: async (billId: string, ratePercent: number) => api<BillView>(`/branches/${branchId}/bills/${billId}/service-charge`, { method: "POST", body: { ratePercent } }),

        applyDiscount: async (billId: string, discount: { type: "percentage" | "flat"; value: number; reasonCode?: string; managerPin?: string }) =>
            api(`/branches/${branchId}/bills/${billId}/discounts`, { method: "POST", body: discount }),

        recordPayment: async (billId: string, payment: { method: "cash" | "upi" | "card"; amountPaise: number; tenderedPaise?: number; reference?: string; idempotencyKey: string; tipPaise?: number }) =>
            api<{ bill: { status: string; remainingPaise: number }; changePaise: number | null }>(`/branches/${branchId}/bills/${billId}/payments`, { method: "POST", body: payment }),

        /** Prints a KOT or bill on the branch's network printer. */
        printOnPrinter: async (orderId: string, kind: "kot" | "bill", kotNumber?: number) =>
            api<{ printer: string }>(`/branches/${branchId}/pos/print`, { method: "POST", body: { orderId, kind, ...(kotNumber && { kotNumber }) } }),

        /** Prints a test page on a printer address before saving it. */
        testPrinter: async (printer: Omit<PosPrinter, "id">) => api(`/branches/${branchId}/pos/printers/test`, { method: "POST", body: printer }),

        getBill: (billId: string) => api<BillView>(`/branches/${branchId}/bills/${billId}`),

        getOrder: (orderId: string) => api<OrderDetail>(`/orders/${orderId}`),

        /** Saves the UPI ID and payee name shown on the counter QR (owner or manager). */
        saveUpiSettings: async (upi: { upiVpa: string | null; payeeName: string | null }) => {
            const saved = await api<UpiSettings>(`/branches/${branchId}/payment-settings`, {
                method: "PUT",
                body: { upiEnabled: Boolean(upi.upiVpa), upiVpa: upi.upiVpa, payeeName: upi.payeeName },
            });
            queryClient.setQueryData(["pos", "upi-settings", branchId], saved);
            void queryClient.invalidateQueries({ queryKey: ["pos", "upi-qr"] });
            return saved;
        },

        saveSettings: async (changes: Partial<PosSettings>) => {
            const settings = await api<PosSettings>(`/branches/${branchId}/pos-settings`, { method: "PUT", body: changes });
            queryClient.setQueryData(["pos", "settings", branchId], settings);
            return settings;
        },
    };
}
