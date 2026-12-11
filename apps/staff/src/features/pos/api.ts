import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

/** A dish as the POS needs it, from `GET /menu/items?branchId=…`. */
export interface MenuItem {
    id: string;
    name: string;
    category: { id: string; name: string };
    imageUrl: string | null;
    isVeg: boolean;
    isActive: boolean;
    sortOrder: number;
    variants: { id: string; name: string; extraPrice: number }[];
    /** Branch price; null when the dish isn't priced at this branch. */
    price: number | null;
    isAvailable: boolean;
    dineInAvailable: boolean;
    parcelAvailable: boolean;
    deliveryAvailable: boolean;
}

export type OrderType = "DINE_IN" | "TAKEAWAY" | "DELIVERY";
export type OrderStatus = "OPEN" | "BILLED" | "COMPLETED" | "CANCELLED";
export type PaymentMethod = "CASH" | "UPI" | "CARD";

/** One line of an order. */
export interface OrderItem {
    id: string;
    menuItemId: string | null;
    name: string;
    variantName: string | null;
    quantity: number;
    unitPrice: number;
    addonsPrice: number;
    lineSubtotal: number;
    note: string | null;
    /** PENDING = saved, not sent; SENT = on a KOT; VOID = cancelled after sending. */
    status: "PENDING" | "SENT" | "VOID";
    kotNumber: number | null;
}

/** An order's full view, from `GET /orders/:id`. */
export interface OrderDetail {
    id: string;
    orderNumber: string;
    invoiceNumber: string | null;
    orderType: OrderType;
    status: OrderStatus;
    paymentStatus: "UNPAID" | "PARTIALLY_PAID" | "PAID";
    customerName: string | null;
    table: { id: string; name: string } | null;
    createdAt: string;
    items: OrderItem[];
    kots: { id: string; kotNumber: number; status: string; createdAt: string; itemCount: number }[];
    payments: { id: string; method: PaymentMethod; amount: number; changeDue: number | null; createdAt: string }[];
    bill: {
        subtotal: number;
        discountAmount: number;
        taxAmount: number;
        roundOff: number;
        totalAmount: number;
        amountPaid: number;
        balanceDue: number;
    };
}

/** An order in the running-orders list. */
export interface OrderSummaryRow {
    id: string;
    orderNumber: string;
    orderType: OrderType;
    status: OrderStatus;
    customerName: string | null;
    table: { id: string; name: string } | null;
    totalAmount: number;
    itemCount: number;
    createdAt: string;
}

/** A dish added in the POS but not saved yet. */
export interface CartLine {
    key: string;
    menuItemId: string;
    name: string;
    isVeg: boolean;
    unitPrice: number;
    quantity: number;
}

/** A payment to record. */
export interface PaymentInput {
    method: PaymentMethod;
    amount: number;
    tenderedAmount?: number;
    reference?: string;
}

/** The API's page size limit for menu items. */
const MENU_PAGE = 100;

/**
 * Every active dish with its price at the branch (all pages).
 *
 * @param branchId - The branch.
 * @returns The query.
 */
export function useMenu(branchId: string | null) {
    return useQuery({
        queryKey: ["menu", branchId],
        queryFn: async () => {
            const items: MenuItem[] = [];

            for (let offset = 0; ; offset += MENU_PAGE) {
                const page = await api<{ total: number; items: MenuItem[] }>("/menu/items", {
                    query: { branchId, isActive: true, limit: MENU_PAGE, offset },
                });
                items.push(...page.items);

                if (items.length >= page.total || page.items.length === 0) break;
            }

            return items;
        },
        enabled: Boolean(branchId),
        staleTime: 5 * 60_000,
    });
}

/**
 * Open and billed (not yet paid) orders of the branch, newest first.
 *
 * @param branchId - The branch.
 * @returns The query.
 */
export function useRunningOrders(branchId: string | null) {
    return useQuery({
        queryKey: ["orders", "running", branchId],
        queryFn: async () => {
            const [open, billed] = await Promise.all(
                (["OPEN", "BILLED"] as const).map((status) =>
                    api<{ orders: OrderSummaryRow[] }>("/orders", { query: { branchId, status, limit: 100 } }),
                ),
            );

            return [...(open?.orders ?? []), ...(billed?.orders ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        },
        enabled: Boolean(branchId),
        refetchInterval: 20_000,
    });
}

/**
 * One order's full view.
 *
 * @param orderId - The order, or null for a new order.
 * @returns The query.
 */
export function useOrder(orderId: string | null) {
    return useQuery({
        queryKey: ["order", orderId],
        queryFn: () => api<OrderDetail>(`/orders/${orderId}`),
        enabled: Boolean(orderId),
    });
}

/** What the POS sends to the API, as a menu line. */
function toLine(line: CartLine) {
    return { menuItemId: line.menuItemId, quantity: line.quantity };
}

/**
 * Every order action the POS uses. Each one refreshes the order, the
 * running orders, tables and the kitchen afterwards.
 *
 * @returns The mutations.
 */
export function useOrderActions() {
    const queryClient = useQueryClient();

    const afterChange = (order?: OrderDetail) => {
        if (order) queryClient.setQueryData(["order", order.id], order);
        void queryClient.invalidateQueries({ queryKey: ["orders"] });
        void queryClient.invalidateQueries({ queryKey: ["tables"] });
        void queryClient.invalidateQueries({ queryKey: ["kitchen-tickets"] });
        void queryClient.invalidateQueries({ queryKey: ["shift"] });
    };

    const create = useMutation({
        mutationFn: (input: {
            branchId: string;
            orderType: OrderType;
            tableId?: string;
            customerName?: string;
            lines: CartLine[];
            action: "HOLD" | "KOT";
        }) =>
            api<{ order: OrderDetail }>("/orders", {
                method: "POST",
                body: {
                    branchId: input.branchId,
                    orderType: input.orderType,
                    tableId: input.tableId,
                    customerName: input.customerName || undefined,
                    items: input.lines.map(toLine),
                    action: input.action,
                },
            }),
        onSuccess: (data) => afterChange(data.order),
    });

    const addItems = useMutation({
        mutationFn: (input: { orderId: string; lines: CartLine[]; sendKot: boolean }) =>
            api<{ order: OrderDetail }>(`/orders/${input.orderId}/items`, {
                method: "POST",
                body: { items: input.lines.map(toLine), sendKot: input.sendKot },
            }),
        onSuccess: (data) => afterChange(data.order),
    });

    const sendKot = useMutation({
        mutationFn: (orderId: string) => api<{ order: OrderDetail }>(`/orders/${orderId}/kot`, { method: "POST" }),
        onSuccess: (data) => afterChange(data.order),
    });

    const updateItem = useMutation({
        mutationFn: (input: { orderId: string; itemId: string; quantity: number }) =>
            api(`/orders/${input.orderId}/items/${input.itemId}`, { method: "PATCH", body: { quantity: input.quantity } }),
        onSuccess: (_data, input) => {
            afterChange();
            void queryClient.invalidateQueries({ queryKey: ["order", input.orderId] });
        },
    });

    const removeItem = useMutation({
        mutationFn: (input: { orderId: string; itemId: string }) =>
            api(`/orders/${input.orderId}/items/${input.itemId}`, { method: "DELETE", body: {} }),
        onSuccess: (_data, input) => {
            afterChange();
            void queryClient.invalidateQueries({ queryKey: ["order", input.orderId] });
        },
    });

    const bill = useMutation({
        mutationFn: (input: { orderId: string; payments?: PaymentInput[] }) =>
            api<OrderDetail>(`/orders/${input.orderId}/bill`, { method: "POST", body: input.payments ? { payments: input.payments } : {} }),
        onSuccess: (order) => afterChange(order),
    });

    const pay = useMutation({
        mutationFn: (input: { orderId: string; payments: PaymentInput[] }) =>
            api<OrderDetail>(`/orders/${input.orderId}/payments`, { method: "POST", body: { payments: input.payments } }),
        onSuccess: (order) => afterChange(order),
    });

    return { create, addItems, sendKot, updateItem, removeItem, bill, pay };
}
