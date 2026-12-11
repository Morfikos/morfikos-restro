import { useMemo, useState } from "react";
import { Badge, Button, ChipSelect, EmptyState, POSItemTile, PageHeader, Tabs, TextField } from "@morfikos/design-system";
import { errorMessage } from "../api";
import { rupees, toPaise } from "../pricing";
import type { MenuItem } from "../types";

const FILTERS = [
    { value: "all", label: "All dishes" },
    { value: "veg", label: "Veg only" },
    { value: "best", label: "Bestsellers" },
];

interface MenuPanelProps {
    menu: MenuItem[] | undefined;
    isLoading: boolean;
    error: unknown;
    onRetry: () => void;
    bestsellers: Set<string> | undefined;
    recentIds: string[];
    /** Quantity of each dish in the cart, by dish ID. */
    cartQuantities: Map<string, number>;
    isParcel: boolean;
    /** Running + held + drafts, shown on the Bills button. */
    billsCount: number;
    onAdd: (item: MenuItem) => void;
    onOpenBills: () => void;
    onOpenSettings: () => void;
}

/**
 * Whether a dish can be sold on this channel right now.
 *
 * @param item - The dish.
 * @param isParcel - Takeaway/parcel order.
 * @returns True if it can be added.
 */
export function canSell(item: MenuItem, isParcel: boolean): boolean {
    return item.price !== null && item.isAvailable && (isParcel ? item.parcelAvailable : item.dineInAvailable);
}

/**
 * The menu side of the counter: search, Bills, settings, category tabs,
 * veg / bestseller filters, recently ordered dishes and the dish grid.
 */
/**
 * Every category a dish shows under (main one first).
 *
 * @param item - The dish.
 * @returns Its categories.
 */
function categoriesOf(item: MenuItem): { id: string; name: string }[] {
    return item.categories && item.categories.length > 0 ? item.categories : [item.category];
}

export const MenuPanel = ({ menu, isLoading, error, onRetry, bestsellers, recentIds, cartQuantities, isParcel, billsCount, onAdd, onOpenBills, onOpenSettings }: MenuPanelProps) => {
    const [search, setSearch] = useState("");
    const [category, setCategory] = useState("all");
    const [filter, setFilter] = useState("all");

    const items = menu ?? [];
    const query = search.trim().toLowerCase();

    const categories = useMemo(() => {
        const counts = new Map<string, { label: string; count: number }>();
        for (const item of items) {
            for (const itemCategory of categoriesOf(item)) {
                const entry = counts.get(itemCategory.id) ?? { label: itemCategory.name, count: 0 };
                entry.count += 1;
                counts.set(itemCategory.id, entry);
            }
        }
        return [...counts].map(([value, { label, count }]) => ({ value, label, count }));
    }, [items]);

    const visible = items.filter(
        (item) =>
            (category === "all" || categoriesOf(item).some((entry) => entry.id === category)) &&
            (filter !== "veg" || item.isVeg) &&
            (filter !== "best" || bestsellers?.has(item.id)) &&
            (!query || item.name.toLowerCase().includes(query) || item.category.name.toLowerCase().includes(query) || (item.code ?? "").toLowerCase() === query || (item.code ?? "").toLowerCase().startsWith(query)),
    );

    const recent = recentIds.map((id) => items.find((item) => item.id === id)).filter((item): item is MenuItem => Boolean(item) && canSell(item!, isParcel));

    return (
        <div className="flex min-w-0 flex-col gap-6">
            <PageHeader eyebrow="POS counter" title="POS billing" subtitle="Punch walk-in, table and parcel orders, then print the KOT and bill" />

            <div className="flex flex-wrap gap-3">
                <div className="min-w-60 flex-1">
                    <TextField size="lg" icon="search" placeholder="Search dishes by name, category or code" aria-label="Search dishes" value={search} onChange={(event) => setSearch(event.target.value)} />
                </div>
                <Button variant="secondary" size="lg" icon="receipt" onClick={onOpenBills} aria-label={`Bills, ${billsCount} held or running`}>
                    Bills
                    {billsCount > 0 && <Badge size="sm" tone="primary">{billsCount}</Badge>}
                </Button>
                <Button variant="secondary" size="lg" icon="settings" label="POS settings" onClick={onOpenSettings} />
            </div>

            {categories.length > 1 && (
                <div className="overflow-x-auto">
                    <Tabs variant="soft" value={category} onChange={setCategory} items={[{ value: "all", label: "All", count: items.length }, ...categories]} />
                </div>
            )}

            <ChipSelect size="sm" items={FILTERS} value={filter} onChange={(value: string) => setFilter(value)} />

            {recent.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm text-tertiary">Recently ordered</span>
                    {recent.map((item) => (
                        <Button key={item.id} size="sm" variant="secondary" icon="plus" onClick={() => onAdd(item)}>
                            {item.name}
                        </Button>
                    ))}
                </div>
            )}

            {error ? (
                <EmptyState state="error" title="Couldn't load the menu" description={errorMessage(error)} actionLabel="Try again" actionIcon="refresh" onAction={onRetry} variant="card" />
            ) : isLoading ? (
                <EmptyState state="loading" title="Loading the menu" variant="plain" />
            ) : items.length === 0 ? (
                <EmptyState icon="file-text" title="No dishes on the menu yet" description="Add dishes and prices in Menu. They appear here straight away." />
            ) : visible.length === 0 ? (
                <EmptyState
                    state="no-results"
                    title={filter === "best" ? "No bestsellers yet" : "No dishes found"}
                    description={filter === "best" ? "Bestsellers appear after a few days of sales." : "Try another name, category or filter."}
                    actionLabel="Show all dishes"
                    onAction={() => {
                        setSearch("");
                        setCategory("all");
                        setFilter("all");
                    }}
                    variant="plain"
                />
            ) : (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(148px,1fr))] gap-4 [&_.rds-postile]:w-full!">
                    {visible.map((item) => (
                        <POSItemTile
                                key={item.id}
                                name={item.name}
                                // The tile prints text prices as they are: price and prep time.
                                price={`${item.price !== null ? rupees(toPaise(item.price), true) : "No price"}${item.preparationTime ? ` · ~${item.preparationTime} min` : ""}` as unknown as number}
                                image={item.imageUrl ?? undefined}
                                veg={item.isVeg ? "veg" : "non-veg"}
                                quantity={cartQuantities.get(item.id) ?? 0}
                                soldOut={!canSell(item, isParcel)}
                                onClick={() => onAdd(item)}
                            />
                    ))}
                </div>
            )}
        </div>
    );
};
