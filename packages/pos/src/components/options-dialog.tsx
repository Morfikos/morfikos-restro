import { useEffect, useState } from "react";
import { Button, OptionCard, QuantityStepper } from "@morfikos/design-system";
import { rupees, toPaise } from "../pricing";
import type { CartLine, MenuItem } from "../types";
import { PosModal } from "./modal";

interface OptionsDialogProps {
    item: MenuItem | null;
    /** For channel availability of variants. */
    isParcel: boolean;
    onClose: () => void;
    onAdd: (line: Omit<CartLine, "key" | "note">) => void;
}

/**
 * Pick a dish's size (variant) and add-ons before adding it to the bill.
 */
export const OptionsDialog = ({ item, isParcel, onClose, onAdd }: OptionsDialogProps) => {
    const [variantId, setVariantId] = useState<string | undefined>();
    const [addonIds, setAddonIds] = useState<string[]>([]);
    const [quantity, setQuantity] = useState(1);

    const variants = (item?.variants ?? []).filter((variant) => (isParcel ? variant.parcelAvailable : variant.dineInAvailable));

    useEffect(() => {
        if (item) {
            setVariantId(variants[0]?.id);
            setAddonIds([]);
            setQuantity(1);
        }
        // Resets only when a new dish opens.
    }, [item]);

    if (!item) return <PosModal isOpen={false} onClose={onClose} />;

    const variant = variants.find((entry) => entry.id === variantId);
    const addons = item.addons.filter((addon) => addonIds.includes(addon.id));
    const unitPrice = (item.price ?? 0) + (variant?.extraPrice ?? 0) + addons.reduce((sum, addon) => sum + addon.price, 0);

    const add = () => {
        onAdd({
            menuItemId: item.id,
            variantId: variant?.id,
            addonIds,
            name: item.name,
            detail: [variant?.name, ...addons.map((addon) => addon.name)].filter(Boolean).join(", ") || undefined,
            isVeg: item.isVeg,
            unitPrice,
            gstRate: item.gst,
            quantity,
        });
        onClose();
    };

    return (
        <PosModal
            isOpen
            onClose={onClose}
            title={item.name}
            subtitle="Choose the options, then add it to the bill."
            icon="plus"
            size="sm"
            footer={[
                <Button key="cancel" variant="secondary" onClick={onClose}>
                    Cancel
                </Button>,
                <Button key="add" icon="plus" onClick={add}>
                    {`Add · ${rupees(toPaise(unitPrice * quantity))}`}
                </Button>,
            ]}
        >
            <div className="flex flex-col gap-6">
                {variants.length > 0 && (
                    <div className="flex flex-col gap-2">
                        <span className="text-sm font-medium text-secondary">Size</span>
                        {variants.map((entry) => (
                            <OptionCard
                                key={entry.id}
                                label={entry.name}
                                price={entry.extraPrice > 0 ? `+ ${rupees(toPaise(entry.extraPrice))}` : "No extra"}
                                selected={entry.id === variantId}
                                onSelect={() => setVariantId(entry.id)}
                            />
                        ))}
                    </div>
                )}
                {item.addons.length > 0 && (
                    <div className="flex flex-col gap-2">
                        <span className="text-sm font-medium text-secondary">Add-ons</span>
                        {item.addons.map((addon) => (
                            <OptionCard
                                key={addon.id}
                                label={addon.name}
                                price={`+ ${rupees(toPaise(addon.price))}`}
                                multiple
                                selected={addonIds.includes(addon.id)}
                                onSelect={() => setAddonIds((ids) => (ids.includes(addon.id) ? ids.filter((id) => id !== addon.id) : [...ids, addon.id]))}
                            />
                        ))}
                    </div>
                )}
                <div className="flex items-center justify-between">
                    <span className="text-sm font-medium text-secondary">Quantity</span>
                    <QuantityStepper value={quantity} min={1} onChange={setQuantity} size="md" />
                </div>
            </div>
        </PosModal>
    );
};
