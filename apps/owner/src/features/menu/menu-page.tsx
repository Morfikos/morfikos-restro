import { useState } from "react";
import { Button, ChipSelect, DishCard, EmptyState, PageHeader, SettingRow, StatCard, Tabs, TextField } from "@morfikos/design-system";
import { RdsModal } from "@/components/rds-modal";
import { useMe } from "@/features/auth/api";
import { ApiError } from "@/lib/api";
import { useAuthStore } from "@/stores/auth-store";
import { type Category, type MenuItem, useCategories, useMenuActions, useMenuItems } from "./api";
import { CategoryDialog } from "./category-dialog";
import { DishDialog } from "./dish-dialog";

const FILTERS = [
    { value: "all", label: "All dishes" },
    { value: "veg", label: "Veg" },
    { value: "non-veg", label: "Non-veg" },
    { value: "sold-out", label: "Sold out" },
    { value: "hidden", label: "Hidden" },
    { value: "no-photo", label: "No photo" },
];

/**
 * A readable message for a failed request.
 *
 * @param error - The error.
 * @returns The message, or null when there's no error.
 */
function errorMessage(error: unknown): string | null {
    if (!error) return null;
    return error instanceof ApiError ? error.message : "Something went wrong. Check your connection and try again.";
}

/**
 * Whether a dish matches the chosen filter chip.
 *
 * @param item - The dish.
 * @param filter - The filter value.
 * @returns True if it should be shown.
 */
function matchesFilter(item: MenuItem, filter: string): boolean {
    switch (filter) {
        case "veg":
            return item.isVeg;
        case "non-veg":
            return !item.isVeg;
        case "sold-out":
            return item.price !== null && !item.isAvailable;
        case "hidden":
            return !item.isActive;
        case "no-photo":
            return !item.imageUrl;
        default:
            return true;
    }
}

/**
 * Menu: every dish of the restaurant with its price at the selected branch.
 * Add and edit dishes (with photo upload) and categories, mark dishes sold
 * out or hide them.
 */
export const MenuPage = () => {
    const branchId = useAuthStore((state) => state.branchId);
    const { data: me } = useMe();
    const organizationId = me?.user.organization?.id ?? null;
    const branchName = me?.user.branches.find((branch) => branch.id === branchId)?.name;

    const items = useMenuItems(branchId);
    const categories = useCategories();
    const actions = useMenuActions();

    const [categoryTab, setCategoryTab] = useState("all");
    const [filter, setFilter] = useState("all");
    const [search, setSearch] = useState("");
    const [dishDialog, setDishDialog] = useState<{ dish: MenuItem | null } | null>(null);
    const [categoryDialog, setCategoryDialog] = useState<{ category: Category | null } | null>(null);
    const [quickDish, setQuickDish] = useState<MenuItem | null>(null);

    const allItems = items.data ?? [];
    const allCategories = categories.data ?? [];
    const selectedCategory = allCategories.find((category) => category.id === categoryTab) ?? null;
    const query = search.trim().toLowerCase();

    const visible = allItems.filter(
        (item) =>
            (categoryTab === "all" || item.category.id === categoryTab) &&
            matchesFilter(item, filter) &&
            (!query || item.name.toLowerCase().includes(query) || item.category.name.toLowerCase().includes(query) || (item.code ?? "").toLowerCase().startsWith(query)),
    );

    const inStock = allItems.filter((item) => item.isActive && item.price !== null && item.isAvailable).length;
    const soldOutOrHidden = allItems.filter((item) => !item.isActive || (item.price !== null && !item.isAvailable)).length;
    const unpriced = allItems.filter((item) => item.price === null).length;
    const noPhoto = allItems.filter((item) => !item.imageUrl).length;

    // Keep the quick-actions dialog in sync with the refreshed list.
    const quick = quickDish ? (allItems.find((item) => item.id === quickDish.id) ?? quickDish) : null;

    const closeDish = () => {
        setDishDialog(null);
        actions.saveDish.reset();
    };
    const closeCategory = () => {
        setCategoryDialog(null);
        actions.saveCategory.reset();
    };

    if (!branchId) {
        return (
            <div className="p-6 lg:p-8">
                <EmptyState state="locked" title="No branch selected" description="Pick a branch to see its menu prices." variant="card" />
            </div>
        );
    }

    return (
        <div className="flex flex-col gap-6 p-6 lg:p-8">
            <PageHeader
                eyebrow="Menu & catalogue"
                title="Menu"
                subtitle={`Dishes, prices${branchName ? ` at ${branchName}` : ""} and photos. Changes show in POS and the QR menu straight away.`}
                actions={
                    <>
                        {selectedCategory && (
                            <Button variant="secondary" icon="edit" onClick={() => setCategoryDialog({ category: selectedCategory })}>
                                Edit category
                            </Button>
                        )}
                        <Button variant="secondary" icon="plus" onClick={() => setCategoryDialog({ category: null })}>
                            Add category
                        </Button>
                        <Button icon="plus" disabled={allCategories.length === 0} onClick={() => setDishDialog({ dish: null })}>
                            Add dish
                        </Button>
                    </>
                }
            />

            {allCategories.length > 0 && (
                <Tabs
                    variant="soft"
                    value={categoryTab}
                    onChange={setCategoryTab}
                    items={[
                        { value: "all", label: "All", count: allItems.length },
                        ...allCategories.map((category) => ({
                            value: category.id,
                            label: category.isActive ? category.name : `${category.name} (hidden)`,
                            count: allItems.filter((item) => item.category.id === category.id).length,
                        })),
                    ]}
                />
            )}

            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <StatCard label="Dishes" icon="file-text" loading={items.isPending} value={String(allItems.length)} caption={`In ${allCategories.length} ${allCategories.length === 1 ? "category" : "categories"}`} />
                <StatCard label="On sale now" icon="check-circle" loading={items.isPending} value={String(inStock)} caption="Visible, priced and in stock" />
                <StatCard label="Sold out or hidden" icon="alert-triangle" loading={items.isPending} value={String(soldOutOrHidden)} caption={unpriced > 0 ? `${unpriced} not priced at this branch` : "Guests can't order these"} />
                <StatCard label="Without a photo" icon="upload-cloud" loading={items.isPending} value={String(noPhoto)} caption={noPhoto > 0 ? "Dishes with photos sell better" : "Every dish has a photo"} />
            </div>

            <div className="flex flex-col gap-4 lg:flex-row lg:items-end">
                <div className="lg:w-80">
                    <TextField icon="search" placeholder="Search dishes" aria-label="Search dishes" value={search} onChange={(event) => setSearch(event.target.value)} />
                </div>
                <ChipSelect size="sm" items={FILTERS} value={filter} onChange={(value: string) => setFilter(value)} label="Show" />
            </div>

            {items.isError || categories.isError ? (
                <EmptyState
                    state="error"
                    title="Couldn't load the menu"
                    description={errorMessage(items.error ?? categories.error) ?? undefined}
                    actionLabel="Try again"
                    actionIcon="refresh"
                    onAction={() => {
                        void items.refetch();
                        void categories.refetch();
                    }}
                    variant="card"
                />
            ) : items.isPending || categories.isPending ? (
                <EmptyState state="loading" title="Loading the menu" variant="plain" />
            ) : allCategories.length === 0 ? (
                <EmptyState
                    icon="file-text"
                    title="Start with a category"
                    description="Group your dishes into categories like Starters, Mains and Beverages, then add dishes to them."
                    actionLabel="Add category"
                    actionIcon="plus"
                    onAction={() => setCategoryDialog({ category: null })}
                />
            ) : allItems.length === 0 ? (
                <EmptyState
                    title="No dishes yet"
                    description="Add your first dish with its price and a photo. It appears in POS and the QR menu straight away."
                    actionLabel="Add dish"
                    actionIcon="plus"
                    onAction={() => setDishDialog({ dish: null })}
                />
            ) : visible.length === 0 ? (
                <EmptyState
                    state="no-results"
                    title="No dishes match"
                    description="Try another search, category or filter."
                    actionLabel="Clear filters"
                    onAction={() => {
                        setSearch("");
                        setFilter("all");
                        setCategoryTab("all");
                    }}
                    variant="plain"
                />
            ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 [&_.rds-dish]:max-w-none!">
                    {visible.map((item) => (
                        <DishCard
                            key={item.id}
                            name={item.name}
                            code={item.code ?? undefined}
                            image={item.imageUrl ?? undefined}
                            imageAlt={item.name}
                            veg={item.isVeg ? "veg" : "non-veg"}
                            category={item.category.name}
                            description={item.description ?? undefined}
                            price={(item.price ?? "Not priced") as number}
                            channels={[item.dineInAvailable && "Dine-in", item.parcelAvailable && "Parcel", item.deliveryAvailable && "Delivery"].filter((value): value is string => Boolean(value))}
                            visible={item.isActive}
                            inStock={item.price !== null && item.isAvailable}
                            onEdit={() => setDishDialog({ dish: item })}
                            onMore={() => setQuickDish(item)}
                        />
                    ))}
                </div>
            )}

            <DishDialog
                isOpen={dishDialog !== null}
                onClose={closeDish}
                dish={dishDialog?.dish ?? null}
                categories={allCategories}
                defaultCategoryId={selectedCategory?.id}
                isSubmitting={actions.saveDish.isPending}
                error={errorMessage(actions.saveDish.error)}
                onSave={({ dish, photo, removePhoto }) =>
                    organizationId &&
                    actions.saveDish.mutate({ organizationId, branchId, dishId: dishDialog?.dish?.id, dish, photo, removePhoto }, { onSuccess: () => setDishDialog(null) })
                }
            />

            <CategoryDialog
                isOpen={categoryDialog !== null}
                onClose={closeCategory}
                category={categoryDialog?.category ?? null}
                isSubmitting={actions.saveCategory.isPending}
                error={errorMessage(actions.saveCategory.error)}
                onSave={({ name, isActive }) =>
                    organizationId &&
                    actions.saveCategory.mutate(
                        { organizationId, categoryId: categoryDialog?.category?.id, name, isActive, sortOrder: allCategories.length },
                        {
                            onSuccess: (saved) => {
                                setCategoryDialog(null);
                                setCategoryTab(saved.id);
                            },
                        },
                    )
                }
            />

            <RdsModal
                isOpen={quick !== null}
                onClose={() => setQuickDish(null)}
                title={quick?.name ?? ""}
                subtitle="Quick changes, saved straight away."
                icon="settings"
                size="sm"
                footer={[
                    <Button key="edit" variant="secondary" icon="edit" onClick={() => { setDishDialog({ dish: quick }); setQuickDish(null); }}>
                        Edit all details
                    </Button>,
                    <Button key="done" onClick={() => setQuickDish(null)}>
                        Done
                    </Button>,
                ]}
            >
                {quick && (
                    <div className="flex flex-col gap-4">
                        <div className="flex flex-col divide-y divide-secondary rounded-xl border border-secondary">
                            <SettingRow
                                title="In stock"
                                description={quick.price === null ? "Set a price first (Edit all details)." : "Off shows it as sold out in POS."}
                                checked={quick.price !== null && quick.isAvailable}
                                muted={quick.price === null}
                                onChange={(value) => quick.price !== null && actions.quickUpdate.mutate({ branchId, item: quick, isAvailable: value })}
                            />
                            <SettingRow
                                title="Visible on the menu"
                                description="Hidden dishes don't appear in POS or the QR menu."
                                checked={quick.isActive}
                                onChange={(value) => actions.quickUpdate.mutate({ branchId, item: quick, isActive: value })}
                            />
                        </div>
                        {actions.quickUpdate.isPending && <p className="text-sm text-tertiary">Saving…</p>}
                        {actions.quickUpdate.error ? <p className="text-sm text-error-primary">{errorMessage(actions.quickUpdate.error)}</p> : null}
                    </div>
                )}
            </RdsModal>
        </div>
    );
};
