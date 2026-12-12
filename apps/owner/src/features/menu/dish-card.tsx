import { Button as AriaButton, Menu as AriaMenu, MenuItem as AriaMenuItem, MenuTrigger as AriaMenuTrigger, Popover as AriaPopover } from "react-aria-components";
import { Badge, Button, Checkbox, Icon, Toggle } from "@morfikos/design-system";
import { cx } from "@/utils/cx";
import { foodTypeOf, type MenuItem } from "./api";

/** What the ⋯ menu of a dish can do. */
export type DishMenuAction = "up" | "down" | "duplicate" | "toggle-visible" | "toggle-stock" | "toggle-featured" | "delete";

interface DishViewProps {
    item: MenuItem;
    selected: boolean;
    onSelect: (selected: boolean) => void;
    onEdit: () => void;
    onToggleStock: (inStock: boolean) => void;
    onToggleVisible: (visible: boolean) => void;
    onMenu: (action: DishMenuAction) => void;
    canMoveUp: boolean;
    canMoveDown: boolean;
}

/**
 * Formats rupees without paise when whole.
 *
 * @param value - The amount.
 * @returns "₹ 180" or "₹ 180.50".
 */
export function rupees(value: number): string {
    return `₹ ${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

/** The coloured square-dot marker Indian menus use for veg / non-veg / egg. */
export const FoodMarker = ({ item }: { item: Pick<MenuItem, "isVeg" | "isJain" | "isEgg"> }) => {
    const type = foodTypeOf(item);
    const label = { veg: "Veg", "non-veg": "Non-veg", egg: "Egg", jain: "Jain" }[type];
    const tone = type === "non-veg" ? "border-fg-error-primary text-fg-error-primary" : type === "egg" ? "border-fg-warning-primary text-fg-warning-primary" : "border-fg-success-primary text-fg-success-primary";

    return (
        <span role="img" aria-label={label} title={label} className={cx("inline-flex size-4 shrink-0 items-center justify-center rounded-[3px] border-[1.5px]", tone)}>
            <span className="size-2 rounded-full bg-current" />
        </span>
    );
};

/** The dish price line: "₹ 180 +" when it has portions, plus the delivery-app difference. */
export const DishPrice = ({ item, align = "start" }: { item: MenuItem; align?: "start" | "end" }) => {
    if (item.price === null) {
        return <span className="text-sm font-medium text-warning-primary">Not priced</span>;
    }

    const deliveryExtra = item.deliveryPrice !== null ? item.deliveryPrice - item.price : 0;

    return (
        // Grid: price and delivery note on one line (as in the design); list: stacked and right-aligned.
        <span className={cx("flex", align === "end" ? "flex-col items-end" : "flex-wrap items-baseline gap-x-6 gap-y-1")}>
            <span className="flex items-baseline gap-2 text-sm font-semibold text-primary tabular-nums">
                {rupees(item.price)}
                {item.variants.length > 0 && <span aria-label="More portion sizes">+</span>}
                {item.comparePrice !== null && item.comparePrice > item.price && <span className="text-xs font-normal text-tertiary line-through">{rupees(item.comparePrice)}</span>}
            </span>
            {deliveryExtra !== 0 && (
                <span className="text-xs text-warning-primary">
                    {deliveryExtra > 0 ? "+" : "−"}
                    {rupees(Math.abs(deliveryExtra))} on delivery apps
                </span>
            )}
        </span>
    );
};

/** A switch with its label shown next to it. */
const LabeledToggle = ({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange: (value: boolean) => void }) => (
    <span className="inline-flex items-center gap-2 text-sm font-medium text-secondary">
        <Toggle label={label} checked={checked} disabled={disabled} onChange={onChange} />
        <span aria-hidden="true">{label}</span>
    </span>
);

/** The ⋯ menu: move, duplicate, hide, sold out, feature, delete. */
export const DishMenu = ({ item, onMenu, canMoveUp, canMoveDown }: Pick<DishViewProps, "item" | "onMenu" | "canMoveUp" | "canMoveDown">) => {
    const priced = item.price !== null;
    const entries: { id: DishMenuAction; label: string; disabled?: boolean; danger?: boolean }[] = [
        { id: "up", label: "Move up", disabled: !canMoveUp },
        { id: "down", label: "Move down", disabled: !canMoveDown },
        { id: "duplicate", label: "Duplicate dish" },
        { id: "toggle-visible", label: item.isActive ? "Hide from menu" : "Show on menu" },
        { id: "toggle-stock", label: priced && item.isAvailable ? "Mark sold out" : "Mark in stock", disabled: !priced },
        { id: "toggle-featured", label: item.isRecommended ? "Remove from featured" : "Feature this dish" },
        { id: "delete", label: "Delete dish", danger: true },
    ];

    return (
        <AriaMenuTrigger>
            <AriaButton
                aria-label={`More actions for ${item.name}`}
                className="flex size-9 items-center justify-center rounded-lg text-fg-quaternary outline-focus-ring transition duration-100 ease-linear hover:bg-primary_hover hover:text-fg-secondary focus-visible:outline-2"
            >
                <Icon name="more-horizontal" size={18} />
            </AriaButton>
            <AriaPopover placement="bottom end" className="min-w-52 rounded-xl border border-secondary_alt bg-primary p-1.5 shadow-lg outline-hidden">
                <AriaMenu className="outline-hidden" onAction={(key) => onMenu(key as DishMenuAction)} disabledKeys={entries.filter((entry) => entry.disabled).map((entry) => entry.id)}>
                    {entries.map((entry) => (
                        <AriaMenuItem
                            key={entry.id}
                            id={entry.id}
                            className={cx(
                                "cursor-pointer rounded-md px-3 py-2 text-sm outline-hidden transition duration-100 ease-linear data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 data-[focused]:bg-primary_hover",
                                entry.danger ? "text-error-primary" : "text-primary",
                                entry.id === "delete" && "mt-1 border-t border-secondary pt-2.5",
                            )}
                        >
                            {entry.label}
                        </AriaMenuItem>
                    ))}
                </AriaMenu>
            </AriaPopover>
        </AriaMenuTrigger>
    );
};

/** The badges a dish shows: featured, out of stock, hidden, combo. */
const statusBadges = (item: MenuItem) => (
    <>
        {item.isRecommended && (
            <Badge tone="primary" variant="solid" size="sm">
                Featured
            </Badge>
        )}
        {item.isCombo && (
            <Badge tone="neutral" size="sm">
                Combo
            </Badge>
        )}
        {item.price !== null && !item.isAvailable && (
            <Badge tone="danger" variant="solid" size="sm">
                Out of stock
            </Badge>
        )}
        {!item.isActive && (
            <Badge tone="neutral" variant="solid" size="sm">
                Hidden
            </Badge>
        )}
    </>
);

/** A dish in the grid view: photo, name, price, stock and menu switches. */
export const DishGridCard = ({ item, selected, onSelect, onEdit, onToggleStock, onToggleVisible, onMenu, canMoveUp, canMoveDown }: DishViewProps) => (
    <article
        className={cx(
            "flex flex-col overflow-hidden rounded-xl border bg-primary shadow-xs transition duration-100 ease-linear",
            selected ? "border-brand ring-1 ring-brand" : "border-secondary",
            (!item.isActive || (item.price !== null && !item.isAvailable)) && "[&_.dish-photo]:opacity-60",
        )}
    >
        <div className="relative aspect-[4/3] overflow-hidden bg-secondary">
            {item.imageUrl ? (
                <img src={item.imageUrl} alt={item.name} loading="lazy" className="dish-photo absolute inset-0 size-full object-cover" />
            ) : (
                <div className="dish-photo absolute inset-0 flex items-center justify-center text-fg-quaternary">
                    <Icon name="upload-cloud" size={28} label="No photo" />
                </div>
            )}
            <div className="absolute top-3 left-3 rounded-md bg-primary/90 p-1">
                <Checkbox label="" checked={selected} onChange={onSelect} />
            </div>
            <div className="absolute top-3 right-3 flex flex-wrap justify-end gap-1">{statusBadges(item)}</div>
        </div>
        <div className="flex flex-1 flex-col gap-3 p-4">
            <div className="flex items-start gap-2">
                <span className="mt-0.5">
                    <FoodMarker item={item} />
                </span>
                <h3 className="min-w-0 truncate text-md font-semibold text-primary" title={item.code ? `#${item.code} · ${item.name}` : item.name}>
                    {item.name}
                </h3>
            </div>
            <DishPrice item={item} />
            <div className="flex flex-wrap gap-x-4 gap-y-2">
                <LabeledToggle label="In stock" checked={item.price !== null && item.isAvailable} disabled={item.price === null} onChange={onToggleStock} />
                <LabeledToggle label="On menu" checked={item.isActive} onChange={onToggleVisible} />
            </div>
            <div className="mt-auto flex items-center justify-between border-t border-secondary pt-3">
                <Button variant="secondary" size="sm" icon="edit" onClick={onEdit}>
                    Edit
                </Button>
                <DishMenu item={item} onMenu={onMenu} canMoveUp={canMoveUp} canMoveDown={canMoveDown} />
            </div>
        </div>
    </article>
);

/** A dish in the list view: one row with the same controls. */
export const DishListRow = ({ item, selected, onSelect, onEdit, onToggleStock, onToggleVisible, onMenu, canMoveUp, canMoveDown }: DishViewProps) => (
    <div className={cx("flex flex-wrap items-center gap-4 px-4 py-3 transition duration-100 ease-linear", selected && "bg-secondary")}>
        <Checkbox label="" checked={selected} onChange={onSelect} />
        <div className="size-12 shrink-0 overflow-hidden rounded-lg bg-secondary">
            {item.imageUrl ? <img src={item.imageUrl} alt="" loading="lazy" className="size-full object-cover" /> : <div className="flex size-full items-center justify-center text-fg-quaternary"><Icon name="upload-cloud" size={18} /></div>}
        </div>
        <div className="flex min-w-48 flex-1 flex-col gap-0.5">
            <div className="flex flex-wrap items-center gap-2">
                <FoodMarker item={item} />
                <span className="font-semibold text-primary">{item.name}</span>
                {statusBadges(item)}
            </div>
            <span className="text-xs text-tertiary">
                {[item.code && `#${item.code}`, item.categories.map((category) => category.name).join(", "), item.preparationTime !== null && `~${item.preparationTime} min`, item.isRecommended && "featured"]
                    .filter(Boolean)
                    .join(" · ")}
            </span>
        </div>
        <div className="w-36 text-right">
            <DishPrice item={item} align="end" />
        </div>
        <LabeledToggle label="Stock" checked={item.price !== null && item.isAvailable} disabled={item.price === null} onChange={onToggleStock} />
        <LabeledToggle label="Menu" checked={item.isActive} onChange={onToggleVisible} />
        <Button variant="secondary" size="sm" onClick={onEdit}>
            Edit
        </Button>
        <DishMenu item={item} onMenu={onMenu} canMoveUp={canMoveUp} canMoveDown={canMoveDown} />
    </div>
);
