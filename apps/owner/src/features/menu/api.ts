import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, api } from "@/lib/api";
import { useAuthStore } from "@/stores/auth-store";

export type KitchenStation = "hot_kitchen" | "cold_kitchen" | "tandoor" | "bar" | "bakery" | "dessert";
export type Weekday = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
export type FoodType = "veg" | "non-veg" | "egg" | "jain";

/** A menu category. */
export interface Category {
    id: string;
    name: string;
    description: string | null;
    sortOrder: number;
    isActive: boolean;
    /** Dishes in it (main or extra category). */
    dishCount: number;
}

/** A portion size with its extra price over the dish price. */
export interface Variant {
    id: string;
    name: string;
    extraPrice: number;
}

/** An add-on guests can choose. */
export interface Addon {
    id: string;
    name: string;
    price: number;
    isVeg: boolean;
}

/** A dish with its price and availability at the selected branch. */
export interface MenuItem {
    id: string;
    name: string;
    /** Short code for POS search, e.g. "PT1". */
    code: string | null;
    description: string | null;
    /** The main category. */
    category: { id: string; name: string };
    /** Every category it shows under, main first. */
    categories: { id: string; name: string }[];
    gst: number;
    hsn: string;
    imageUrl: string | null;
    imageUrls: string[];
    isVeg: boolean;
    isJain: boolean;
    isEgg: boolean;
    isCombo: boolean;
    comboItems: { itemId: string; name: string; quantity: number }[];
    /** Featured (chef recommendation). */
    isRecommended: boolean;
    preparationTime: number | null;
    kitchenStation: KitchenStation;
    sortOrder: number;
    timingEnabled: boolean;
    availableDays: Weekday[];
    availableTimeStart: string | null;
    availableTimeEnd: string | null;
    variants: Variant[];
    addons: Addon[];
    /** Visible on the menu (false = hidden everywhere). */
    isActive: boolean;
    /** Branch price; null when the dish isn't priced at this branch yet. */
    price: number | null;
    comparePrice: number | null;
    /** Price on delivery apps when it differs. */
    deliveryPrice: number | null;
    /** In stock at this branch. */
    isAvailable: boolean;
    dineInAvailable: boolean;
    parcelAvailable: boolean;
    deliveryAvailable: boolean;
}

export const KITCHEN_STATIONS: { value: KitchenStation; label: string }[] = [
    { value: "hot_kitchen", label: "Hot kitchen" },
    { value: "cold_kitchen", label: "Cold kitchen" },
    { value: "tandoor", label: "Tandoor" },
    { value: "bar", label: "Bar" },
    { value: "bakery", label: "Bakery" },
    { value: "dessert", label: "Dessert" },
];

export const WEEKDAYS: { value: Weekday; label: string }[] = [
    { value: "mon", label: "Mon" },
    { value: "tue", label: "Tue" },
    { value: "wed", label: "Wed" },
    { value: "thu", label: "Thu" },
    { value: "fri", label: "Fri" },
    { value: "sat", label: "Sat" },
    { value: "sun", label: "Sun" },
];

/**
 * A dish's food type marker.
 *
 * @param item - The dish.
 * @returns veg, non-veg, egg or jain.
 */
export function foodTypeOf(item: Pick<MenuItem, "isVeg" | "isJain" | "isEgg">): FoodType {
    if (item.isJain) return "jain";
    if (item.isEgg) return "egg";
    return item.isVeg ? "veg" : "non-veg";
}

/** The API's page size limit for menu lists. */
const PAGE = 100;

/**
 * Every dish (visible and hidden) with its price at the branch.
 *
 * @param branchId - The branch whose prices to show.
 * @returns The query.
 */
export function useMenuItems(branchId: string | null) {
    return useQuery({
        queryKey: ["menu-items", branchId],
        queryFn: async () => {
            const items: MenuItem[] = [];

            for (let offset = 0; ; offset += PAGE) {
                const page = await api<{ total: number; items: MenuItem[] }>("/menu/items", { query: { branchId, limit: PAGE, offset } });
                items.push(...page.items);
                if (items.length >= page.total || page.items.length === 0) break;
            }

            return items;
        },
        enabled: Boolean(branchId),
    });
}

/**
 * Every category, visible and hidden, in menu order.
 *
 * @returns The query.
 */
export function useCategories() {
    return useQuery({
        queryKey: ["menu-categories"],
        queryFn: () => api<{ categories: Category[] }>("/menu/categories", { query: { limit: PAGE } }),
        select: (data) => [...data.categories].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
    });
}

/** Tables of the branch (for the printed QR menu). */
export function useBranchTables(branchId: string | null) {
    return useQuery({
        queryKey: ["tables", branchId],
        queryFn: () => api<{ tables: { id: string; name: string; qrCode: string; qrUrl: string; isActive: boolean }[] }>("/tables", { query: { branchId, limit: 200 } }),
        enabled: Boolean(branchId),
        select: (data) => data.tables.filter((table) => table.isActive !== false).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
        staleTime: 10 * 60_000,
    });
}

/** Everything the dish dialog edits. */
export interface DishInput {
    name: string;
    /** Empty clears the code. */
    code: string;
    description: string;
    categoryIds: string[];
    foodType: FoodType;
    gst: number;
    hsn: string;
    kitchenStation: KitchenStation;
    preparationTime: number | null;
    imageUrls: string[];
    variants: { name: string; extraPrice: number }[];
    addons: { name: string; price: number }[];
    isCombo: boolean;
    comboItemIds: string[];
    isActive: boolean;
    isRecommended: boolean;
    timingEnabled: boolean;
    availableDays: Weekday[];
    availableTimeStart: string;
    availableTimeEnd: string;
    price: number;
    comparePrice: number | null;
    deliveryPrice: number | null;
    isAvailable: boolean;
    dineInAvailable: boolean;
    parcelAvailable: boolean;
    deliveryAvailable: boolean;
}

/** A change to prices: a percent or a fixed amount. */
export interface PriceChange {
    mode: "percent" | "amount";
    value: number;
}

export type BulkAction = "show" | "hide" | "sold_out" | "in_stock" | "feature" | "unfeature" | "price" | "delete";

/** What an import did. */
export interface ImportResult {
    created: number;
    updated: number;
    skipped: number;
    failed: number;
    problems: { row: number; message: string }[];
}

/** A free stock photo from search. */
export interface StockPhoto {
    id: string;
    title: string;
    thumbnail: string;
    creator: string | null;
    source: string | null;
    license: string;
}

/**
 * Downloads a file from the API with the signed-in user's token.
 *
 * @param path - API path with query.
 * @param fallbackName - File name when the server doesn't give one.
 */
export async function downloadFile(path: string, fallbackName: string): Promise<void> {
    const { accessToken, branchId } = useAuthStore.getState();
    const response = await fetch(`${import.meta.env.VITE_API_URL ?? ""}/api/v1${path}`, {
        headers: { ...(accessToken && { Authorization: `Bearer ${accessToken}` }), ...(branchId && { "x-branch-id": branchId }) },
    });

    if (!response.ok) {
        throw new ApiError("The file couldn't be created", "DOWNLOAD_FAILED", response.status);
    }

    const name = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1] ?? fallbackName;
    const url = URL.createObjectURL(await response.blob());
    const link = Object.assign(document.createElement("a"), { href: url, download: name });
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Uploads a dish photo and returns its stored URL.
 *
 * @param file - The image.
 * @returns The photo URL.
 */
export async function uploadPhoto(file: File): Promise<string> {
    const form = new FormData();
    form.append("image", file);
    return (await api<{ url: string }>("/menu/photos/upload", { method: "POST", body: form })).url;
}

/**
 * Searches free stock photos.
 *
 * @param query - What to look for.
 * @returns Photos.
 */
export function searchStockPhotos(query: string) {
    return api<{ total: number; photos: StockPhoto[] }>("/menu/photos/search", { query: { q: query } });
}

/**
 * Saves a picked stock photo and returns its stored URL.
 *
 * @param photoId - The stock photo.
 * @returns The photo URL.
 */
export async function saveStockPhoto(photoId: string): Promise<string> {
    return (await api<{ url: string }>("/menu/photos/stock", { method: "POST", body: { photoId } })).url;
}

/**
 * Makes a dish photo with AI and returns its stored URL.
 *
 * @param name - Dish name.
 * @param description - Dish description.
 * @returns The photo URL.
 */
export async function generatePhoto(name: string, description: string): Promise<string> {
    return (await api<{ url: string }>("/menu/photos/generate", { method: "POST", body: { name, ...(description && { description }) } })).url;
}

/**
 * Menu changes. Each one refreshes the menu lists afterwards.
 *
 * @returns The mutations.
 */
export function useMenuActions() {
    const queryClient = useQueryClient();
    const refresh = () => {
        void queryClient.invalidateQueries({ queryKey: ["menu-items"] });
        void queryClient.invalidateQueries({ queryKey: ["menu-categories"] });
    };

    /** Creates or updates a dish, then sets its price and availability at the branch. */
    const saveDish = useMutation({
        mutationFn: async (input: { organizationId: string; branchId: string; dishId?: string; dish: DishInput }) => {
            const { dish } = input;
            const [categoryId, ...extraCategories] = dish.categoryIds;
            const details = {
                name: dish.name,
                ...(dish.code ? { code: dish.code } : input.dishId ? { code: null } : {}),
                categoryId,
                categoryIds: [categoryId, ...extraCategories],
                isVeg: dish.foodType === "veg" || dish.foodType === "jain",
                isJain: dish.foodType === "jain",
                isEgg: dish.foodType === "egg",
                gst: dish.gst,
                hsn: dish.hsn,
                kitchenStation: dish.kitchenStation,
                imageUrls: dish.imageUrls,
                variants: dish.variants,
                addons: dish.addons,
                isCombo: dish.isCombo,
                comboItems: dish.isCombo ? dish.comboItemIds.map((itemId) => ({ itemId, quantity: 1 })) : [],
                isActive: dish.isActive,
                isRecommended: dish.isRecommended,
                timingEnabled: dish.timingEnabled,
                availableDays: dish.availableDays,
                ...(dish.timingEnabled && { availableTimeStart: dish.availableTimeStart, availableTimeEnd: dish.availableTimeEnd }),
            };

            const saved = input.dishId
                ? await api<{ id: string }>(`/menu/items/${input.dishId}`, {
                      method: "PUT",
                      body: { ...details, description: dish.description || null, preparationTime: dish.preparationTime },
                  })
                : await api<{ id: string }>("/menu/items", {
                      method: "POST",
                      body: {
                          ...details,
                          organizationId: input.organizationId,
                          ...(dish.description && { description: dish.description }),
                          ...(dish.preparationTime !== null && { preparationTime: dish.preparationTime }),
                      },
                  });

            await api(`/branches/${input.branchId}/menu-items/${saved.id}`, {
                method: "PUT",
                body: {
                    price: dish.price,
                    comparePrice: dish.comparePrice,
                    deliveryPrice: dish.deliveryPrice,
                    isAvailable: dish.isAvailable,
                    dineInAvailable: dish.dineInAvailable,
                    parcelAvailable: dish.parcelAvailable,
                    deliveryAvailable: dish.deliveryAvailable,
                },
            });

            return saved;
        },
        onSettled: refresh,
    });

    /** Quick changes from a dish card or the ⋯ menu. */
    const quickUpdate = useMutation({
        mutationFn: async (input: { branchId: string; item: MenuItem; isAvailable?: boolean; isActive?: boolean; isRecommended?: boolean }) => {
            if (input.isActive !== undefined || input.isRecommended !== undefined) {
                await api(`/menu/items/${input.item.id}`, {
                    method: "PUT",
                    body: { ...(input.isActive !== undefined && { isActive: input.isActive }), ...(input.isRecommended !== undefined && { isRecommended: input.isRecommended }) },
                });
            }

            if (input.isAvailable !== undefined && input.item.price !== null) {
                await api(`/branches/${input.branchId}/menu-items/${input.item.id}`, { method: "PUT", body: { price: input.item.price, isAvailable: input.isAvailable } });
            }
        },
        // Show the change straight away; the refresh confirms it.
        onMutate: (input) => {
            queryClient.setQueryData<MenuItem[]>(["menu-items", input.branchId], (items) =>
                items?.map((item) =>
                    item.id === input.item.id
                        ? {
                              ...item,
                              ...(input.isActive !== undefined && { isActive: input.isActive }),
                              ...(input.isRecommended !== undefined && { isRecommended: input.isRecommended }),
                              ...(input.isAvailable !== undefined && item.price !== null && { isAvailable: input.isAvailable }),
                          }
                        : item,
                ),
            );
        },
        onSettled: refresh,
    });

    const createCategory = useMutation({
        mutationFn: (input: { organizationId: string; name: string; sortOrder: number }) =>
            api<Category>("/menu/categories", { method: "POST", body: { organizationId: input.organizationId, name: input.name, sortOrder: input.sortOrder, isActive: true } }),
        onSettled: refresh,
    });

    const renameCategory = useMutation({
        mutationFn: (input: { categoryId: string; name?: string; isActive?: boolean }) =>
            api<Category>(`/menu/categories/${input.categoryId}`, { method: "PUT", body: { ...(input.name && { name: input.name }), ...(input.isActive !== undefined && { isActive: input.isActive }) } }),
        onSettled: refresh,
    });

    const deleteCategory = useMutation({
        mutationFn: (categoryId: string) => api(`/menu/categories/${categoryId}`, { method: "DELETE", query: { permanent: "true" } }),
        onSettled: refresh,
    });

    const reorderCategories = useMutation({
        mutationFn: (input: { organizationId: string; ids: string[] }) => api("/menu/categories/order", { method: "PUT", body: input }),
        onMutate: (input) => {
            queryClient.setQueryData<{ categories: Category[] }>(["menu-categories"], (data) =>
                data ? { ...data, categories: data.categories.map((category) => ({ ...category, sortOrder: input.ids.indexOf(category.id) })) } : data,
            );
        },
        onSettled: refresh,
    });

    const reorderDishes = useMutation({
        mutationFn: (input: { organizationId: string; ids: string[] }) => api("/menu/items/order", { method: "PUT", body: input }),
        onSettled: refresh,
    });

    const duplicateDish = useMutation({
        mutationFn: (dishId: string) => api<{ id: string; name: string }>(`/menu/items/${dishId}/duplicate`, { method: "POST" }),
        onSettled: refresh,
    });

    const deleteDish = useMutation({
        mutationFn: (dishId: string) => api(`/menu/items/${dishId}`, { method: "DELETE" }),
        onSettled: refresh,
    });

    const bulk = useMutation({
        mutationFn: (input: { organizationId: string; branchId: string; itemIds: string[]; action: BulkAction; price?: PriceChange }) =>
            api<{ updated: number }>("/menu/items/bulk", { method: "POST", body: input }),
        onSettled: refresh,
    });

    const bulkPrice = useMutation({
        mutationFn: (input: { organizationId: string; branchId: string; categoryId?: string } & PriceChange) =>
            api<{ updated: number }>("/menu/items/bulk-price", { method: "POST", body: input }),
        onSettled: refresh,
    });

    const importMenu = useMutation({
        mutationFn: (input: { organizationId: string; branchId: string; file: File; replaceByCode: boolean }) => {
            const form = new FormData();
            form.append("file", input.file);
            return api<ImportResult>("/menu/import", {
                method: "POST",
                body: form,
                query: { organizationId: input.organizationId, branchId: input.branchId, replaceByCode: String(input.replaceByCode) },
            });
        },
        onSettled: refresh,
    });

    return { saveDish, quickUpdate, createCategory, renameCategory, deleteCategory, reorderCategories, reorderDishes, duplicateDish, deleteDish, bulk, bulkPrice, importMenu };
}
