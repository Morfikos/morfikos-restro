import { rupees } from "./pricing";
import type { BillView, KotTicket, OrderDetail } from "./types";

/**
 * Printing for the counter: KOT slips and bills laid out for an 80 mm
 * thermal printer, printed through the browser's print dialog (the
 * device's default printer). Receipts are plain black text by design.
 */

/**
 * Escapes text for HTML.
 *
 * @param value - The text.
 * @returns The escaped text.
 */
function esc(value: string | number | null | undefined): string {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}

/** Receipt styles: 80 mm paper, monospace, no colour. */
const RECEIPT_CSS = `
@page { size: 80mm auto; margin: 4mm; }
* { box-sizing: border-box; }
body { margin: 0; width: 72mm; font: 12px/1.35 ui-monospace, "Cascadia Mono", Consolas, monospace; color: #000; }
h1 { font-size: 15px; margin: 0; text-align: center; }
.c { text-align: center; }
.big { font-size: 18px; font-weight: 700; }
.row { display: flex; justify-content: space-between; gap: 8px; }
.row span:last-child { text-align: right; white-space: nowrap; }
.muted { font-size: 11px; }
hr { border: 0; border-top: 1px dashed #000; margin: 6px 0; }
.item { margin: 3px 0; }
.note { font-size: 11px; padding-left: 12px; }
.copy { page-break-before: always; }
`;

/**
 * Prints HTML through a hidden frame and removes it afterwards.
 *
 * @param title - The document title (shown in the print dialog).
 * @param body - The receipt body HTML.
 */
function printHtml(title: string, body: string): void {
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
    document.body.appendChild(frame);

    const doc = frame.contentDocument;
    if (!doc) return;

    doc.open();
    doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${RECEIPT_CSS}</style></head><body>${body}</body></html>`);
    doc.close();

    const cleanup = () => setTimeout(() => frame.remove(), 1000);
    frame.contentWindow?.addEventListener("afterprint", cleanup, { once: true });
    setTimeout(() => {
        frame.contentWindow?.focus();
        frame.contentWindow?.print();
        // Some browsers don't fire afterprint; remove the frame anyway.
        setTimeout(cleanup, 60_000);
    }, 50);
}

/**
 * Date and time as "11 Dec 2026, 14:05".
 *
 * @param iso - The time.
 * @returns The formatted time.
 */
function stamp(iso: string): string {
    return new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
}

const TYPE_LABEL: Record<string, string> = { DINE_IN: "Dine-in", TAKEAWAY: "Takeaway", DELIVERY: "Delivery" };

/**
 * Prints a KOT slip for the kitchen.
 *
 * @param kot - The KOT ticket.
 */
export function printKot(kot: KotTicket): void {
    const where = kot.tableName ? `Table ${kot.tableName}` : `${TYPE_LABEL[kot.orderType] ?? kot.orderType}${kot.customerName ? ` · ${kot.customerName}` : ""}`;
    const items = kot.items
        .map((item) => {
            const detail = [item.variantName, ...item.addons].filter(Boolean).join(", ");
            return `<div class="item"><div class="row"><span><b>${esc(item.quantity)} × ${esc(item.name)}</b></span></div>${detail ? `<div class="note">${esc(detail)}</div>` : ""}${item.note ? `<div class="note">» ${esc(item.note)}</div>` : ""}</div>`;
        })
        .join("");

    printHtml(
        `KOT ${kot.kotNumber}`,
        `<div class="c big">KOT #${esc(kot.kotNumber)}</div>
         <div class="c">${esc(where)}</div>
         <div class="c muted">${esc(kot.orderNumber)} · ${esc(stamp(kot.createdAt))} · ${esc(kot.createdBy)}</div>
         <hr>${items}<hr>
         ${kot.allergyNote ? `<div><b>ALLERGY:</b> ${esc(kot.allergyNote)}</div>` : ""}
         ${kot.orderNote ? `<div>Note: ${esc(kot.orderNote)}</div>` : ""}`,
    );
}

/**
 * Rebuilds a KOT slip from a saved order (for "Reprint KOT").
 *
 * @param order - The order.
 * @param kotNumber - Which KOT to print (default: the latest).
 * @returns The ticket, or null if the order has no KOT yet.
 */
export function kotFromOrder(order: OrderDetail, kotNumber?: number): KotTicket | null {
    const kot = kotNumber ? order.kots.find((entry) => entry.kotNumber === kotNumber) : order.kots[order.kots.length - 1];
    if (!kot) return null;

    return {
        id: kot.id,
        kotNumber: kot.kotNumber,
        createdAt: kot.createdAt,
        createdBy: order.createdBy?.name ?? "",
        orderNumber: order.orderNumber,
        orderType: order.orderType,
        tableName: order.table?.name ?? null,
        customerName: order.customerName,
        orderNote: order.note,
        allergyNote: null,
        items: order.items
            .filter((item) => item.kotNumber === kot.kotNumber && item.status !== "VOID")
            .map((item) => ({ id: item.id, name: item.name, variantName: item.variantName, addons: [], quantity: item.quantity, note: item.note })),
    };
}

/**
 * Prints the bill (or, once paid, the tax invoice) for the guest.
 *
 * @param order - The order (items, branch and table).
 * @param bill - The bill with server totals and payments.
 * @param copies - 1, or 2 when the branch prints a customer copy.
 */
export function printBill(order: OrderDetail, bill: BillView, copies = 1): void {
    const branch = order.branch;
    const paid = bill.status === "settled";
    const title = paid && bill.invoice ? `Tax invoice ${bill.invoice.invoiceNumber}` : `Bill #${bill.billNumber}`;
    const where = order.table ? `Table ${order.table.name}` : TYPE_LABEL[order.orderType];

    const items = order.items
        .filter((item) => item.status !== "VOID")
        .map(
            (item) =>
                `<div class="item"><div class="row"><span>${esc(item.quantity)} × ${esc(item.name)}${item.variantName ? ` (${esc(item.variantName)})` : ""}</span><span>${esc(rupees(Math.round(item.lineSubtotal * 100), true))}</span></div></div>`,
        )
        .join("");

    const taxes = bill.taxBreakdown?.length
        ? bill.taxBreakdown
              .map(
                  (entry) =>
                      `<div class="row"><span>CGST ${esc(entry.rate / 2)}%</span><span>${esc(rupees(entry.cgstPaise, true))}</span></div><div class="row"><span>SGST ${esc(entry.rate / 2)}%</span><span>${esc(rupees(entry.sgstPaise, true))}</span></div>`,
              )
              .join("")
        : `<div class="row"><span>GST</span><span>${esc(rupees(bill.taxPaise, true))}</span></div>`;

    const payments = bill.payments
        .map(
            (payment) =>
                `<div class="row"><span>Paid · ${esc(payment.method.toUpperCase())}</span><span>${esc(rupees(payment.amountPaise, true))}</span></div>${
                    payment.changePaise ? `<div class="row muted"><span>Cash ${esc(rupees(payment.tenderedPaise ?? 0, true))} · change</span><span>${esc(rupees(payment.changePaise, true))}</span></div>` : ""
                }`,
        )
        .join("");

    const one = `
        <h1>${esc(branch.name)}</h1>
        <div class="c muted">${esc([branch.address, branch.city].filter(Boolean).join(", "))}</div>
        <div class="c muted">${branch.phone ? `Ph ${esc(branch.phone)} · ` : ""}GSTIN ${esc(branch.gstin)}</div>
        ${branch.fssaiNo ? `<div class="c muted">FSSAI ${esc(branch.fssaiNo)}</div>` : ""}
        <hr>
        <div class="c"><b>${esc(title)}</b></div>
        <div class="row muted"><span>${esc(where)}${order.customerName ? ` · ${esc(order.customerName)}` : ""}</span><span>${esc(order.orderNumber)}</span></div>
        <div class="muted">${esc(stamp(bill.settledAt ?? bill.createdAt))}</div>
        <hr>${items}<hr>
        <div class="row"><span>Subtotal</span><span>${esc(rupees(bill.subtotalPaise, true))}</span></div>
        ${bill.discountPaise > 0 ? `<div class="row"><span>Discount</span><span>− ${esc(rupees(bill.discountPaise, true))}</span></div>` : ""}
        ${bill.serviceChargePaise > 0 ? `<div class="row"><span>Service charge ${esc(bill.serviceChargeRate ?? "")}%</span><span>${esc(rupees(bill.serviceChargePaise, true))}</span></div>` : ""}
        ${taxes}
        ${bill.roundOffPaise !== 0 ? `<div class="row"><span>Round-off</span><span>${bill.roundOffPaise > 0 ? "+" : "−"} ${esc(rupees(Math.abs(bill.roundOffPaise), true))}</span></div>` : ""}
        <hr>
        <div class="row big"><span>Total</span><span>${esc(rupees(bill.totalPaise, true))}</span></div>
        ${payments ? `<hr>${payments}` : ""}
        ${!paid && bill.remainingPaise > 0 ? `<div class="row"><span><b>Balance due</b></span><span><b>${esc(rupees(bill.remainingPaise, true))}</b></span></div>` : ""}
        <hr><div class="c">Thank you, visit again!</div>`;

    printHtml(title, one + (copies > 1 ? `<div class="copy"><div class="c muted">CUSTOMER COPY</div>${one}</div>` : ""));
}
