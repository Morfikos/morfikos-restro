import { useEffect, useState } from "react";
import { Alert, Badge, Button, Checkbox, ChipSelect, FileUpload, Select, TextField } from "@morfikos/design-system";
import { Link } from "react-router";
import { RdsModal } from "@/components/rds-modal";
import {
    DELIVER_OPTIONS,
    ISSUE_LABEL,
    PAID_LABEL,
    PAYMENT_TERMS,
    REPEAT_LABEL,
    type PoBody,
    type PurchaseOrder,
    type PurchasingBoard,
    type SupplierPreview,
    deliverBy,
    errorMessage,
    fetchFile,
    money,
    qty,
    saveBlob,
    shortDate,
    usePurchasingActions,
    whenLabel,
} from "./api";

const W420 = "w-full max-w-[420px] [&_.rds-dialog]:max-w-none!";
const W440 = "w-full max-w-[440px] [&_.rds-dialog]:max-w-none!";
const W480 = "w-full max-w-[480px] [&_.rds-dialog]:max-w-none!";
const W600 = "w-full max-w-[600px] [&_.rds-dialog]:max-w-none!";
const W660 = "w-full max-w-[660px] [&_.rds-dialog]:max-w-none!";
const W760 = "w-full max-w-[760px] [&_.rds-dialog]:max-w-none!";
const W840 = "w-full max-w-[840px] [&_.rds-dialog]:max-w-none!";

type Done = (title: string, description?: string) => void;
const toNumber = (value: string) => {
    const parsed = parseFloat(value.replace(/,/g, ""));
    return Number.isFinite(parsed) ? parsed : NaN;
};
const footer = (onClose: () => void, label: string, onConfirm: () => void, loading: boolean, danger = false, extra?: React.ReactNode) => (
    <div className="flex w-full items-center justify-end gap-2">
        {extra}
        <span className="rds-grow" />
        <Button variant="secondary" onClick={onClose}>
            Cancel
        </Button>
        <Button variant={danger ? "danger" : "primary"} loading={loading} onClick={onConfirm}>
            {label}
        </Button>
    </div>
);

/** Opens a WhatsApp link in a new tab. */
export const openLink = (url: string | null | undefined) => url && window.open(url, "_blank", "noopener");

// ─── Create / edit purchase order ──────────────────────────────────────

export interface Draft {
    editId?: string;
    supplierId: string;
    lines: { inventoryItemId: string; quantity: string; unitCost: string }[];
    deliver?: string;
    terms?: string;
    notes?: string;
    source: PoBody["source"];
}

interface DraftRow {
    key: number;
    itemId: string;
    quantity: string;
    price: string;
}

export const CreateOrderDialog = ({ draft, board, onClose, onDone }: { draft: Draft | null; board: PurchasingBoard; onClose: () => void; onDone: Done }) => {
    const actions = usePurchasingActions();
    const [supplierId, setSupplierId] = useState("");
    const [deliver, setDeliver] = useState("Tomorrow 9 am");
    const [terms, setTerms] = useState("Credit 2 days");
    const [notes, setNotes] = useState("");
    const [rows, setRows] = useState<DraftRow[]>([]);
    const [whatsapp, setWhatsapp] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const supplierTerms = (id: string) => board.suppliers.find((supplier) => supplier.id === id)?.paymentTerms ?? "Credit 2 days";
    const rowsFor = (id: string): DraftRow[] => {
        const mine = board.ingredients.filter((item) => item.supplierId === id && !item.isInHouse);
        const low = mine.filter((item) => item.suggest > 0);
        const use = low.length ? low : mine.slice(0, 2);
        return use.length
            ? use.map((item, index) => ({ key: index + 1, itemId: item.id, quantity: item.suggest ? String(item.suggest) : "", price: item.lastPrice ? String(qty(item.lastPrice)) : "" }))
            : [
                  { key: 1, itemId: "", quantity: "", price: "" },
                  { key: 2, itemId: "", quantity: "", price: "" },
              ];
    };

    useEffect(() => {
        if (!draft) return;
        setError(null);
        setWhatsapp(true);
        const id = draft.supplierId || board.suppliers[0]?.id || "";
        setSupplierId(id);
        setDeliver(draft.deliver ?? "Tomorrow 9 am");
        setTerms(draft.terms ?? supplierTerms(id));
        setNotes(draft.notes ?? "");
        setRows(draft.lines.length ? draft.lines.map((line, index) => ({ key: index + 1, itemId: line.inventoryItemId, quantity: line.quantity, price: line.unitCost })) : rowsFor(id));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [draft]);

    if (!draft) return null;

    const pickSupplier = (id: string) => {
        setSupplierId(id);
        setTerms(supplierTerms(id));
        setRows(rowsFor(id));
    };
    const setRow = (key: number, change: Partial<DraftRow>) => setRows((list) => list.map((row) => (row.key === key ? { ...row, ...change } : row)));
    const subtotal = rows.reduce((sum, row) => sum + (toNumber(row.quantity) || 0) * (toNumber(row.price) || 0), 0);

    const save = async (status: "draft" | "sent") => {
        const lines = rows.filter((row) => row.itemId && toNumber(row.quantity) > 0 && toNumber(row.price) >= 0 && row.price !== "").map((row) => ({ inventoryItemId: row.itemId, quantity: qty(toNumber(row.quantity)), unitCost: Math.round(toNumber(row.price) * 10000) / 10000 }));
        if (!supplierId) return setError("Pick a supplier.");
        if (!lines.length) return setError("Pick at least one ingredient with a quantity and a price.");
        if (new Set(lines.map((line) => line.inventoryItemId)).size !== lines.length) return setError("Each ingredient can be on the order only once.");
        setError(null);
        const body: PoBody = { supplierId, lines, sendVia: whatsapp ? "whatsapp" : "none", status, expectedAt: deliverBy(deliver), paymentTerms: terms, notes: notes.trim() || undefined, source: draft.source };
        // Open the tab first so the browser doesn't block it as a pop-up.
        const popup = status === "sent" && whatsapp ? window.open("", "_blank") : null;
        try {
            const result = draft.editId ? await actions.update.mutateAsync({ id: draft.editId, body }) : await actions.create.mutateAsync(body);
            if (popup && result.whatsappUrl) popup.location.href = result.whatsappUrl;
            else popup?.close();
            onDone(status === "draft" ? `${result.number} saved as draft` : `${result.number} sent to ${result.supplierName}`, status === "draft" ? "Send it from the ⋯ menu when ready" : `${whatsapp ? "On WhatsApp · " : ""}${money(result.total)} incl. GST`);
        } catch (caught) {
            popup?.close();
            setError(errorMessage(caught));
        }
    };

    const grid = { display: "grid", gridTemplateColumns: "minmax(0, 2.2fr) minmax(0, 1fr) 56px minmax(0, 1.2fr) minmax(0, 1fr) 40px", gap: 12 } as const;
    const busy = actions.create.isPending || actions.update.isPending;

    return (
        <RdsModal
            isOpen
            onClose={onClose}
            className={W840}
            title={draft.editId ? "Edit purchase order" : "New purchase order"}
            subtitle="Stock updates when the goods are received"
            icon="shopping-bag"
            footer={footer(onClose, whatsapp ? "Send purchase order" : "Save purchase order", () => void save("sent"), busy)}
        >
            <div className="rds-stack-2" style={{ gap: 20 }}>
                <div className="grid items-start gap-4" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
                    <Select label="Supplier" options={board.suppliers.map((supplier) => ({ value: supplier.id, label: supplier.name }))} value={supplierId || undefined} placeholder="Pick supplier" onChange={pickSupplier} />
                    <Select label="Deliver by" options={DELIVER_OPTIONS} value={deliver} onChange={setDeliver} />
                    <Select label="Payment" options={[...new Set([...PAYMENT_TERMS, terms])]} value={terms} onChange={setTerms} />
                </div>
                <div className="rds-stack-2" style={{ gap: 10, paddingTop: 20, borderTop: "1px solid var(--border)" }}>
                    <div className="rds-kv rds-kv-center">
                        <span className="rds-t-heading">Items</span>
                        <span className="rds-t-caption rds-c-muted">Prices are from your last order</span>
                    </div>
                    <div style={grid}>
                        {["Ingredient", "Quantity", "Unit", "Price / unit", "Line total"].map((label) => (
                            <span key={label} className="rds-t-small" style={{ color: "var(--ink-muted)", fontWeight: 600 }}>
                                {label}
                            </span>
                        ))}
                        <span />
                    </div>
                    {rows.map((row) => {
                        const item = board.ingredients.find((entry) => entry.id === row.itemId);
                        const price = toNumber(row.price);
                        const last = item?.lastPrice ?? 0;
                        const total = (toNumber(row.quantity) || 0) * (price || 0);
                        return (
                            <div key={row.key} style={{ ...grid, alignItems: "start" }}>
                                <Select
                                    options={board.ingredients.filter((entry) => !entry.isInHouse).map((entry) => ({ value: entry.id, label: entry.name }))}
                                    value={row.itemId || undefined}
                                    placeholder="Pick ingredient"
                                    onChange={(value) => {
                                        const next = board.ingredients.find((entry) => entry.id === value);
                                        setRow(row.key, { itemId: value, price: next?.lastPrice ? String(qty(next.lastPrice)) : row.price, quantity: row.quantity || (next?.suggest ? String(next.suggest) : "") });
                                    }}
                                />
                                <div className="rds-stack-0" style={{ gap: 2 }}>
                                    <TextField value={row.quantity} inputMode="decimal" placeholder="0" onChange={(event) => setRow(row.key, { quantity: event.target.value.replace(/[^\d.]/g, "") })} />
                                    {item?.suggest ? (
                                        <span className="rds-t-caption rds-c-muted">
                                            Suggested {item.suggest} {item.unit}
                                        </span>
                                    ) : null}
                                </div>
                                <span className="rds-t-small rds-c-muted" style={{ paddingTop: 10 }}>
                                    {item?.unit ?? "—"}
                                </span>
                                <div className="rds-stack-0" style={{ gap: 2 }}>
                                    <TextField prefix="₹" value={row.price} inputMode="decimal" placeholder="0" onChange={(event) => setRow(row.key, { price: event.target.value.replace(/[^\d.]/g, "") })} />
                                    {last ? (
                                        <span className={`rds-t-caption ${price > last ? "pu-warning" : "rds-c-muted"}`}>
                                            Last paid {money(last)}
                                            {price && price !== last ? ` · ${price > last ? "+" : ""}${Math.round(((price - last) / last) * 100)}%` : ""}
                                        </span>
                                    ) : null}
                                </div>
                                <span className="rds-t-small tnum" style={{ paddingTop: 10 }}>
                                    {total ? money(total) : "—"}
                                </span>
                                <Button variant="ghost" size="sm" icon="trash" label="Remove item" onClick={() => setRows((list) => list.filter((entry) => entry.key !== row.key))} />
                            </div>
                        );
                    })}
                    <div>
                        <Button variant="secondary" size="sm" icon="plus" onClick={() => setRows((list) => [...list, { key: Date.now(), itemId: "", quantity: "", price: "" }])}>
                            Add item
                        </Button>
                    </div>
                    <div className="flex flex-col items-end gap-1" style={{ paddingTop: 10, borderTop: "1px solid var(--border)" }}>
                        <span className="rds-t-small rds-c-muted tnum">Subtotal {money(subtotal)}</span>
                        <span className="rds-t-small rds-c-muted tnum">GST 5% {money(subtotal * 0.05)}</span>
                        <span className="rds-t-heading tnum">Total {money(subtotal * 1.05)}</span>
                    </div>
                </div>
                <TextField label="Notes for supplier" multiline value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="e.g. Deliver to the back gate" />
                <div className="rds-kv rds-kv-center">
                    <Checkbox label="Send the order on WhatsApp" checked={whatsapp} onChange={setWhatsapp} />
                    <Button variant="ghost" size="sm" icon="file-text" loading={busy} onClick={() => void save("draft")}>
                        Save as draft
                    </Button>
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

// ─── View ───────────────────────────────────────────────────────────────

export const ViewOrderDialog = ({ order, onClose, onReceive, onDone }: { order: PurchaseOrder | null; onClose: () => void; onReceive: (order: PurchaseOrder) => void; onDone: Done }) => {
    const actions = usePurchasingActions();
    const [busy, setBusy] = useState<string | null>(null);
    if (!order) return null;
    const got = order.storedStatus === "received" || order.storedStatus === "partial";
    const steps = [
        { label: "Created", detail: shortDate(order.createdAt), on: true },
        { label: "Sent", detail: order.sentAt ? (order.sentVia === "whatsapp" ? "WhatsApp" : shortDate(order.sentAt)) : "—", on: order.storedStatus !== "draft" },
        { label: "Partly in", detail: got ? "" : "—", on: got },
        { label: "Received", detail: order.receivedAt ? shortDate(order.receivedAt) : "—", on: order.storedStatus === "received" },
        { label: "Paid", detail: order.paidAt ? (PAID_LABEL[order.paidMethod ?? ""] ?? "Paid") : "—", on: Boolean(order.paidAt) },
    ];
    const pdf = async (print: boolean) => {
        setBusy(print ? "print" : "pdf");
        try {
            const blob = await fetchFile(actions.pdfPath(order.id));
            if (print) {
                const url = URL.createObjectURL(blob);
                const tab = window.open(url, "_blank");
                if (tab) tab.addEventListener("load", () => tab.print());
                onDone(`${order.number} sent to printer`);
            } else {
                saveBlob(blob, `${order.number}.pdf`);
                onDone(`${order.number}.pdf downloaded`);
            }
        } catch (caught) {
            onDone("That didn’t work", errorMessage(caught));
        } finally {
            setBusy(null);
        }
    };
    const whatsapp = async () => {
        setBusy("wa");
        const popup = window.open("", "_blank");
        try {
            const link = await actions.share(order.id, "order");
            if (popup) popup.location.href = link.url;
            onDone(`${order.number} shared with ${order.supplier?.name ?? "the supplier"}`, link.hasPhone ? "On WhatsApp" : "Add the supplier’s phone to send it straight to them");
        } catch (caught) {
            popup?.close();
            onDone("That didn’t work", errorMessage(caught));
        } finally {
            setBusy(null);
        }
    };
    const canReceive = order.storedStatus === "sent" || order.storedStatus === "partial";

    return (
        <RdsModal isOpen onClose={onClose} className={W660} title={order.number} subtitle={`${order.supplier?.name ?? "Supplier"} · ordered ${shortDate(order.createdAt)}`} icon="receipt" footer={null}>
            <div className="rds-stack-2" style={{ gap: 20 }}>
                <div className="pu-tl">
                    {steps.map((step) => (
                        <div key={step.label} className={`pu-step ${step.on ? "on" : ""}`}>
                            <span className="pu-dot" />
                            <span className="rds-t-caption" style={{ fontWeight: 600 }}>
                                {step.label}
                            </span>
                            <span className="rds-t-caption rds-c-muted">{step.detail}</span>
                        </div>
                    ))}
                </div>
                <div className="grid gap-x-4 gap-y-3" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
                    {[
                        ["Supplier", order.supplier?.name ?? "—"],
                        ["Delivery", order.storedStatus === "received" && order.receivedAt ? `Arrived ${whenLabel(order.receivedAt)}` : whenLabel(order.expectedAt)],
                        ["Payment", order.paidAt ? `Paid · ${PAID_LABEL[order.paidMethod ?? ""] ?? ""}` : order.payDueAt ? `Pay by ${shortDate(order.payDueAt)}` : (order.paymentTerms ?? "—")],
                    ].map(([label, value]) => (
                        <div key={label} className="rds-stack-0">
                            <span className="rds-t-caption rds-c-muted">{label}</span>
                            <span className="rds-t-small">{value}</span>
                        </div>
                    ))}
                </div>
                <div style={{ border: "1px solid var(--border)", borderRadius: "var(--radius-md)" }}>
                    <div className="grid gap-3" style={{ gridTemplateColumns: "minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr)", padding: "8px 16px", borderBottom: "1px solid var(--border)" }}>
                        {["Item", "Ordered", "Received", "Total"].map((label, index) => (
                            <span key={label} className="rds-t-caption rds-c-muted" style={{ textAlign: index ? "right" : undefined }}>
                                {label}
                            </span>
                        ))}
                    </div>
                    {order.lines.map((line) => (
                        <div key={line.id} className="grid items-center gap-3" style={{ gridTemplateColumns: "minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr)", padding: "10px 16px", borderBottom: "1px solid var(--border)" }}>
                            <span className="rds-t-small">
                                {line.name}
                                {line.issue ? <span className="rds-t-caption pu-warning"> · {ISSUE_LABEL[line.issue] ?? line.issue}</span> : null}
                            </span>
                            <span className="rds-t-small tnum" style={{ textAlign: "right" }}>
                                {qty(line.ordered)} {line.unit}
                            </span>
                            <span className={`rds-t-small tnum ${line.received >= line.ordered ? "pu-success" : line.received > 0 ? "pu-warning" : "rds-c-muted"}`} style={{ textAlign: "right" }}>
                                {qty(line.received)} {line.unit}
                            </span>
                            <span className="rds-t-small tnum" style={{ textAlign: "right" }}>
                                {money(line.ordered * line.unitCost)}
                            </span>
                        </div>
                    ))}
                    <div className="flex flex-col items-end gap-0.5" style={{ padding: "12px 16px" }}>
                        <span className="rds-t-caption rds-c-muted tnum">Subtotal {money(order.subtotal)}</span>
                        <span className="rds-t-caption rds-c-muted tnum">
                            GST {order.gstPercent}% {money(order.gst)}
                        </span>
                        <span className="rds-t-heading tnum">Total {money(order.total)}</span>
                    </div>
                </div>
                {order.notes && (
                    <Alert tone="info" title="Notes">
                        {order.notes}
                    </Alert>
                )}
                {order.billUrl && (
                    <a className="rds-t-small" href={order.billUrl} target="_blank" rel="noreferrer" style={{ color: "var(--primary-text)", fontWeight: 600 }}>
                        Open the supplier bill
                    </a>
                )}
                <div className="flex flex-wrap justify-end gap-2">
                    <Button variant="ghost" icon="download" loading={busy === "pdf"} onClick={() => void pdf(false)}>
                        Share PDF
                    </Button>
                    <Button variant="ghost" icon="link" loading={busy === "wa"} onClick={() => void whatsapp()}>
                        Send on WhatsApp
                    </Button>
                    <Button variant="ghost" icon="printer" loading={busy === "print"} onClick={() => void pdf(true)}>
                        Print
                    </Button>
                    {canReceive && (
                        <Button variant="primary" icon="package" onClick={() => onReceive(order)}>
                            Receive goods
                        </Button>
                    )}
                </div>
            </div>
        </RdsModal>
    );
};

// ─── Receive ────────────────────────────────────────────────────────────

const ISSUES = [{ value: "", label: "All good" }, ...Object.entries(ISSUE_LABEL).map(([value, label]) => ({ value, label }))];

export const ReceiveDialog = ({ order, onClose, onDone }: { order: PurchaseOrder | null; onClose: () => void; onDone: Done }) => {
    const actions = usePurchasingActions();
    const [received, setReceived] = useState<Record<string, string>>({});
    const [billed, setBilled] = useState<Record<string, string>>({});
    const [issues, setIssues] = useState<Record<string, string>>({});
    const [bill, setBill] = useState<File | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        setReceived({});
        setBilled({});
        setIssues({});
        setBill(null);
        setError(null);
    }, [order]);

    if (!order) return null;
    const count = order.lines.filter((line) => toNumber(received[line.id] ?? "") > 0).length;
    const busy = actions.receive.isPending || actions.bill.isPending;

    const save = async () => {
        const lines = order.lines
            .map((line) => {
                const quantity = toNumber(received[line.id] ?? "");
                const price = toNumber(billed[line.id] ?? "");
                const issue = issues[line.id] || null;
                if (!(quantity > 0) && !issue) return null;
                return { lineId: line.id, quantity: quantity > 0 ? qty(quantity) : 0, ...(price >= 0 && billed[line.id] && { billedUnitCost: price }), ...(issue && { issue }) };
            })
            .filter((line): line is NonNullable<typeof line> => line !== null);
        if (!lines.length) return setError("Enter what arrived. Leave blank if it did not come.");
        setError(null);
        try {
            const result = await actions.receive.mutateAsync({ id: order.id, lines });
            if (bill) await actions.bill.mutateAsync({ id: order.id, file: bill });
            const issueCount = lines.filter((line) => line.issue).length;
            if (result.issuesUrl) openLink(result.issuesUrl);
            onDone(`${order.number} ${result.order.storedStatus === "received" ? "fully received" : "partly received"}`, `Stock updated for ${result.received} ${result.received === 1 ? "item" : "items"}${issueCount ? ` · ${issueCount} issue sent to ${order.supplier?.name ?? "supplier"}` : ""}${bill ? " · bill saved" : ""}`);
        } catch (caught) {
            setError(errorMessage(caught));
        }
    };

    const grid = { display: "grid", gridTemplateColumns: "minmax(0, 1.6fr) 80px minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.2fr)", gap: 12 } as const;

    return (
        <RdsModal isOpen onClose={onClose} className={W760} title={`Receive ${order.number} · ${order.supplier?.name ?? ""}`} subtitle="Received quantities go straight into stock" icon="package" footer={footer(onClose, "Receive into stock", () => void save(), busy)}>
            <div className="rds-stack-2" style={{ gap: 12 }}>
                <div style={grid}>
                    {["Item", "Pending", "Received now", "Billed price", "Issue"].map((label) => (
                        <span key={label} className="rds-t-small" style={{ color: "var(--ink-muted)", fontWeight: 600 }}>
                            {label}
                        </span>
                    ))}
                </div>
                {order.lines.map((line) => {
                    const pending = Math.max(0, qty(line.ordered - line.received));
                    const value = received[line.id] ?? "";
                    const quantity = toNumber(value);
                    const price = toNumber(billed[line.id] ?? "");
                    const notes: string[] = [];
                    if (price > 0 && price !== line.unitCost) notes.push(`Billed ${money(price)}, ordered at ${money(line.unitCost)} (${price > line.unitCost ? "+" : ""}${Math.round(((price - line.unitCost) / line.unitCost) * 100)}%)`);
                    if (value !== "" && quantity < pending && !issues[line.id]) notes.push(`${qty(pending - (quantity || 0))} ${line.unit} short · pick a reason`);
                    return (
                        <div key={line.id} className="rds-stack-0" style={{ gap: 4, paddingTop: 8, borderTop: "1px solid var(--border)" }}>
                            <div style={{ ...grid, alignItems: "center" }}>
                                <div className="rds-stack-0">
                                    <span className="rds-t-small" style={{ fontWeight: 600 }}>
                                        {line.name}
                                    </span>
                                    <span className="rds-t-caption rds-c-muted">
                                        Ordered at {money(line.unitCost)} / {line.unit}
                                    </span>
                                </div>
                                <span className="rds-t-small tnum rds-c-muted">
                                    {pending} {line.unit}
                                </span>
                                <TextField value={value} inputMode="decimal" placeholder="0" suffix={line.unit} onChange={(event) => setReceived((current) => ({ ...current, [line.id]: event.target.value.replace(/[^\d.]/g, "") }))} />
                                <TextField value={billed[line.id] ?? ""} inputMode="decimal" prefix="₹" placeholder={String(qty(line.unitCost))} onChange={(event) => setBilled((current) => ({ ...current, [line.id]: event.target.value.replace(/[^\d.]/g, "") }))} />
                                <Select options={ISSUES} value={issues[line.id] ?? ""} onChange={(next) => setIssues((current) => ({ ...current, [line.id]: next }))} />
                            </div>
                            {notes.length > 0 && <span className="rds-t-caption pu-warning">{notes.join(" · ")}</span>}
                        </div>
                    );
                })}
                <div className="flex items-center justify-between gap-3" style={{ paddingTop: 12, borderTop: "1px solid var(--border)" }}>
                    <span className="rds-t-small rds-c-muted">{count ? `${count} of ${order.lines.length} items being received` : "Enter what arrived. Leave blank if it did not come."}</span>
                    <Button variant="ghost" size="sm" onClick={() => setReceived(Object.fromEntries(order.lines.map((line) => [line.id, String(Math.max(0, qty(line.ordered - line.received)))])))}>
                        Fill all remaining
                    </Button>
                </div>
                <FileUpload title={bill ? `Bill attached · ${bill.name}` : "Attach supplier bill"} hint="Photo or PDF of the supplier bill" accept="image/*,.pdf" icon="upload-cloud" onChange={(event) => setBill(event.target.files?.[0] ?? null)} />
                {error && <Alert tone="danger">{error}</Alert>}
            </div>
        </RdsModal>
    );
};

// ─── Cancel ─────────────────────────────────────────────────────────────

export const CancelDialog = ({ order, onClose, onDone }: { order: PurchaseOrder | null; onClose: () => void; onDone: Done }) => {
    const actions = usePurchasingActions();
    const [error, setError] = useState<string | null>(null);
    if (!order) return null;
    const draft = order.storedStatus === "draft";
    return (
        <RdsModal
            isOpen
            onClose={onClose}
            className={W420}
            title={draft ? `Delete ${order.number}?` : `Cancel ${order.number}?`}
            icon="x"
            size="sm"
            footer={footer(
                onClose,
                draft ? "Delete draft" : "Cancel order",
                () =>
                    actions.cancel.mutate(order.id, {
                        onSuccess: (result) => {
                            if (result.whatsappUrl) openLink(result.whatsappUrl);
                            onDone(draft ? `${order.number} deleted` : `${order.number} cancelled`, draft ? undefined : `Tell ${order.supplier?.name ?? "the supplier"} on WhatsApp`);
                        },
                        onError: (caught) => setError(errorMessage(caught)),
                    }),
                actions.cancel.isPending,
                true,
            )}
        >
            <span className="rds-t-body rds-c-muted">{draft ? "This draft was never sent." : `${order.supplier?.name ?? "The supplier"} will be told on WhatsApp. Anything already received stays in stock.`}</span>
            {error && <Alert tone="danger">{error}</Alert>}
        </RdsModal>
    );
};

// ─── Mark as paid ───────────────────────────────────────────────────────

export const PaidDialog = ({ order, onClose, onDone }: { order: PurchaseOrder | null; onClose: () => void; onDone: Done }) => {
    const actions = usePurchasingActions();
    const [method, setMethod] = useState("upi");
    const [ref, setRef] = useState("");
    const [error, setError] = useState<string | null>(null);
    useEffect(() => {
        setMethod("upi");
        setRef("");
        setError(null);
    }, [order]);
    if (!order) return null;
    return (
        <RdsModal
            isOpen
            onClose={onClose}
            className={W440}
            title="Mark as paid"
            icon="check-circle"
            size="sm"
            footer={footer(
                onClose,
                "Mark as paid",
                () =>
                    actions.paid.mutate(
                        { id: order.id, method, ref: ref.trim() || undefined },
                        { onSuccess: () => onDone(`${money(order.total)} paid to ${order.supplier?.name ?? "supplier"}`, `${order.number} · ${PAID_LABEL[method]}${ref.trim() ? ` · ref ${ref.trim()}` : ""}`), onError: (caught) => setError(errorMessage(caught)) },
                    ),
                actions.paid.isPending,
            )}
        >
            <div className="rds-stack-2" style={{ gap: 16 }}>
                <span className="rds-t-body">{`${money(order.total)} to ${order.supplier?.name ?? "supplier"} for ${order.number}`}</span>
                <ChipSelect label="Paid by" items={Object.entries(PAID_LABEL).map(([value, label]) => ({ value, label }))} value={method} onChange={(value: string) => setMethod(value || "upi")} size="sm" />
                <TextField label="Reference (optional)" value={ref} onChange={(event) => setRef(event.target.value)} placeholder="UPI ref or cheque no." />
                {error && <Alert tone="danger">{error}</Alert>}
            </div>
        </RdsModal>
    );
};

// ─── Price increases ────────────────────────────────────────────────────

export const PriceDialog = ({ isOpen, board, onClose }: { isOpen: boolean; board: PurchasingBoard; onClose: () => void }) =>
    isOpen ? (
        <RdsModal isOpen onClose={onClose} className={W600} title="Price increases this month" subtitle="Compared with the last 3 purchases" icon="alert-triangle" footer={null}>
            <div className="rds-stack-2" style={{ gap: 0 }}>
                {board.rises.map((rise) => (
                    <div key={rise.inventoryItemId} className="pu-line" style={{ alignItems: "flex-start" }}>
                        <div className="rds-stack-0" style={{ gap: 2 }}>
                            <span className="rds-t-small" style={{ fontWeight: 600 }}>
                                {rise.name} · {rise.supplier}
                            </span>
                            <span className="rds-t-caption rds-c-muted">
                                Last {rise.prices.length} buys: {rise.prices.map(money).join(" → ")} per {rise.unit}
                            </span>
                            <span className="rds-t-caption rds-c-muted">{rise.dishes.length ? `Hits ${rise.dishes.join(", ")}` : "Not in any recipe yet"}</span>
                        </div>
                        <Badge tone="warning" size="sm">
                            +{rise.percent}%
                        </Badge>
                    </div>
                ))}
                {board.rises.length === 0 && <span className="rds-t-small rds-c-muted">No price went up this month.</span>}
                <div className="flex justify-end gap-2" style={{ paddingTop: 16 }}>
                    <Link to="/recipes-stock" className="rds-btn rds-btn-ghost rds-btn-md" style={{ textDecoration: "none" }}>
                        See recipe costs
                    </Link>
                    <Link to="/menu-performance" className="rds-btn rds-btn-primary rds-btn-md" style={{ textDecoration: "none" }}>
                        Reprice in Menu performance
                    </Link>
                </div>
            </div>
        </RdsModal>
    ) : null;

// ─── New standing order ─────────────────────────────────────────────────

export const StandingDialog = ({ isOpen, board, onClose, onDone }: { isOpen: boolean; board: PurchasingBoard; onClose: () => void; onDone: Done }) => {
    const actions = usePurchasingActions();
    const [itemId, setItemId] = useState("");
    const [quantity, setQuantity] = useState("");
    const [supplierId, setSupplierId] = useState("");
    const [repeat, setRepeat] = useState("daily");
    const [error, setError] = useState<string | null>(null);
    useEffect(() => {
        if (!isOpen) return;
        const first = board.ingredients.find((item) => !item.isInHouse && item.supplierId) ?? board.ingredients[0];
        setItemId(first?.id ?? "");
        setSupplierId(first?.supplierId ?? board.suppliers[0]?.id ?? "");
        setQuantity("");
        setRepeat("daily");
        setError(null);
    }, [isOpen, board.ingredients, board.suppliers]);
    if (!isOpen) return null;
    const item = board.ingredients.find((entry) => entry.id === itemId);
    const save = () => {
        const value = toNumber(quantity);
        if (!itemId || !supplierId) return setError("Pick the ingredient and the supplier.");
        if (!(value > 0)) return setError("Enter a quantity.");
        actions.addStanding.mutate(
            { inventoryItemId: itemId, supplierId, quantity: qty(value), repeat },
            { onSuccess: () => onDone("Standing order started", `${item?.name ?? ""} · ${qty(value)} ${item?.unit ?? ""} · ${REPEAT_LABEL[repeat]}`), onError: (caught) => setError(errorMessage(caught)) },
        );
    };
    return (
        <RdsModal isOpen onClose={onClose} className={W480} title="New standing order" icon="refresh" size="sm" footer={footer(onClose, "Start", save, actions.addStanding.isPending)}>
            <div className="rds-stack-2" style={{ gap: 16 }}>
                <div className="grid grid-cols-2 gap-4">
                    <Select
                        label="Ingredient"
                        options={board.ingredients.filter((entry) => !entry.isInHouse).map((entry) => ({ value: entry.id, label: entry.name }))}
                        value={itemId || undefined}
                        onChange={(value) => {
                            setItemId(value);
                            const next = board.ingredients.find((entry) => entry.id === value);
                            if (next?.supplierId) setSupplierId(next.supplierId);
                        }}
                    />
                    <TextField label="Quantity" value={quantity} inputMode="decimal" onChange={(event) => setQuantity(event.target.value.replace(/[^\d.]/g, ""))} placeholder="e.g. 40" suffix={item?.unit} />
                </div>
                <Select label="Supplier" options={board.suppliers.map((supplier) => ({ value: supplier.id, label: supplier.name }))} value={supplierId || undefined} onChange={setSupplierId} />
                <ChipSelect label="Repeat" items={Object.entries(REPEAT_LABEL).map(([value, label]) => ({ value, label }))} value={repeat} onChange={(value: string) => setRepeat(value || "daily")} size="sm" />
                <span className="rds-t-caption rds-c-muted">Tomorrow’s order is made at 6 pm the evening before, ready to send on WhatsApp.</span>
                {error && <Alert tone="danger">{error}</Alert>}
            </div>
        </RdsModal>
    );
};

// ─── Import suppliers ───────────────────────────────────────────────────

export const ImportDialog = ({ isOpen, onClose, onDone }: { isOpen: boolean; onClose: () => void; onDone: Done }) => {
    const actions = usePurchasingActions();
    const [file, setFile] = useState<File | null>(null);
    const [preview, setPreview] = useState<SupplierPreview[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    useEffect(() => {
        if (isOpen) {
            setFile(null);
            setPreview(null);
            setError(null);
        }
    }, [isOpen]);
    if (!isOpen) return null;

    /** Reads the file and lists the suppliers in it; nothing is saved yet. */
    const pick = (next: File | null) => {
        setFile(next);
        setPreview(null);
        setError(null);
        if (!next) return;
        actions.importSuppliers.mutate({ file: next, preview: true }, { onSuccess: (result) => setPreview(result.preview), onError: (caught) => setError(errorMessage(caught)) });
    };
    const save = () => {
        if (!file) return setError("Pick a file first");
        if (preview && preview.length === 0) return setError("No suppliers found in this file. Check the column names.");
        actions.importSuppliers.mutate(
            { file },
            { onSuccess: (result) => onDone(`${result.added + result.updated} suppliers imported`, `${result.added} new · ${result.updated} updated · review them in the Suppliers tab`), onError: (caught) => setError(errorMessage(caught)) },
        );
    };
    const fresh = preview?.filter((row) => !row.exists).length ?? 0;
    const title = file ? (preview ? `${file.name} · ${preview.length} ${preview.length === 1 ? "supplier" : "suppliers"} found` : `${file.name} · reading…`) : "Drop your Excel or CSV here";

    return (
        <RdsModal isOpen onClose={onClose} className={W480} title="Import suppliers" icon="upload-cloud" size="sm" footer={footer(onClose, "Import", save, actions.importSuppliers.isPending)}>
            <div className="rds-stack-2" style={{ gap: 14 }}>
                <FileUpload
                    title={title}
                    hint="Excel or CSV · one row per supplier"
                    accept=".csv,.xlsx"
                    icon="upload-cloud"
                    onChange={(event) => {
                        pick(event.target.files?.[0] ?? null);
                        event.target.value = "";
                    }}
                />
                {preview && preview.length > 0 && (
                    <div className="rds-stack-0" style={{ maxHeight: 220, overflowY: "auto", border: "1px solid var(--border)", borderRadius: "var(--radius-md)", padding: "0 12px" }}>
                        {preview.map((row, index) => (
                            <div key={`${row.name}-${index}`} className="pu-line" style={index === 0 ? { borderTop: 0 } : undefined}>
                                <div className="rds-stack-0" style={{ minWidth: 0 }}>
                                    <span className="rds-t-small" style={{ fontWeight: 600 }}>
                                        {row.name}
                                    </span>
                                    <span className="rds-t-caption rds-c-muted">{[row.phone, row.items, row.terms, row.delivery].filter(Boolean).join(" · ") || "Name only"}</span>
                                </div>
                                <Badge tone={row.exists ? "neutral" : "success"} size="sm">
                                    {row.exists ? "Update" : "New"}
                                </Badge>
                            </div>
                        ))}
                    </div>
                )}
                {preview && preview.length > 0 && (
                    <span className="rds-t-caption rds-c-muted">
                        {fresh} new · {preview.length - fresh} already in your list (their details will be updated)
                    </span>
                )}
                <span className="rds-t-caption rds-c-muted">Columns: name, phone, items, payment terms, delivery days.</span>
                <div>
                    <Button
                        variant="ghost"
                        size="sm"
                        icon="download"
                        onClick={() =>
                            void fetchFile("/inventory/suppliers/template")
                                .then((blob) => saveBlob(blob, "suppliers_template.xlsx"))
                                .catch((caught) => setError(errorMessage(caught)))
                        }
                    >
                        Download template
                    </Button>
                </div>
                {error && <Alert tone="danger">{error}</Alert>}
            </div>
        </RdsModal>
    );
};

// ─── Add / edit supplier ────────────────────────────────────────────────

type SupplierRow = PurchasingBoard["suppliers"][number];

export const SupplierDialog = ({ supplier, onClose, onDone }: { supplier: SupplierRow | "new" | null; onClose: () => void; onDone: Done }) => {
    const actions = usePurchasingActions();
    const [name, setName] = useState("");
    const [phone, setPhone] = useState("");
    const [items, setItems] = useState("");
    const [terms, setTerms] = useState("Credit 2 days");
    const [delivery, setDelivery] = useState("");
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!supplier) return;
        setError(null);
        const existing = supplier === "new" ? null : supplier;
        setName(existing?.name ?? "");
        setPhone(existing?.phone ?? "");
        setItems(existing?.itemsNote ?? "");
        setTerms(existing?.paymentTerms ?? "Credit 2 days");
        setDelivery(existing?.deliveryNote ?? "");
    }, [supplier]);

    if (!supplier) return null;
    const editing = supplier !== "new";

    const save = () => {
        const clean = name.trim();
        if (!clean) return setError("Add the supplier’s name.");
        if (phone.trim() && !/^\+?[\d\s-]{8,15}$/.test(phone.trim())) return setError("Enter a valid phone number, e.g. 98450 11223.");
        setError(null);
        // Editing: an empty field clears it. Adding: empty fields are left out.
        const value = (text: string) => (text.trim() ? text.trim() : editing ? null : undefined);
        actions.saveSupplier.mutate(
            {
                ...(editing && { id: supplier.id }),
                body: { name: clean, phone: value(phone), itemsNote: value(items), paymentTerms: terms, deliveryNote: value(delivery) },
            },
            {
                onSuccess: () => onDone(editing ? `${clean} updated` : `Supplier added · ${clean}`, phone.trim() ? "Call and WhatsApp now reach them" : undefined),
                onError: (caught) => setError(errorMessage(caught)),
            },
        );
    };

    return (
        <RdsModal
            isOpen
            onClose={onClose}
            className={W480}
            title={editing ? `Edit ${supplier.name}` : "Add supplier"}
            subtitle="Used for orders, Call and WhatsApp"
            icon="users"
            size="sm"
            footer={footer(onClose, editing ? "Save changes" : "Add supplier", save, actions.saveSupplier.isPending)}
        >
            <div className="rds-stack-2" style={{ gap: 16 }}>
                <TextField label="Supplier name" required value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Fresh Farms" />
                <TextField label="Phone (WhatsApp)" inputMode="tel" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="98450 11223" />
                <TextField label="What they supply" value={items} onChange={(event) => setItems(event.target.value)} placeholder="e.g. Vegetables, paneer, chicken" />
                <div className="grid grid-cols-2 gap-4">
                    <Select label="Payment terms" options={[...new Set([...PAYMENT_TERMS, terms])]} value={terms} onChange={setTerms} />
                    <TextField label="Delivery time" value={delivery} onChange={(event) => setDelivery(event.target.value)} placeholder="e.g. Same day" />
                </div>
                {error && <Alert tone="danger">{error}</Alert>}
            </div>
        </RdsModal>
    );
};
