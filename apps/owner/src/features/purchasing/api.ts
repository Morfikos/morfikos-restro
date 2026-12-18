import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, api } from "@/lib/api";
import { useAuthStore } from "@/stores/auth-store";

export type PoStatus = "draft" | "sent" | "partial" | "late" | "received" | "cancelled";

export interface PoLine {
    id: string;
    inventoryItemId: string;
    name: string;
    unit: string;
    ordered: number;
    received: number;
    unitCost: number;
    billedUnitCost: number | null;
    issue: string | null;
}

export interface PurchaseOrder {
    id: string;
    poNumber: number;
    number: string;
    status: PoStatus;
    storedStatus: Exclude<PoStatus, "late">;
    source: string;
    supplier: { id: string; name: string; phone: string | null } | null;
    expectedAt: string | null;
    paymentTerms: string | null;
    notes: string | null;
    gstPercent: number;
    subtotal: number;
    gst: number;
    total: number;
    fill: number;
    sentAt: string | null;
    sentVia: string | null;
    receivedAt: string | null;
    cancelledAt: string | null;
    payDueAt: string | null;
    paidAt: string | null;
    paidMethod: string | null;
    paidRef: string | null;
    owes: boolean;
    overdue: boolean;
    billUrl: string | null;
    createdAt: string;
    lines: PoLine[];
}

export interface PurchasingBoard {
    generatedAt: string;
    orders: PurchaseOrder[];
    today: PurchaseOrder[];
    drafts: PurchaseOrder[];
    suggested: { supplierId: string; supplier: string; items: { inventoryItemId: string; name: string; unit: string; quantity: number; unitCost: number }[]; total: number }[];
    stats: { openCount: number; openValue: number; openedThisWeek: number; openedLastWeek: number; arrivingToday: number; late: number; spentThisMonth: number; spentLastMonthSoFar: number; priceIncreases: number };
    rises: { inventoryItemId: string; name: string; unit: string; supplier: string; prices: number[]; percent: number; dishes: string[] }[];
    suppliers: {
        id: string;
        name: string;
        phone: string | null;
        itemsNote: string | null;
        paymentTerms: string | null;
        deliveryNote: string | null;
        items: number;
        onTime: number | null;
        spendThisMonth: number;
        priceChange: number;
        lastOrderId: string | null;
    }[];
    compare: { inventoryItemId: string; name: string; unit: string; options: { supplierId: string; supplier: string; price: number; delivery: string }[] }[];
    payments: { owed: PurchaseOrder[]; owedTotal: number; overdueTotal: number; dueThisWeek: PurchaseOrder[] };
    standing: { id: string; supplier: { id: string; name: string }; item: { id: string; name: string; unit: string }; quantity: number; repeat: string; active: boolean; lastRunFor: string | null; amount: number }[];
    ingredients: { id: string; name: string; unit: string; supplierId: string | null; lastPrice: number; suggest: number; isInHouse: boolean }[];
}

/** Body to create / edit a purchase order. */
export interface PoBody {
    supplierId: string;
    lines: { inventoryItemId: string; quantity: number; unitCost: number }[];
    sendVia: "whatsapp" | "none";
    status: "draft" | "sent";
    expectedAt: string | null;
    paymentTerms: string;
    notes?: string;
    source: "manual" | "suggested" | "reorder" | "standing";
}

/** A row of the supplier import preview. */
export interface SupplierPreview {
    name: string;
    phone: string;
    items: string;
    terms: string;
    delivery: string;
    exists: boolean;
}

/** Supplier details from the Add / Edit supplier dialog. */
export interface SupplierBody {
    name: string;
    phone?: string | null;
    itemsNote?: string | null;
    paymentTerms?: string | null;
    deliveryNote?: string | null;
}

type Sent = PurchaseOrder & { whatsappUrl: string | null; supplierHasPhone: boolean; supplierName: string };

export function usePurchasingBoard() {
    const branchId = useAuthStore((state) => state.branchId);
    return useQuery({
        queryKey: ["purchasing", branchId],
        queryFn: () => api<PurchasingBoard>(`/branches/${branchId}/purchasing`),
        enabled: Boolean(branchId),
        refetchInterval: 60_000,
    });
}

/** Every change on the page; each refreshes the board (and Recipes & stock). */
export function usePurchasingActions() {
    const queryClient = useQueryClient();
    const branchId = useAuthStore((state) => state.branchId)!;
    const base = `/branches/${branchId}`;
    const order = (id: string) => `${base}/purchase-orders/${id}`;
    const refresh = () => {
        void queryClient.invalidateQueries({ queryKey: ["purchasing", branchId] });
        void queryClient.invalidateQueries({ queryKey: ["recipes-stock", branchId] });
    };
    const mutation = <TInput, TResult>(fn: (input: TInput) => Promise<TResult>) => useMutation({ mutationFn: fn, onSuccess: refresh });

    return {
        branchId,
        create: mutation((body: PoBody) => api<Sent>(`${base}/purchase-orders`, { method: "POST", body })),
        update: mutation((input: { id: string; body: PoBody }) => api<Sent>(order(input.id), { method: "PUT", body: input.body })),
        send: mutation((id: string) => api<Sent>(`${order(id)}/send`, { method: "POST" })),
        receive: mutation((input: { id: string; lines: { lineId: string; quantity: number; billedUnitCost?: number; issue?: string | null }[] }) =>
            api<{ order: PurchaseOrder; received: number; issuesUrl: string | null }>(`${order(input.id)}/receive`, { method: "POST", body: { lines: input.lines } }),
        ),
        bill: mutation((input: { id: string; file: File }) => {
            const form = new FormData();
            form.append("file", input.file);
            return api<{ billUrl: string }>(`${order(input.id)}/bill`, { method: "POST", body: form });
        }),
        cancel: mutation((id: string) => api<{ deleted: boolean; whatsappUrl: string | null }>(`${order(id)}/cancel`, { method: "POST" })),
        paid: mutation((input: { id: string; method: string; ref?: string }) => api<PurchaseOrder>(`${order(input.id)}/paid`, { method: "POST", body: { method: input.method, ...(input.ref && { ref: input.ref }) } })),
        share: (id: string, kind: "order" | "remind" | "cancel" | "issues") => api<{ url: string; hasPhone: boolean }>(`${order(id)}/share`, { method: "POST", body: { kind } }),
        addStanding: mutation((body: { supplierId: string; inventoryItemId: string; quantity: number; repeat: string }) => api(`${base}/standing-orders`, { method: "POST", body })),
        toggleStanding: mutation((input: { id: string; active: boolean }) => api(`${base}/standing-orders/${input.id}`, { method: "PUT", body: { active: input.active } })),
        deleteStanding: mutation((id: string) => api(`${base}/standing-orders/${id}`, { method: "DELETE" })),
        importSuppliers: mutation((input: { file: File; preview?: boolean }) => {
            const form = new FormData();
            form.append("file", input.file);
            return api<{ added: number; updated: number; preview: SupplierPreview[] }>(`${base}/suppliers/import`, { method: "POST", body: form, query: { preview: input.preview ? "true" : undefined } });
        }),
        saveSupplier: mutation((input: { id?: string; body: SupplierBody }) =>
            input.id ? api(`/inventory/suppliers/${input.id}`, { method: "PUT", body: input.body }) : api("/inventory/suppliers", { method: "POST", body: input.body }),
        ),
        pdfPath: (id: string) => `${order(id)}/pdf`,
    };
}

/** Fetches a file from the API with the session token. */
export async function fetchFile(path: string): Promise<Blob> {
    const token = useAuthStore.getState().accessToken;
    const response = await fetch(`${import.meta.env.VITE_API_URL ?? ""}/api/v1${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!response.ok) throw new Error("The file couldn’t be made. Try again.");
    return response.blob();
}

/** Downloads a blob as a file. */
export function saveBlob(blob: Blob, fileName: string) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function errorMessage(error: unknown): string {
    if (error instanceof ApiError) return error.message;
    if (error instanceof Error) return error.message;
    return "Something went wrong. Please try again.";
}

// ─── Formatting ─────────────────────────────────────────────────────────

export const money = (value: number) => `₹ ${Math.round(value).toLocaleString("en-IN")}`;
export const qty = (value: number) => Math.round(value * 1000) / 1000;

const DATE = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
const TIME = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
const DAYKEY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" });

/** "5 Nov". */
export const shortDate = (iso: string | null) => (iso ? DATE.format(new Date(iso)) : "—");

/** "4 pm" / "4:30 pm". */
export const timeLabel = (iso: string) => TIME.format(new Date(iso)).replace(":00", "").replace(/\s?([ap]m)/i, (_, part: string) => ` ${part.toLowerCase()}`);

/** "Today 4 pm" / "Tomorrow 9 am" / "6 Nov". */
export function whenLabel(iso: string | null): string {
    if (!iso) return "No delivery time";
    const day = DAYKEY.format(new Date(iso));
    const today = DAYKEY.format(new Date());
    const tomorrow = DAYKEY.format(new Date(Date.now() + 86_400_000));
    if (day === today) return `Today ${timeLabel(iso)}`;
    if (day === tomorrow) return `Tomorrow ${timeLabel(iso)}`;
    return `${shortDate(iso)}, ${timeLabel(iso)}`;
}

export const STATUS: Record<PoStatus, { tone: "neutral" | "primary" | "warning" | "danger" | "success"; label: string }> = {
    draft: { tone: "neutral", label: "Draft" },
    sent: { tone: "primary", label: "Sent" },
    partial: { tone: "warning", label: "Partly received" },
    late: { tone: "danger", label: "Late" },
    received: { tone: "success", label: "Received" },
    cancelled: { tone: "neutral", label: "Cancelled" },
};

export const PAYMENT_TERMS = ["Credit 2 days", "Credit 7 days", "Bank · 15 days", "Cash on delivery", "UPI on order"];
export const PAID_LABEL: Record<string, string> = { upi: "UPI", bank: "Bank", cash: "Cash", cheque: "Cheque" };
export const REPEAT_LABEL: Record<string, string> = { daily: "Every day", weekdays: "Weekdays", mwf: "Mon, Wed, Fri", saturday: "Every Saturday" };
export const ISSUE_LABEL: Record<string, string> = { short: "Short", damaged: "Damaged", wrong_item: "Wrong item", quality: "Quality issue" };

/** Delivery choices → an ISO time in IST. */
export function deliverBy(choice: string): string | null {
    const ist = (dayOffset: number, hour: number) => {
        const now = new Date();
        const today = DAYKEY.format(now);
        const base = new Date(`${today}T00:00:00+05:30`);
        return new Date(base.getTime() + dayOffset * 86_400_000 + hour * 3_600_000).toISOString();
    };
    switch (choice) {
        case "Today 4 pm":
            return ist(0, 16);
        case "Tomorrow 9 am":
            return ist(1, 9);
        case "Tomorrow 4 pm":
            return ist(1, 16);
        case "Saturday": {
            const weekday = new Date(`${DAYKEY.format(new Date())}T12:00:00+05:30`).getUTCDay();
            const days = (6 - weekday + 7) % 7 || 7;
            return ist(days, 10);
        }
        default:
            return null;
    }
}
export const DELIVER_OPTIONS = ["Today 4 pm", "Tomorrow 9 am", "Tomorrow 4 pm", "Saturday", "No fixed time"];
