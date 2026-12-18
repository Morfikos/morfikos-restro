import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { Alert, Badge, Button, ChipSelect, EmptyState, OrderLine, Select, Tabs, TextField, Toast, Toggle } from "@morfikos/design-system";
import {
    DEFAULT_SETTINGS,
    errorCode,
    errorMessage,
    type GuestMatch,
    useBestsellers,
    useBill,
    useGuestLookup,
    useMenu,
    useOrder,
    usePosActions,
    usePosSettings,
    useRunningOrders,
    useTables,
} from "../api";
import { MANAGER_ROLES, usePos } from "../context";
import { type DiscountInput, calculateBill, rupees, toPaise } from "../pricing";
import { usePrinting, whatsappBillLink } from "../printing";
import { type Draft, deleteDraft, loadDrafts, loadRecent, rememberRecent, saveDraft } from "../storage";
import type { BillView, CartLine, DeliveryApp, KotTicket, MenuItem, OrderDetail, OrderType, PaymentMethod } from "../types";
import { BillsDialog } from "./bills-dialog";
import { MenuPanel, canSell } from "./menu-panel";
import { MoveMergeDialog } from "./move-merge-dialog";
import { OptionsDialog } from "./options-dialog";
import { PaymentSection, type SplitAmounts } from "./payment-section";
import { PinDialog, WaitForManagerDialog } from "./pin-dialog";
import { SettingsDialog } from "./settings-dialog";

/** What the PIN dialog returns when the cashier taps "Ask manager". */
const ASK_MANAGER = "__ask_manager__";

/** "Counter / walk-in" in the table picker. */
const COUNTER = "counter";
const EMPTY_SPLIT: SplitAmounts = { cash: "", upi: "", card: "" };
/** Where a parcel order came from: the counter, or a delivery app / own delivery. */
type ParcelFrom = "counter" | DeliveryApp;
const PARCEL_FROM = [
    { value: "counter", label: "Counter" },
    { value: "swiggy", label: "Swiggy" },
    { value: "zomato", label: "Zomato" },
    { value: "own", label: "Own delivery" },
];
const APP_LABEL: Record<DeliveryApp, string> = { swiggy: "Swiggy", zomato: "Zomato", own: "Own delivery" };
/** Reason stored with a discount given at the counter (the API requires one). */
const COUNTER_DISCOUNT_REASON = "COUNTER";
/** GST shown on an empty bill (the usual restaurant rate). */
const DEFAULT_GST_RATE = 5;

interface ToastMessage {
    id: number;
    title: string;
    description?: string;
    tone?: "success" | "danger";
    action?: { label: string; onClick: () => void };
}

/**
 * Clock time, e.g. "12:41".
 *
 * @param iso - The time.
 * @returns The time.
 */
function clock(iso: string): string {
    return new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false });
}

/**
 * The POS billing counter, as in the "Owner · POS billing counter" design:
 * the menu on the left, and on the right the bill panel in this order:
 * order type and table → customer → items → totals → payment → actions
 * (pinned). `?order=<id>` opens an order; `?table=<id>` starts one for a table.
 */
export const PosBillingPage = () => {
    const pos = usePos();
    const { branchId, role, organizationId, stickyTop } = pos;
    const [params, setParams] = useSearchParams();
    const actions = usePosActions();

    const menu = useMenu();
    const tables = useTables();
    const running = useRunningOrders();
    const settingsQuery = usePosSettings();
    const bestsellers = useBestsellers();
    const settings = settingsQuery.data ?? DEFAULT_SETTINGS;
    const printing = usePrinting(settings);
    const isManager = MANAGER_ROLES.includes(role);

    // ── The order being punched ─────────────────────────────────────────
    const [orderId, setOrderId] = useState<string | null>(params.get("order"));
    const order = useOrder(orderId);
    const current: OrderDetail | undefined = orderId ? order.data : undefined;
    const billRefId = current?.billRef && current.billRef.status === "open" ? current.billRef.id : null;
    const bill = useBill(billRefId);
    const isBilled = current?.status === "BILLED";
    const isClosed = current ? current.status === "COMPLETED" || current.status === "CANCELLED" : false;

    const [orderType, setOrderType] = useState<OrderType>("DINE_IN");
    const [parcelFrom, setParcelFrom] = useState<ParcelFrom>("counter");
    const [tableId, setTableId] = useState(COUNTER);
    const [customerName, setCustomerName] = useState("");
    const [phone, setPhone] = useState("");
    const [orderNote, setOrderNote] = useState("");
    const [cart, setCart] = useState<CartLine[]>([]);
    const [noteOpen, setNoteOpen] = useState<string | null>(null);
    const [customOpen, setCustomOpen] = useState(false);
    const [customName, setCustomName] = useState("");
    const [customPrice, setCustomPrice] = useState("");
    const [discountText, setDiscountText] = useState("");
    const [serviceOn, setServiceOn] = useState(true);
    const [voiding, setVoiding] = useState<string | null>(null);
    const [voidReason, setVoidReason] = useState("");

    // ── Payment ─────────────────────────────────────────────────────────
    const [method, setMethod] = useState<PaymentMethod>("cash");
    const [cashReceived, setCashReceived] = useState("");
    const [reference, setReference] = useState("");
    const [split, setSplit] = useState<SplitAmounts>(EMPTY_SPLIT);
    const [tip, setTip] = useState("");

    // ── Screen state ────────────────────────────────────────────────────
    const [busy, setBusy] = useState<string | null>(null);
    const [panelError, setPanelError] = useState<string | null>(null);
    const [toasts, setToasts] = useState<ToastMessage[]>([]);
    const [optionsItem, setOptionsItem] = useState<MenuItem | null>(null);
    const [billsOpen, setBillsOpen] = useState(false);
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [moveOpen, setMoveOpen] = useState(false);
    const [drafts, setDrafts] = useState<Draft[]>(() => loadDrafts(branchId));
    const [recentIds, setRecentIds] = useState<string[]>(() => loadRecent(branchId));
    const [pin, setPin] = useState<{ message: string; error: string | null; resolve: (pin: string | null) => void } | null>(null);
    /** Title of an "Ask manager" request we're waiting on. */
    const [waiting, setWaiting] = useState<string | null>(null);
    const cancelWait = useRef<(() => void) | null>(null);
    const toastId = useRef(0);

    const isParcel = orderType !== "DINE_IN";
    /** The type saved on the order: a parcel from an app or own delivery is a delivery order. */
    const sendType: OrderType = orderType === "DINE_IN" ? "DINE_IN" : parcelFrom === "counter" ? "TAKEAWAY" : "DELIVERY";
    const deliveryApp: DeliveryApp | undefined = sendType === "DELIVERY" ? (parcelFrom as DeliveryApp) : undefined;
    /** Guests of delivery apps don't share their phone. */
    const phoneRequired = isParcel && settings.phoneRequiredForParcel && parcelFrom !== "swiggy" && parcelFrom !== "zomato";
    const tipPaise = Number(tip) > 0 ? toPaise(Number(tip)) : 0;
    const phoneDigits = phone.replace(/\D/g, "");
    const guest = useGuestLookup(phoneDigits);
    const discountRupees = Number(discountText) > 0 ? Number(discountText) : 0;
    const discount: DiscountInput | null = discountRupees > 0 ? { type: "flat", value: discountRupees, reasonCode: COUNTER_DISCOUNT_REASON } : null;

    const notify = (message: Omit<ToastMessage, "id">) => {
        const id = ++toastId.current;
        setToasts((list) => [...list.slice(-2), { ...message, id }]);
        setTimeout(() => setToasts((list) => list.filter((toast) => toast.id !== id)), message.action ? 15_000 : 6000);
    };

    // Keep ?order= in the URL in step, so a refresh keeps the order open.
    useEffect(() => {
        const next = new URLSearchParams(params);
        if (orderId) next.set("order", orderId);
        else next.delete("order");
        next.delete("table");
        if (next.toString() !== params.toString()) setParams(next, { replace: true });
        // Runs only when the order changes.
    }, [orderId]);

    // Opening a table from the floor: its order, or a new order for it.
    useEffect(() => {
        const wanted = params.get("table");
        if (!wanted || !tables.data) return;
        const table = tables.data.find((entry) => entry.id === wanted);
        if (table?.activeOrder) openOrder(table.activeOrder.id);
        else if (table) {
            setOrderType("DINE_IN");
            setTableId(table.id);
        }
        // Runs once the tables load.
    }, [tables.data]);

    // Fill the panel from an order when it loads.
    useEffect(() => {
        if (!current) return;
        setOrderType(current.orderType === "DINE_IN" ? "DINE_IN" : "TAKEAWAY");
        setParcelFrom(current.orderType === "DELIVERY" ? (current.deliveryApp ?? "own") : "counter");
        setTableId(current.table?.id ?? COUNTER);
        setCustomerName(current.customerName ?? "");
        setPhone((current.customerPhone ?? "").replace(/^\+91/, ""));
        setOrderNote(current.note ?? "");
        // Refills only when another order opens.
    }, [current?.id]);

    // Returning guest: fill in their name.
    useEffect(() => {
        if (guest.data?.name && !customerName) setCustomerName(guest.data.name);
        // Runs only when a guest is found.
    }, [guest.data?.id]);

    /** Starts a fresh order (keeps the order type). */
    const resetPanel = () => {
        setOrderId(null);
        setTableId(COUNTER);
        setCustomerName("");
        setPhone("");
        setOrderNote("");
        setCart([]);
        setDiscountText("");
        setServiceOn(true);
        setCashReceived("");
        setReference("");
        setSplit(EMPTY_SPLIT);
        setTip("");
        setParcelFrom("counter");
        setPanelError(null);
        setNoteOpen(null);
        setCustomOpen(false);
        setVoiding(null);
    };

    /** Opens a saved order in the panel. */
    function openOrder(id: string) {
        resetPanel();
        setOrderId(id);
    }

    // ── Cart ────────────────────────────────────────────────────────────
    const addLine = (line: Omit<CartLine, "key" | "note">) => {
        setPanelError(null);
        setCart((lines) => {
            const same = lines.find(
                (entry) =>
                    entry.menuItemId === line.menuItemId &&
                    entry.menuItemId !== null &&
                    entry.variantId === line.variantId &&
                    (entry.addonIds ?? []).join() === (line.addonIds ?? []).join() &&
                    !entry.note,
            );
            return same
                ? lines.map((entry) => (entry === same ? { ...entry, quantity: entry.quantity + line.quantity } : entry))
                : [...lines, { ...line, key: `${Date.now()}-${Math.random().toString(36).slice(2)}`, note: "" }];
        });
        if (line.menuItemId) setRecentIds(rememberRecent(branchId, line.menuItemId));
    };

    const addDish = (item: MenuItem) => {
        if (isClosed) resetPanel();
        else if (isBilled) {
            notify({ title: "This bill is already printed", description: "Settle it first, or start a new order from Bills.", tone: "danger" });
            return;
        }
        if (!canSell(item, isParcel)) return;
        if (item.variants.length > 0 || item.addons.length > 0) {
            setOptionsItem(item);
            return;
        }
        addLine({ menuItemId: item.id, name: item.name, isVeg: item.isVeg, unitPrice: item.price ?? 0, gstRate: item.gst, quantity: 1 });
    };

    const addCustom = () => {
        const price = Number(customPrice);
        if (!customName.trim() || !(price >= 0) || customPrice === "") return;
        addLine({ menuItemId: null, name: customName.trim(), isVeg: true, unitPrice: price, gstRate: settings.customItemGstRate, quantity: 1 });
        setCustomName("");
        setCustomPrice("");
        setCustomOpen(false);
    };

    const updateCart = (key: string, changes: Partial<CartLine>) => setCart((lines) => lines.map((line) => (line.key === key ? { ...line, ...changes } : line)));
    const removeCart = (key: string) => setCart((lines) => lines.filter((line) => line.key !== key));

    const cartQuantities = useMemo(() => {
        const map = new Map<string, number>();
        for (const line of cart) if (line.menuItemId) map.set(line.menuItemId, (map.get(line.menuItemId) ?? 0) + line.quantity);
        return map;
    }, [cart]);

    // ── Totals ──────────────────────────────────────────────────────────
    const savedItems = current?.items ?? [];
    const liveItems = savedItems.filter((item) => item.status !== "VOID");
    const pendingSaved = savedItems.filter((item) => item.status === "PENDING");
    const unsentCount = cart.length + pendingSaved.length;
    const serviceRate = !isParcel && serviceOn ? settings.serviceChargeRate : 0;

    const preview = calculateBill({
        lines: [
            ...liveItems.map((item) => ({ subtotalPaise: toPaise(item.lineSubtotal), gstRate: item.gstRate })),
            ...cart.map((line) => ({ subtotalPaise: toPaise(line.unitPrice * line.quantity), gstRate: line.gstRate })),
        ],
        discount,
        serviceChargeRate: serviceRate,
        roundOff: settings.roundOff,
    });

    const serverBill: BillView | undefined = isBilled ? bill.data : undefined;
    const totals = serverBill
        ? {
              subtotalPaise: serverBill.subtotalPaise,
              discountPaise: serverBill.discountPaise,
              serviceChargePaise: serverBill.serviceChargePaise,
              taxLines: (serverBill.taxBreakdown ?? []).map((entry) => ({ rate: entry.rate, cgstPaise: entry.cgstPaise, sgstPaise: entry.sgstPaise })),
              taxPaise: serverBill.taxPaise,
              roundOffPaise: serverBill.roundOffPaise,
              totalPaise: serverBill.totalPaise,
          }
        : preview;
    const taxLines = totals.taxLines.length > 0 ? totals.taxLines : [{ rate: DEFAULT_GST_RATE, cgstPaise: 0, sgstPaise: 0 }];
    const duePaise = serverBill ? serverBill.remainingPaise : preview.totalPaise;
    const hasItems = liveItems.length > 0 || cart.length > 0;
    const billsCount = (running.data?.length ?? 0) + drafts.length;

    // ── Server steps ────────────────────────────────────────────────────
    /** Asks a manager for their PIN; resolves null if cancelled. */
    const askPin = (message: string, error: string | null = null) => new Promise<string | null>((resolve) => setPin({ message, error, resolve }));

    /**
     * "Ask manager": sends the request to Shift control and waits for the
     * answer (the API applies it when approved).
     *
     * @param body - The approval request.
     * @throws Error When rejected, cancelled or it couldn't be applied.
     */
    const waitForManager = async (body: Record<string, unknown>) => {
        const request = await actions.askManager({ branchId, ...body });
        setWaiting(request.title);
        try {
            for (;;) {
                const cancelled = await new Promise<boolean>((resolve) => {
                    const timer = window.setTimeout(() => resolve(false), 2500);
                    cancelWait.current = () => {
                        window.clearTimeout(timer);
                        resolve(true);
                    };
                });
                if (cancelled) {
                    await actions.cancelApproval(request.id).catch(() => undefined);
                    throw new Error("Request cancelled");
                }
                const answer = await actions.getApproval(request.id);
                if (answer.status === "approved") return answer;
                if (answer.status === "rejected") throw new Error(`${answer.decidedBy ?? "The manager"} didn’t approve it: ${answer.title}`);
                if (answer.status === "failed") throw new Error(answer.error ?? "Approved, but it couldn’t be applied");
                if (answer.status === "cancelled") throw new Error("Request cancelled");
            }
        } finally {
            setWaiting(null);
            cancelWait.current = null;
        }
    };

    /** Shows a printing problem (the print went to this device instead). */
    const warnPrint = (warning: string | null) => warning && notify({ title: "Printed on this device", description: warning, tone: "danger" });

    /**
     * Saves the cart: creates the order or adds to it, and sends a KOT.
     *
     * @param sendKot - Send everything unsent to the kitchen.
     * @param print - Print the new KOT if the branch prints automatically.
     * @returns The saved order.
     */
    const saveOrder = async (sendKot: boolean, print = true): Promise<OrderDetail> => {
        if (!hasItems) throw new Error("Add at least one dish first");
        if (phoneRequired && phoneDigits.length !== 10) throw new Error("Enter the guest's 10-digit phone for parcel orders");
        if (phoneDigits && phoneDigits.length !== 10) throw new Error("Phone number must be 10 digits");

        const customerPhone = phoneDigits ? `+91${phoneDigits}` : undefined;
        let result: { order: OrderDetail; kot: KotTicket | null };

        if (!current) {
            result = await actions.createOrder({
                orderType: sendType,
                deliveryApp,
                tableId: orderType === "DINE_IN" && tableId !== COUNTER ? tableId : undefined,
                // Guests seated from the live floor (?guests=).
                guestCount: Number(params.get("guests")) || undefined,
                customerName: customerName.trim() || undefined,
                customerPhone,
                note: orderNote.trim() || undefined,
                lines: cart,
                sendKot,
            });
        } else {
            const changes = {
                ...((current.customerName ?? "") !== customerName.trim() && { customerName: customerName.trim() || null }),
                ...((current.customerPhone ?? "") !== (customerPhone ?? "") && { customerPhone: customerPhone ?? null }),
                ...((current.note ?? "") !== orderNote.trim() && { note: orderNote.trim() || null }),
            };
            if (Object.keys(changes).length > 0) await actions.updateOrder(current.id, changes);

            if (cart.length > 0) result = await actions.addItems(current.id, cart, sendKot);
            else if (sendKot && pendingSaved.length > 0) result = await actions.sendKot(current.id);
            else result = { order: await actions.getOrder(current.id), kot: null };
        }

        setCart([]);
        setOrderId(result.order.id);
        if (result.kot && print && settings.autoPrintKot) warnPrint(await printing.kot(result.order, result.kot));
        return result.order;
    };

    /**
     * Makes sure the order has an open bill with the service charge and
     * discount applied (asking for a manager PIN above the cashier's limit).
     *
     * @param saved - The order.
     * @returns The bill.
     */
    const ensureBill = async (saved: OrderDetail): Promise<BillView> => {
        let billId = saved.billRef && saved.billRef.status === "open" ? saved.billRef.id : null;

        if (!billId) {
            let guestId: string | undefined;
            if (phoneDigits.length === 10) {
                try {
                    guestId = (await actions.findOrCreateGuest({ organizationId, phone: `+91${phoneDigits}`, name: customerName.trim() || undefined })).id;
                } catch {
                    // Loyalty is a bonus; bill without it if the guest can't be saved.
                }
            }
            billId = (await actions.createBill(saved.id, guestId)).id;
        }

        let view = await actions.getBill(billId);
        const wantRate = saved.orderType === "DINE_IN" ? serviceRate : 0;
        if ((view.serviceChargeRate ?? 0) !== wantRate) view = await actions.setServiceCharge(billId, wantRate);

        if (discount && !view.discount) {
            const body = { type: "flat" as const, value: toPaise(discount.value), reasonCode: discount.reasonCode };
            try {
                await actions.applyDiscount(billId, body);
            } catch (caught) {
                if (errorCode(caught) !== "MANAGER_APPROVAL_REQUIRED") throw caught;
                let message = errorMessage(caught);
                let pinError: string | null = null;
                for (;;) {
                    const managerPin = await askPin(message, pinError);
                    if (!managerPin) throw new Error("The discount needs a manager's approval");
                    if (managerPin === ASK_MANAGER) {
                        setPin(null);
                        await waitForManager({ kind: "discount", billId, discount: { type: body.type, value: body.value, ...(body.reasonCode && { reasonCode: body.reasonCode }) }, reason: discount.reasonCode || "Discount for the guest" });
                        break;
                    }
                    try {
                        await actions.applyDiscount(billId, { ...body, managerPin });
                        break;
                    } catch (retry) {
                        if (errorCode(retry) !== "INVALID_MANAGER_PIN") throw retry;
                        message = "Try again, or ask another manager.";
                        pinError = errorMessage(retry);
                    }
                }
                setPin(null);
            }
            view = await actions.getBill(billId);
        }

        actions.refresh(saved.id);
        return view;
    };

    /**
     * Records the payment for the bill with the chosen method.
     *
     * @param view - The open bill.
     * @returns The bill after payment (settled when fully paid).
     */
    const collect = async (view: BillView): Promise<BillView> => {
        const due = view.remainingPaise;
        if (due <= 0) return view;
        const key = (suffix: string) => `${view.id}-${suffix}-${due}`;

        // A tip rides on the (first) payment; it isn't part of the bill.
        const withTip = tipPaise > 0 ? { tipPaise } : {};
        if (method === "cash") {
            const tendered = cashReceived === "" ? due + tipPaise : toPaise(Number(cashReceived));
            if (tendered < due + tipPaise) throw new Error(`Cash received is ${rupees(due + tipPaise - tendered)} short${tipPaise ? " (bill + tip)" : ""}`);
            await actions.recordPayment(view.id, { method: "cash", amountPaise: due, tenderedPaise: Math.max(due, tendered - tipPaise), idempotencyKey: key("cash"), ...withTip });
        } else if (method === "upi" || method === "card") {
            await actions.recordPayment(view.id, { method, amountPaise: due, ...(reference.trim() && { reference: reference.trim() }), idempotencyKey: key(method), ...withTip });
        } else {
            const parts = (["cash", "upi", "card"] as const).map((part) => ({ part, paise: toPaise(Number(split[part] || 0)) })).filter((entry) => entry.paise > 0);
            const sum = parts.reduce((total, entry) => total + entry.paise, 0);
            if (sum !== due) throw new Error(`Split adds up to ${rupees(sum)}; the bill is ${rupees(due)}`);
            for (const [index, { part, paise }] of parts.entries()) await actions.recordPayment(view.id, { method: part, amountPaise: paise, idempotencyKey: key(part), ...(index === 0 ? withTip : {}) });
        }

        return actions.getBill(view.id);
    };

    /** Prints (unless told not to), tells the cashier, offers WhatsApp, and starts the next order. */
    const finish = async (view: BillView, orderIdDone: string, print: boolean) => {
        const done = await actions.getOrder(orderIdDone);
        if (print) warnPrint(await printing.bill(done, view));
        const change = view.payments.reduce((sum, payment) => sum + (payment.changePaise ?? 0), 0);
        const whatsapp = whatsappBillLink(done, view);
        notify({
            title: `Paid ${rupees(view.totalPaise)}${view.invoice ? ` · ${view.invoice.invoiceNumber}` : ""}`,
            description: change > 0 ? `Give back ${rupees(change)} change.` : done.table ? `Table ${done.table.name} is free again.` : "Ready for the next order.",
            tone: "success",
            ...(whatsapp && { action: { label: "WhatsApp the bill", onClick: () => window.open(whatsapp, "_blank", "noopener") } }),
        });
        resetPanel();
    };

    /** Runs one button's work with a spinner and error message. */
    const run = async (name: string, work: () => Promise<void>) => {
        setBusy(name);
        setPanelError(null);
        try {
            await work();
        } catch (caught) {
            setPanelError(errorMessage(caught));
            setPin(null);
        } finally {
            setBusy(null);
        }
    };

    // ── Buttons ─────────────────────────────────────────────────────────
    const onKot = () =>
        run("kot", async () => {
            const saved = await saveOrder(true);
            notify({ title: `KOT ${saved.kots[saved.kots.length - 1]?.kotNumber ?? ""} sent to the kitchen`, description: saved.table ? `Table ${saved.table.name}` : saved.orderNumber, tone: "success" });
            resetPanel();
        });

    const onHold = () =>
        run("hold", async () => {
            const saved = await saveOrder(false);
            notify({ title: "Bill held", description: `${saved.table ? `Table ${saved.table.name} · ` : ""}Resume it from Bills.` });
            resetPanel();
        });

    const onSaveDraft = () => {
        if (current) return void onHold();
        if (cart.length === 0) return;
        const draft: Draft = { id: `${Date.now()}`, savedAt: new Date().toISOString(), orderType: sendType, deliveryApp: deliveryApp ?? null, tableId, customerName, phone, orderNote, lines: cart };
        saveDraft(branchId, draft);
        setDrafts(loadDrafts(branchId));
        notify({ title: "Draft saved on this device", description: "Find it in Bills → Held & drafts." });
        resetPanel();
    };

    const onBill = () =>
        run("bill", async () => {
            const saved = isBilled && current ? current : await saveOrder(false);
            const view = await ensureBill(saved);
            warnPrint(await printing.bill(await actions.getOrder(saved.id), view));
            setOrderId(saved.id);
            notify({ title: `Bill printed · ${rupees(view.totalPaise)}`, description: "Take the payment now or when the guest is ready." });
        });

    const onKotBill = (print: boolean, name: string) =>
        run(name, async () => {
            const saved = current && isBilled ? current : await saveOrder(true, print);
            const view = await ensureBill(saved);
            const paid = await collect(view);
            if (paid.status === "settled") await finish(paid, saved.id, print);
            else {
                setOrderId(saved.id);
                notify({ title: `Part paid · ${rupees(paid.remainingPaise)} left`, description: "Take the rest to settle the bill." });
            }
        });

    const onReprintKot = () => current && void run("reprint", async () => void warnPrint(await printing.kot(current)));

    const onTableChange = (value: string) => {
        const table = tables.data?.find((entry) => entry.id === value);
        if (table?.activeOrder && table.activeOrder.id !== orderId) {
            const keepCart = cart;
            openOrder(table.activeOrder.id);
            setCart(keepCart);
            return;
        }
        if (current) {
            // A different free table for a saved order: move it there.
            if (table && current.table?.id !== table.id) void run("move", () => actions.transferOrder(current.id, table.id, false));
            return;
        }
        setTableId(value);
    };

    /** Voids (or comps) a sent item; above the person's rights a manager approves by PIN or from Shift control. */
    const voidItem = (itemId: string, comp = false) =>
        run(comp ? "comp" : "void", async () => {
            if (!current) return;
            const reason = comp ? `Comp · ${voidReason.trim()}` : voidReason.trim();
            if (comp && !isManager) {
                await waitForManager({ kind: "comp", orderId: current.id, itemId, reason: voidReason.trim() });
            } else {
                try {
                    await actions.removeItem(current.id, itemId, reason);
                } catch (caught) {
                    if (errorCode(caught) !== "FORBIDDEN") throw caught;
                    let message = errorMessage(caught);
                    let pinError: string | null = null;
                    for (;;) {
                        const managerPin = await askPin(message, pinError);
                        if (!managerPin) throw new Error("Voiding this needs a manager's approval");
                        if (managerPin === ASK_MANAGER) {
                            setPin(null);
                            await waitForManager({ kind: comp ? "comp" : "void", orderId: current.id, itemId, reason: voidReason.trim() });
                            break;
                        }
                        try {
                            await actions.removeItem(current.id, itemId, reason, managerPin);
                            break;
                        } catch (retry) {
                            if (errorCode(retry) !== "FORBIDDEN") throw retry;
                            message = "Try again, or ask another manager.";
                            pinError = errorMessage(retry);
                        }
                    }
                    setPin(null);
                }
            }
            actions.refresh(current.id);
            setVoiding(null);
            setVoidReason("");
            notify({ title: comp ? "Item comped" : "Item voided", description: "Taken off the bill", tone: "success" });
        });

    /** Reprints a settled bill (from Bills → Settled today). */
    const reprintSettled = async (id: string) => {
        const done = await actions.getOrder(id);
        if (!done.billRef) throw new Error("This order has no bill to print");
        warnPrint(await printing.bill(done, await actions.getBill(done.billRef.id)));
    };

    /** Opens WhatsApp with a settled bill. */
    const whatsappSettled = async (id: string) => {
        const done = await actions.getOrder(id);
        if (!done.billRef) throw new Error("This order has no bill");
        const link = whatsappBillLink(done, await actions.getBill(done.billRef.id));
        if (!link) throw new Error("This order has no phone number");
        window.open(link, "_blank", "noopener");
    };

    // ── Render ──────────────────────────────────────────────────────────
    const tableOptions = [
        { value: COUNTER, label: "Counter / walk-in" },
        ...(tables.data ?? []).map((table) => ({
            value: table.id,
            label:
                table.currentStatus === "available"
                    ? `${table.name} · free · ${table.seats} seats`
                    : `${table.name} · ${table.currentStatus === "billed" ? "bill ready" : "running"} · ${rupees(toPaise(table.activeOrder?.runningAmount ?? 0))}`,
        })),
    ];

    const primaryLabel = isBilled ? `Settle · ${rupees(duePaise)}` : `KOT & bill · ${rupees(totals.totalPaise)}`;
    const blocked = Boolean(busy);

    const sentLabel = (item: OrderDetail["items"][number]) => {
        if (!item.kotNumber) return "—";
        const sentAt = clock(current?.kots.find((kot) => kot.kotNumber === item.kotNumber)?.createdAt ?? current!.createdAt);
        return `${sentAt} · KOT ${item.kotNumber}${item.kitchenReadyAt ? ` · ready ${clock(item.kitchenReadyAt)}` : ""}`;
    };

    return (
        <div className="grid gap-6 p-6 lg:grid-cols-[minmax(0,1fr)_400px] lg:p-8 xl:grid-cols-[minmax(0,1fr)_420px]">
            <MenuPanel
                menu={menu.data}
                isLoading={menu.isPending}
                error={menu.error}
                onRetry={() => void menu.refetch()}
                bestsellers={bestsellers.data}
                recentIds={recentIds}
                cartQuantities={cartQuantities}
                isParcel={isParcel}
                billsCount={billsCount}
                onAdd={addDish}
                onOpenBills={() => setBillsOpen(true)}
                onOpenSettings={() => setSettingsOpen(true)}
            />

            {/* Bill panel */}
            <aside
                className="flex flex-col overflow-hidden rounded-xl border border-secondary bg-primary shadow-sm lg:sticky lg:self-start"
                style={{ top: stickyTop + 24, height: `calc(100dvh - ${stickyTop + 48}px)`, minHeight: 560 }}
                aria-label="Bill"
            >
                <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
                    <Tabs
                        variant="soft"
                        fill
                        value={orderType}
                        onChange={(value: string) => !current && setOrderType(value as OrderType)}
                        items={[
                            { value: "DINE_IN", label: "Dine-in" },
                            { value: "TAKEAWAY", label: "Pickup / Parcel" },
                        ]}
                    />
                    <p className="-mt-2 text-xs text-tertiary">
                        {current
                            ? `${current.orderNumber} · ${isBilled ? "bill printed" : isClosed ? "closed" : "running"}`
                            : isParcel
                              ? "Takeaway and fast counter pickup orders"
                              : "Table and counter seating orders in the café"}
                        {current?.orderType === "DELIVERY" ? ` · ${APP_LABEL[current.deliveryApp ?? "own"]}` : ""}
                    </p>

                    {isParcel && !current && (
                        <ChipSelect size="sm" label="Order from" items={PARCEL_FROM} value={parcelFrom} onChange={(value: ParcelFrom) => setParcelFrom(value)} />
                    )}

                    {!isParcel && (
                        <div className="flex items-end gap-2">
                            <div className="min-w-0 flex-1">
                                <Select label="Counter / table" options={tableOptions} value={tableId} onChange={onTableChange} disabled={isClosed} />
                            </div>
                            <Button variant="secondary" icon="arrow-right" disabled={!current?.table || isClosed || blocked} onClick={() => setMoveOpen(true)}>
                                Move / merge
                            </Button>
                        </div>
                    )}

                    <div className="grid grid-cols-2 gap-3">
                        <TextField label="Customer name" placeholder={isParcel ? "Name for the order" : "Optional"} value={customerName} onChange={(event) => setCustomerName(event.target.value)} />
                        <TextField
                            label="Phone"
                            prefix="+91"
                            inputMode="numeric"
                            placeholder="10-digit phone"
                            value={phone}
                            required={phoneRequired}
                            onChange={(event) => setPhone(event.target.value.replace(/\D/g, "").slice(0, 10))}
                        />
                    </div>
                    {guest.data && <GuestHint guest={guest.data} />}

                    {/* Items */}
                    <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold tracking-widest text-tertiary uppercase">Items ({liveItems.length + cart.length})</span>
                        <span className="flex gap-2">
                            {(hasItems || current) && (
                                <Button size="sm" variant="ghost" onClick={resetPanel} disabled={blocked}>
                                    Clear bill
                                </Button>
                            )}
                            <Button size="sm" variant="secondary" icon="plus" disabled={isBilled} onClick={() => setCustomOpen((open) => !open)}>
                                Custom item
                            </Button>
                        </span>
                    </div>

                    {customOpen && (
                        <div className="flex flex-col gap-3 rounded-xl bg-secondary p-3">
                            <TextField label="Item name" placeholder="e.g. Extra chutney" value={customName} onChange={(event) => setCustomName(event.target.value)} />
                            <div className="flex items-end gap-2">
                                <div className="flex-1">
                                    <TextField label="Price" prefix="₹" inputMode="decimal" placeholder="40" value={customPrice} onChange={(event) => setCustomPrice(event.target.value.replace(/[^\d.]/g, ""))} />
                                </div>
                                <Button onClick={addCustom} disabled={!customName.trim() || customPrice === ""}>
                                    Add
                                </Button>
                            </div>
                        </div>
                    )}

                    {orderId && order.isPending ? (
                        <EmptyState state="loading" title="Opening the order" variant="plain" />
                    ) : !hasItems && !current ? (
                        <EmptyState icon="shopping-bag" title="Cart is empty" description="Tap a dish on the left or add a custom item." variant="dashed" />
                    ) : (
                        <div className="flex flex-col divide-y divide-secondary">
                            {savedItems.map((item) => (
                                <div key={item.id} className="flex flex-col">
                                    <OrderLine
                                        name={item.variantName ? `${item.name} (${item.variantName})` : item.name}
                                        notes={item.status === "PENDING" ? (item.note ? `${item.note} · not sent yet` : "Saved, not sent to kitchen yet") : (item.note ?? undefined)}
                                        veg={(menu.data?.find((dish) => dish.id === item.menuItemId)?.isVeg ?? true) ? "veg" : "non-veg"}
                                        quantity={item.quantity}
                                        price={item.lineSubtotal}
                                        status={item.status === "VOID" ? "void" : item.status === "PENDING" && current?.status === "OPEN" ? "open" : "sent"}
                                        sentAt={sentLabel(item)}
                                        onQuantityChange={(quantity) => current && void run("qty", () => actions.updateItem(current.id, item.id, { quantity }))}
                                        onRemove={() => current && void run("remove", () => actions.removeItem(current.id, item.id))}
                                    />
                                    {item.status === "SENT" && current?.status === "OPEN" && (
                                        <div className="-mt-1 pb-2 pl-7">
                                            {voiding === item.id ? (
                                                <div className="flex items-end gap-2">
                                                    <div className="flex-1">
                                                        <TextField placeholder="Reason, e.g. guest changed mind" aria-label="Void reason" value={voidReason} onChange={(event) => setVoidReason(event.target.value)} />
                                                    </div>
                                                    <Button size="sm" variant="secondary" loading={busy === "comp"} disabled={voidReason.trim().length < 3} onClick={() => void voidItem(item.id, true)}>
                                                        Comp
                                                    </Button>
                                                    <Button size="sm" variant="danger" loading={busy === "void"} disabled={voidReason.trim().length < 3} onClick={() => void voidItem(item.id)}>
                                                        Void
                                                    </Button>
                                                </div>
                                            ) : (
                                                <Button size="sm" variant="ghost" icon="x" onClick={() => setVoiding(item.id)}>
                                                    Void or comp
                                                </Button>
                                            )}
                                        </div>
                                    )}
                                </div>
                            ))}
                            {cart.map((line) => (
                                <div key={line.key} className="flex flex-col">
                                    <OrderLine
                                        name={line.name}
                                        notes={[line.detail, line.note].filter(Boolean).join(" · ") || undefined}
                                        veg={line.isVeg ? "veg" : "non-veg"}
                                        quantity={line.quantity}
                                        price={line.unitPrice * line.quantity}
                                        status="open"
                                        onQuantityChange={(quantity) => updateCart(line.key, { quantity })}
                                        onRemove={() => removeCart(line.key)}
                                    />
                                    <div className="-mt-1 pb-2 pl-7">
                                        {noteOpen === line.key ? (
                                            <TextField
                                                placeholder="e.g. less sugar, no onion"
                                                aria-label={`Note for ${line.name}`}
                                                value={line.note}
                                                autoFocus
                                                onChange={(event) => updateCart(line.key, { note: event.target.value })}
                                                onBlur={() => setNoteOpen(null)}
                                                onKeyDown={(event) => event.key === "Enter" && setNoteOpen(null)}
                                            />
                                        ) : (
                                            <Button size="sm" variant="ghost" icon="note" onClick={() => setNoteOpen(line.key)}>
                                                {line.note ? "Edit item note" : "Add item note"}
                                            </Button>
                                        )}
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}

                    <TextField label="Order / cooking note (optional)" placeholder="e.g. Pack chutney separately, urgent" value={orderNote} onChange={(event) => setOrderNote(event.target.value)} disabled={isClosed} />

                    {/* Totals */}
                    <div className="flex flex-col gap-2 border-t border-secondary pt-4 text-sm">
                        <Row label="Subtotal" value={rupees(totals.subtotalPaise)} />
                        <div className="flex items-center justify-between gap-2">
                            <span className="text-tertiary">Discount</span>
                            {serverBill ? (
                                <span className="text-success-primary tabular-nums">{totals.discountPaise > 0 ? `− ${rupees(totals.discountPaise)}` : "—"}</span>
                            ) : (
                                <div className="w-32">
                                    <TextField
                                        prefix="−₹"
                                        inputMode="decimal"
                                        placeholder="0"
                                        aria-label="Discount in rupees"
                                        value={discountText}
                                        disabled={!hasItems}
                                        error={discountRupees * 100 > preview.subtotalPaise && hasItems ? "Too much" : undefined}
                                        onChange={(event) => setDiscountText(event.target.value.replace(/[^\d.]/g, ""))}
                                    />
                                </div>
                            )}
                        </div>
                        {!isParcel && settings.serviceChargeRate > 0 && (
                            <div className="flex items-center justify-between gap-2">
                                <span className="text-tertiary">Service charge {serverBill?.serviceChargeRate ?? settings.serviceChargeRate}%</span>
                                <span className="flex items-center gap-3">
                                    {!serverBill && <Toggle label="Service charge" checked={serviceOn} onChange={setServiceOn} />}
                                    <span className="text-primary tabular-nums">{rupees(totals.serviceChargePaise, true)}</span>
                                </span>
                            </div>
                        )}
                        {taxLines.map((tax) => (
                            <div key={tax.rate} className="flex flex-col gap-2">
                                <Row label={`CGST ${tax.rate / 2}%`} value={rupees(tax.cgstPaise, true)} />
                                <Row label={`SGST ${tax.rate / 2}%`} value={rupees(tax.sgstPaise, true)} />
                            </div>
                        ))}
                        <Row label="Round-off" value={`${totals.roundOffPaise < 0 ? "−" : "+"} ${rupees(Math.abs(totals.roundOffPaise), true)}`} />
                        {serverBill && serverBill.paidPaise > 0 && <Row label="Paid" value={`− ${rupees(serverBill.paidPaise)}`} />}
                        <div className="flex items-baseline justify-between border-t border-secondary pt-3">
                            <span className="font-semibold text-primary">{serverBill && serverBill.paidPaise > 0 ? "Balance due" : "Total"}</span>
                            <span className="text-3xl font-semibold text-primary tabular-nums">{rupees(serverBill && serverBill.paidPaise > 0 ? duePaise : totals.totalPaise)}</span>
                        </div>
                    </div>

                    {!isClosed && (
                        <PaymentSection
                            method={method}
                            onMethodChange={setMethod}
                            duePaise={duePaise}
                            cashReceived={cashReceived}
                            onCashReceivedChange={setCashReceived}
                            reference={reference}
                            onReferenceChange={setReference}
                            split={split}
                            onSplitChange={setSplit}
                            tip={tip}
                            onTipChange={setTip}
                        />
                    )}
                </div>

                {/* Actions, pinned */}
                <div className="flex flex-col gap-2 border-t border-secondary p-5">
                    <span className="text-xs font-semibold tracking-widest text-tertiary uppercase">POS actions</span>
                    {panelError && (
                        <Alert tone="danger" title="Not done">
                            {panelError}
                        </Alert>
                    )}
                    {isClosed ? (
                        <Alert tone={current?.status === "COMPLETED" ? "success" : "warning"} title={current?.status === "COMPLETED" ? "Paid in full" : "Order cancelled"}>
                            {current?.status === "COMPLETED" ? "Reprint the bill from Bills → Settled today." : "This order can't be changed."}
                        </Alert>
                    ) : (
                        <>
                            <Button size="lg" block icon="printer" loading={busy === "kotbill"} disabled={!hasItems || blocked} onClick={() => void onKotBill(true, "kotbill")}>
                                {primaryLabel}
                            </Button>
                            <div className="grid grid-cols-2 gap-2">
                                <Button variant="secondary" icon="note" loading={busy === "kot"} disabled={unsentCount === 0 || isBilled || blocked} onClick={() => void onKot()}>
                                    {`KOT${unsentCount > 0 ? ` (${unsentCount})` : ""}`}
                                </Button>
                                <Button variant="secondary" icon="receipt" loading={busy === "bill"} disabled={!hasItems || blocked} onClick={() => void onBill()}>
                                    {isBilled ? "Reprint bill" : `Bill · ${rupees(totals.totalPaise)}`}
                                </Button>
                                <Button variant="secondary" icon="clock" loading={busy === "hold"} disabled={!hasItems || isBilled || blocked} onClick={() => void onHold()}>
                                    Hold bill
                                </Button>
                                <Button variant="secondary" icon="printer" loading={busy === "reprint"} disabled={!current?.kots.length || blocked} onClick={onReprintKot}>
                                    Reprint KOT
                                </Button>
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                                <Button variant="ghost" icon="download" disabled={!hasItems || isBilled || blocked} onClick={onSaveDraft}>
                                    Save draft
                                </Button>
                                <Button variant="ghost" icon="check" loading={busy === "settle"} disabled={!hasItems || blocked} onClick={() => void onKotBill(false, "settle")}>
                                    Settle, no print
                                </Button>
                            </div>
                        </>
                    )}
                </div>
            </aside>

            {/* Dialogs */}
            <OptionsDialog item={optionsItem} isParcel={isParcel} onClose={() => setOptionsItem(null)} onAdd={addLine} />
            <PinDialog
                isOpen={pin !== null}
                message={pin?.message ?? ""}
                error={pin?.error ?? null}
                isSubmitting={false}
                onClose={() => {
                    pin?.resolve(null);
                    setPin(null);
                }}
                onSubmit={(value) => {
                    pin?.resolve(value);
                    setPin((open) => (open ? { ...open, error: null } : open));
                }}
                onAskManager={() => {
                    pin?.resolve(ASK_MANAGER);
                    setPin(null);
                }}
            />
            <WaitForManagerDialog title={waiting} onCancel={() => cancelWait.current?.()} />
            <BillsDialog
                isOpen={billsOpen}
                onClose={() => setBillsOpen(false)}
                drafts={drafts}
                onReprint={reprintSettled}
                onWhatsApp={whatsappSettled}
                onResumeOrder={openOrder}
                onResumeDraft={(draft) => {
                    resetPanel();
                    setOrderType(draft.orderType === "DINE_IN" ? "DINE_IN" : "TAKEAWAY");
                    setParcelFrom(draft.orderType === "DELIVERY" ? (draft.deliveryApp ?? "own") : "counter");
                    setTableId(draft.tableId);
                    setCustomerName(draft.customerName);
                    setPhone(draft.phone);
                    setOrderNote(draft.orderNote);
                    setCart(draft.lines);
                    deleteDraft(branchId, draft.id);
                    setDrafts(loadDrafts(branchId));
                }}
                onDeleteDraft={(draftId) => {
                    deleteDraft(branchId, draftId);
                    setDrafts(loadDrafts(branchId));
                }}
            />
            <SettingsDialog isOpen={settingsOpen} onClose={() => setSettingsOpen(false)} settings={settings} canEdit={isManager} />
            {current && (
                <MoveMergeDialog
                    isOpen={moveOpen}
                    onClose={() => setMoveOpen(false)}
                    orderId={current.id}
                    fromTableId={current.table?.id ?? null}
                    fromTableName={current.table ? `Table ${current.table.name}` : "the counter"}
                    tables={tables.data ?? []}
                    onDone={({ movedToTableId, mergedIntoOrderId }) => {
                        if (mergedIntoOrderId) {
                            openOrder(mergedIntoOrderId);
                            notify({ title: "Bills merged", tone: "success" });
                        } else if (movedToTableId) {
                            setTableId(movedToTableId);
                            notify({ title: "Order moved", tone: "success" });
                        }
                    }}
                />
            )}

            {toasts.length > 0 && (
                <div className="fixed right-6 bottom-6 z-40 flex flex-col gap-2" aria-live="polite">
                    {toasts.map((toast) => (
                        <Toast
                            key={toast.id}
                            title={toast.title}
                            description={toast.description ?? null}
                            icon={toast.tone === "danger" ? "alert-circle" : "check-circle"}
                            tone={toast.tone}
                            actionLabel={toast.action?.label ?? null}
                            onAction={toast.action?.onClick}
                            onClose={() => setToasts((list) => list.filter((entry) => entry.id !== toast.id))}
                        />
                    ))}
                </div>
            )}
        </div>
    );
};

/** A label and amount in the totals. */
const Row = ({ label, value }: { label: string; value: string }) => (
    <div className="flex items-center justify-between gap-2">
        <span className="text-tertiary">{label}</span>
        <span className="text-primary tabular-nums">{value}</span>
    </div>
);

/** "Returning guest · 4 visits · 120 points". */
const GuestHint = ({ guest }: { guest: GuestMatch }) => (
    <div className="-mt-2 flex items-center gap-2 text-xs text-tertiary">
        <Badge tone="success" dot size="sm">
            {guest.totalVisits > 0 ? "Returning guest" : "Known guest"}
        </Badge>
        <span>
            {guest.totalVisits} {guest.totalVisits === 1 ? "visit" : "visits"} · {guest.loyaltyPoints} points
        </span>
    </div>
);
