import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, api } from "@/lib/api";
import { useAuthStore } from "@/stores/auth-store";

export type Quadrant = "Star" | "Plowhorse" | "Puzzle" | "Dog";
export type ChannelKey = "all" | "dine_in" | "delivery";

export interface DishPerf {
    id: string;
    dish: string;
    category: string;
    image: string | null;
    special: boolean;
    sold: number;
    /** % vs the previous period; null when nothing sold then ("New"). */
    trend: number | null;
    price: number;
    cost: number;
    hasCost: boolean;
    commissionShare: number;
    unit: number;
    margin: number;
    profit: number;
    flag: { kind: "sold_out" | "cost" | "quiet"; text: string } | null;
    weeks: number[];
    channels: [number, number, number];
    together: string[];
    quadrant: Quadrant;
    verdict: "Keep" | "Reprice" | "Promote" | "Rethink";
    suggested: number;
}

export interface MenuPerformance {
    range: { days: number; from: string; to: string };
    channel: ChannelKey;
    commission: { swiggy: number; zomato: number; own: number };
    averages: { sold: number; unit: number };
    totals: { sold: number; profit: number };
    dishes: DishPerf[];
    categories: string[];
}

export function useMenuPerformance(days: number, channel: ChannelKey) {
    const branchId = useAuthStore((state) => state.branchId);
    return useQuery({
        queryKey: ["menu-performance", branchId, days, channel],
        queryFn: () => api<MenuPerformance>(`/branches/${branchId}/menu-performance`, { query: { days: String(days), channel } }),
        enabled: Boolean(branchId),
        placeholderData: (previous) => previous,
    });
}

export function useMenuActions() {
    const queryClient = useQueryClient();
    const branchId = useAuthStore((state) => state.branchId)!;
    const base = `/branches/${branchId}/menu-performance`;
    const refresh = () => {
        void queryClient.invalidateQueries({ queryKey: ["menu-performance", branchId] });
        void queryClient.invalidateQueries({ queryKey: ["menu"] });
    };
    const mutation = <TInput, TResult>(fn: (input: TInput) => Promise<TResult>) => useMutation({ mutationFn: fn, onSuccess: refresh });
    return {
        branchId,
        reprice: mutation((input: { id: string; price: number }) => api<{ name: string; oldPrice: number; price: number }>(`${base}/${input.id}/price`, { method: "PUT", body: { price: input.price } })),
        special: mutation((input: { id: string; special: boolean }) => api<{ name: string; special: boolean }>(`${base}/${input.id}/special`, { method: "PUT", body: { special: input.special } })),
        onMenu: mutation((input: { id: string; available: boolean }) => api<{ name: string; available: boolean }>(`${base}/${input.id}/menu`, { method: "PUT", body: { available: input.available } })),
        exportPath: (days: number, channel: ChannelKey) => `${base}/export.xlsx?days=${days}&channel=${channel}`,
    };
}

export async function fetchFile(path: string): Promise<Blob> {
    const token = useAuthStore.getState().accessToken;
    const response = await fetch(`${import.meta.env.VITE_API_URL ?? ""}/api/v1${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!response.ok) throw new Error("The report couldn’t be made. Try again.");
    return response.blob();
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

export const Rn = (value: number) => `₹ ${Math.round(value).toLocaleString("en-IN")}`;
export const N = (value: number) => Math.round(value).toLocaleString("en-IN");
