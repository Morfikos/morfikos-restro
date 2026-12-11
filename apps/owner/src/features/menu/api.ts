import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type KitchenStation = "hot_kitchen" | "cold_kitchen" | "tandoor" | "bar" | "bakery" | "dessert";

/** A menu category. */
export interface Category {
    id: string;
    name: string;
    description: string | null;
    sortOrder: number;
    isActive: boolean;
}

/** A dish with its price and availability at the selected branch. */
export interface MenuItem {
    id: string;
    name: string;
    /** Short code for POS search, e.g. "PT1". */
    code: string | null;
    description: string | null;
    category: { id: string; name: string };
    gst: number;
    hsn: string;
    imageUrl: string | null;
    isVeg: boolean;
    preparationTime: number | null;
    kitchenStation: KitchenStation;
    sortOrder: number;
    /** Visible on the menu (false = hidden everywhere). */
    isActive: boolean;
    /** Branch price; null when the dish isn't priced at this branch yet. */
    price: number | null;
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

/** Everything the dish form edits. */
export interface DishInput {
    name: string;
    /** Empty clears the code. */
    code: string;
    description: string;
    categoryId: string;
    isVeg: boolean;
    gst: number;
    hsn: string;
    kitchenStation: KitchenStation;
    preparationTime: number | null;
    isActive: boolean;
    price: number;
    isAvailable: boolean;
    dineInAvailable: boolean;
    parcelAvailable: boolean;
    deliveryAvailable: boolean;
}

/**
 * Menu changes: categories, dishes, branch prices and photos. Each one
 * refreshes the menu lists afterwards.
 *
 * @returns The mutations.
 */
export function useMenuActions() {
    const queryClient = useQueryClient();
    const refresh = () => {
        void queryClient.invalidateQueries({ queryKey: ["menu-items"] });
        void queryClient.invalidateQueries({ queryKey: ["menu-categories"] });
    };

    /**
     * Creates or updates a dish, then sets its price and availability at the
     * branch, then uploads the photo (if one was picked).
     */
    const saveDish = useMutation({
        mutationFn: async (input: { organizationId: string; branchId: string; dishId?: string; dish: DishInput; photo?: File | null; removePhoto?: boolean }) => {
            const { dish } = input;
            const details = {
                name: dish.name,
                ...(dish.code ? { code: dish.code } : input.dishId ? { code: null } : {}),
                categoryId: dish.categoryId,
                isVeg: dish.isVeg,
                gst: dish.gst,
                hsn: dish.hsn,
                kitchenStation: dish.kitchenStation,
                isActive: dish.isActive,
            };

            const saved = input.dishId
                ? await api<{ id: string }>(`/menu/items/${input.dishId}`, {
                      method: "PUT",
                      body: {
                          ...details,
                          description: dish.description || null,
                          preparationTime: dish.preparationTime,
                          ...(input.removePhoto && { imageUrl: null }),
                      },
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
                    isAvailable: dish.isAvailable,
                    dineInAvailable: dish.dineInAvailable,
                    parcelAvailable: dish.parcelAvailable,
                    deliveryAvailable: dish.deliveryAvailable,
                },
            });

            if (input.photo) {
                const form = new FormData();
                form.append("image", input.photo);
                await api(`/menu/items/${saved.id}/image`, { method: "POST", body: form });
            }

            return saved;
        },
        onSettled: refresh,
    });

    /** Quick changes from the dish card: in stock / visible. */
    const quickUpdate = useMutation({
        mutationFn: async (input: { branchId: string; item: MenuItem; isAvailable?: boolean; isActive?: boolean }) => {
            if (input.isActive !== undefined) {
                await api(`/menu/items/${input.item.id}`, { method: "PUT", body: { isActive: input.isActive } });
            }

            if (input.isAvailable !== undefined && input.item.price !== null) {
                await api(`/branches/${input.branchId}/menu-items/${input.item.id}`, {
                    method: "PUT",
                    body: { price: input.item.price, isAvailable: input.isAvailable },
                });
            }
        },
        onSettled: refresh,
    });

    const saveCategory = useMutation({
        mutationFn: (input: { organizationId: string; categoryId?: string; name: string; isActive: boolean; sortOrder: number }) =>
            input.categoryId
                ? api<Category>(`/menu/categories/${input.categoryId}`, { method: "PUT", body: { name: input.name, isActive: input.isActive } })
                : api<Category>("/menu/categories", {
                      method: "POST",
                      body: { organizationId: input.organizationId, name: input.name, isActive: input.isActive, sortOrder: input.sortOrder },
                  }),
        onSettled: refresh,
    });

    return { saveDish, quickUpdate, saveCategory };
}
