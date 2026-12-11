import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import {
    Alert,
    Badge,
    Button,
    ChipSelect,
    EmptyState,
    OrderLine,
    OrderSummary,
    PageHeader,
    POSItemTile,
    Select,
    Tabs,
    TextField,
} from "@morfikos/design-system";
import { type Table, useTables } from "@/features/floor/api";
import { ApiError } from "@/lib/api";
import { formatAmount, formatClock } from "@/lib/format";
import { useAuthStore } from "@/stores/auth-store";
import { type CartLine, type MenuItem, type OrderDetail, type OrderType, type PaymentInput, useMenu, useOrder, useOrderActions, useRunningOrders } from "./api";
import { PaymentDialog } from "./payment-dialog";

const ORDER_TYPES = [
    { value: "DINE_IN", label: "Dine-in", icon: "users" as const },
    { value: "TAKEAWAY", label: "Takeaway", icon: "shopping-bag" as const },
    { value: "DELIVERY", label: "Delivery", icon: "arrow-right" as const },
];

const ORDER_TYPE_LABELS: Record<OrderType, string> = { DINE_IN: "Dine-in", TAKEAWAY: "Takeaway", DELIVERY: "Delivery" };

/**
 * A readable message for a failed request.
 *
 * @param error - The error.
 * @returns The message to show.
 */
function errorMessage(error: unknown): string {
    return error instanceof ApiError ? error.message : "Something went wrong. Check your connection and try again.";
}

/**
 * Whether a dish can be ordered on this channel right now.
 *
 * @param item - The dish.
 * @param orderType - The order's channel.
 * @returns True if it can be added.
 */
function canOrder(item: MenuItem, orderType: OrderType): boolean {
    if (item.price === null || !item.isAvailable) return false;
    if (orderType === "DINE_IN") return item.dineInAvailable;
    if (orderType === "TAKEAWAY") return item.parcelAvailable;
    return item.deliveryAvailable;
}

/**
 * Short label for a running order: "T2 · ₹580" or "Riya · ₹420".
 *
 * @param order - The order.
 * @returns The label.
 */
function runningLabel(order: { table: { name: string } | null; customerName: string | null; orderType: OrderType; orderNumber: string; totalAmount: number; status: string }): string {
    const who = order.table?.name ?? order.customerName ?? `${ORDER_TYPE_LABELS[order.orderType]} ${order.orderNumber.split("-").pop()}`;

    return `${who} · ${formatAmount(order.totalAmount)}${order.status === "BILLED" ? " · billed" : ""}`;
}

/**
 * POS billing: pick dishes from the menu, then save, send to the kitchen
 * (KOT), bill and take payment. Running orders can be reopened to add
 * rounds. `?order=<id>` opens an order; `?table=<id>` starts one for a table.
 */
export const PosPage = () => {
    const [params, setParams] = useSearchParams();
    const branchId = useAuthStore((state) => state.branchId);

    const orderId = params.get("order");
    const tableParam = params.get("table");

    const menu = useMenu(branchId);
    const tables = useTables(branchId);
    const running = useRunningOrders(branchId);
    const order = useOrder(orderId);
    const actions = useOrderActions();

    // A new order's details (an existing order keeps its own).
    const [orderType, setOrderType] = useState<OrderType>("DINE_IN");
    const [tableId, setTableId] = useState<string>("");
    const [customerName, setCustomerName] = useState("");
    // Dishes added but not saved yet.
    const [cart, setCart] = useState<CartLine[]>([]);
    const [category, setCategory] = useState("all");
    const [search, setSearch] = useState("");
    const [paying, setPaying] = useState(false);
    const [actionError, setActionError] = useState<string | null>(null);

    const current: OrderDetail | undefined = orderId ? order.data : undefined;
    const isClosed = current ? current.status === "COMPLETED" || current.status === "CANCELLED" : false;
    const isBilled = current?.status === "BILLED";
    // Only an open order takes more dishes; on a billed or paid one, tapping a dish starts a new order.
    const canAddItems = !current || current.status === "OPEN";
    const effectiveType = canAddItems ? (current?.orderType ?? orderType) : orderType;

    // Opening a table that already has an order jumps to that order.
    useEffect(() => {
        if (!tableParam || !tables.data) return;
        const table = tables.data.find((entry) => entry.id === tableParam);

        if (table?.activeOrder) {
            setParams({ order: table.activeOrder.id }, { replace: true });
        } else if (table) {
            setOrderType("DINE_IN");
            setTableId(table.id);
        }
    }, [tableParam, tables.data, setParams]);

    // Opening another order starts with an empty cart. (Going back to a new
    // order keeps it: tapping a dish on a paid order starts a new order with it.)
    useEffect(() => {
        if (orderId) setCart([]);
        setActionError(null);
    }, [orderId]);

    const categories = useMemo(() => {
        const seen = new Map<string, string>();
        (menu.data ?? []).forEach((item) => seen.set(item.category.id, item.category.name));
        return [...seen].map(([value, label]) => ({ value, label }));
    }, [menu.data]);

    const query = search.trim().toLowerCase();
    const dishes = (menu.data ?? []).filter(
        (item) => (category === "all" || item.category.id === category) && (!query || item.name.toLowerCase().includes(query)),
    );

    const freeTables = (tables.data ?? []).filter((table: Table) => table.currentStatus === "available");
    const cartTotal = cart.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0);
    const savedItems = current?.items ?? [];
    const pendingCount = savedItems.filter((item) => item.status === "PENDING").length;
    const kotTimes = new Map((current?.kots ?? []).map((kot) => [kot.kotNumber, kot.createdAt]));

    const busy = Object.values(actions).some((mutation) => mutation.isPending);

    const startNewOrder = () => {
        setParams({});
        setCart([]);
        setTableId("");
        setCustomerName("");
        setOrderType("DINE_IN");
        setActionError(null);
    };

    const addToCart = (item: MenuItem) => {
        if (item.price === null) return;
        if (!canAddItems) startNewOrder();
        setActionError(null);
        setCart((lines) => {
            const existing = lines.find((line) => line.menuItemId === item.id);
            return existing
                ? lines.map((line) => (line === existing ? { ...line, quantity: line.quantity + 1 } : line))
                : [...lines, { key: item.id, menuItemId: item.id, name: item.name, isVeg: item.isVeg, unitPrice: item.price!, quantity: 1 }];
        });
    };

    const setCartQuantity = (key: string, quantity: number) =>
        setCart((lines) => (quantity <= 0 ? lines.filter((line) => line.key !== key) : lines.map((line) => (line.key === key ? { ...line, quantity } : line))));

    /**
     * Saves the cart: creates the order, or adds the dishes to the open one.
     *
     * @param sendKot - Also send everything unsent to the kitchen.
     * @returns The saved order, or null if it failed.
     */
    const save = async (sendKot: boolean): Promise<OrderDetail | null> => {
        setActionError(null);

        if (!branchId) return null;

        if (orderType === "DINE_IN" && !current && !tableId) {
            setActionError("Pick a table for this dine-in order, or switch to takeaway.");
            return null;
        }

        try {
            if (!current) {
                const { order: created } = await actions.create.mutateAsync({
                    branchId,
                    orderType,
                    tableId: orderType === "DINE_IN" ? tableId : undefined,
                    customerName: orderType === "DINE_IN" ? undefined : customerName.trim(),
                    lines: cart,
                    action: sendKot ? "KOT" : "HOLD",
                });
                setCart([]);
                setParams({ order: created.id });
                return created;
            }

            let latest = current;

            if (cart.length > 0) {
                latest = (await actions.addItems.mutateAsync({ orderId: current.id, lines: cart, sendKot })).order;
                setCart([]);
            } else if (sendKot) {
                latest = (await actions.sendKot.mutateAsync(current.id)).order;
            }

            return latest;
        } catch (error) {
            setActionError(errorMessage(error));
            return null;
        }
    };

    const openPayment = async () => {
        // Unsaved dishes go on the order first so they're on the bill.
        const saved = cart.length > 0 || !current ? await save(false) : current;
        if (saved) setPaying(true);
    };

    const recordPayment = async (payment: PaymentInput) => {
        if (!current) return;
        setActionError(null);

        try {
            if (current.status === "OPEN") {
                await actions.bill.mutateAsync({ orderId: current.id, payments: [payment] });
            } else {
                await actions.pay.mutateAsync({ orderId: current.id, payments: [payment] });
            }
            setPaying(false);
        } catch (error) {
            setActionError(errorMessage(error));
        }
    };

    if (!branchId) {
        return (
            <div className="p-6 lg:p-8">
                <EmptyState state="locked" title="No branch selected" description="Your account isn't linked to a branch yet. Ask your manager to add you to one." variant="card" />
            </div>
        );
    }

    const bill = current?.bill;
    const summaryRows: [string, number][] = [];

    if (bill && savedItems.some((item) => item.status !== "VOID")) {
        summaryRows.push(["Subtotal", bill.subtotal]);
        if (bill.discountAmount > 0) summaryRows.push(["Discount", -bill.discountAmount]);
        summaryRows.push(["GST", bill.taxAmount]);
        if (bill.roundOff !== 0) summaryRows.push(["Round off", bill.roundOff]);
        if (bill.amountPaid > 0) summaryRows.push(["Paid", -bill.amountPaid]);
    }
    if (cart.length > 0) summaryRows.push(["New items (GST added on save)", cartTotal]);

    const total = (bill ? (bill.amountPaid > 0 ? bill.balanceDue : bill.totalAmount) : 0) + cartTotal;
    const hasLines = savedItems.length > 0 || cart.length > 0;

    const title = current
        ? current.table
            ? `Table ${current.table.name}`
            : (current.customerName ?? ORDER_TYPE_LABELS[current.orderType])
        : "New order";

    return (
        <div className="grid gap-6 p-6 lg:grid-cols-[minmax(0,1fr)_400px] lg:p-8">
            {/* Menu */}
            <div className="flex min-w-0 flex-col gap-6">
                <PageHeader
                    eyebrow="POS billing"
                    title={title}
                    subtitle={current ? `${current.orderNumber} · ${ORDER_TYPE_LABELS[current.orderType]}` : "Tap dishes to build the order, then send it to the kitchen."}
                    actions={
                        current ? (
                            <Button variant="secondary" icon="plus" onClick={startNewOrder}>
                                New order
                            </Button>
                        ) : undefined
                    }
                />

                {(running.data?.length ?? 0) > 0 && (
                    <ChipSelect
                        size="sm"
                        label={`Running orders (${running.data!.length})`}
                        items={[{ value: "new", label: "New order", icon: "plus" }, ...running.data!.map((entry) => ({ value: entry.id, label: runningLabel(entry) }))]}
                        value={orderId ?? "new"}
                        onChange={(value: string) => (value === "new" ? startNewOrder() : setParams({ order: value }))}
                    />
                )}

                <div className="flex flex-col gap-4">
                    <TextField icon="search" placeholder="Search dishes" value={search} onChange={(event) => setSearch(event.target.value)} aria-label="Search dishes" />
                    {categories.length > 1 && (
                        <Tabs variant="soft" value={category} onChange={setCategory} items={[{ value: "all", label: "All" }, ...categories]} />
                    )}
                </div>

                {menu.isError ? (
                    <EmptyState state="error" title="Couldn't load the menu" description={errorMessage(menu.error)} actionLabel="Try again" actionIcon="refresh" onAction={() => void menu.refetch()} variant="card" />
                ) : menu.isPending ? (
                    <EmptyState state="loading" title="Loading the menu" variant="plain" />
                ) : (menu.data?.length ?? 0) === 0 ? (
                    <EmptyState icon="file-text" title="No dishes on the menu yet" description="The owner or manager adds dishes and prices in the owner app (Menu). They'll appear here straight away." />
                ) : dishes.length === 0 ? (
                    <EmptyState state="no-results" title="No dishes found" description="Try a different name or category." actionLabel="Clear search" onAction={() => { setSearch(""); setCategory("all"); }} variant="plain" />
                ) : (
                    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-4 [&_.rds-postile]:w-full!">
                        {dishes.map((item) => (
                            <POSItemTile
                                key={item.id}
                                name={item.name}
                                price={item.price ?? 0}
                                image={item.imageUrl ?? undefined}
                                veg={item.isVeg ? "veg" : "non-veg"}
                                quantity={cart.find((line) => line.menuItemId === item.id)?.quantity ?? 0}
                                soldOut={!canOrder(item, effectiveType)}
                                onClick={() => addToCart(item)}
                            />
                        ))}
                    </div>
                )}
            </div>

            {/* Order */}
            <aside className="flex flex-col gap-4 lg:sticky lg:top-6 lg:self-start">
                <section className="flex flex-col gap-4 rounded-xl border border-secondary bg-primary p-6 shadow-sm">
                    {current ? (
                        <div className="flex items-center justify-between gap-2">
                            <span className="text-sm text-tertiary">
                                {ORDER_TYPE_LABELS[current.orderType]}
                                {current.table ? ` · Table ${current.table.name}` : ""}
                            </span>
                            <Badge tone={current.status === "OPEN" ? "primary" : current.status === "BILLED" ? "warning" : current.status === "COMPLETED" ? "success" : "neutral"} dot size="sm">
                                {current.status === "OPEN" ? "Running" : current.status === "BILLED" ? "Bill ready" : current.status === "COMPLETED" ? "Paid" : "Cancelled"}
                            </Badge>
                        </div>
                    ) : (
                        <>
                            <ChipSelect size="sm" label="Order type" items={ORDER_TYPES} value={orderType} onChange={(value: OrderType) => setOrderType(value)} />
                            {orderType === "DINE_IN" ? (
                                <Select
                                    label="Table"
                                    placeholder={tables.isPending ? "Loading tables…" : freeTables.length > 0 ? "Pick a free table" : "No free tables"}
                                    options={freeTables.map((table) => ({ value: table.id, label: `${table.name} · ${table.seats} seats` }))}
                                    value={tableId}
                                    onChange={setTableId}
                                    disabled={freeTables.length === 0}
                                />
                            ) : (
                                <TextField label="Customer name" placeholder="Optional" value={customerName} onChange={(event) => setCustomerName(event.target.value)} />
                            )}
                        </>
                    )}

                    {orderId && order.isPending ? (
                        <EmptyState state="loading" title="Loading order" variant="plain" />
                    ) : orderId && order.isError ? (
                        <Alert tone="danger" title="Couldn't open this order">
                            {errorMessage(order.error)}
                        </Alert>
                    ) : !hasLines ? null : (
                        <div className="flex flex-col divide-y divide-secondary">
                            {savedItems.map((item) => (
                                <OrderLine
                                    key={item.id}
                                    name={item.variantName ? `${item.name} (${item.variantName})` : item.name}
                                    notes={item.status === "PENDING" ? "Saved, not sent to kitchen yet" : (item.note ?? undefined)}
                                    veg={(menu.data?.find((dish) => dish.id === item.menuItemId)?.isVeg ?? true) ? "veg" : "non-veg"}
                                    quantity={item.quantity}
                                    price={item.lineSubtotal}
                                    status={item.status === "PENDING" && canAddItems ? "open" : item.status === "VOID" ? "void" : "sent"}
                                    sentAt={item.kotNumber ? `${formatClock(kotTimes.get(item.kotNumber) ?? current!.createdAt)} · KOT ${item.kotNumber}` : "—"}
                                    onQuantityChange={(quantity) => current && actions.updateItem.mutate({ orderId: current.id, itemId: item.id, quantity }, { onError: (error) => setActionError(errorMessage(error)) })}
                                    onRemove={() => current && actions.removeItem.mutate({ orderId: current.id, itemId: item.id }, { onError: (error) => setActionError(errorMessage(error)) })}
                                />
                            ))}
                            {cart.map((line) => (
                                <OrderLine
                                    key={line.key}
                                    name={line.name}
                                    notes="New, not saved"
                                    veg={line.isVeg ? "veg" : "non-veg"}
                                    quantity={line.quantity}
                                    price={line.unitPrice * line.quantity}
                                    status="open"
                                    onQuantityChange={(quantity) => setCartQuantity(line.key, quantity)}
                                    onRemove={() => setCartQuantity(line.key, 0)}
                                />
                            ))}
                        </div>
                    )}
                </section>

                {actionError && (
                    <Alert tone="danger" title="Not done">
                        {actionError}
                    </Alert>
                )}

                {isClosed ? (
                    <Alert tone={current!.status === "COMPLETED" ? "success" : "warning"} title={current!.status === "COMPLETED" ? "Paid in full" : "Order cancelled"} action={<Button variant="secondary" size="sm" onClick={startNewOrder}>New order</Button>}>
                        {current!.status === "COMPLETED" ? `${current!.invoiceNumber ? `Invoice ${current!.invoiceNumber}. ` : ""}The table is free again.` : "This order can't be changed."}
                    </Alert>
                ) : (
                    <div className="[&_.rds-summary]:max-w-none!">
                        <OrderSummary
                            title={isBilled ? "Bill" : "Current order"}
                            meta={current?.paymentStatus === "PARTIALLY_PAID" ? "Part paid" : undefined}
                            rows={summaryRows}
                            total={total}
                            totalLabel={bill && bill.amountPaid > 0 ? "Balance due" : "Total payable"}
                            emptyText="Tap a dish to start the order"
                            actionLabel={isBilled ? "Take payment" : "Bill & pay"}
                            onAction={() => void openPayment()}
                        >
                            {!isBilled && (
                                <div className="grid grid-cols-2 gap-2">
                                    <Button variant="secondary" icon="note" disabled={busy || cart.length === 0} loading={actions.create.isPending && actions.create.variables?.action === "HOLD"} onClick={() => void save(false)}>
                                        Save
                                    </Button>
                                    <Button
                                        variant="secondary"
                                        icon="printer"
                                        disabled={busy || (cart.length === 0 && pendingCount === 0)}
                                        loading={actions.sendKot.isPending || (actions.addItems.isPending && actions.addItems.variables?.sendKot) || (actions.create.isPending && actions.create.variables?.action === "KOT")}
                                        onClick={() => void save(true)}
                                    >
                                        Send KOT
                                    </Button>
                                </div>
                            )}
                        </OrderSummary>
                    </div>
                )}
            </aside>

            <PaymentDialog
                isOpen={paying && Boolean(current)}
                onClose={() => setPaying(false)}
                balanceDue={current?.bill.balanceDue ?? 0}
                title={isBilled ? "Take payment" : "Bill & pay"}
                isSubmitting={actions.bill.isPending || actions.pay.isPending}
                error={paying ? actionError : null}
                onConfirm={(payment) => void recordPayment(payment)}
            />
        </div>
    );
};
