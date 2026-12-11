import { useEffect, useMemo, useState } from "react";
import { Alert, Button, ChipSelect, FileUpload, Select, SettingRow, TextField } from "@morfikos/design-system";
import { RdsModal } from "@/components/rds-modal";
import { type Category, type DishInput, KITCHEN_STATIONS, type KitchenStation, type MenuItem } from "./api";

/** SAC code for restaurant services; a sensible default for most dishes. */
const DEFAULT_HSN = "996331";
const GST_RATES = ["0", "5", "12", "18", "28"];
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

interface DishDialogProps {
    isOpen: boolean;
    onClose: () => void;
    /** The dish to edit, or null to add a new one. */
    dish: MenuItem | null;
    categories: Category[];
    /** Category to preselect for a new dish. */
    defaultCategoryId?: string;
    isSubmitting: boolean;
    error: string | null;
    onSave: (input: { dish: DishInput; photo: File | null; removePhoto: boolean }) => void;
}

/** The form's fields, as typed. */
interface FormState {
    name: string;
    code: string;
    description: string;
    categoryId: string;
    veg: "veg" | "non-veg";
    price: string;
    gst: string;
    hsn: string;
    kitchenStation: KitchenStation;
    preparationTime: string;
    channels: string[];
    isAvailable: boolean;
    isActive: boolean;
}

/**
 * The form's starting values: the dish's, or defaults for a new dish.
 *
 * @param dish - The dish being edited, or null.
 * @param categoryId - Category for a new dish.
 * @returns The form values.
 */
function initialState(dish: MenuItem | null, categoryId: string): FormState {
    return {
        name: dish?.name ?? "",
        code: dish?.code ?? "",
        description: dish?.description ?? "",
        categoryId: dish?.category.id ?? categoryId,
        veg: dish && !dish.isVeg ? "non-veg" : "veg",
        price: dish?.price != null ? String(dish.price) : "",
        gst: String(dish?.gst ?? 5),
        hsn: dish?.hsn ?? DEFAULT_HSN,
        kitchenStation: dish?.kitchenStation ?? "hot_kitchen",
        preparationTime: dish?.preparationTime != null ? String(dish.preparationTime) : "",
        channels: dish
            ? [dish.dineInAvailable && "dine_in", dish.parcelAvailable && "parcel", dish.deliveryAvailable && "delivery"].filter((value): value is string => Boolean(value))
            : ["dine_in", "parcel", "delivery"],
        isAvailable: dish ? dish.isAvailable || dish.price === null : true,
        isActive: dish?.isActive ?? true,
    };
}

/**
 * Add or edit a dish: photo, name, category, veg mark, price at this
 * branch, GST/HSN, kitchen station, prep time, channels, stock and visibility.
 */
export const DishDialog = ({ isOpen, onClose, dish, categories, defaultCategoryId, isSubmitting, error, onSave }: DishDialogProps) => {
    const [form, setForm] = useState<FormState>(() => initialState(dish, defaultCategoryId ?? ""));
    const [photo, setPhoto] = useState<File | null>(null);
    const [removePhoto, setRemovePhoto] = useState(false);
    const [photoError, setPhotoError] = useState<string | null>(null);
    const [touched, setTouched] = useState(false);

    useEffect(() => {
        if (isOpen) {
            setForm(initialState(dish, defaultCategoryId ?? categories.find((category) => category.isActive)?.id ?? categories[0]?.id ?? ""));
            setPhoto(null);
            setRemovePhoto(false);
            setPhotoError(null);
            setTouched(false);
        }
    }, [isOpen, dish, defaultCategoryId, categories]);

    // Preview of a newly picked photo (revoked when it changes).
    const photoPreview = useMemo(() => (photo ? URL.createObjectURL(photo) : null), [photo]);
    useEffect(() => () => (photoPreview ? URL.revokeObjectURL(photoPreview) : undefined), [photoPreview]);

    const shownPhoto = photoPreview ?? (removePhoto ? null : dish?.imageUrl ?? null);
    const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((current) => ({ ...current, [key]: value }));

    const errors = {
        name: form.name.trim() ? undefined : "Enter the dish name",
        code: form.code === "" || /^[A-Z0-9-]{1,12}$/.test(form.code) ? undefined : "Up to 12 letters, numbers or dashes",
        categoryId: form.categoryId ? undefined : "Pick a category",
        price: Number(form.price) > 0 || form.price === "0" ? undefined : "Enter the price",
        hsn: /^(\d{4}|\d{6}|\d{8})$/.test(form.hsn.trim()) ? undefined : "4, 6 or 8 digits",
        preparationTime: form.preparationTime === "" || (Number.isInteger(Number(form.preparationTime)) && Number(form.preparationTime) > 0) ? undefined : "Whole minutes",
        channels: form.channels.length > 0 ? undefined : "Pick at least one",
    };
    const hasErrors = Object.values(errors).some(Boolean);

    const pickPhoto = (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file) return;

        if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
            setPhotoError("Use a JPG, PNG or WebP photo");
        } else if (file.size > MAX_PHOTO_BYTES) {
            setPhotoError("The photo must be 10 MB or smaller");
        } else {
            setPhotoError(null);
            setPhoto(file);
            setRemovePhoto(false);
        }
    };

    const save = () => {
        setTouched(true);
        if (hasErrors) return;

        onSave({
            dish: {
                name: form.name.trim(),
                code: form.code,
                description: form.description.trim(),
                categoryId: form.categoryId,
                isVeg: form.veg === "veg",
                gst: Number(form.gst),
                hsn: form.hsn.trim(),
                kitchenStation: form.kitchenStation,
                preparationTime: form.preparationTime === "" ? null : Number(form.preparationTime),
                isActive: form.isActive,
                price: Number(form.price),
                isAvailable: form.isAvailable,
                dineInAvailable: form.channels.includes("dine_in"),
                parcelAvailable: form.channels.includes("parcel"),
                deliveryAvailable: form.channels.includes("delivery"),
            },
            photo,
            removePhoto: removePhoto && !photo,
        });
    };

    const show = (message: string | undefined) => (touched ? message : undefined);

    return (
        <RdsModal
            isOpen={isOpen}
            onClose={onClose}
            title={dish ? "Edit dish" : "Add dish"}
            subtitle={dish ? dish.name : "It appears in POS and the QR menu once saved."}
            icon={dish ? "edit" : "plus"}
            footer={[
                <Button key="cancel" variant="secondary" onClick={onClose}>
                    Cancel
                </Button>,
                <Button key="save" icon="check" loading={isSubmitting} disabled={isSubmitting} onClick={save}>
                    {dish ? "Save changes" : "Add dish"}
                </Button>,
            ]}
        >
            <div className="flex flex-col gap-6">
                {/* Photo */}
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
                    <div className="flex aspect-[4/3] w-full shrink-0 items-center justify-center overflow-hidden rounded-xl border border-secondary bg-tertiary sm:w-48">
                        {shownPhoto ? (
                            <img src={shownPhoto} alt="" className="size-full object-cover" />
                        ) : (
                            <span className="px-4 text-center text-xs text-tertiary">No photo yet</span>
                        )}
                    </div>
                    <div className="flex min-w-0 flex-1 flex-col gap-2">
                        <FileUpload
                            title={shownPhoto ? "Replace photo" : "Upload a photo"}
                            hint="JPG, PNG or WebP, up to 10 MB. Landscape works best."
                            error={photoError ?? undefined}
                            accept="image/jpeg,image/png,image/webp"
                            onChange={pickPhoto}
                        />
                        {shownPhoto && (
                            <Button
                                variant="ghost"
                                size="sm"
                                icon="trash"
                                onClick={() => {
                                    setPhoto(null);
                                    setRemovePhoto(true);
                                }}
                            >
                                Remove photo
                            </Button>
                        )}
                    </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_10rem]">
                    <TextField label="Dish name" required value={form.name} error={show(errors.name)} onChange={(event) => set("name", event.target.value)} placeholder="e.g. Paneer tikka" />
                    <TextField
                        label="Code"
                        hint="For POS search"
                        placeholder="e.g. PT1"
                        value={form.code}
                        error={show(errors.code)}
                        onChange={(event) => set("code", event.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 12))}
                    />
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                    <Select
                        label="Category"
                        placeholder={categories.length ? "Pick a category" : "Add a category first"}
                        options={categories.map((category) => ({ value: category.id, label: category.isActive ? category.name : `${category.name} (hidden)` }))}
                        value={form.categoryId}
                        onChange={(value) => set("categoryId", value)}
                        disabled={categories.length === 0}
                    />
                    <TextField label="Price" required prefix="₹" inputMode="decimal" value={form.price} error={show(errors.price)} onChange={(event) => set("price", event.target.value.replace(/[^\d.]/g, ""))} placeholder="0" />
                </div>
                {show(errors.categoryId) && <p className="-mt-4 text-sm text-error-primary">{errors.categoryId}</p>}

                <ChipSelect
                    label="Type"
                    items={[
                        { value: "veg", label: "Veg" },
                        { value: "non-veg", label: "Non-veg" },
                    ]}
                    value={form.veg}
                    onChange={(value: "veg" | "non-veg") => set("veg", value)}
                />

                <TextField label="Description" multiline placeholder="Optional. Shown to guests on the QR menu." value={form.description} onChange={(event) => set("description", event.target.value)} />

                <div className="grid gap-4 sm:grid-cols-2">
                    <Select label="Kitchen station" options={KITCHEN_STATIONS} value={form.kitchenStation} onChange={(value) => set("kitchenStation", value as KitchenStation)} />
                    <TextField label="Prep time" suffix="min" inputMode="numeric" placeholder="e.g. 15" value={form.preparationTime} error={show(errors.preparationTime)} onChange={(event) => set("preparationTime", event.target.value.replace(/\D/g, ""))} />
                    <Select label="GST" options={GST_RATES.map((rate) => ({ value: rate, label: `${rate}%` }))} value={form.gst} onChange={(value) => set("gst", value)} />
                    <TextField label="HSN / SAC code" required inputMode="numeric" help="Restaurant service code: 996331" value={form.hsn} error={show(errors.hsn)} onChange={(event) => set("hsn", event.target.value.replace(/\D/g, ""))} />
                </div>

                <div className="flex flex-col gap-2">
                    <ChipSelect
                        label="Sold for"
                        multiple
                        size="sm"
                        items={[
                            { value: "dine_in", label: "Dine-in" },
                            { value: "parcel", label: "Takeaway" },
                            { value: "delivery", label: "Delivery" },
                        ]}
                        value={form.channels}
                        onChange={(value: string[]) => set("channels", value)}
                    />
                    {show(errors.channels) && <p className="text-sm text-error-primary">{errors.channels}</p>}
                </div>

                <div className="flex flex-col divide-y divide-secondary rounded-xl border border-secondary">
                    <SettingRow title="In stock" description="Turn off when the kitchen runs out. It shows as sold out in POS." checked={form.isAvailable} onChange={(value) => set("isAvailable", value)} />
                    <SettingRow title="Visible on the menu" description="Hidden dishes don't appear in POS or the QR menu." checked={form.isActive} onChange={(value) => set("isActive", value)} />
                </div>

                {error && (
                    <Alert tone="danger" title="Not saved">
                        {error}
                    </Alert>
                )}
            </div>
        </RdsModal>
    );
};
