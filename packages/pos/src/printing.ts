import { errorMessage, usePosActions } from "./api";
import { kotFromOrder, printBill, printKot } from "./print";
import { rupees } from "./pricing";
import type { BillView, KotTicket, OrderDetail, PosSettings } from "./types";

/**
 * Printing that follows the POS settings: the selected network printer
 * (through the API), or this device's printer (the browser's print dialog).
 * If the network printer can't be reached, it falls back to this device.
 *
 * @param settings - The branch's POS settings.
 * @returns Print functions; each resolves to a warning to show, or null.
 */
export function usePrinting(settings: PosSettings) {
    const actions = usePosActions();
    const network = settings.billPrinter !== "browser" && settings.printers.some((printer) => printer.id === settings.billPrinter);
    const copies = settings.printCustomerCopy ? 2 : 1;

    return {
        /** Prints a KOT (the given ticket, or the order's latest). */
        kot: async (order: OrderDetail, kot?: KotTicket | null): Promise<string | null> => {
            const ticket = kot ?? kotFromOrder(order);
            if (!ticket) return "This order hasn't been sent to the kitchen yet";

            if (network) {
                try {
                    await actions.printOnPrinter(order.id, "kot", ticket.kotNumber);
                    return null;
                } catch (error) {
                    printKot(ticket);
                    return `Printer not reachable, printed here instead. ${errorMessage(error)}`;
                }
            }

            printKot(ticket);
            return null;
        },

        /** Prints the bill (or the tax invoice once paid). */
        bill: async (order: OrderDetail, bill: BillView): Promise<string | null> => {
            if (network) {
                try {
                    await actions.printOnPrinter(order.id, "bill");
                    return null;
                } catch (error) {
                    printBill(order, bill, copies);
                    return `Printer not reachable, printed here instead. ${errorMessage(error)}`;
                }
            }

            printBill(order, bill, copies);
            return null;
        },
    };
}

/**
 * A WhatsApp link that opens a chat with the guest, with the bill typed in.
 * Free: it uses the cashier's own WhatsApp (no paid messaging API).
 *
 * @param order - The order (items, branch, phone).
 * @param bill - The bill with totals and the invoice number.
 * @returns The wa.me link, or null when the order has no phone number.
 */
export function whatsappBillLink(order: OrderDetail, bill: BillView): string | null {
    const digits = (order.customerPhone ?? "").replace(/\D/g, "");
    if (digits.length < 10) return null;

    const lines = [
        `*${order.branch.name}*`,
        bill.invoice ? `Invoice ${bill.invoice.invoiceNumber}` : `Bill #${bill.billNumber}`,
        "",
        ...order.items.filter((item) => item.status !== "VOID").map((item) => `${item.quantity} x ${item.name} - ${rupees(Math.round(item.lineSubtotal * 100), true)}`),
        "",
        bill.discountPaise > 0 ? `Discount: -${rupees(bill.discountPaise, true)}` : "",
        bill.serviceChargePaise > 0 ? `Service charge: ${rupees(bill.serviceChargePaise, true)}` : "",
        `GST: ${rupees(bill.taxPaise, true)}`,
        `*Total: ${rupees(bill.totalPaise, true)}*`,
        bill.status === "settled" ? "Paid. Thank you, visit again!" : `Balance due: ${rupees(bill.remainingPaise, true)}`,
    ].filter((line, index, all) => line !== "" || all[index - 1] !== "");

    return `https://wa.me/${digits.length === 10 ? `91${digits}` : digits}?text=${encodeURIComponent(lines.join("\n"))}`;
}
