import { useMemo, useState } from "react";
import { Button as AriaButton, Menu as AriaMenu, MenuItem as AriaMenuItem, MenuTrigger as AriaMenuTrigger, Popover as AriaPopover } from "react-aria-components";
import { Badge, Button, EmptyState, Icon, PageHeader, Select, Tabs, TextField, Toast } from "@morfikos/design-system";
import { useMe } from "@/features/auth/api";
import { useAuthStore } from "@/stores/auth-store";
import { cx } from "@/utils/cx";
import { type BulkAction, type Category, downloadFile, foodTypeOf, type ImportResult, type MenuItem, type PriceChange, useBranchTables, useCategories, useMenuActions, useMenuItems } from "./api";
import { CategoriesDialog } from "./category-dialog";
import { DishGridCard, DishListRow, type DishMenuAction } from "./dish-card";
import { DishDialog } from "./dish-dialog";
import { BulkPriceDialog, DeleteDishDialog, errorMessage, ImportDialog, printQrMenu } from "./menu-tools";

type StatusFilter = "all" | "on_menu" | "hidden" | "in_stock" | "sold_out" | "featured" | "missing";
type TypeFilter = "all" | "veg" | "non-veg" | "egg" | "jain" | "combo";
type ChannelFilter = "all" | "dine_in" | "parcel" | "delivery";

const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
    { value: "all", label: "All statuses" },
    { value: "on_menu", label: "On menu" },
    { value: "hidden", label: "Hidden" },
    { value: "in_stock", label: "In stock" },
    { value: "sold_out", label: "Out of stock" },
    { value: "featured", label: "Featured" },
    { value: "missing", label: "Missing photo or price" },
];
const TYPE_OPTIONS: { value: TypeFilter; label: string }[] = [
    { value: "all", label: "All types" },
    { value: "veg", label: "Veg" },
    { value: "non-veg", label: "Non-veg" },
    { value: "egg", label: "Egg" },
    { value: "jain", label: "Jain" },
    { value: "combo", label: "Combos" },
];
const CHANNEL_OPTIONS: { value: ChannelFilter; label: string }[] = [
    { value: "all", label: "All channels" },
    { value: "dine_in", label: "Dine-in (QR)" },
    { value: "parcel", label: "Parcel" },
    { value: "delivery", label: "Delivery" },
];
const VIEW_KEY = "morfikos-menu-view";

/**
 * Whether a dish passes the status, type and channel filters.
 *
 * @param item - The dish.
 * @param status - Status filter.
 * @param type - Type filter.
 * @param channel - Channel filter.
 * @returns True if shown.
 */
function matches(item: MenuItem, status: StatusFilter, type: TypeFilter, channel: ChannelFilter): boolean {
    const statusOk =
        status === "all" ||
        (status === "on_menu" && item.isActive) ||
        (status === "hidden" && !item.isActive) ||
        (status === "in_stock" && item.price !== null && item.isAvailable) ||
        (status === "sold_out" && item.price !== null && !item.isAvailable) ||
        (status === "featured" && item.isRecommended) ||
        (status === "missing" && (!item.imageUrl || item.price === null));
    const typeOk = type === "all" || (type === "combo" ? item.isCombo : foodTypeOf(item) === type);
    const channelOk =
        channel === "all" || (channel === "dine_in" && item.dineInAvailable) || (channel === "parcel" && item.parcelAvailable) || (channel === "delivery" && item.deliveryAvailable);
    return statusOk && typeOk && channelOk;
}

/** Dishes in menu order. */
const byMenuOrder = (a: MenuItem, b: MenuItem) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name);

/**
 * Menu Master, as in the "Owner · Menu Master" design: the numbers,
 * filters, categories you can drag to reorder, dishes by category as a
 * grid or list with quick switches, bulk actions and the menu tools.
 */
export const MenuPage = () => {
    const branchId = useAuthStore((state) => state.branchId);
    const { data: me } = useMe();
    const organizationId = me?.user.organization?.id ?? null;
    const restaurantName = me?.user.organization?.name ?? "Menu";

    const items = useMenuItems(branchId);
    const categories = useCategories();
    const tables = useBranchTables(branchId);
    const actions = useMenuActions();

    const [view, setView] = useState<"grid" | "list">(() => (localStorage.getItem(VIEW_KEY) === "list" ? "list" : "grid"));
    const [search, setSearch] = useState("");
    const [categoryFilter, setCategoryFilter] = useState("all");
    const [status, setStatus] = useState<StatusFilter>("all");
    const [type, setType] = useState<TypeFilter>("all");
    const [channel, setChannel] = useState<ChannelFilter>("all");
    const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [dishDialog, setDishDialog] = useState<{ dish: MenuItem | null; categoryId?: string } | null>(null);
    const [categoriesOpen, setCategoriesOpen] = useState(false);
    const [priceDialog, setPriceDialog] = useState<"all" | "selected" | null>(null);
    const [importOpen, setImportOpen] = useState(false);
    const [importResult, setImportResult] = useState<ImportResult | null>(null);
    const [deleting, setDeleting] = useState<{ ids: string[]; what: string } | null>(null);
    const [dragging, setDragging] = useState<string | null>(null);
    const [toast, setToast] = useState<{ title: string; description?: string } | null>(null);

    const allItems = useMemo(() => [...(items.data ?? [])].sort(byMenuOrder), [items.data]);
    const allCategories = categories.data ?? [];
    const query = search.trim().toLowerCase();

    const notify = (title: string, description?: string) => {
        setToast({ title, description });
        setTimeout(() => setToast(null), 4000);
    };

    const visible = allItems.filter(
        (item) =>
            matches(item, status, type, channel) &&
            (!query ||
                item.name.toLowerCase().includes(query) ||
                (item.code ?? "").toLowerCase().startsWith(query) ||
                (item.description ?? "").toLowerCase().includes(query) ||
                item.categories.some((category) => category.name.toLowerCase().includes(query))),
    );
    const filtering = Boolean(query) || status !== "all" || type !== "all" || channel !== "all";

    // Every category's dishes (a dish shows in each of its categories).
    const dishesIn = (categoryId: string, list: MenuItem[]) => list.filter((item) => item.categories.some((category) => category.id === categoryId));

    const hidden = allItems.filter((item) => !item.isActive).length;
    const soldOut = allItems.filter((item) => item.price !== null && !item.isAvailable).length;
    const missing = allItems.filter((item) => !item.imageUrl || item.price === null).length;
    const usedCategories = allCategories.filter((category) => dishesIn(category.id, allItems).length > 0).length;

    const shownCategories = allCategories.filter((category) => categoryFilter === "all" || category.id === categoryFilter);
    const selectedIds = [...selected].filter((id) => allItems.some((item) => item.id === id));

    const toggleSelect = (id: string, on: boolean) =>
        setSelected((current) => {
            const next = new Set(current);
            if (on) next.add(id);
            else next.delete(id);
            return next;
        });

    const quick = (item: MenuItem, change: { isAvailable?: boolean; isActive?: boolean; isRecommended?: boolean }) =>
        branchId && actions.quickUpdate.mutate({ branchId, item, ...change }, { onError: (error) => notify("Not saved", errorMessage(error) ?? undefined) });

    const moveDish = (item: MenuItem, categoryId: string, by: -1 | 1) => {
        if (!organizationId) return;
        const ids = dishesIn(categoryId, allItems).map((entry) => entry.id);
        const index = ids.indexOf(item.id);
        if (index < 0 || index + by < 0 || index + by >= ids.length) return;
        ids.splice(index, 1);
        ids.splice(index + by, 0, item.id);
        actions.reorderDishes.mutate({ organizationId, ids });
    };

    const onDishMenu = (item: MenuItem, categoryId: string, action: DishMenuAction) => {
        switch (action) {
            case "up":
            case "down":
                moveDish(item, categoryId, action === "up" ? -1 : 1);
                break;
            case "duplicate":
                actions.duplicateDish.mutate(item.id, {
                    onSuccess: (copy) => notify(`${copy.name} added`, "Edit it to change the name or price"),
                    onError: (error) => notify("Not duplicated", errorMessage(error) ?? undefined),
                });
                break;
            case "toggle-visible":
                quick(item, { isActive: !item.isActive });
                break;
            case "toggle-stock":
                quick(item, { isAvailable: !item.isAvailable });
                break;
            case "toggle-featured":
                quick(item, { isRecommended: !item.isRecommended });
                break;
            case "delete":
                setDeleting({ ids: [item.id], what: item.name });
                break;
        }
    };

    const runBulk = (action: BulkAction, price?: PriceChange) => {
        if (!organizationId || !branchId || selectedIds.length === 0) return;
        actions.bulk.mutate(
            { organizationId, branchId, itemIds: selectedIds, action, price },
            {
                onSuccess: (result) => {
                    const done = { show: "shown on the menu", hide: "hidden", sold_out: "marked sold out", in_stock: "marked in stock", feature: "featured", unfeature: "unfeatured", price: "repriced", delete: "deleted" }[action];
                    notify(`${result.updated} ${result.updated === 1 ? "dish" : "dishes"} ${done}`);
                    if (action === "delete") setSelected(new Set());
                    setPriceDialog(null);
                    setDeleting(null);
                },
                onError: (error) => notify("Not saved", errorMessage(error) ?? undefined),
            },
        );
    };

    const dropCategory = (targetId: string) => {
        if (!organizationId || !dragging || dragging === targetId) return;
        const ids = allCategories.map((category) => category.id).filter((id) => id !== dragging);
        ids.splice(ids.indexOf(targetId), 0, dragging);
        actions.reorderCategories.mutate({ organizationId, ids });
        setDragging(null);
    };

    const exportExcel = () =>
        organizationId &&
        branchId &&
        downloadFile(`/menu/export?organizationId=${organizationId}&branchId=${branchId}&format=excel`, "menu.xlsx")
            .then(() => notify("Menu exported to Excel"))
            .catch(() => notify("Export failed", "Try again"));

    const printMenu = () =>
        printQrMenu(restaurantName, allCategories, allItems, tables.data ?? [])
            .then(() => notify("QR menu sent to printer"))
            .catch(() => notify("Couldn't print the QR menu"));

    if (!branchId) {
        return (
            <div className="p-6 lg:p-8">
                <EmptyState state="locked" title="No branch selected" description="Pick a branch to see its menu prices." variant="card" />
            </div>
        );
    }

    const loading = items.isPending || categories.isPending;

    const renderDishes = (category: Category) => {
        const list = dishesIn(category.id, visible);
        const full = dishesIn(category.id, allItems);

        if (list.length === 0) {
            return (
                <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-primary p-6 text-center">
                    <p className="text-sm text-tertiary">{filtering ? `No dishes in ${category.name} match` : `No dishes in ${category.name} yet`}</p>
                    {!filtering && (
                        <Button size="sm" variant="secondary" icon="plus" onClick={() => setDishDialog({ dish: null, categoryId: category.id })}>
                            Add dish here
                        </Button>
                    )}
                </div>
            );
        }

        const props = (item: MenuItem) => {
            const index = full.findIndex((entry) => entry.id === item.id);
            return {
                item,
                selected: selected.has(item.id),
                onSelect: (on: boolean) => toggleSelect(item.id, on),
                onEdit: () => setDishDialog({ dish: item }),
                onToggleStock: (on: boolean) => quick(item, { isAvailable: on }),
                onToggleVisible: (on: boolean) => quick(item, { isActive: on }),
                onMenu: (action: DishMenuAction) => onDishMenu(item, category.id, action),
                canMoveUp: index > 0,
                canMoveDown: index >= 0 && index < full.length - 1,
            };
        };

        return view === "grid" ? (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-4">
                {list.map((item) => (
                    <DishGridCard key={item.id} {...props(item)} />
                ))}
            </div>
        ) : (
            <div className="flex flex-col divide-y divide-secondary rounded-xl border border-secondary bg-primary">
                {list.map((item) => (
                    <DishListRow key={item.id} {...props(item)} />
                ))}
            </div>
        );
    };

    return (
        <div className="flex flex-col gap-6 p-6 lg:p-8">
            <PageHeader
                eyebrow="Operations · Menu"
                title="Your dishes"
                subtitle={`${allItems.length} ${allItems.length === 1 ? "dish" : "dishes"} across ${usedCategories} ${usedCategories === 1 ? "category" : "categories"} · ${hidden} hidden · ${soldOut} sold out`}
                actions={
                    <>
                        <Button variant="secondary" icon="file-text" onClick={() => setCategoriesOpen(true)}>
                            Categories
                        </Button>
                        <AriaMenuTrigger>
                            <AriaButton className="rds-btn rds-btn-secondary rds-btn-md">
                                <Icon name="settings" size={18} />
                                Menu tools
                                <Icon name="chevron-down" size={16} />
                            </AriaButton>
                            <AriaPopover placement="bottom end" className="min-w-56 rounded-xl border border-secondary_alt bg-primary p-1.5 shadow-lg outline-hidden">
                                <AriaMenu
                                    className="outline-hidden"
                                    onAction={(key) => {
                                        if (key === "import") {
                                            setImportResult(null);
                                            actions.importMenu.reset();
                                            setImportOpen(true);
                                        } else if (key === "export") void exportExcel();
                                        else if (key === "price") {
                                            actions.bulkPrice.reset();
                                            setPriceDialog("all");
                                        } else if (key === "print") void printMenu();
                                    }}
                                >
                                    {[
                                        { id: "import", label: "Import menu", icon: "upload-cloud" as const },
                                        { id: "export", label: "Export to Excel", icon: "download" as const },
                                        { id: "price", label: "Bulk price update", icon: "percent" as const },
                                        { id: "print", label: "Print QR menu", icon: "printer" as const },
                                    ].map((entry) => (
                                        <AriaMenuItem
                                            key={entry.id}
                                            id={entry.id}
                                            className="flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 text-sm text-primary outline-hidden transition duration-100 ease-linear data-[focused]:bg-primary_hover"
                                        >
                                            <Icon name={entry.icon} size={16} />
                                            {entry.label}
                                        </AriaMenuItem>
                                    ))}
                                </AriaMenu>
                            </AriaPopover>
                        </AriaMenuTrigger>
                        <Button icon="plus" disabled={allCategories.length === 0} onClick={() => setDishDialog({ dish: null })}>
                            Add dish
                        </Button>
                    </>
                }
            />

            {/* Numbers */}
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <StatTile label="Dishes" value={allItems.length} caption={`${allCategories.length} ${allCategories.length === 1 ? "category" : "categories"}`} loading={loading} />
                <StatTile label="Hidden" value={hidden} caption="Not shown to guests" loading={loading} onShow={() => setStatus("hidden")} />
                <StatTile label="Out of stock" value={soldOut} caption="Greyed out on the menu" loading={loading} danger={soldOut > 0} onShow={() => setStatus("sold_out")} />
                <StatTile label="Missing photo or price" value={missing} caption="Fix before going live" loading={loading} onShow={() => setStatus("missing")} />
            </div>

            {/* View and filters */}
            <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
                <div className="lg:w-56 lg:shrink-0">
                    <Tabs
                        variant="soft"
                        fill
                        value={view}
                        onChange={(value) => {
                            setView(value as "grid" | "list");
                            localStorage.setItem(VIEW_KEY, value);
                        }}
                        items={[
                            { value: "grid", label: "Grid", icon: "layout" },
                            { value: "list", label: "List", icon: "menu" },
                        ]}
                    />
                </div>
                <div className="flex flex-1 flex-wrap gap-3">
                    <div className="min-w-64 flex-[2]">
                        <TextField icon="search" placeholder="Search code, name, category or description" aria-label="Search dishes" value={search} onChange={(event) => setSearch(event.target.value)} />
                    </div>
                    <div className="w-44">
                        <Select options={[{ value: "all", label: "All categories" }, ...allCategories.map((category) => ({ value: category.id, label: category.name }))]} value={categoryFilter} onChange={setCategoryFilter} />
                    </div>
                    <div className="w-44">
                        <Select options={STATUS_OPTIONS} value={status} onChange={(value) => setStatus(value as StatusFilter)} />
                    </div>
                    <div className="w-40">
                        <Select options={TYPE_OPTIONS} value={type} onChange={(value) => setType(value as TypeFilter)} />
                    </div>
                    <div className="w-44">
                        <Select options={CHANNEL_OPTIONS} value={channel} onChange={(value) => setChannel(value as ChannelFilter)} />
                    </div>
                    {(filtering || categoryFilter !== "all") && (
                        <Button
                            variant="ghost"
                            onClick={() => {
                                setSearch("");
                                setCategoryFilter("all");
                                setStatus("all");
                                setType("all");
                                setChannel("all");
                            }}
                        >
                            Clear filters
                        </Button>
                    )}
                </div>
            </div>

            {/* Bulk bar */}
            {selectedIds.length > 0 && (
                <div className="sticky top-2 z-20 flex flex-wrap items-center gap-2 rounded-xl bg-brand-primary px-4 py-3 shadow-sm">
                    <span className="text-sm font-semibold text-brand-secondary">{selectedIds.length} selected</span>
                    <Button size="sm" variant="ghost" onClick={() => setSelected(new Set(visible.map((item) => item.id)))}>
                        Select all
                    </Button>
                    <span className="flex-1" />
                    <Button size="sm" variant="secondary" loading={actions.bulk.isPending && actions.bulk.variables?.action === "show"} onClick={() => runBulk("show")}>
                        Show
                    </Button>
                    <Button size="sm" variant="secondary" loading={actions.bulk.isPending && actions.bulk.variables?.action === "hide"} onClick={() => runBulk("hide")}>
                        Hide
                    </Button>
                    <Button size="sm" variant="secondary" loading={actions.bulk.isPending && actions.bulk.variables?.action === "sold_out"} onClick={() => runBulk("sold_out")}>
                        Sold out
                    </Button>
                    <Button size="sm" variant="secondary" loading={actions.bulk.isPending && actions.bulk.variables?.action === "in_stock"} onClick={() => runBulk("in_stock")}>
                        In stock
                    </Button>
                    <Button
                        size="sm"
                        variant="secondary"
                        icon="percent"
                        onClick={() => {
                            actions.bulk.reset();
                            setPriceDialog("selected");
                        }}
                    >
                        Change price
                    </Button>
                    <Button size="sm" variant="danger" icon="trash" onClick={() => setDeleting({ ids: selectedIds, what: `${selectedIds.length} ${selectedIds.length === 1 ? "dish" : "dishes"}` })}>
                        Delete
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
                        Clear
                    </Button>
                </div>
            )}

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
            ) : loading ? (
                <EmptyState state="loading" title="Loading the menu" variant="plain" />
            ) : allCategories.length === 0 ? (
                <EmptyState
                    icon="file-text"
                    title="Start with a category"
                    description="Group your dishes into categories like Coffee, Food and Desserts, then add dishes to them."
                    actionLabel="Add category"
                    actionIcon="plus"
                    onAction={() => setCategoriesOpen(true)}
                />
            ) : (
                <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
                    {/* Category sidebar: drag to reorder, click to jump. */}
                    <aside className="flex flex-col gap-1 rounded-xl border border-secondary bg-primary p-4 lg:sticky lg:top-4 lg:w-56 lg:shrink-0">
                        <div className="mb-2 flex items-center justify-between">
                            <span className="font-semibold text-secondary">Categories</span>
                            <Button size="sm" variant="ghost" icon="plus" label="Add category" onClick={() => setCategoriesOpen(true)} />
                        </div>
                        {allCategories.map((category) => (
                            <button
                                key={category.id}
                                type="button"
                                draggable
                                onDragStart={() => setDragging(category.id)}
                                onDragOver={(event) => event.preventDefault()}
                                onDrop={() => dropCategory(category.id)}
                                onDragEnd={() => setDragging(null)}
                                onClick={() => {
                                    setCategoryFilter("all");
                                    setCollapsed((current) => {
                                        const next = new Set(current);
                                        next.delete(category.id);
                                        return next;
                                    });
                                    requestAnimationFrame(() => document.getElementById(`category-${category.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" }));
                                }}
                                className={cx(
                                    "flex cursor-grab items-center gap-3 rounded-lg px-2 py-2.5 text-left text-sm transition duration-100 ease-linear hover:bg-primary_hover active:cursor-grabbing",
                                    dragging === category.id && "opacity-50",
                                )}
                            >
                                <Icon name="menu" size={16} className="text-fg-quaternary" />
                                <span className={cx("flex-1 text-center font-semibold", category.isActive ? "text-secondary" : "text-tertiary")}>{category.name}</span>
                                <span className="text-xs text-tertiary tabular-nums">{dishesIn(category.id, allItems).length}</span>
                            </button>
                        ))}
                        <p className="mt-2 text-xs text-tertiary">Drag to reorder · click to jump</p>
                    </aside>

                    {/* Dishes by category */}
                    <div className="flex min-w-0 flex-1 flex-col gap-6">
                        {allItems.length === 0 && (
                            <EmptyState
                                title="No dishes yet"
                                description="Add your first dish with its price and a photo, or import your menu from Excel."
                                actionLabel="Add dish"
                                actionIcon="plus"
                                onAction={() => setDishDialog({ dish: null })}
                                variant="card"
                            />
                        )}
                        {shownCategories
                            .filter((category) => !filtering || dishesIn(category.id, visible).length > 0)
                            .map((category) => {
                                const open = !collapsed.has(category.id);
                                const count = dishesIn(category.id, allItems).length;

                                return (
                                    <section key={category.id} id={`category-${category.id}`} className="flex scroll-mt-4 flex-col gap-4">
                                        <div className="flex items-center gap-3">
                                            <Button
                                                size="sm"
                                                variant="ghost"
                                                icon={open ? "chevron-down" : "chevron-right"}
                                                label={open ? `Collapse ${category.name}` : `Expand ${category.name}`}
                                                onClick={() =>
                                                    setCollapsed((current) => {
                                                        const next = new Set(current);
                                                        if (open) next.add(category.id);
                                                        else next.delete(category.id);
                                                        return next;
                                                    })
                                                }
                                            />
                                            <h2 className="text-xl font-semibold text-primary">{category.name}</h2>
                                            <Badge tone="neutral" size="sm">{`${count} ${count === 1 ? "dish" : "dishes"}`}</Badge>
                                            {!category.isActive && (
                                                <Badge tone="neutral" variant="outline" size="sm">
                                                    Hidden
                                                </Badge>
                                            )}
                                            <span className="flex-1" />
                                            <Button size="sm" variant="ghost" icon="plus" onClick={() => setDishDialog({ dish: null, categoryId: category.id })}>
                                                Add dish here
                                            </Button>
                                        </div>
                                        {open && renderDishes(category)}
                                    </section>
                                );
                            })}
                        {filtering && visible.length === 0 && allItems.length > 0 && (
                            <EmptyState state="no-results" title="No dishes match" description="Try another search or filter." variant="plain" />
                        )}
                    </div>
                </div>
            )}

            <DishDialog
                isOpen={dishDialog !== null}
                onClose={() => {
                    setDishDialog(null);
                    actions.saveDish.reset();
                }}
                dish={dishDialog?.dish ?? null}
                categories={allCategories}
                dishes={allItems}
                defaultCategoryId={dishDialog?.categoryId ?? (categoryFilter !== "all" ? categoryFilter : undefined)}
                isSubmitting={actions.saveDish.isPending}
                error={errorMessage(actions.saveDish.error)}
                onSave={(dish) =>
                    organizationId &&
                    actions.saveDish.mutate(
                        { organizationId, branchId, dishId: dishDialog?.dish?.id, dish },
                        {
                            onSuccess: () => {
                                notify(dishDialog?.dish ? `${dish.name} saved` : `${dish.name} added`, "Shows on the POS and QR menu now");
                                setDishDialog(null);
                            },
                        },
                    )
                }
                onCreateCategory={async (name) => {
                    if (!organizationId) throw new Error("No organization");
                    return (await actions.createCategory.mutateAsync({ organizationId, name, sortOrder: allCategories.length })).id;
                }}
            />

            <CategoriesDialog
                isOpen={categoriesOpen}
                onClose={() => {
                    setCategoriesOpen(false);
                    actions.createCategory.reset();
                    actions.deleteCategory.reset();
                    actions.renameCategory.reset();
                }}
                categories={allCategories}
                error={errorMessage(actions.createCategory.error ?? actions.deleteCategory.error ?? actions.renameCategory.error ?? actions.reorderCategories.error)}
                onReorder={(ids) => organizationId && actions.reorderCategories.mutate({ organizationId, ids })}
                onRename={async (category, name) => {
                    await actions.renameCategory.mutateAsync({ categoryId: category.id, name });
                }}
                onDelete={async (category) => {
                    await actions.deleteCategory.mutateAsync(category.id);
                    notify(`${category.name} deleted`);
                }}
                onAdd={async (name) => {
                    if (!organizationId) return;
                    await actions.createCategory.mutateAsync({ organizationId, name, sortOrder: allCategories.length });
                }}
            />

            <BulkPriceDialog
                isOpen={priceDialog !== null}
                onClose={() => setPriceDialog(null)}
                categories={allCategories}
                dishes={allItems}
                selectedIds={priceDialog === "selected" ? selectedIds : undefined}
                isSubmitting={actions.bulkPrice.isPending || actions.bulk.isPending}
                error={errorMessage(priceDialog === "selected" ? actions.bulk.error : actions.bulkPrice.error)}
                onApply={(change, categoryId) => {
                    if (priceDialog === "selected") {
                        runBulk("price", change);
                        return;
                    }
                    if (!organizationId) return;
                    actions.bulkPrice.mutate(
                        { organizationId, branchId, ...(categoryId && { categoryId }), ...change },
                        {
                            onSuccess: (result) => {
                                notify(`${result.updated} ${result.updated === 1 ? "price" : "prices"} updated`);
                                setPriceDialog(null);
                            },
                        },
                    );
                }}
            />

            <ImportDialog
                isOpen={importOpen}
                onClose={() => setImportOpen(false)}
                isSubmitting={actions.importMenu.isPending}
                error={errorMessage(actions.importMenu.error)}
                result={importResult}
                onImport={(file, replaceByCode) =>
                    organizationId &&
                    actions.importMenu.mutate(
                        { organizationId, branchId, file, replaceByCode },
                        {
                            onSuccess: (result) => {
                                setImportResult(result);
                                notify("Menu imported", `${result.created} added · ${result.updated} updated`);
                            },
                        },
                    )
                }
            />

            <DeleteDishDialog
                isOpen={deleting !== null}
                onClose={() => {
                    setDeleting(null);
                    actions.deleteDish.reset();
                }}
                what={deleting?.what ?? ""}
                isSubmitting={actions.deleteDish.isPending || (actions.bulk.isPending && actions.bulk.variables?.action === "delete")}
                error={errorMessage(actions.deleteDish.error)}
                onConfirm={() => {
                    if (!deleting) return;
                    if (deleting.ids.length > 1 || selectedIds.includes(deleting.ids[0]!)) {
                        runBulk("delete");
                        return;
                    }
                    actions.deleteDish.mutate(deleting.ids[0]!, {
                        onSuccess: () => {
                            notify(`${deleting.what} deleted`);
                            setDeleting(null);
                        },
                    });
                }}
            />

            {toast && (
                <div className="fixed right-6 bottom-6 z-50">
                    <Toast title={toast.title} description={toast.description ?? null} icon="check-circle" actionLabel={null} onClose={() => setToast(null)} />
                </div>
            )}
        </div>
    );
};

/** One of the four number cards, with an optional "Show" filter link. */
const StatTile = ({ label, value, caption, onShow, loading, danger }: { label: string; value: number; caption: string; onShow?: () => void; loading?: boolean; danger?: boolean }) => (
    <article className="flex flex-col gap-2 rounded-xl border border-secondary bg-primary p-5 shadow-xs">
        <span className="text-sm text-tertiary">{label}</span>
        {loading ? (
            <span className="h-8 w-16 animate-pulse rounded bg-tertiary" />
        ) : (
            <span className={cx("text-3xl font-semibold tabular-nums", danger ? "text-error-primary" : "text-primary")}>{value}</span>
        )}
        <div className="flex items-center justify-between gap-2 text-sm">
            <span className="truncate text-tertiary">{caption}</span>
            {onShow && (
                <button type="button" className="font-semibold text-secondary hover:text-primary" onClick={onShow}>
                    Show
                </button>
            )}
        </div>
    </article>
);
