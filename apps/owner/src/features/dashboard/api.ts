import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useAuthStore } from "@/stores/auth-store";
import type { NavBadgeKey } from "@/layouts/nav-config";
import type { DateRange } from "./period";

/**
 * Data for the owner dashboard. Each hook wraps one backend report; the
 * dashboard combines them. Amounts are rupees unless a field ends in Paise.
 */

// ─── Response types (match apps/api reports, guests, inventory, payments) ──

export interface SalesTotals {
    bills: number;
    itemsSold: number;
    grossSales: number;
    discounts: number;
    netSales: number;
    tax: number;
    totalSales: number;
    averageBillValue: number;
    refunds: { creditNotes: number; amount: number; tax: number };
    netAfterRefunds: number;
    cancelledBills: { count: number; value: number };
}

export interface SplitRow {
    key: string;
    orders: number;
    amount: number;
    share: number;
}

export interface SalesSummary {
    from: string;
    to: string;
    totals: SalesTotals;
    payments: { method: string; payments: number; amount: number; share: number }[];
    byOrderType: SplitRow[];
    bySource: SplitRow[];
}

export interface HourBucket {
    hour: number;
    label: string;
    bills: number;
    sales: number;
}

export interface HourlyReport {
    hourly: HourBucket[];
    peakHour: HourBucket | null;
}

export interface ItemSales {
    items: { menuItemId: string | null; name: string; category: string; quantity: number; revenue: number }[];
}

export interface FoodCostReport {
    totals: { revenue: number; foodCost: number; foodCostPercent: number | null; grossMargin: number; dishesWithoutRecipe: number };
}

export interface LiveDashboard {
    date: string;
    branch: { id: string; name: string };
    live: {
        runningOrders: number;
        runningOrdersValue: number;
        occupiedTables: number;
        openQrSessions: number;
        pendingQrOrders: number;
        openTableRequests: number;
        lowStockAlerts: number;
    };
}

interface Paged {
    total: number;
}

export interface GuestList extends Paged {
    guests: { id: string; name: string | null; visits: number; totalSpent: number }[];
}

export interface StockAlertList extends Paged {
    alerts: { id: string; type: string; item: { name: string; unit: string }; quantity: number; lowStockLevel: number }[];
}

export interface PaymentRequestList extends Paged {
    requests: { id: string; amountPaise: number; tableName: string | null; billNumber: number }[];
}

export interface KitchenBoard extends Paged {
    stations: { tickets: { createdAt: string; late: boolean }[] }[];
}

// ─── Hooks ────────────────────────────────────────────────────────────────

/**
 * The selected branch, for query keys and URLs.
 *
 * @returns The branch ID, or null.
 */
function useBranchId(): string | null {
    return useAuthStore((state) => state.branchId);
}

/** Refresh live numbers every minute. */
const LIVE_REFRESH_MS = 60_000;

/**
 * Today's live dashboard (running orders, occupied tables, QR orders…).
 * Also gives the branch's current business day.
 *
 * @returns The query.
 */
export function useLiveDashboard() {
    const branchId = useBranchId();

    return useQuery({
        queryKey: ["dashboard", branchId],
        queryFn: () => api<LiveDashboard>(`/branches/${branchId}/reports/dashboard`),
        enabled: Boolean(branchId),
        refetchInterval: LIVE_REFRESH_MS,
    });
}

/**
 * Sales summary (totals, payment split, channels) for a range.
 *
 * @param range - The business-date range.
 * @returns The query.
 */
export function useSalesSummary(range: DateRange | null) {
    const branchId = useBranchId();

    return useQuery({
        queryKey: ["sales-summary", branchId, range?.from, range?.to],
        queryFn: () => api<SalesSummary>(`/branches/${branchId}/reports/sales-summary`, { query: { ...range } }),
        enabled: Boolean(branchId && range),
    });
}

/**
 * Sales per hour for a range.
 *
 * @param range - The business-date range.
 * @returns The query.
 */
export function useHourlySales(range: DateRange | null) {
    const branchId = useBranchId();

    return useQuery({
        queryKey: ["hourly", branchId, range?.from, range?.to],
        queryFn: () => api<HourlyReport>(`/branches/${branchId}/reports/hourly`, { query: { ...range } }),
        enabled: Boolean(branchId && range),
    });
}

/**
 * Dish sales for a range (used for suggestions).
 *
 * @param range - The business-date range.
 * @returns The query.
 */
export function useItemSales(range: DateRange | null) {
    const branchId = useBranchId();

    return useQuery({
        queryKey: ["item-sales", branchId, range?.from, range?.to],
        queryFn: () => api<ItemSales>(`/branches/${branchId}/reports/items`, { query: { ...range, limit: 100 } }),
        enabled: Boolean(branchId && range),
    });
}

/**
 * Food cost (from recipes) for a range. Reports cover at most 92 days.
 *
 * @param range - The business-date range.
 * @returns The query.
 */
export function useFoodCost(range: DateRange | null) {
    const branchId = useBranchId();

    return useQuery({
        queryKey: ["food-cost", branchId, range?.from, range?.to],
        queryFn: () => api<FoodCostReport>(`/branches/${branchId}/inventory/reports/food-cost`, { query: { ...range } }),
        enabled: Boolean(branchId && range),
        retry: false,
    });
}

/**
 * Guests whose last visit fell in a range: all of them and the new ones
 * (one visit), to work out the repeat-guest share.
 *
 * @param range - The business-date range.
 * @returns Total and new guest counts.
 */
export function useGuestMix(range: DateRange | null) {
    const branchId = useBranchId();

    return useQuery({
        queryKey: ["guest-mix", branchId, range?.from, range?.to],
        queryFn: async () => {
            const [all, fresh] = await Promise.all([
                api<GuestList>("/guests", { query: { ...range, limit: 1 } }),
                api<GuestList>("/guests", { query: { ...range, group: "new", limit: 1 } }),
            ]);

            return { total: all.total, newGuests: fresh.total, returning: Math.max(all.total - fresh.total, 0) };
        },
        enabled: Boolean(branchId && range),
    });
}

/**
 * Regulars who stopped coming (lapsed group) with their typical spend.
 *
 * @returns Count and average spend per visit.
 */
export function useLapsedGuests() {
    const branchId = useBranchId();

    return useQuery({
        queryKey: ["lapsed-guests", branchId],
        queryFn: async () => {
            const list = await api<GuestList>("/guests", { query: { group: "lapsed", limit: 100 } });
            const visits = list.guests.reduce((sum, guest) => sum + guest.visits, 0);
            const spent = list.guests.reduce((sum, guest) => sum + guest.totalSpent, 0);

            return { total: list.total, averageSpend: visits > 0 ? spent / visits : 0 };
        },
        enabled: Boolean(branchId),
        staleTime: 10 * 60_000,
    });
}

/**
 * Active low/out-of-stock alerts.
 *
 * @returns The query.
 */
export function useStockAlerts() {
    const branchId = useBranchId();

    return useQuery({
        queryKey: ["stock-alerts", branchId],
        queryFn: () => api<StockAlertList>(`/branches/${branchId}/inventory/alerts`, { query: { limit: 5 } }),
        enabled: Boolean(branchId),
        refetchInterval: LIVE_REFRESH_MS,
    });
}

/**
 * UPI payments guests say they made, waiting for staff to confirm.
 *
 * @returns The query.
 */
export function useUnconfirmedPayments() {
    const branchId = useBranchId();

    return useQuery({
        queryKey: ["unconfirmed-payments", branchId],
        queryFn: () => api<PaymentRequestList>(`/branches/${branchId}/payment-requests`, { query: { status: "submitted", limit: 50 } }),
        enabled: Boolean(branchId),
        refetchInterval: LIVE_REFRESH_MS,
    });
}

/**
 * Number of active tables at the branch.
 *
 * @returns The query.
 */
export function useTableCount() {
    const branchId = useBranchId();

    return useQuery({
        queryKey: ["table-count", branchId],
        queryFn: () => api<Paged>("/tables", { query: { branchId, isActive: true, limit: 1 } }),
        enabled: Boolean(branchId),
        staleTime: 10 * 60_000,
    });
}

/**
 * Open shifts (staff with a cash drawer running).
 *
 * @returns The query.
 */
export function useOpenShifts() {
    const branchId = useBranchId();

    return useQuery({
        queryKey: ["open-shifts", branchId],
        queryFn: () => api<Paged>("/shifts", { query: { branchId, status: "open", limit: 1 } }),
        enabled: Boolean(branchId),
        refetchInterval: LIVE_REFRESH_MS,
    });
}

/**
 * Tickets on the kitchen board.
 *
 * @returns The query.
 */
export function useKitchenBoard() {
    const branchId = useBranchId();

    return useQuery({
        queryKey: ["kitchen-board", branchId],
        queryFn: () => api<KitchenBoard>(`/branches/${branchId}/kitchen/tickets`, { query: { limit: 200 } }),
        enabled: Boolean(branchId),
        refetchInterval: LIVE_REFRESH_MS,
    });
}

/**
 * Counts for the sidebar badges, from the same cached queries.
 *
 * @returns Count per badge.
 */
export function useNavBadges(): Partial<Record<NavBadgeKey, number>> {
    const live = useLiveDashboard();
    const alerts = useStockAlerts();
    const payments = useUnconfirmedPayments();
    const lapsed = useLapsedGuests();

    const attention = [
        (lapsed.data?.total ?? 0) > 0,
        (alerts.data?.total ?? 0) > 0,
        (payments.data?.total ?? 0) > 0,
        (live.data?.live.pendingQrOrders ?? 0) + (live.data?.live.openTableRequests ?? 0) > 0,
    ].filter(Boolean).length;

    return {
        attention,
        liveOrders: live.data?.live.runningOrders,
        lowStock: alerts.data?.total,
        reconciliation: payments.data?.total,
    };
}
