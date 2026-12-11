import { useEffect, useRef, useState } from "react";
import { Alert, Badge, Button, ChipSelect, FileUpload, Icon, OptionCard, Select, SettingRow, TextField, Toggle } from "@morfikos/design-system";
import { RdsModal } from "@/components/rds-modal";
import { ApiError } from "@/lib/api";
import { cx } from "@/utils/cx";
import { type Category, type DishInput, type FoodType, foodTypeOf, generatePhoto, KITCHEN_STATIONS, type KitchenStation, type MenuItem, uploadPhoto, WEEKDAYS, type Weekday } from "./api";
import { StockPhotoDialog } from "./stock-photo-dialog";

/** SAC code for restaurant services; a sensible default for most dishes. */
const DEFAULT_HSN = "996331";
const GST_RATES = ["0", "5", "12", "18", "28"];
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const MAX_PHOTOS = 8;

/** Portion presets from the design, grouped. */
const PORTION_PRESETS: { group: string; presets: string[][] }[] = [
    { group: "Weight-based", presets: [["250 g", "500 g", "1 kg"], ["500 g", "1 kg"], ["100 g", "250 g", "500 g"]] },
    { group: "Piece-based", presets: [["2 pcs", "4 pcs", "6 pcs"], ["4 pcs", "8 pcs"], ["6 pcs", "12 pcs"]] },
    { group: "Standard portions", presets: [["Half", "Full"], ["Quarter", "Half", "Full"], ["Small", "Medium", "Large"], ["Regular", "Large"]] },
];
const QUICK_PORTIONS = ["100 g", "250 g", "500 g", "1 kg", "1 pc", "2 pcs", "4 pcs", "6 pcs", "8 pcs", "12 pcs", "Half", "Full", "Regular", "Large"];

const SECTIONS = [
    { id: "basic", label: "Basic info", icon: "file-text" as const },
    { id: "photos", label: "Photos", icon: "upload-cloud" as const },
    { id: "portions", label: "Portions & add-ons", icon: "layout" as const },
    { id: "channels", label: "Channels & timing", icon: "clock" as const },
    { id: "combo", label: "Combo", icon: "shopping-bag" as const },
];

interface DishDialogProps {
    isOpen: boolean;
    onClose: () => void;
    /** The dish to edit, or null to add a new one. */
    dish: MenuItem | null;
    categories: Category[];
    /** Every dish, for picking combo contents. */
    dishes: MenuItem[];
    /** Category to preselect for a new dish. */
    defaultCategoryId?: string;
    isSubmitting: boolean;
    error: string | null;
    onSave: (dish: DishInput) => void;
    /** Creates a category from the dialog; resolves with its ID. */
    onCreateCategory: (name: string) => Promise<string>;
}

/** The form's fields, as typed. */
interface FormState {
    name: string;
    code: string;
    description: string;
    categoryIds: string[];
    foodType: FoodType;
    price: string;
    comparePrice: string;
    deliveryPrice: string;
    gst: string;
    hsn: string;
    kitchenStation: KitchenStation;
    preparationTime: string;
    imageUrls: string[];
    portions: { name: string; price: string }[];
    addons: { name: string; price: string }[];
    isCombo: boolean;
    comboItemIds: string[];
    isActive: boolean;
    isAvailable: boolean;
    isRecommended: boolean;
    dineIn: boolean;
    parcel: boolean;
    delivery: boolean;
    timingEnabled: boolean;
    days: Weekday[];
    from: string;
    until: string;
}

/**
 * A number for a text field ("" for null).
 *
 * @param value - The number.
 * @returns The text.
 */
const text = (value: number | null | undefined) => (value === null || value === undefined ? "" : String(value));

/**
 * The form's starting values: the dish's, or defaults for a new dish.
 *
 * @param dish - The dish being edited, or null.
 * @param categoryId - Category for a new dish.
 * @returns The form state.
 */
function initialState(dish: MenuItem | null, categoryId: string): FormState {
    const base = dish?.price ?? null;

    return {
        name: dish?.name ?? "",
        code: dish?.code ?? "",
        description: dish?.description ?? "",
        categoryIds: dish ? dish.categories.map((category) => category.id) : categoryId ? [categoryId] : [],
        foodType: dish ? foodTypeOf(dish) : "veg",
        price: text(base),
        comparePrice: text(dish?.comparePrice),
        deliveryPrice: text(dish?.deliveryPrice),
        gst: dish ? String(dish.gst) : "5",
        hsn: dish?.hsn ?? DEFAULT_HSN,
        kitchenStation: dish?.kitchenStation ?? "hot_kitchen",
        preparationTime: text(dish?.preparationTime),
        imageUrls: dish ? (dish.imageUrls.length > 0 ? dish.imageUrls : dish.imageUrl ? [dish.imageUrl] : []) : [],
        // Portions show their final price (dish price + extra).
        portions: dish?.variants.map((variant) => ({ name: variant.name, price: text((base ?? 0) + variant.extraPrice) })) ?? [],
        addons: dish?.addons.map((addon) => ({ name: addon.name, price: text(addon.price) })) ?? [],
        isCombo: dish?.isCombo ?? false,
        comboItemIds: dish?.comboItems.map((entry) => entry.itemId) ?? [],
        isActive: dish?.isActive ?? true,
        isAvailable: dish ? dish.isAvailable || dish.price === null : true,
        isRecommended: dish?.isRecommended ?? false,
        dineIn: dish ? dish.dineInAvailable || dish.price === null : true,
        parcel: dish ? dish.parcelAvailable || dish.price === null : true,
        delivery: dish ? dish.deliveryAvailable || dish.price === null : true,
        timingEnabled: dish?.timingEnabled ?? false,
        days: dish?.availableDays ?? WEEKDAYS.map((day) => day.value),
        from: dish?.availableTimeStart ?? "08:00",
        until: dish?.availableTimeEnd ?? "12:00",
    };
}

/**
 * "08:00" as "8:00 am".
 *
 * @param time - 24-hour time.
 * @returns 12-hour time.
 */
function clock(time: string): string {
    const [hours = 0, minutes = 0] = time.split(":").map(Number);
    return `${((hours + 11) % 12) + 1}:${String(minutes).padStart(2, "0")} ${hours < 12 ? "am" : "pm"}`;
}

/**
 * A price typed by the user, or NaN.
 *
 * @param value - The text.
 * @returns The number.
 */
const amount = (value: string) => (value.trim() === "" ? Number.NaN : Number(value));

/** A card section of the dialog with an icon header. */
const Section = ({ id, icon, title, subtitle, children, action }: { id: string; icon: (typeof SECTIONS)[number]["icon"] | "plus" | "percent"; title: string; subtitle?: string; children: React.ReactNode; action?: React.ReactNode }) => (
    <section id={`dish-${id}`} className="flex scroll-mt-28 flex-col gap-4 rounded-xl border border-secondary p-4 sm:p-5">
        <div className="flex items-start gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-brand-primary text-fg-brand-primary">
                <Icon name={icon} size={20} />
            </span>
            <div className="flex-1">
                <h3 className="text-lg font-semibold text-primary">{title}</h3>
                {subtitle && <p className="text-sm text-tertiary">{subtitle}</p>}
            </div>
            {action}
        </div>
        {children}
    </section>
);

/**
 * Add or edit a dish, as in the Menu Master design: basic info, photos
 * (upload, free stock photos, AI), portions and add-ons, channels and
 * timing, and combo contents.
 */
export const DishDialog = ({ isOpen, onClose, dish, categories, dishes, defaultCategoryId, isSubmitting, error, onSave, onCreateCategory }: DishDialogProps) => {
    const [form, setForm] = useState<FormState>(() => initialState(dish, defaultCategoryId ?? ""));
    const [touched, setTouched] = useState(false);
    const [photoBusy, setPhotoBusy] = useState<"upload" | "ai" | null>(null);
    const [photoError, setPhotoError] = useState<string | null>(null);
    const [stockOpen, setStockOpen] = useState(false);
    const [newCategory, setNewCategory] = useState<string | null>(null);
    const [categoryError, setCategoryError] = useState<string | null>(null);
    const [customPortion, setCustomPortion] = useState({ pick: "", name: "", price: "" });
    const [newAddon, setNewAddon] = useState({ name: "", price: "" });
    const [activeSection, setActiveSection] = useState("basic");
    const scrollRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (isOpen) {
            setForm(initialState(dish, defaultCategoryId ?? categories.find((category) => category.isActive)?.id ?? ""));
            setTouched(false);
            setPhotoError(null);
            setNewCategory(null);
            setCategoryError(null);
            setCustomPortion({ pick: "", name: "", price: "" });
            setNewAddon({ name: "", price: "" });
            setActiveSection("basic");
        }
    }, [isOpen, dish, defaultCategoryId, categories]);

    const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((current) => ({ ...current, [key]: value }));

    // A portion typed in the "Add portion" row but not added yet still counts.
    const pendingName = customPortion.name.trim() || customPortion.pick;
    const pendingPortion =
        pendingName && !form.portions.some((portion) => portion.name.trim().toLowerCase() === pendingName.toLowerCase())
            ? { name: pendingName, price: customPortion.price }
            : null;
    const portions = pendingPortion ? [...form.portions, pendingPortion] : form.portions;
    const portionPrices = portions.map((portion) => amount(portion.price));
    const hasPortions = portions.length > 0;

    // What's wrong with each portion row, shown on the row itself.
    const portionIssues = portions.map((portion, index) => {
        const name = portion.name.trim().toLowerCase();
        if (!name) return { field: "name" as const, message: "Enter a name" };
        if (portions.findIndex((entry) => entry.name.trim().toLowerCase() === name) !== index) return { field: "name" as const, message: "Same name as another portion" };
        if (!Number.isFinite(portionPrices[index]) || portionPrices[index]! < 0) return { field: "price" as const, message: "Enter a price" };
        return null;
    });
    const missingPrices = portions.filter((_, index) => portionIssues[index]?.field === "price").map((portion) => portion.name.trim());
    const portionsError = missingPrices.length ? `Enter a price for ${missingPrices.join(", ")}` : portionIssues.some(Boolean) ? "Each portion needs its own name" : undefined;
    // With portions, the dish price is the lowest portion price.
    const basePrice = hasPortions ? Math.min(...portionPrices.filter((value) => !Number.isNaN(value))) : amount(form.price);

    const errors = {
        name: form.name.trim() ? undefined : "Enter the dish name",
        code: form.code === "" || /^[A-Z0-9-]{1,12}$/.test(form.code) ? undefined : "Up to 12 letters, numbers or dashes",
        categoryIds: form.categoryIds.length > 0 ? undefined : "Pick at least one category",
        price: hasPortions ? undefined : Number.isFinite(basePrice) && basePrice >= 0 ? undefined : "Enter the selling price",
        comparePrice: form.comparePrice === "" || (amount(form.comparePrice) >= (Number.isFinite(basePrice) ? basePrice : 0)) ? undefined : "Must be more than the selling price",
        deliveryPrice: form.deliveryPrice === "" || amount(form.deliveryPrice) >= 0 ? undefined : "Enter a price",
        portions: portionsError,
        addons: form.addons.every((addon) => addon.name.trim() && Number.isFinite(amount(addon.price))) ? undefined : "Each add-on needs a name and a price",
        hsn: /^(\d{4}|\d{6}|\d{8})$/.test(form.hsn.trim()) ? undefined : "4, 6 or 8 digits",
        preparationTime: form.preparationTime === "" || (Number.isInteger(Number(form.preparationTime)) && Number(form.preparationTime) > 0) ? undefined : "Whole minutes",
        channels: form.dineIn || form.parcel || form.delivery ? undefined : "Turn on at least one order type",
        timing: !form.timingEnabled || (form.days.length > 0 && form.from !== form.until) ? undefined : "Pick days and different start and end times",
        combo: !form.isCombo || form.comboItemIds.length >= 2 ? undefined : "Pick at least two dishes for the combo",
    };
    const show = (message: string | undefined) => (touched ? message : undefined);

    // Which section the first error is in, to scroll there on save.
    const errorSection = (): string | null => {
        if (errors.name || errors.code || errors.categoryIds || errors.price || errors.comparePrice || errors.hsn || errors.preparationTime) return "basic";
        if (errors.portions || errors.addons) return "portions";
        if (errors.channels || errors.timing || errors.deliveryPrice) return "channels";
        if (errors.combo) return "combo";
        return null;
    };

    const jump = (id: string) => {
        setActiveSection(id);
        document.getElementById(`dish-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    };

    const addPhotos = (urls: string[]) => setForm((current) => ({ ...current, imageUrls: [...current.imageUrls, ...urls].slice(0, MAX_PHOTOS) }));

    const pickFiles = async (event: React.ChangeEvent<HTMLInputElement>) => {
        const files = [...(event.target.files ?? [])];
        event.target.value = "";
        if (files.length === 0) return;

        const bad = files.find((file) => !["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > MAX_PHOTO_BYTES);
        if (bad) {
            setPhotoError("Use JPG, PNG or WebP photos up to 10 MB");
            return;
        }

        setPhotoBusy("upload");
        setPhotoError(null);
        try {
            addPhotos(await Promise.all(files.slice(0, MAX_PHOTOS - form.imageUrls.length).map(uploadPhoto)));
        } catch (caught) {
            setPhotoError(caught instanceof ApiError ? caught.message : "Couldn't upload the photo. Try again.");
        } finally {
            setPhotoBusy(null);
        }
    };

    const makeAiPhoto = async () => {
        if (!form.name.trim()) {
            setPhotoError("Enter the dish name first");
            return;
        }
        setPhotoBusy("ai");
        setPhotoError(null);
        try {
            addPhotos([await generatePhoto(form.name.trim(), form.description.trim())]);
        } catch (caught) {
            setPhotoError(caught instanceof ApiError ? caught.message : "Couldn't create the photo. Try again.");
        } finally {
            setPhotoBusy(null);
        }
    };

    const addPortions = (names: string[]) =>
        setForm((current) => {
            const existing = new Set(current.portions.map((portion) => portion.name.toLowerCase()));
            const fresh = names.filter((name) => !existing.has(name.toLowerCase())).map((name) => ({ name, price: "" }));
            return { ...current, portions: [...current.portions, ...fresh].slice(0, 20) };
        });

    const saveCategory = async () => {
        const name = (newCategory ?? "").trim();
        if (!name) return;
        setCategoryError(null);
        try {
            const id = await onCreateCategory(name);
            set("categoryIds", [...form.categoryIds, id]);
            setNewCategory(null);
        } catch (caught) {
            setCategoryError(caught instanceof ApiError ? caught.message : "Couldn't add the category");
        }
    };

    const save = () => {
        setTouched(true);
        const section = errorSection();
        if (section) {
            jump(section);
            return;
        }

        const price = hasPortions ? basePrice : amount(form.price);

        onSave({
            name: form.name.trim(),
            code: form.code,
            description: form.description.trim(),
            categoryIds: form.categoryIds,
            foodType: form.foodType,
            gst: Number(form.gst),
            hsn: form.hsn.trim(),
            kitchenStation: form.kitchenStation,
            preparationTime: form.preparationTime === "" ? null : Number(form.preparationTime),
            imageUrls: form.imageUrls,
            variants: portions.map((portion) => ({ name: portion.name.trim(), extraPrice: Math.max(0, amount(portion.price) - price) })),
            addons: form.addons.map((addon) => ({ name: addon.name.trim(), price: amount(addon.price) })),
            isCombo: form.isCombo,
            comboItemIds: form.comboItemIds,
            isActive: form.isActive,
            isRecommended: form.isRecommended,
            timingEnabled: form.timingEnabled,
            availableDays: form.days,
            availableTimeStart: form.from,
            availableTimeEnd: form.until,
            price,
            comparePrice: form.comparePrice === "" ? null : amount(form.comparePrice),
            deliveryPrice: form.delivery && form.deliveryPrice !== "" ? amount(form.deliveryPrice) : null,
            isAvailable: form.isAvailable,
            dineInAvailable: form.dineIn,
            parcelAvailable: form.parcel,
            deliveryAvailable: form.delivery,
        });
    };

    const comboChoices = dishes.filter((entry) => !entry.isCombo && entry.id !== dish?.id);
    const scheduleSummary = form.timingEnabled
        ? `${form.days.length === 7 ? "Every day" : WEEKDAYS.filter((day) => form.days.includes(day.value)).map((day) => day.label).join(", ")} · ${clock(form.from)} – ${clock(form.until)}`
        : "Available all open hours, every day";

    return (
        <>
            <RdsModal
                isOpen={isOpen && !stockOpen}
                onClose={onClose}
                title={dish ? "Edit dish" : "Add dish"}
                subtitle={dish ? `${dish.name} · changes show on POS, QR menu and delivery apps` : "Shows on the POS, QR menu and delivery apps"}
                icon="edit"
                className="w-full max-w-[760px] [&_.rds-dialog]:max-w-none!"
                footer={[
                    <Button key="cancel" variant="secondary" onClick={onClose}>
                        Cancel
                    </Button>,
                    <Button key="save" loading={isSubmitting} disabled={isSubmitting || photoBusy !== null} onClick={save}>
                        {dish ? "Save changes" : "Add dish"}
                    </Button>,
                ]}
            >
                <div ref={scrollRef} className="flex flex-col gap-5">
                    {/* Section tabs jump to each part of the form. */}
                    <nav aria-label="Dish sections" className="sticky -top-1 z-10 -mx-1 flex flex-wrap gap-1 rounded-xl bg-secondary p-1.5">
                        {SECTIONS.map((section) => (
                            <button
                                key={section.id}
                                type="button"
                                onClick={() => jump(section.id)}
                                className={cx(
                                    "inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition duration-100 ease-linear",
                                    activeSection === section.id ? "bg-primary text-primary shadow-xs" : "text-tertiary hover:text-secondary",
                                )}
                            >
                                <Icon name={section.icon} size={16} />
                                {section.label}
                                {section.id === "photos" && <span className="text-xs text-tertiary">{form.imageUrls.length}</span>}
                            </button>
                        ))}
                    </nav>

                    {/* Basic info */}
                    <Section id="basic" icon="file-text" title="Basic information" subtitle="Where this dish appears on the menu">
                        <TextField
                            label="Sr. No. / Code"
                            hint="Optional dish number or short code"
                            placeholder="e.g. 12 or C01"
                            value={form.code}
                            error={show(errors.code)}
                            onChange={(event) => set("code", event.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 12))}
                        />
                        <TextField label="Dish name" required placeholder="e.g. Hot chocolate" value={form.name} error={show(errors.name)} onChange={(event) => set("name", event.target.value)} />
                        <div className="grid gap-4 sm:grid-cols-2">
                            <TextField
                                label="Selling price"
                                required={!hasPortions}
                                prefix="₹"
                                inputMode="decimal"
                                placeholder="300"
                                disabled={hasPortions}
                                help={hasPortions ? "Set by the lowest portion price" : undefined}
                                value={hasPortions ? (Number.isFinite(basePrice) ? String(basePrice) : "") : form.price}
                                error={show(errors.price)}
                                onChange={(event) => set("price", event.target.value.replace(/[^\d.]/g, ""))}
                            />
                            <TextField
                                label="Compare-at price (optional)"
                                prefix="₹"
                                inputMode="decimal"
                                placeholder="e.g. 349"
                                help="Shown crossed out next to the price"
                                value={form.comparePrice}
                                error={show(errors.comparePrice)}
                                onChange={(event) => set("comparePrice", event.target.value.replace(/[^\d.]/g, ""))}
                            />
                        </div>

                        <div className="flex flex-col gap-2">
                            <div className="flex items-center justify-between gap-3">
                                <span className="text-sm font-medium text-secondary">
                                    Categories <span className="text-error-primary">*</span> <span className="font-normal text-tertiary">Pick one or more</span>
                                </span>
                                <Button size="sm" variant="ghost" icon="plus" onClick={() => setNewCategory(newCategory === null ? "" : null)}>
                                    Add new category
                                </Button>
                            </div>
                            {newCategory !== null && (
                                <div className="flex items-start gap-2">
                                    <div className="flex-1">
                                        <TextField aria-label="New category" placeholder="e.g. Breakfast" value={newCategory} error={categoryError ?? undefined} onChange={(event) => setNewCategory(event.target.value)} />
                                    </div>
                                    <Button variant="secondary" icon="plus" disabled={!newCategory.trim()} onClick={() => void saveCategory()}>
                                        Add
                                    </Button>
                                </div>
                            )}
                            <ChipSelect
                                multiple
                                size="sm"
                                items={categories.map((category) => ({ value: category.id, label: category.isActive ? category.name : `${category.name} (hidden)` }))}
                                value={form.categoryIds}
                                onChange={(value: string[]) => set("categoryIds", value)}
                            />
                            {show(errors.categoryIds) && <p className="text-sm text-error-primary">{errors.categoryIds}</p>}
                        </div>

                        <TextField label="Description" multiline placeholder="e.g. Belgian dark chocolate melted into steamed milk, topped with whipped cream" help="Ingredients and how it's made" value={form.description} onChange={(event) => set("description", event.target.value)} />

                        <div className="flex flex-col gap-2">
                            <span className="text-sm font-medium text-secondary">Food type</span>
                            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                                <OptionCard label="Veg" dot="success" align="center" selected={form.foodType === "veg"} onSelect={() => set("foodType", "veg")} />
                                <OptionCard label="Non-veg" dot="danger" align="center" selected={form.foodType === "non-veg"} onSelect={() => set("foodType", "non-veg")} />
                                <OptionCard label="Egg" dot="warning" align="center" selected={form.foodType === "egg"} onSelect={() => set("foodType", "egg")} />
                                <OptionCard label="Jain" description="No onion or garlic" dot="success" align="center" selected={form.foodType === "jain"} onSelect={() => set("foodType", "jain")} />
                            </div>
                        </div>

                        <div className="grid gap-4 border-t border-secondary pt-4 sm:grid-cols-2">
                            <Select label="GST" options={GST_RATES.map((rate) => ({ value: rate, label: `${rate}%` }))} value={form.gst} onChange={(value) => set("gst", value)} />
                            <TextField label="HSN / SAC code" required inputMode="numeric" help="Restaurant service code: 996331" value={form.hsn} error={show(errors.hsn)} onChange={(event) => set("hsn", event.target.value.replace(/\D/g, ""))} />
                            <Select label="Kitchen station" options={KITCHEN_STATIONS} value={form.kitchenStation} onChange={(value) => set("kitchenStation", value as KitchenStation)} />
                            <TextField label="Prep time" suffix="min" inputMode="numeric" placeholder="e.g. 15" value={form.preparationTime} error={show(errors.preparationTime)} onChange={(event) => set("preparationTime", event.target.value.replace(/\D/g, ""))} />
                        </div>
                    </Section>

                    {/* Photos */}
                    <Section id="photos" icon="upload-cloud" title="Product photos" subtitle="First image is the primary preview">
                        {form.imageUrls.length > 0 && (
                            <ul className="grid grid-cols-3 gap-3 sm:grid-cols-4">
                                {form.imageUrls.map((url, index) => (
                                    <li key={url} className="group relative aspect-square overflow-hidden rounded-lg border border-secondary bg-secondary">
                                        <img src={url} alt={`Photo ${index + 1}`} className="size-full object-cover" />
                                        {index === 0 && (
                                            <span className="absolute top-2 left-2">
                                                <Badge tone="primary" variant="solid" size="sm">
                                                    Primary
                                                </Badge>
                                            </span>
                                        )}
                                        <div className="absolute inset-x-2 bottom-2 flex justify-end gap-1">
                                            {index > 0 && (
                                                <Button
                                                    size="sm"
                                                    variant="secondary"
                                                    onClick={() => set("imageUrls", [url, ...form.imageUrls.filter((entry) => entry !== url)])}
                                                >
                                                    Make primary
                                                </Button>
                                            )}
                                            <Button size="sm" variant="secondary" icon="trash" label="Remove photo" onClick={() => set("imageUrls", form.imageUrls.filter((entry) => entry !== url))} />
                                        </div>
                                    </li>
                                ))}
                            </ul>
                        )}
                        <div className="grid gap-3 sm:grid-cols-3">
                            <FileUpload
                                title={photoBusy === "upload" ? "Uploading…" : "Upload from device"}
                                hint="JPEG, PNG or WebP · up to 10 MB"
                                accept="image/jpeg,image/png,image/webp"
                                onChange={(event) => void pickFiles(event)}
                            />
                            <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-primary p-4 text-center">
                                <span className="text-sm font-semibold text-brand-secondary">Search free stock photos</span>
                                <span className="text-xs text-tertiary">HD food photos, free to use</span>
                                <Button size="sm" variant="secondary" icon="search" disabled={form.imageUrls.length >= MAX_PHOTOS} onClick={() => setStockOpen(true)}>
                                    Browse stock photos
                                </Button>
                            </div>
                            <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-brand bg-brand-primary p-4 text-center">
                                <span className="text-sm font-semibold text-brand-secondary">Create with AI</span>
                                <span className="text-xs text-tertiary">From the dish name and description</span>
                                <Button size="sm" icon="edit" loading={photoBusy === "ai"} disabled={photoBusy !== null || form.imageUrls.length >= MAX_PHOTOS} onClick={() => void makeAiPhoto()}>
                                    Generate photo
                                </Button>
                            </div>
                        </div>
                        {photoBusy === "ai" && <p className="text-sm text-tertiary">Creating the photo. This can take up to a minute…</p>}
                        {photoError && <p className="text-sm text-error-primary">{photoError}</p>}
                    </Section>

                    {/* Portions */}
                    <Section id="portions" icon="layout" title="Portion sizes & variants" subtitle="Weight, pieces, half/full or custom sizes, each with its own price">
                        <div className="flex flex-col gap-4 rounded-xl bg-secondary p-4">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <span className="text-xs font-semibold tracking-wider text-brand-secondary uppercase">Quick presets</span>
                                <div className="w-56">
                                    <Select
                                        placeholder="Choose a preset"
                                        options={PORTION_PRESETS.flatMap((group) => group.presets.map((preset) => ({ value: preset.join("|"), label: preset.join(" / ") })))}
                                        value=""
                                        onChange={(value) => addPortions(value.split("|"))}
                                    />
                                </div>
                            </div>
                            {PORTION_PRESETS.map((group) => (
                                <div key={group.group} className="flex flex-col gap-2">
                                    <span className="text-sm text-tertiary">{group.group}</span>
                                    <div className="flex flex-wrap gap-2">
                                        {group.presets.map((preset) => (
                                            <Button key={preset.join("|")} size="sm" variant="secondary" onClick={() => addPortions(preset)}>
                                                {preset.join(" / ").replace(/ g/g, "g")}
                                            </Button>
                                        ))}
                                    </div>
                                </div>
                            ))}
                        </div>

                        <div className="flex flex-col gap-2">
                            <span className="text-sm text-tertiary">Quick insert one portion</span>
                            <div className="flex flex-wrap gap-2">
                                {QUICK_PORTIONS.map((name) => (
                                    <Button key={name} size="sm" variant="ghost" onClick={() => addPortions([name])}>
                                        {name}
                                    </Button>
                                ))}
                            </div>
                        </div>

                        {form.portions.length > 0 && (
                            <ul className="flex flex-col divide-y divide-secondary rounded-xl border border-secondary">
                                {form.portions.map((portion, index) => (
                                    <li key={index} className="flex items-start gap-3 p-3">
                                        <div className="flex-1">
                                            <TextField
                                                aria-label="Portion name"
                                                value={portion.name}
                                                error={portionIssues[index]?.field === "name" ? show(portionIssues[index]?.message) : undefined}
                                                onChange={(event) => set("portions", form.portions.map((entry, at) => (at === index ? { ...entry, name: event.target.value.slice(0, 50) } : entry)))}
                                            />
                                        </div>
                                        <div className="w-36">
                                            <TextField
                                                aria-label={`${portion.name} price`}
                                                prefix="₹"
                                                inputMode="decimal"
                                                placeholder="Price"
                                                value={portion.price}
                                                error={portionIssues[index]?.field === "price" ? show(portionIssues[index]?.message) : undefined}
                                                onChange={(event) => set("portions", form.portions.map((entry, at) => (at === index ? { ...entry, price: event.target.value.replace(/[^\d.]/g, "") } : entry)))}
                                            />
                                        </div>
                                        <Button variant="ghost" icon="trash" label={`Remove ${portion.name}`} onClick={() => set("portions", form.portions.filter((_, at) => at !== index))} />
                                    </li>
                                ))}
                            </ul>
                        )}

                        <div className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_8rem_auto]">
                            <Select label="Portion" placeholder="Pick one" options={QUICK_PORTIONS} value={customPortion.pick} onChange={(value) => setCustomPortion({ ...customPortion, pick: value, name: "" })} />
                            <TextField label="Or custom name" placeholder="e.g. Family pack" value={customPortion.name} onChange={(event) => setCustomPortion({ ...customPortion, name: event.target.value, pick: "" })} />
                            <TextField label="Final price" prefix="₹" inputMode="decimal" value={customPortion.price} onChange={(event) => setCustomPortion({ ...customPortion, price: event.target.value.replace(/[^\d.]/g, "") })} />
                            <Button
                                variant="secondary"
                                icon="plus"
                                disabled={!(customPortion.name.trim() || customPortion.pick)}
                                onClick={() => {
                                    const name = customPortion.name.trim() || customPortion.pick;
                                    setForm((current) =>
                                        current.portions.some((portion) => portion.name.toLowerCase() === name.toLowerCase())
                                            ? current
                                            : { ...current, portions: [...current.portions, { name, price: customPortion.price }] },
                                    );
                                    setCustomPortion({ pick: "", name: "", price: "" });
                                }}
                            >
                                Add portion
                            </Button>
                        </div>
                        {show(errors.portions) && <p className="text-sm text-error-primary">{errors.portions}</p>}
                    </Section>

                    <Section id="addons" icon="plus" title="Product add-ons" subtitle="Extra toppings or sides guests can add">
                        {form.addons.length > 0 && (
                            <ul className="flex flex-col divide-y divide-secondary rounded-xl border border-secondary">
                                {form.addons.map((addon, index) => (
                                    <li key={index} className="flex items-start gap-3 p-3">
                                        <div className="flex-1">
                                            <TextField aria-label="Add-on name" value={addon.name} onChange={(event) => set("addons", form.addons.map((entry, at) => (at === index ? { ...entry, name: event.target.value.slice(0, 100) } : entry)))} />
                                        </div>
                                        <div className="w-36">
                                            <TextField aria-label={`${addon.name} price`} prefix="₹" inputMode="decimal" value={addon.price} onChange={(event) => set("addons", form.addons.map((entry, at) => (at === index ? { ...entry, price: event.target.value.replace(/[^\d.]/g, "") } : entry)))} />
                                        </div>
                                        <Button variant="ghost" icon="trash" label={`Remove ${addon.name}`} onClick={() => set("addons", form.addons.filter((_, at) => at !== index))} />
                                    </li>
                                ))}
                            </ul>
                        )}
                        <div className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_8rem_auto]">
                            <TextField label="Add-on" placeholder="e.g. Extra cheese" value={newAddon.name} onChange={(event) => setNewAddon({ ...newAddon, name: event.target.value })} />
                            <TextField label="Price" prefix="₹" inputMode="decimal" value={newAddon.price} onChange={(event) => setNewAddon({ ...newAddon, price: event.target.value.replace(/[^\d.]/g, "") })} />
                            <Button
                                variant="secondary"
                                icon="plus"
                                disabled={!newAddon.name.trim() || newAddon.price === ""}
                                onClick={() => {
                                    set("addons", [...form.addons, { name: newAddon.name.trim(), price: newAddon.price }].slice(0, 50));
                                    setNewAddon({ name: "", price: "" });
                                }}
                            >
                                Add add-on
                            </Button>
                        </div>
                        {show(errors.addons) && <p className="text-sm text-error-primary">{errors.addons}</p>}
                    </Section>

                    {/* Combo */}
                    <Section id="combo" icon="shopping-bag" title="Combo / meal deal" subtitle="Bundle other dishes · guests see what's inside">
                        <SettingRow
                            title="This is a combo or meal deal"
                            description={form.isCombo ? "Guests see the dishes inside" : "A single dish"}
                            checked={form.isCombo}
                            onChange={(value) => set("isCombo", value)}
                        />
                        {form.isCombo && (
                            <div className="flex flex-col gap-2">
                                <span className="text-sm font-medium text-secondary">Includes</span>
                                {comboChoices.length === 0 ? (
                                    <p className="text-sm text-tertiary">Add some dishes first, then bundle them here.</p>
                                ) : (
                                    <ChipSelect multiple size="sm" items={comboChoices.map((entry) => ({ value: entry.id, label: entry.name }))} value={form.comboItemIds} onChange={(value: string[]) => set("comboItemIds", value)} />
                                )}
                                <p className={cx("text-sm", show(errors.combo) ? "text-error-primary" : "text-tertiary")}>{show(errors.combo) ?? "Pick the dishes in this combo"}</p>
                            </div>
                        )}
                    </Section>

                    {/* Channels & timing */}
                    <div id="dish-channels" className="flex scroll-mt-28 flex-col gap-3">
                        <div className="flex flex-col divide-y divide-secondary rounded-xl border border-secondary">
                            <SettingRow title="Visible" description="Shown on the QR menu and POS" dot="success" checked={form.isActive} onChange={(value) => set("isActive", value)} />
                            <SettingRow title="In stock" description="Available to order" dot="success" checked={form.isAvailable} onChange={(value) => set("isAvailable", value)} />
                            <SettingRow title="Featured" description="Chef recommendation" dot="ink" checked={form.isRecommended} onChange={(value) => set("isRecommended", value)} />
                        </div>

                        <span className="mt-2 text-md font-semibold text-primary">Order type availability</span>
                        <div className="grid gap-3 sm:grid-cols-3">
                            {[
                                { key: "dineIn" as const, title: "Dine-in (QR)", description: "Shown on the table QR menu" },
                                { key: "parcel" as const, title: "Parcel", description: "Counter pickup" },
                                { key: "delivery" as const, title: "Delivery", description: "Swiggy, Zomato & own site" },
                            ].map((channel) => (
                                <div key={channel.key} className="flex items-center justify-between gap-3 rounded-xl border border-secondary p-4">
                                    <div>
                                        <p className="font-semibold text-primary">{channel.title}</p>
                                        <p className="text-xs text-tertiary">{channel.description}</p>
                                    </div>
                                    <Toggle label={channel.title} checked={form[channel.key]} onChange={(value) => set(channel.key, value)} />
                                </div>
                            ))}
                        </div>
                        {show(errors.channels) && <p className="text-sm text-error-primary">{errors.channels}</p>}
                        {form.delivery && (
                            <div className="sm:w-72">
                                <TextField
                                    label="Delivery app price (optional)"
                                    prefix="₹"
                                    inputMode="decimal"
                                    placeholder={Number.isFinite(basePrice) ? String(basePrice) : "Same as menu"}
                                    help="When Swiggy or Zomato price differs"
                                    value={form.deliveryPrice}
                                    error={show(errors.deliveryPrice)}
                                    onChange={(event) => set("deliveryPrice", event.target.value.replace(/[^\d.]/g, ""))}
                                />
                            </div>
                        )}

                        <Section id="timing" icon="clock" title="Availability schedule" subtitle="Control when this dish can be ordered">
                            <SettingRow title="Restrict ordering hours & days" description={scheduleSummary} checked={form.timingEnabled} onChange={(value) => set("timingEnabled", value)} />
                            {form.timingEnabled && (
                                <div className="flex flex-col gap-4">
                                    <ChipSelect label="Days" multiple size="sm" items={WEEKDAYS} value={form.days} onChange={(value: Weekday[]) => set("days", value)} />
                                    <div className="grid gap-4 sm:grid-cols-2">
                                        <TextField label="From" type="time" value={form.from} onChange={(event) => set("from", event.target.value)} />
                                        <TextField label="Until" type="time" value={form.until} onChange={(event) => set("until", event.target.value)} />
                                    </div>
                                    {show(errors.timing) && <p className="text-sm text-error-primary">{errors.timing}</p>}
                                </div>
                            )}
                        </Section>
                    </div>

                    {error && (
                        <Alert tone="danger" title="Not saved">
                            {error}
                        </Alert>
                    )}
                </div>
            </RdsModal>

            <StockPhotoDialog isOpen={stockOpen} onClose={() => setStockOpen(false)} initialQuery={form.name} onPicked={(url) => addPhotos([url])} />
        </>
    );
};
