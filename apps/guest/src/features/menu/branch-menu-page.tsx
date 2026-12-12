import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useParams } from "react-router";
import { Badge, EmptyState, Tabs, TextField } from "@morfikos/design-system";
import { ApiError, api } from "@/lib/api";
import { formatRupees } from "@/lib/format";
import { cx } from "@/utils/cx";

/** A dish on the read-only menu. */
interface MenuDish {
    id: string;
    name: string;
    description: string | null;
    imageUrl: string | null;
    price: number | null;
    comparePrice: number | null;
    isVeg: boolean;
    isJain: boolean;
    isEgg?: boolean;
    isRecommended: boolean;
    comboItems?: { name: string; quantity: number }[];
    variants: { id: string; name: string; extraPrice: number }[];
}

interface BranchMenu {
    branch: { id: string; name: string };
    restaurant: string;
    categories: { id: string; name: string; items: MenuDish[] }[];
}

/** The veg / non-veg / egg marker. */
const Marker = ({ dish }: { dish: MenuDish }) => {
    const type = dish.isJain || dish.isVeg ? "veg" : dish.isEgg ? "egg" : "non-veg";
    const tone = type === "non-veg" ? "border-fg-error-primary text-fg-error-primary" : type === "egg" ? "border-fg-warning-primary text-fg-warning-primary" : "border-fg-success-primary text-fg-success-primary";

    return (
        <span role="img" aria-label={type === "veg" ? "Veg" : type === "egg" ? "Egg" : "Non-veg"} className={cx("inline-flex size-4 shrink-0 items-center justify-center rounded-[3px] border-[1.5px]", tone)}>
            <span className="size-2 rounded-full bg-current" />
        </span>
    );
};

/**
 * The read-only menu a branch's main QR opens (standees, receipts,
 * packaging): dishes by category with prices. Ordering from it comes with
 * the guest café page.
 */
export const BranchMenuPage = () => {
    const { branchId } = useParams();
    const [category, setCategory] = useState("all");
    const [search, setSearch] = useState("");

    const menu = useQuery({
        queryKey: ["branch-menu", branchId],
        queryFn: () => api<BranchMenu>(`/public/b/${branchId}/menu`),
        enabled: Boolean(branchId),
    });

    if (menu.isPending) {
        return <EmptyState state="loading" title="Loading the menu" variant="plain" />;
    }

    if (menu.isError || !menu.data) {
        return (
            <div className="p-6">
                <EmptyState
                    state="error"
                    title="Menu not found"
                    description={menu.error instanceof ApiError ? menu.error.message : "Check your connection and scan the QR again."}
                    variant="card"
                />
            </div>
        );
    }

    const { restaurant, branch, categories } = menu.data;
    const query = search.trim().toLowerCase();
    const shown = categories
        .filter((entry) => category === "all" || entry.id === category)
        .map((entry) => ({ ...entry, items: entry.items.filter((dish) => !query || dish.name.toLowerCase().includes(query) || (dish.description ?? "").toLowerCase().includes(query)) }))
        .filter((entry) => entry.items.length > 0);

    return (
        <main className="mx-auto flex min-h-dvh max-w-2xl flex-col gap-5 bg-primary px-4 py-6">
            <header className="flex flex-col gap-1">
                <h1 className="text-display-xs font-semibold text-primary">{restaurant}</h1>
                <p className="text-sm text-tertiary">{branch.name} · Menu</p>
            </header>

            <TextField icon="search" placeholder="Search dishes" aria-label="Search dishes" value={search} onChange={(event) => setSearch(event.target.value)} />

            <div className="overflow-x-auto">
                <Tabs variant="soft" value={category} onChange={setCategory} items={[{ value: "all", label: "All" }, ...categories.map((entry) => ({ value: entry.id, label: entry.name }))]} />
            </div>

            {shown.length === 0 ? (
                <EmptyState state="no-results" title="No dishes found" variant="plain" />
            ) : (
                shown.map((entry) => (
                    <section key={entry.id} className="flex flex-col gap-3">
                        <h2 className="text-lg font-semibold text-primary">{entry.name}</h2>
                        <ul className="flex flex-col divide-y divide-secondary rounded-xl border border-secondary">
                            {entry.items.map((dish) => (
                                <li key={dish.id} className="flex gap-3 p-3">
                                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                                        <div className="flex items-center gap-2">
                                            <Marker dish={dish} />
                                            <span className="font-semibold text-primary">{dish.name}</span>
                                            {dish.isRecommended && (
                                                <Badge tone="primary" size="sm">
                                                    Chef's pick
                                                </Badge>
                                            )}
                                        </div>
                                        {dish.description && <p className="text-sm text-tertiary">{dish.description}</p>}
                                        {dish.comboItems && dish.comboItems.length > 0 && (
                                            <p className="text-sm text-tertiary">Includes {dish.comboItems.map((item) => `${item.quantity > 1 ? `${item.quantity}× ` : ""}${item.name}`).join(", ")}</p>
                                        )}
                                        <p className="text-sm font-semibold text-primary">
                                            {dish.price !== null ? formatRupees(dish.price) : ""}
                                            {dish.variants.length > 0 && dish.price !== null && (
                                                <span className="font-normal text-tertiary"> · {dish.variants.map((variant) => `${variant.name} ${formatRupees(dish.price! + variant.extraPrice)}`).join(" · ")}</span>
                                            )}
                                            {dish.comparePrice !== null && dish.price !== null && dish.comparePrice > dish.price && (
                                                <span className="ml-2 font-normal text-tertiary line-through">{formatRupees(dish.comparePrice)}</span>
                                            )}
                                        </p>
                                    </div>
                                    {dish.imageUrl && <img src={dish.imageUrl} alt={dish.name} loading="lazy" className="size-20 shrink-0 rounded-lg object-cover" />}
                                </li>
                            ))}
                        </ul>
                    </section>
                ))
            )}
        </main>
    );
};
