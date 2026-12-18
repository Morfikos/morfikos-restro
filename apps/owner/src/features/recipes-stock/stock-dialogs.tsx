import { useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, ChipSelect, EmptyState, FileUpload, ProgressBar, Select, TextField } from "@morfikos/design-system";
import { RdsModal } from "@/components/rds-modal";
import {
    type Ingredient,
    type StockBoard,
    SHELF_LIFE,
    STORAGE_LABEL,
    WASTE_LABEL,
    WASTE_REASONS,
    apiUnit,
    downloadFile,
    errorMessage,
    marginTone,
    money,
    round3,
    suggest,
    useMovements,
    useStockActions,
} from "./api";

const W480 = "w-full max-w-[480px] [&_.rds-dialog]:max-w-none!";
const W520 = "w-full max-w-[520px] [&_.rds-dialog]:max-w-none!";
const W720 = "w-full max-w-[720px] [&_.rds-dialog]:max-w-none!";
const W760 = "w-full max-w-[760px] [&_.rds-dialog]:max-w-none!";

const IN_HOUSE = "in-house";
const toNumber = (value: string) => {
    const parsed = parseFloat(value.replace(/,/g, ""));
    return Number.isFinite(parsed) ? parsed : NaN;
};

type Done = (title: string, description?: string) => void;

/** Footer with Cancel and a confirm button. */
function footer(onClose: () => void, label: string, onConfirm: () => void, loading: boolean, danger = false) {
    return (
        <div className="flex w-full justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>
                Cancel
            </Button>
            <Button variant={danger ? "danger" : "primary"} loading={loading} onClick={onConfirm}>
                {label}
            </Button>
        </div>
    );
}

// ─── Restock ───────────────────────────────────────────────────────────

export const RestockDialog = ({ item, board, onClose, onDone }: { item: Ingredient | null; board: StockBoard; onClose: () => void; onDone: Done }) => {
    const actions = useStockActions();
    const [quantity, setQuantity] = useState("");
    const [cost, setCost] = useState("");
    const [supplier, setSupplier] = useState("");
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!item) return;
        const suggested = suggest(item);
        setQuantity(suggested ? String(suggested) : "");
        setCost(item.prices.at(-1) ? String(item.prices.at(-1)) : item.cost ? String(round3(item.cost)) : "");
        setSupplier(item.supplier?.id ?? "");
        setError(null);
    }, [item]);

    if (!item) return null;
    const q = toNumber(quantity);
    const c = toNumber(cost);
    const line = q > 0 ? `Stock goes from ${round3(item.stock)} to ${round3(item.stock + q)} ${item.unit} · ${money(q * (c >= 0 ? c : item.cost))}` : `Now ${round3(item.stock)} ${item.unit} · min ${round3(item.min)} ${item.unit}`;

    const save = () => {
        if (!(q > 0)) return setError("Enter how much arrived");
        if (!(c >= 0)) return setError("Enter the cost per unit");
        actions.restock.mutate(
            { ...(supplier && { supplierId: supplier }), items: [{ inventoryItemId: item.id, quantity: round3(q), unitCost: Math.round(c * 10000) / 10000 }] },
            { onSuccess: () => onDone(`${item.name} restocked`, `+${round3(q)} ${item.unit} · now ${round3(item.stock + q)} ${item.unit}`), onError: (caught) => setError(errorMessage(caught)) },
        );
    };

    return (
        <RdsModal isOpen onClose={onClose} className={W480} title={`Restock ${item.name}`} subtitle="Adds a delivery to stock" icon="package" size="sm" footer={footer(onClose, "Add to stock", save, actions.restock.isPending)}>
            <div className="rds-stack-2" style={{ gap: 16 }}>
                <div className="grid grid-cols-2 gap-4">
                    <TextField label={`Quantity (${item.unit})`} inputMode="decimal" value={quantity} onChange={(event) => setQuantity(event.target.value.replace(/[^\d.]/g, ""))} placeholder="e.g. 5" />
                    <TextField label="Cost per unit" prefix="₹" inputMode="decimal" value={cost} onChange={(event) => setCost(event.target.value.replace(/[^\d.]/g, ""))} />
                </div>
                <Select label="Supplier" options={[{ value: "", label: "No supplier" }, ...board.suppliers.map((entry) => ({ value: entry.id, label: entry.name }))]} value={supplier} onChange={setSupplier} />
                <span className="rds-t-small rds-c-muted">{line}</span>
                {error && <Alert tone="danger">{error}</Alert>}
            </div>
        </RdsModal>
    );
};

// ─── Adjust ────────────────────────────────────────────────────────────

export const AdjustDialog = ({ item, onClose, onDone }: { item: Ingredient | null; onClose: () => void; onDone: Done }) => {
    const actions = useStockActions();
    const [counted, setCounted] = useState("");
    const [reason, setReason] = useState("Stock count");
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!item) return;
        setCounted(String(round3(item.stock)));
        setReason("Stock count");
        setError(null);
    }, [item]);

    if (!item) return null;
    const value = toNumber(counted);

    const save = () => {
        if (!(value >= 0)) return setError("Enter what is on the shelf");
        actions.count.mutate(
            { items: [{ inventoryItemId: item.id, countedQuantity: round3(value) }], notes: reason },
            { onSuccess: () => onDone(`${item.name} adjusted`, `Stock set to ${round3(value)} ${item.unit}`), onError: (caught) => setError(errorMessage(caught)) },
        );
    };

    return (
        <RdsModal isOpen onClose={onClose} className={W480} title={`Adjust ${item.name}`} subtitle="Set the stock to what you counted" icon="chevrons-up-down" size="sm" footer={footer(onClose, "Save count", save, actions.count.isPending)}>
            <div className="rds-stack-2" style={{ gap: 16 }}>
                <TextField label={`Counted stock (${item.unit})`} inputMode="decimal" value={counted} onChange={(event) => setCounted(event.target.value.replace(/[^\d.]/g, ""))} placeholder="e.g. 8" />
                <ChipSelect label="Reason" items={["Stock count", "Damaged", "Correction"]} value={reason} onChange={(next: string) => setReason(next)} size="sm" />
                {Number.isFinite(value) && (
                    <span className="rds-t-small rds-c-muted">
                        Difference {value - item.stock >= 0 ? "+" : ""}
                        {round3(value - item.stock)} {item.unit}
                    </span>
                )}
                {error && <Alert tone="danger">{error}</Alert>}
            </div>
        </RdsModal>
    );
};

// ─── History ───────────────────────────────────────────────────────────

const MOVE_LABEL: Record<string, string> = { opening: "Opening stock", purchase: "Delivery", sale: "Used in sales", sale_reversal: "Sale cancelled", wastage: "Waste", count: "Stock count", adjustment: "Adjustment" };

export const HistoryDialog = ({ item, onClose }: { item: Ingredient | null; onClose: () => void }) => {
    const { data, isPending } = useMovements(item?.id ?? null);
    if (!item) return null;
    const prices = item.prices;
    const change = prices.length > 1 && prices[0] ? Math.round((prices.at(-1)! / prices[0] - 1) * 100) : 0;

    return (
        <RdsModal isOpen onClose={onClose} className={W520} title={`${item.name} history`} subtitle="Prices, deliveries, counts, waste and sales" icon="clock" footer={null}>
            <div className="flex items-center gap-2.5" style={{ padding: "10px 12px", borderRadius: "var(--radius-md)", background: "var(--surface-muted)", marginBottom: 8 }}>
                <span className="rds-t-small rds-grow">
                    Last prices:{" "}
                    <b className="tnum">
                        {prices.length ? prices.map(money).join(" → ") : money(item.cost)} / {item.unit}
                    </b>
                </span>
                <Badge tone={change > 3 ? "warning" : change < 0 ? "success" : "neutral"} size="sm">
                    {change > 0 ? `Up ${change}%` : change < 0 ? `Down ${-change}%` : "Steady"}
                </Badge>
            </div>
            {isPending ? (
                <EmptyState state="loading" title="Loading history" variant="plain" />
            ) : (
                <div className="rds-stack-0">
                    {(data?.movements ?? []).map((move) => {
                        const label =
                            move.type === "purchase"
                                ? `Delivery · ${money(move.unitCost)} / ${item.unit}`
                                : move.type === "wastage"
                                  ? `Waste · ${WASTE_LABEL[move.wastageReason ?? "other"] ?? "Other"}`
                                  : move.type === "count" && move.note
                                    ? `${MOVE_LABEL.count} · ${move.note}`
                                    : (MOVE_LABEL[move.type] ?? move.type);
                        const sign = move.type === "count" ? "= " : move.quantity > 0 ? "+" : "−";
                        const qty = move.type === "count" ? move.stockAfter : Math.abs(move.quantity);
                        return (
                            <div key={move.id} className="grid items-center gap-3" style={{ gridTemplateColumns: "1fr auto", padding: "12px 0", borderBottom: "1px solid var(--border)" }}>
                                <div className="rds-stack-0">
                                    <span className="rds-t-small">{label}</span>
                                    <span className="rds-t-caption rds-c-muted">
                                        {new Date(move.createdAt).toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
                                        {move.createdBy ? ` · ${move.createdBy.name}` : ""}
                                    </span>
                                </div>
                                <span className={`rds-t-heading tnum ${sign === "+" ? "rs-success" : sign === "−" ? "rs-danger" : ""}`}>
                                    {sign}
                                    {round3(qty)} {item.unit}
                                </span>
                            </div>
                        );
                    })}
                    {(data?.movements.length ?? 0) === 0 && <span className="rds-t-small rds-c-muted">Nothing recorded yet.</span>}
                </div>
            )}
        </RdsModal>
    );
};

// ─── Add / edit ingredient ─────────────────────────────────────────────

export const IngredientDialog = ({ mode, item, board, onClose, onDone }: { mode: "add" | "edit" | null; item: Ingredient | null; board: StockBoard; onClose: () => void; onDone: Done }) => {
    const actions = useStockActions();
    const [name, setName] = useState("");
    const [supplier, setSupplier] = useState("");
    const [newSupplier, setNewSupplier] = useState("");
    const [unit, setUnit] = useState("kg");
    const [cost, setCost] = useState("");
    const [storage, setStorage] = useState("dry");
    const [shelf, setShelf] = useState("180");
    const [stock, setStock] = useState("");
    const [min, setMin] = useState("");
    const [error, setError] = useState<string | null>(null);
    const busy = actions.addIngredient.isPending || actions.updateIngredient.isPending || actions.addSupplier.isPending;

    useEffect(() => {
        if (!mode) return;
        setError(null);
        setNewSupplier("");
        if (mode === "edit" && item) {
            setName(item.name);
            setSupplier(item.isInHouse ? IN_HOUSE : (item.supplier?.id ?? ""));
            setUnit(item.unit);
            setCost(String(round3(item.cost)));
            setStorage(item.storage);
            setShelf(item.shelfLifeDays ? String(SHELF_LIFE.reduce((best, entry) => (Math.abs(Number(entry.value) - item.shelfLifeDays!) < Math.abs(Number(best.value) - item.shelfLifeDays!) ? entry : best)).value) : "180");
            setStock(String(round3(item.stock)));
            setMin(String(round3(item.min)));
        } else {
            setName("");
            setSupplier(board.suppliers[0]?.id ?? "");
            setUnit("kg");
            setCost("");
            setStorage("dry");
            setShelf("180");
            setStock("");
            setMin("");
        }
    }, [mode, item, board.suppliers]);

    if (!mode) return null;
    const editing = mode === "edit" && item;

    const save = async () => {
        const clean = name.trim();
        if (!clean) return setError("Add an ingredient name.");
        if (mode === "add" && board.ingredients.some((entry) => entry.name.toLowerCase() === clean.toLowerCase())) return setError(`${clean} is already in stock.`);
        setError(null);
        try {
            let supplierId: string | null = supplier && supplier !== IN_HOUSE && supplier !== "new" ? supplier : null;
            if (supplier === "new") {
                if (!newSupplier.trim()) return setError("Type the new supplier’s name.");
                supplierId = (await actions.addSupplier.mutateAsync(newSupplier.trim())).id;
            }
            const details = { name: clean, defaultSupplierId: supplierId, storage, shelfLifeDays: Number(shelf), isInHouse: supplier === IN_HOUSE };
            const stockValue = toNumber(stock || "0");
            const minValue = toNumber(min || "0");
            const costValue = toNumber(cost || "0");
            if (editing) {
                await actions.updateIngredient.mutateAsync({ id: item.id, item: details, min: minValue >= 0 ? round3(minValue) : undefined, stock: stockValue >= 0 ? round3(stockValue) : undefined, currentStock: round3(item.stock) });
                onDone(`${clean} updated`);
            } else {
                await actions.addIngredient.mutateAsync({
                    ...details,
                    unit: apiUnit(unit),
                    category: "other",
                    isEssential: true,
                    branchStock: [{ branchId: actions.branchId, openingQuantity: stockValue >= 0 ? round3(stockValue) : 0, unitCost: costValue >= 0 ? Math.round(costValue * 10000) / 10000 : 0, lowStockLevel: minValue >= 0 ? round3(minValue) : 0 }],
                });
                onDone(`Ingredient added · ${clean}`);
            }
        } catch (caught) {
            setError(errorMessage(caught));
        }
    };

    const supplierOptions = [...board.suppliers.map((entry) => ({ value: entry.id, label: entry.name })), { value: IN_HOUSE, label: "In-house" }, { value: "new", label: "+ New supplier" }];

    return (
        <RdsModal
            isOpen
            onClose={onClose}
            className={W720}
            title={editing ? `Edit ${item.name}` : "Add ingredient"}
            subtitle="Used for recipe costing and low-stock alerts"
            icon="edit"
            footer={footer(onClose, editing ? "Save changes" : "Add ingredient", () => void save(), busy)}
        >
            <div className="rds-stack-2" style={{ gap: 20 }}>
                <div className="rds-stack-2" style={{ gap: 12 }}>
                    <span className="rds-t-heading">Details</span>
                    <div className="grid grid-cols-2 items-start" style={{ gap: "16px 20px" }}>
                        <TextField label="Ingredient name" required value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Oat milk" />
                        <Select label="Supplier" options={supplierOptions} value={supplier} onChange={setSupplier} />
                        {supplier === "new" && <TextField label="New supplier name" value={newSupplier} onChange={(event) => setNewSupplier(event.target.value)} placeholder="e.g. Fresh Farms" />}
                        <Select
                            label="Storage unit"
                            options={editing ? [{ value: unit, label: unit }] : [{ value: "kg", label: "kg" }, { value: "L", label: "L" }, { value: "pcs", label: "pcs" }]}
                            value={unit}
                            onChange={setUnit}
                            disabled={Boolean(editing)}
                        />
                        <TextField
                            label="Cost / unit"
                            prefix="₹"
                            inputMode="decimal"
                            value={cost}
                            onChange={(event) => setCost(event.target.value.replace(/[^\d.]/g, ""))}
                            placeholder="0"
                            disabled={Boolean(editing)}
                            help={editing ? "Updates with each delivery (Restock)" : undefined}
                        />
                        <Select label="Stored in" options={(["fridge", "freezer", "dry"] as const).map((value) => ({ value, label: STORAGE_LABEL[value] }))} value={storage} onChange={setStorage} />
                        <Select label="Use within" options={SHELF_LIFE} value={shelf} onChange={setShelf} />
                    </div>
                </div>
                <div className="rds-stack-2" style={{ gap: 12, paddingTop: 20, borderTop: "1px solid var(--border)" }}>
                    <span className="rds-t-heading">Stock level</span>
                    <div className="grid grid-cols-2 items-start" style={{ gap: "16px 20px" }}>
                        <TextField label="Current stock" inputMode="decimal" value={stock} onChange={(event) => setStock(event.target.value.replace(/[^\d.]/g, ""))} placeholder="0" help={`In ${unit}`} />
                        <TextField label="Min threshold" inputMode="decimal" value={min} onChange={(event) => setMin(event.target.value.replace(/[^\d.]/g, ""))} placeholder="0" help="Alert when stock falls below this" />
                    </div>
                </div>
                {error && (
                    <Alert tone="danger" title="Missing details">
                        {error}
                    </Alert>
                )}
            </div>
        </RdsModal>
    );
};

// ─── Delete ────────────────────────────────────────────────────────────

export const DeleteDialog = ({ item, board, onClose, onDone }: { item: Ingredient | null; board: StockBoard; onClose: () => void; onDone: Done }) => {
    const actions = useStockActions();
    const [error, setError] = useState<string | null>(null);
    if (!item) return null;
    const usedIn = board.recipes.filter((recipe) => recipe.lines.some((line) => line.inventoryItemId === item.id)).map((recipe) => recipe.name);

    return (
        <RdsModal
            isOpen
            onClose={onClose}
            className="w-full max-w-[420px] [&_.rds-dialog]:max-w-none!"
            title={`Delete ${item.name}?`}
            icon="trash"
            size="sm"
            footer={footer(
                onClose,
                "Delete",
                () => actions.deleteIngredient.mutate(item.id, { onSuccess: () => onDone(`${item.name} deleted`), onError: (caught) => setError(errorMessage(caught)) }),
                actions.deleteIngredient.isPending,
                true,
            )}
        >
            <span className="rds-t-body rds-c-muted">{usedIn.length ? `It is used in ${usedIn.join(", ")}. Those recipes lose this line and their cost drops.` : "It is not used in any recipe."}</span>
            {error && <Alert tone="danger">{error}</Alert>}
        </RdsModal>
    );
};

// ─── Log waste ─────────────────────────────────────────────────────────

export const WasteDialog = ({ isOpen, board, onClose, onDone }: { isOpen: boolean; board: StockBoard; onClose: () => void; onDone: Done }) => {
    const actions = useStockActions();
    const [itemId, setItemId] = useState("");
    const [quantity, setQuantity] = useState("");
    const [reason, setReason] = useState("spoiled");
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!isOpen) return;
        setItemId(board.ingredients.find((entry) => entry.stock > 0)?.id ?? board.ingredients[0]?.id ?? "");
        setQuantity("");
        setReason("spoiled");
        setError(null);
    }, [isOpen, board.ingredients]);

    if (!isOpen) return null;
    const item = board.ingredients.find((entry) => entry.id === itemId);
    const q = toNumber(quantity);

    const save = () => {
        if (!item) return setError("Pick an ingredient");
        if (!(q > 0)) return setError("Enter how much was wasted");
        actions.waste.mutate(
            { items: [{ inventoryItemId: item.id, quantity: round3(q), reason }] },
            { onSuccess: () => onDone(`Waste logged · ${item.name}`, `${round3(q)} ${item.unit} · ${money(q * item.cost)}`), onError: (caught) => setError(errorMessage(caught)) },
        );
    };

    return (
        <RdsModal isOpen onClose={onClose} className={W480} title="Log waste" subtitle="Stock and the waste report update right away" icon="trash" size="sm" footer={footer(onClose, "Log waste", save, actions.waste.isPending)}>
            <div className="rds-stack-2" style={{ gap: 16 }}>
                <Select label="Ingredient" options={board.ingredients.map((entry) => ({ value: entry.id, label: entry.name }))} value={itemId} onChange={setItemId} />
                <TextField label={`Quantity (${item?.unit ?? ""})`} inputMode="decimal" value={quantity} onChange={(event) => setQuantity(event.target.value.replace(/[^\d.]/g, ""))} placeholder="e.g. 0.5" />
                <ChipSelect label="Why" items={WASTE_REASONS} value={reason} onChange={(next: string) => setReason(next)} size="sm" />
                {item && (
                    <span className="rds-t-small rds-c-muted">
                        {q > 0 ? `Value ${money(q * item.cost)} · stock becomes ${round3(Math.max(0, item.stock - q))} ${item.unit}` : `Now ${round3(item.stock)} ${item.unit} in stock`}
                    </span>
                )}
                {error && <Alert tone="danger">{error}</Alert>}
            </div>
        </RdsModal>
    );
};

// ─── Add recipe ────────────────────────────────────────────────────────

/** Starter recipes (design): ingredients are matched to your stock by name. */
export const TEMPLATES: Record<string, { price: number; category: string; lines: [string, string, string][] }> = {
    Cappuccino: { price: 180, category: "Coffee", lines: [["milk", "180", "ml"], ["coffee", "18", "g"], ["cup", "1", "pcs"]] },
    "Masala chai": { price: 60, category: "Tea", lines: [["milk", "120", "ml"], ["tea", "6", "g"], ["sugar", "10", "ml"]] },
    "Veg sandwich": { price: 180, category: "Food", lines: [["bread", "2", "pcs"], ["cheese", "20", "g"], ["onion", "50", "g"], ["chutney", "15", "g"]] },
};

/** Units a recipe line can use for an ingredient. */
function lineUnits(unit: string): string[] {
    if (unit === "kg") return ["g", "kg"];
    if (unit === "L") return ["ml", "L"];
    return [unit];
}

/** Line quantity in the ingredient's own unit. */
function toItemUnit(quantity: number, lineUnit: string, itemUnit: string): number {
    if ((lineUnit === "g" && itemUnit === "kg") || (lineUnit === "ml" && itemUnit === "L")) return quantity / 1000;
    if ((lineUnit === "kg" && itemUnit === "g") || (lineUnit === "L" && itemUnit === "ml")) return quantity * 1000;
    return quantity;
}

interface DraftLine {
    key: number;
    itemId: string;
    quantity: string;
    unit: string;
}

export const RecipeDialog = ({ isOpen, board, template, onClose, onDone }: { isOpen: boolean; board: StockBoard; template: string | null; onClose: () => void; onDone: (title: string, description: string, menuItemId: string) => void }) => {
    const actions = useStockActions();
    const [dishName, setDishName] = useState("");
    const [price, setPrice] = useState("");
    const [category, setCategory] = useState("");
    const [lines, setLines] = useState<DraftLine[]>([]);
    const [picked, setPicked] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    const blank = (): DraftLine[] => [
        { key: 1, itemId: "", quantity: "", unit: "" },
        { key: 2, itemId: "", quantity: "", unit: "" },
    ];

    const applyTemplate = (key: string) => {
        const entry = TEMPLATES[key];
        if (!entry) return;
        setPicked(key);
        setDishName(key);
        setPrice(String(entry.price));
        setCategory(board.categories.find((name) => name.toLowerCase() === entry.category.toLowerCase()) ?? entry.category);
        setLines(
            entry.lines.map(([match, quantity, unit], index) => {
                const item = board.ingredients.find((ingredient) => ingredient.name.toLowerCase().includes(match));
                const units = item ? lineUnits(item.unit) : [];
                return { key: index + 1, itemId: item?.id ?? "", quantity: item ? quantity : "", unit: item ? (units.includes(unit) ? unit : (units[0] ?? "")) : "" };
            }),
        );
    };

    useEffect(() => {
        if (!isOpen) return;
        setError(null);
        if (template) applyTemplate(template);
        else {
            setPicked(null);
            setDishName("");
            setPrice("");
            setCategory(board.categories[0] ?? "Food");
            setLines(blank());
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, template]);

    const existing = useMemo(() => board.dishes.find((dish) => dish.name.toLowerCase() === dishName.trim().toLowerCase()) ?? null, [board.dishes, dishName]);
    const priceValue = existing ? existing.price : toNumber(price);

    if (!isOpen) return null;

    const lineCost = (line: DraftLine) => {
        const item = board.ingredients.find((entry) => entry.id === line.itemId);
        const quantity = toNumber(line.quantity);
        if (!item || !(quantity > 0)) return 0;
        return (item.cost * toItemUnit(quantity, line.unit || item.unit, item.unit)) / ((item.yieldPercent || 100) / 100);
    };
    const total = lines.reduce((sum, line) => sum + lineCost(line), 0);
    const margin = priceValue > 0 ? Math.round((1 - total / priceValue) * 100) : 0;
    const setLine = (key: number, change: Partial<DraftLine>) => setLines((list) => list.map((line) => (line.key === key ? { ...line, ...change } : line)));

    const save = () => {
        const ingredients = lines
            .filter((line) => line.itemId && toNumber(line.quantity) > 0)
            .map((line) => {
                const item = board.ingredients.find((entry) => entry.id === line.itemId)!;
                return { inventoryItemId: line.itemId, quantity: toNumber(line.quantity), unit: apiUnit(line.unit || item.unit) };
            });
        const name = dishName.trim();
        if (!name || !(priceValue > 0) || ingredients.length === 0) return setError("Add a dish name, a price and at least one ingredient with a quantity.");
        if (new Set(ingredients.map((line) => line.inventoryItemId)).size !== ingredients.length) return setError("Each ingredient can be in the recipe only once.");
        setError(null);
        actions.addRecipe.mutate(existing ? { menuItemId: existing.id, ingredients } : { newDish: { name, price: priceValue, category: category || "Food" }, ingredients }, {
            onSuccess: (result) => onDone(`Recipe saved · ${name}`, `Margin ${margin}%${existing ? "" : " · added to the Menu"}`, result.menuItemId),
            onError: (caught) => setError(errorMessage(caught)),
        });
    };

    const grid = { display: "grid", gridTemplateColumns: "minmax(0, 3fr) minmax(0, 1.2fr) 90px minmax(0, 1fr) 40px", gap: 12, alignItems: "center" } as const;
    const categoryOptions = [...new Set([...board.categories, "Coffee", "Tea", "Food", "Desserts"])];

    return (
        <RdsModal isOpen onClose={onClose} className={W760} title="Add recipe" subtitle="Costs come from current prices · units convert automatically" icon="edit" footer={footer(onClose, "Save recipe", save, actions.addRecipe.isPending)}>
            <div className="rds-stack-2" style={{ gap: 16 }}>
                <ChipSelect label="Start from a template" items={Object.keys(TEMPLATES)} value={picked ?? undefined} onChange={(value: string | string[]) => applyTemplate(Array.isArray(value) ? (value[0] ?? "") : value)} size="sm" />
                <div className="grid items-start gap-4" style={{ gridTemplateColumns: "minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr)" }}>
                    <div>
                        <TextField label="Dish name" required list="rs-dishes" value={dishName} onChange={(event) => setDishName(event.target.value)} placeholder="e.g. Hazelnut latte" help={existing ? `On your menu · the recipe attaches to it` : dishName.trim() ? "New dish · it will be added to the Menu" : "Pick a menu dish or type a new one"} />
                        <datalist id="rs-dishes">
                            {board.dishes.map((dish) => (
                                <option key={dish.id} value={dish.name} />
                            ))}
                        </datalist>
                    </div>
                    <TextField label="Selling price" prefix="₹" required inputMode="decimal" value={existing ? String(existing.price) : price} disabled={Boolean(existing)} onChange={(event) => setPrice(event.target.value.replace(/[^\d.]/g, ""))} placeholder="220" />
                    <Select label="Category" options={categoryOptions} value={existing ? existing.category : category} onChange={setCategory} disabled={Boolean(existing)} />
                </div>
                <div className="rds-stack-2">
                    <span className="rds-field-label">Ingredients from stock</span>
                    <div style={grid}>
                        <span className="rds-t-caption rds-c-muted">Ingredient</span>
                        <span className="rds-t-caption rds-c-muted">Per dish</span>
                        <span className="rds-t-caption rds-c-muted">Unit</span>
                        <span className="rds-t-caption rds-c-muted" style={{ textAlign: "right" }}>
                            Cost
                        </span>
                        <span />
                    </div>
                    {lines.map((line) => {
                        const item = board.ingredients.find((entry) => entry.id === line.itemId);
                        const cost = lineCost(line);
                        return (
                            <div key={line.key} style={grid}>
                                <Select
                                    options={board.ingredients.map((entry) => ({ value: entry.id, label: entry.name }))}
                                    value={line.itemId || undefined}
                                    placeholder="Pick ingredient"
                                    onChange={(value) => {
                                        const next = board.ingredients.find((entry) => entry.id === value);
                                        setLine(line.key, { itemId: value, unit: next ? (lineUnits(next.unit)[0] ?? next.unit) : "" });
                                    }}
                                />
                                <TextField placeholder="e.g. 0.25" inputMode="decimal" value={line.quantity} onChange={(event) => setLine(line.key, { quantity: event.target.value.replace(/[^\d.]/g, "") })} />
                                <Select options={item ? lineUnits(item.unit) : ["—"]} value={line.unit || (item ? lineUnits(item.unit)[0] : "—")} onChange={(value) => setLine(line.key, { unit: value })} disabled={!item} />
                                <span className="rds-t-small tnum" style={{ textAlign: "right" }}>
                                    {cost ? money(cost) : "—"}
                                </span>
                                <Button variant="ghost" size="sm" icon="trash" label="Remove ingredient" onClick={() => setLines((list) => list.filter((entry) => entry.key !== line.key))} />
                            </div>
                        );
                    })}
                    <div>
                        <Button variant="secondary" size="sm" icon="plus" onClick={() => setLines((list) => [...list, { key: Date.now(), itemId: "", quantity: "", unit: "" }])}>
                            Add ingredient
                        </Button>
                    </div>
                </div>
                <div style={{ padding: "12px 16px", borderRadius: "var(--radius-md)", background: "var(--surface-muted)" }}>
                    <ProgressBar value={Math.max(0, margin)} label={priceValue > 0 ? `Cost ${money(total)} · margin` : "Enter a price to see the margin"} valueLabel={priceValue > 0 ? `${margin}%` : "—"} tone={marginTone(margin)} />
                </div>
                {error && (
                    <Alert tone="danger" title="Missing details">
                        {error}
                    </Alert>
                )}
            </div>
        </RdsModal>
    );
};

// ─── Import ────────────────────────────────────────────────────────────

export const ImportDialog = ({ isOpen, onClose, onDone }: { isOpen: boolean; onClose: () => void; onDone: Done }) => {
    const actions = useStockActions();
    const [file, setFile] = useState<File | null>(null);
    const [problems, setProblems] = useState<string[]>([]);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (isOpen) {
            setFile(null);
            setProblems([]);
            setError(null);
        }
    }, [isOpen]);

    if (!isOpen) return null;

    const run = () => {
        if (!file) return setError("Pick an Excel or CSV file first");
        setError(null);
        actions.import.mutate(file, {
            onSuccess: (result) => {
                if (result.problems.length) setProblems(result.problems);
                onDone("Import finished", `${result.ingredientsAdded} added · ${result.ingredientsUpdated} updated · ${result.recipesSaved} recipes${result.problems.length ? ` · ${result.problems.length} skipped` : ""}`);
            },
            onError: (caught) => setError(errorMessage(caught)),
        });
    };

    return (
        <RdsModal isOpen onClose={onClose} className={W480} title="Import from Excel" icon="upload-cloud" size="sm" footer={footer(onClose, "Import", run, actions.import.isPending)}>
            <div className="rds-stack-2" style={{ gap: 14 }}>
                <FileUpload
                    title={file ? file.name : "Drop your Excel or CSV file"}
                    hint="Excel or CSV · one row per ingredient or recipe line"
                    accept=".csv,.xlsx"
                    icon="upload-cloud"
                    onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                />
                <span className="rds-t-caption rds-c-muted">Columns: name, unit, stock, min, cost, supplier, storage. For recipes: dish, price, ingredient, quantity, unit.</span>
                <div>
                    <Button variant="ghost" size="sm" icon="download" onClick={() => void downloadFile("/inventory/import-template", "recipes-and-stock-template.xlsx").catch((caught) => setError(errorMessage(caught)))}>
                        Download template
                    </Button>
                </div>
                {problems.length > 0 && (
                    <Alert tone="warning" title="Some rows were skipped">
                        {problems.join(" · ")}
                    </Alert>
                )}
                {error && <Alert tone="danger">{error}</Alert>}
            </div>
        </RdsModal>
    );
};
