/** A dish with its price at the branch, from `GET /menu/items?branchId=`. */
export interface MenuItem {
    id: string;
    name: string;
    /** Short code cashiers can search by, e.g. "PT1". */
    code: string | null;
    description: string | null;
    category: { id: string; name: string };
    /** Every category the dish shows under (main one first). */
    categories?: { id: string; name: string }[];
    imageUrl: string | null;
    isVeg: boolean;
    gst: number;
    preparationTime: number | null;
    isRecommended: boolean;
    isActive: boolean;
    sortOrder: number;
    variants: { id: string; name: string; extraPrice: number; dineInAvailable: boolean; parcelAvailable: boolean }[];
    addons: { id: string; name: string; price: number; isVeg: boolean }[];
    price: number | null;
    isAvailable: boolean;
    dineInAvailable: boolean;
    parcelAvailable: boolean;
    deliveryAvailable: boolean;
}

export type OrderType = "DINE_IN" | "TAKEAWAY" | "DELIVERY";
/** Where a delivery order came from (Sales channels and app commission). */
export type DeliveryApp = "swiggy" | "zomato" | "own";
export type OrderStatus = "OPEN" | "BILLED" | "COMPLETED" | "CANCELLED";

/** A line of a saved order. */
export interface OrderItem {
    id: string;
    menuItemId: string | null;
    name: string;
    variantName: string | null;
    isCustom: boolean;
    quantity: number;
    unitPrice: number;
    addons: unknown;
    addonsPrice: number;
    lineSubtotal: number;
    gstRate: number;
    note: string | null;
    /** PENDING = saved, not sent; SENT = on a KOT; VOID = cancelled after sending. */
    status: "PENDING" | "SENT" | "VOID";
    kotNumber: number | null;
    /** When the kitchen marked it ready. */
    kitchenReadyAt: string | null;
}

/** An order's full view, from `GET /orders/:id`. */
export interface OrderDetail {
    id: string;
    orderNumber: string;
    invoiceNumber: string | null;
    orderType: OrderType;
    deliveryApp?: DeliveryApp | null;
    status: OrderStatus;
    paymentStatus: "UNPAID" | "PARTIALLY_PAID" | "PAID";
    customerName: string | null;
    customerPhone: string | null;
    note: string | null;
    createdAt: string;
    branch: { id: string; name: string; address: string; city: string; state: string; phone: string; gstin: string; fssaiNo: string | null };
    table: { id: string; name: string } | null;
    createdBy: { id: string; name: string } | null;
    items: OrderItem[];
    kots: { id: string; kotNumber: number; status: string; createdAt: string; itemCount: number }[];
    billRef: { id: string; billNumber: number; status: string; totalPaise: number; paidPaise: number; remainingPaise: number } | null;
    bill: { subtotal: number; discountAmount: number; taxAmount: number; roundOff: number; totalAmount: number; amountPaid: number; balanceDue: number };
}

/** A KOT ticket as returned when items are sent to the kitchen. */
export interface KotTicket {
    id: string;
    kotNumber: number;
    createdAt: string;
    createdBy: string;
    orderNumber: string;
    orderType: OrderType;
    tableName: string | null;
    customerName: string | null;
    orderNote: string | null;
    allergyNote: string | null;
    items: { id: string; name: string; variantName: string | null; addons: string[]; quantity: number; note: string | null }[];
}

/** An order in a list. */
export interface OrderRow {
    id: string;
    orderNumber: string;
    invoiceNumber: string | null;
    orderType: OrderType;
    status: OrderStatus;
    paymentStatus: string;
    customerName: string | null;
    customerPhone: string | null;
    table: { id: string; name: string } | null;
    totalAmount: number;
    /** The bill's final total once billed (after bill discount and service charge). */
    billTotalAmount: number | null;
    itemCount: number;
    createdAt: string;
    paidAt: string | null;
}

/** GST at one rate on a bill. */
export interface TaxEntry {
    rate: number;
    taxablePaise: number;
    cgstPaise: number;
    sgstPaise: number;
    taxPaise: number;
}

/** A bill's full view, from `GET /branches/:branchId/bills/:billId`. */
export interface BillView {
    id: string;
    billNumber: number;
    status: "open" | "settled" | "cancelled";
    subtotalPaise: number;
    discountPaise: number;
    serviceChargeRate: number | null;
    serviceChargePaise: number;
    taxPaise: number;
    roundOffPaise: number;
    totalPaise: number;
    paidPaise: number;
    remainingPaise: number;
    tableName: string | null;
    splitMode: string | null;
    discount: { type: "percentage" | "flat"; value: number; amountPaise: number; reasonCode: string | null } | null;
    payments: { id: string; method: "cash" | "upi" | "card"; amountPaise: number; tenderedPaise: number | null; changePaise: number | null; reference: string | null; paidAt: string }[];
    invoice: { id: string; invoiceNumber: string; taxBreakdown: TaxEntry[]; cgstPaise: number; sgstPaise: number; issuedAt: string } | null;
    /** GST by rate, for open and settled bills. */
    taxBreakdown: TaxEntry[];
    createdAt: string;
    settledAt: string | null;
}

/** A table with its live status. */
export interface Table {
    id: string;
    name: string;
    seats: number;
    floorId: string | null;
    sortOrder: number;
    currentStatus: "available" | "occupied" | "billed";
    activeOrder: { id: string; orderNumber: string; status: string; runningAmount: number; seatedAt: string } | null;
}

/** The branch's POS counter settings. */
export interface PosSettings {
    autoPrintKot: boolean;
    printCustomerCopy: boolean;
    phoneRequiredForParcel: boolean;
    roundOff: boolean;
    customItemGstRate: number;
    serviceChargeRate: number;
    /** "browser" (this device) or the ID of one of the network printers. */
    billPrinter: string;
    printers: PosPrinter[];
}

/** A thermal printer on the café network. */
export interface PosPrinter {
    id: string;
    name: string;
    host: string;
    port: number;
    /** 48 characters for 80 mm paper, 32 for 58 mm. */
    width: 48 | 32;
}

/** The counter UPI QR for an amount. */
export interface UpiQr {
    vpa: string;
    payeeName: string | null;
    amountPaise: number;
    upiUri: string;
    qrDataUrl: string;
}

/** A dish in the cart that isn't saved on an order yet. */
export interface CartLine {
    key: string;
    /** Menu dish, or null for a custom (off-menu) item. */
    menuItemId: string | null;
    variantId?: string;
    addonIds?: string[];
    name: string;
    /** Variant and add-ons, shown under the name. */
    detail?: string;
    isVeg: boolean;
    /** Price of one, with variant and add-ons. */
    unitPrice: number;
    gstRate: number;
    quantity: number;
    note: string;
}

export type PaymentMethod = "cash" | "upi" | "card" | "split";
