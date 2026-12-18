import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, api } from "@/lib/api";
import { useAuthStore } from "@/stores/auth-store";

export type RangeKey = "today" | "week" | "30d" | "custom";
export type BreakdownKey = "day" | "category" | "staff";

export interface Summary {
    gross: number;
    discounts: number;
    refunds: number;
    net: number;
    tax: number;
    tips: number;
    orders: number;
    bills: number;
}

export interface SalesBoard {
    outlets: { id: string; name: string }[];
    outletName: string;
    compareOutlets: { id: string; name: string }[];
    range: { from: string; to: string; days: number; label: string; today: string };
    compare: { from: string; to: string; label: string };
    settings: { commission: { swiggy: number; zomato: number; own: number }; accountantEmail: string | null };
    current: Summary;
    previous: Summary;
    dayparts: { labels: string[]; current: number[]; previous: number[] };
    heat: number[][];
    channels: { channel: string; sales: number; orders: number; avgBill: number; commission: number; net: number; hasCommission: boolean }[];
    payments: { label: string; amount: number; share: number }[];
    breakdown: {
        firstColumn: string;
        day: { label: string; orders: number; dineIn: number; online: number; discounts: number; net: number }[];
        category: { label: string; items: number; share: number; avgPrice: number; discounts: number; net: number }[];
        staff: { label: string; orders: number; share: number; avgBill: number; discounts: number; net: number }[];
    };
}

export interface SalesParams {
    branch: string;
    range: RangeKey;
    from?: string;
    to?: string;
    compare: string;
    channel?: string;
}

const queryOf = (params: SalesParams) => ({ branch: params.branch, range: params.range, from: params.range === "custom" ? params.from : undefined, to: params.range === "custom" ? params.to : undefined, compare: params.compare, channel: params.channel || undefined });

export function useSalesBoard(params: SalesParams | null) {
    return useQuery({
        queryKey: ["sales", params],
        queryFn: () => api<SalesBoard>("/sales", { query: queryOf(params!) }),
        enabled: Boolean(params?.branch),
        placeholderData: (previous) => previous,
        refetchInterval: 120_000,
    });
}

export function useSaveSalesSettings() {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (input: { branch: string; body: { commission: SalesBoard["settings"]["commission"]; accountantEmail: string } }) => api(`/sales/settings`, { method: "PUT", body: input.body, query: { branch: input.branch } }),
        onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["sales"] }),
    });
}

/** Downloads a report (Excel / PDF) for the current filters. */
export async function downloadReport(kind: "export.xlsx" | "summary.pdf", params: SalesParams): Promise<{ blob: Blob; name: string }> {
    const token = useAuthStore.getState().accessToken;
    const search = new URLSearchParams(Object.entries(queryOf(params)).filter((entry): entry is [string, string] => Boolean(entry[1])));
    const response = await fetch(`${import.meta.env.VITE_API_URL ?? ""}/api/v1/sales/${kind}?${search}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!response.ok) throw new Error("The report couldn’t be made. Try again.");
    const disposition = response.headers.get("Content-Disposition") ?? "";
    const name = disposition.match(/filename="([^"]+)"/)?.[1] ?? kind;
    return { blob: await response.blob(), name };
}

export function saveBlob(blob: Blob, fileName: string) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function errorMessage(error: unknown): string {
    if (error instanceof ApiError) return error.message;
    if (error instanceof Error) return error.message;
    return "Something went wrong. Please try again.";
}

// ─── Formatting (as in the design) ─────────────────────────────────────

/** ₹ 1,204 */
export const Rn = (value: number) => `₹ ${Math.round(value).toLocaleString("en-IN")}`;
/** 1,204 */
export const N = (value: number) => Math.round(value).toLocaleString("en-IN");
/** ₹ 3.19 L · ₹ 15.2k · ₹ 840 */
export const Lk = (value: number) => (Math.abs(value) >= 100_000 ? `₹ ${(value / 100_000).toFixed(2)} L` : Math.abs(value) >= 1000 ? `₹ ${(value / 1000).toFixed(1)}k` : Rn(value));
/** +6.0% / −3.1% (— when there's nothing to compare). */
export function pct(current: number, previous: number): string {
    if (!previous) return current ? "New" : "—";
    return `${current >= previous ? "+" : "−"}${Math.abs(((current - previous) / previous) * 100).toFixed(1)}%`;
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-10-26" → "26 Oct". */
export const shortDate = (date: string) => `${Number(date.slice(8))} ${MON[Number(date.slice(5, 7)) - 1]}`;
