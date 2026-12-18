import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, api } from "@/lib/api";
import { useAuthStore } from "@/stores/auth-store";

export type Storage = "fridge" | "freezer" | "dry";
export type Unit = "kg" | "g" | "L" | "ml" | "pcs";

/** One ingredient at this outlet, from the board. */
export interface Ingredient {
    id: string;
    name: string;
    unit: Unit;
    category: string;
    isEssential: boolean;
    storage: Storage;
    shelfLifeDays: number | null;
    yieldPercent: number;
    isInHouse: boolean;
    supplier: { id: string; name: string; phone: string | null } | null;
    stock: number;
    min: number;
    /** Average cost of one unit, ₹. */
    cost: number;
    value: number;
    usePerDay: number;
    daysLeft: number | null;
    status: "out" | "low" | "normal";
    lastDeliveryAt: string | null;
    expiresInDays: number | null;
    /** Last 3 delivery prices, oldest first. */
    prices: number[];
    costWeekAgo: number;
    stockWeekAgo: number;
}

export interface Recipe {
    menuItemId: string;
    name: string;
    category: string;
    price: number;
    cost: number;
    costWeekAgo: number;
    margin: number | null;
    marginWeekAgo: number | null;
    canMake: number;
    soldOut: boolean;
    autoSoldOut: boolean;
    lines: { inventoryItemId: string; quantity: number; cost: number }[];
}

export interface WasteEntry {
    id: string;
    inventoryItemId: string;
    name: string;
    unit: string;
    quantity: number;
    value: number;
    reason: string;
    note: string | null;
    at: string;
}

export interface StockBoard {
    generatedAt: string;
    ingredients: Ingredient[];
    recipes: Recipe[];
    waste: WasteEntry[];
    dishes: { id: string; name: string; category: string; price: number; hasRecipe: boolean }[];
    categories: string[];
    suppliers: { id: string; name: string; phone: string | null; notes: string | null }[];
    purchaseOrders: { id: string; poNumber: number; status: string; supplierId: string | null; createdAt: string; totalCost: number }[];
    stats: {
        averageMargin: number | null;
        averageMarginWeekAgo: number | null;
        lowOrOut: number;
        lowOrOutWeekAgo: number;
        stockValue: number;
        stockValueWeekAgo: number;
        wasteWeek: number;
        wasteLastWeek: number;
        salesWeek: number;
    };
}

export interface Movement {
    id: string;
    type: string;
    quantity: number;
    stockAfter: number;
    unitCost: number;
    value: number;
    wastageReason: string | null;
    note: string | null;
    reference: { type: string; label: string } | null;
    createdBy: { name: string } | null;
    createdAt: string;
}

/** API unit for an ingredient's unit ("L" → "l"). */
export const apiUnit = (unit: string) => unit.toLowerCase();

export function useStockBoard() {
    const branchId = useAuthStore((state) => state.branchId);
    return useQuery({
        queryKey: ["recipes-stock", branchId],
        queryFn: () => api<StockBoard>(`/branches/${branchId}/inventory/board`),
        enabled: Boolean(branchId),
        refetchInterval: 60_000,
    });
}

export function useMovements(itemId: string | null) {
    const branchId = useAuthStore((state) => state.branchId);
    return useQuery({
        queryKey: ["stock-movements", branchId, itemId],
        queryFn: () => api<{ movements: Movement[] }>(`/branches/${branchId}/inventory/movements`, { query: { itemId, limit: 30 } }),
        enabled: Boolean(branchId && itemId),
    });
}

/** Every change on the page; each refreshes the board. */
export function useStockActions() {
    const queryClient = useQueryClient();
    const branchId = useAuthStore((state) => state.branchId)!;
    const organizationId = useAuthStore((state) => state.user?.organizations[0]?.id);
    const base = `/branches/${branchId}/inventory`;
    const refresh = () => {
        void queryClient.invalidateQueries({ queryKey: ["recipes-stock", branchId] });
        void queryClient.invalidateQueries({ queryKey: ["stock-movements"] });
        void queryClient.invalidateQueries({ queryKey: ["menu"] });
    };
    const mutation = <TInput, TResult>(fn: (input: TInput) => Promise<TResult>) => useMutation({ mutationFn: fn, onSuccess: refresh });

    return {
        branchId,
        restock: mutation((body: { supplierId?: string; items: { inventoryItemId: string; quantity: number; unitCost: number }[]; notes?: string }) => api(`${base}/purchases`, { method: "POST", body })),
        count: mutation((body: { items: { inventoryItemId: string; countedQuantity: number }[]; notes?: string }) => api(`${base}/stock-counts`, { method: "POST", body })),
        waste: mutation((body: { items: { inventoryItemId: string; quantity: number; reason: string; notes?: string }[] }) => api(`${base}/wastage`, { method: "POST", body })),
        addIngredient: mutation((body: Record<string, unknown>) => api<{ id: string }>("/inventory/items", { method: "POST", body: { ...body, branchStock: body.branchStock ?? [] } })),
        updateIngredient: mutation(async (input: { id: string; item: Record<string, unknown>; min?: number; stock?: number; currentStock?: number }) => {
            await api(`/inventory/items/${input.id}`, { method: "PUT", body: input.item });
            if (input.min !== undefined) await api(`${base}/items/${input.id}`, { method: "PUT", body: { lowStockLevel: input.min } });
            if (input.stock !== undefined && input.stock !== input.currentStock) {
                await api(`${base}/stock-counts`, { method: "POST", body: { items: [{ inventoryItemId: input.id, countedQuantity: input.stock }], notes: "Edited on Recipes & stock" } });
            }
        }),
        deleteIngredient: mutation((id: string) => api(`/inventory/items/${id}`, { method: "DELETE", query: { force: true } })),
        addRecipe: mutation((body: { menuItemId?: string; newDish?: { name: string; price: number; category: string }; ingredients: { inventoryItemId: string; quantity: number; unit?: string }[] }) =>
            api<{ menuItemId: string }>(`${base}/recipes`, { method: "POST", body }),
        ),
        purchaseOrder: mutation((body: { supplierId: string; lines: { inventoryItemId: string; quantity: number; unitCost: number }[]; sendVia?: "whatsapp" | "none" }) =>
            api<{ poNumber: number; supplier: string; total: number; whatsappUrl: string | null; supplierHasPhone: boolean }>(`/branches/${branchId}/purchase-orders`, { method: "POST", body }),
        ),
        restockSuggested: mutation((items: { inventoryItemId: string; quantity: number }[]) => api<{ restocked: number }>(`${base}/restock-suggested`, { method: "POST", body: { items } })),
        soldOut: mutation((input: { itemIds: string[]; soldOut: boolean }) =>
            api("/menu/items/bulk", { method: "POST", body: { organizationId, branchId, itemIds: input.itemIds, action: input.soldOut ? "sold_out" : "in_stock" } }),
        ),
        addSupplier: mutation((name: string) => api<{ id: string }>("/inventory/suppliers", { method: "POST", body: { name } })),
        import: mutation((file: File) => {
            const form = new FormData();
            form.append("file", file);
            return api<{ ingredientsAdded: number; ingredientsUpdated: number; recipesSaved: number; problems: string[] }>(`${base}/import`, { method: "POST", body: form });
        }),
    };
}

/** Downloads a file from the API with the session token. */
export async function downloadFile(path: string, fileName: string) {
    const token = useAuthStore.getState().accessToken;
    const base = `${import.meta.env.VITE_API_URL ?? ""}/api/v1`;
    const response = await fetch(`${base}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!response.ok) throw new Error("The download failed. Try again.");
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(url);
}

export function errorMessage(error: unknown): string {
    if (error instanceof ApiError) return error.message;
    if (error instanceof Error) return error.message;
    return "Something went wrong. Please try again.";
}

// ─── Formatting (as in the design) ─────────────────────────────────────

/** "₹ 73.41". */
export const money = (value: number) => `₹ ${(Math.round(value * 100) / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
export const round3 = (value: number) => Math.round(value * 1000) / 1000;

/** Quantity in a friendly unit: 0.08 kg → "80 g". */
export function smallQuantity(quantity: number, unit: string): string {
    if (unit === "kg" && quantity < 1) return `${Math.round(quantity * 1000)} g`;
    if (unit === "L" && quantity < 1) return `${Math.round(quantity * 1000)} ml`;
    return `${round3(quantity)} ${unit === "pcs" && quantity === 1 ? "pc" : unit}`;
}

/** "Lasts 3.5 days" / "Till 6 pm" / "Out now", and its tone. */
export function lasts(item: Ingredient): { label: string; tone: "danger" | "warning" | "muted" } {
    if (item.stock <= 0) return { label: "Out now", tone: "danger" };
    if (item.daysLeft === null) return { label: "No sales yet", tone: "muted" };
    const days = item.daysLeft;
    if (days < 1) {
        const end = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
        return { label: end.getDate() === new Date().getDate() ? `Till ${end.toLocaleTimeString("en-IN", { hour: "numeric", hour12: true }).replace(" ", " ").toLowerCase()}` : "Today only", tone: "danger" };
    }
    const shown = days < 10 ? Math.floor(days * 2) / 2 : Math.round(days);
    return { label: `Lasts ${shown} ${shown === 1 ? "day" : "days"}`, tone: days < 2 ? "warning" : "muted" };
}

/** Suggested top-up: 3 days of use plus the minimum, minus what's there. */
export function suggest(item: Ingredient): number {
    const need = item.usePerDay * 3 + item.min - item.stock;
    if (need <= 0) return 0;
    return item.unit === "pcs" ? Math.ceil(need) : Math.ceil(need * 2) / 2;
}

/** Expiring within 2 days and still on the shelf. */
export const useFirst = (item: Ingredient) => item.stock > 0 && item.expiresInDays !== null && item.expiresInDays <= 2;

export const marginTone = (percent: number) => (percent >= 60 ? "success" : percent >= 45 ? "warning" : "danger");

export const STORAGE_LABEL: Record<Storage, string> = { fridge: "Fridge", freezer: "Freezer", dry: "Dry" };

export const WASTE_REASONS = [
    { value: "spoiled", label: "Spoiled" },
    { value: "dropped", label: "Dropped" },
    { value: "returned", label: "Returned by guest" },
    { value: "over_prepped", label: "Over-prepped" },
];
export const WASTE_LABEL: Record<string, string> = {
    spoiled: "Spoiled",
    expired: "Expired",
    spilled: "Spilled",
    overcooked: "Over-prepped",
    staff_meal: "Staff meal",
    dropped: "Dropped",
    returned: "Returned by guest",
    over_prepped: "Over-prepped",
    other: "Other",
};

export const SHELF_LIFE = [
    { value: "1", label: "1 day" },
    { value: "2", label: "2 days" },
    { value: "3", label: "3 days" },
    { value: "7", label: "1 week" },
    { value: "14", label: "2 weeks" },
    { value: "30", label: "1 month" },
    { value: "180", label: "6 months" },
];
