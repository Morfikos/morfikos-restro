import { useEffect, useState } from "react";
import { Modal as AriaModal, ModalOverlay as AriaModalOverlay } from "react-aria-components";
import { Alert, Badge, Button, ChipSelect, EmptyState, NumericKeypad, TextField } from "@morfikos/design-system";
import { printBill, whatsappBillLink } from "@morfikos/pos";
import { RdsModal } from "@/components/rds-modal";
import { ApiError } from "@/lib/api";
import { cx } from "@/utils/cx";
import { type HistoryDetail, type HistoryStatus, useOrderHistoryActions, useOrderHistoryDetail } from "./api";

export const STATUS_TONE: Record<HistoryStatus, "success" | "warning" | "danger" | "primary" | "neutral"> = {
    completed: "success",
    in_progress: "primary",
    billed: "warning",
    refunded: "warning",
    cancelled: "danger",
};

const REFUND_REASONS = [
    { value: "QUALITY", label: "Food quality" },
    { value: "WRONG_ITEM", label: "Wrong item" },
    { value: "LATE", label: "Very late" },
    { value: "OVERCHARGED", label: "Overcharged" },
    { value: "OTHER", label: "Other" },
];

/**
 * Rupees, e.g. "₹ 1,008" (paise shown only when there are any).
 *
 * @param rupees - The amount.
 * @returns The text.
 */
export function money(rupees: number): string {
    return `₹ ${rupees.toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(rupees) ? 0 : 2, maximumFractionDigits: 2 })}`;
}

/**
 * Date and time as on the design: "Mon, 26 Oct · 8:32 pm".
 *
 * @param iso - The time.
 * @returns The text.
 */
export function when(iso: string): { time: string; date: string } {
    const value = new Date(iso);
    return {
        time: value.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true }).toLowerCase(),
        date: value.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" }),
    };
}

/**
 * A readable message for a failed request.
 *
 * @param error - The error.
 * @returns The message.
 */
function errorMessage(error: unknown): string {
    return error instanceof ApiError ? error.message : "Something went wrong. Try again.";
}

interface OrderDrawerProps {
    branchId: string;
    orderId: string | null;
    onClose: () => void;
    onToast: (title: string, description?: string) => void;
}

/**
 * The side panel for one order, as in the design: channel and status,
 * customer, phone, table, taken by, payment and items; the item list with
 * subtotal and GST; the timeline; and Reprint bill, Send on WhatsApp,
 * Refund and Cancel order.
 */
export const OrderDrawer = ({ branchId, orderId, onClose, onToast }: OrderDrawerProps) => {
    const detail = useOrderHistoryDetail(branchId, orderId);
    const actions = useOrderHistoryActions(branchId);
    const [refundOpen, setRefundOpen] = useState(false);
    const [cancelOpen, setCancelOpen] = useState(false);
    const [printing, setPrinting] = useState(false);
    const order = detail.data;

    const reprint = async (data: HistoryDetail) => {
        if (!data.bill) return;
        setPrinting(true);
        try {
            if (!(await actions.printOnPrinter(data.id))) printBill(data.order, data.bill);
            onToast(`Bill ${data.number} reprinted`, `${money(data.amount)} · ${data.customerName ?? "Guest"}`);
        } catch (error) {
            onToast("Couldn't print", errorMessage(error));
        } finally {
            setPrinting(false);
        }
    };

    const whatsapp = order?.bill ? whatsappBillLink(order.order, order.bill) : null;
    const refundable = order?.invoice ? (order.invoice.totalPaise - order.invoice.creditedPaise) / 100 : 0;

    return (
        <AriaModalOverlay isOpen={orderId !== null} onOpenChange={(open) => !open && onClose()} isDismissable className="fixed inset-0 z-40 flex justify-end bg-overlay/40">
            <AriaModal className="flex h-dvh w-full max-w-[480px] flex-col bg-primary shadow-xl outline-hidden">
                {detail.isPending || !order ? (
                    <div className="flex flex-1 items-center justify-center">
                        {detail.isError ? (
                            <EmptyState state="error" title="Couldn't open the order" description={errorMessage(detail.error)} variant="plain" />
                        ) : (
                            <EmptyState state="loading" title="Opening the order" variant="plain" />
                        )}
                    </div>
                ) : (
                    <>
                        <header className="flex items-start justify-between gap-4 border-b border-secondary px-6 py-5">
                            <div className="flex flex-col gap-2">
                                <h2 className="text-xl font-semibold text-primary">Order {order.number}</h2>
                                <div className="flex flex-wrap items-center gap-2 text-sm text-tertiary">
                                    <Badge tone="neutral" dot size="sm">
                                        {order.channelLabel}
                                    </Badge>
                                    <Badge tone={STATUS_TONE[order.status]} dot size="sm">
                                        {order.statusLabel}
                                    </Badge>
                                    <span>
                                        {when(order.createdAt).date} · {when(order.createdAt).time}
                                    </span>
                                </div>
                            </div>
                            <Button variant="ghost" size="sm" icon="x" label="Close" onClick={onClose} />
                        </header>

                        <div className="flex flex-1 flex-col gap-6 overflow-y-auto px-6 py-5">
                            <dl className="grid grid-cols-2 gap-x-6 gap-y-4 text-sm">
                                <Field label="Customer" value={order.customerName ?? "Guest"} />
                                <Field label="Phone" value={order.customerPhone ?? "No phone"} />
                                <Field label="Table" value={order.table?.name ?? "—"} />
                                <Field label="Taken by" value={order.takenBy ?? "—"} />
                                <Field label="Payment" value={order.paymentMethods.length ? order.paymentMethods.map((method) => method.toUpperCase()).join(" + ") : "Unpaid"} />
                                <Field label="Items" value={`${order.itemCount} ${order.itemCount === 1 ? "item" : "items"}`} />
                            </dl>

                            {(order.note || order.allergyNote || order.cancelReason) && (
                                <Alert tone={order.cancelReason ? "danger" : "warning"} title={order.cancelReason ? "Cancelled" : "Note"}>
                                    {[order.allergyNote && `Allergy: ${order.allergyNote}`, order.note, order.cancelReason].filter(Boolean).join(" · ")}
                                </Alert>
                            )}

                            <section className="flex flex-col gap-3">
                                <h3 className="text-base font-semibold text-primary">Items</h3>
                                <div className="flex flex-col rounded-xl border border-secondary px-4">
                                    {order.order.items.map((item) => (
                                        <div key={item.id} className={cx("flex justify-between gap-4 border-b border-secondary py-3 text-sm last:border-0", item.status === "VOID" && "text-quaternary line-through")}>
                                            <span className="text-primary">
                                                {item.quantity} × {item.name}
                                                {item.variantName ? ` (${item.variantName})` : ""}
                                            </span>
                                            <span className="text-primary tabular-nums">{money(item.lineSubtotal)}</span>
                                        </div>
                                    ))}
                                    <div className="flex flex-col gap-1 border-t border-secondary py-3 text-xs text-tertiary">
                                        <Line label="Subtotal" value={money((order.bill?.subtotalPaise ?? Math.round(order.order.bill.subtotal * 100)) / 100)} />
                                        {(order.bill?.discountPaise ?? 0) > 0 && <Line label="Discount" value={`− ${money(order.bill!.discountPaise / 100)}`} />}
                                        {(order.bill?.serviceChargePaise ?? 0) > 0 && <Line label={`Service charge ${order.bill!.serviceChargeRate}%`} value={money(order.bill!.serviceChargePaise / 100)} />}
                                        {(order.bill?.taxBreakdown ?? []).map((tax) => (
                                            <Line key={tax.rate} label={`GST ${tax.rate}%`} value={money(tax.taxPaise / 100)} />
                                        ))}
                                        {!order.bill && <Line label="GST" value={money(order.order.bill.taxAmount)} />}
                                        {order.refunded > 0 && <Line label="Refunded" value={`− ${money(order.refunded)}`} />}
                                    </div>
                                    <div className="flex justify-between border-t border-secondary py-3">
                                        <span className="font-semibold text-primary">Total</span>
                                        <span className="text-lg font-semibold text-primary tabular-nums">{money(order.amount)}</span>
                                    </div>
                                </div>
                            </section>

                            <section className="flex flex-col gap-3">
                                <h3 className="text-base font-semibold text-primary">Timeline</h3>
                                <ol className="flex flex-col gap-4">
                                    {order.timeline.map((event, index) => (
                                        <li key={index} className="flex gap-3">
                                            <span
                                                className={cx(
                                                    "mt-1.5 size-2.5 shrink-0 rounded-full",
                                                    event.tone === "danger" ? "bg-error-solid" : event.tone === "warning" ? "bg-warning-solid" : "bg-success-solid",
                                                )}
                                                aria-hidden="true"
                                            />
                                            <div className="flex min-w-0 flex-1 flex-col">
                                                <span className="text-sm text-primary">{event.title}</span>
                                                <span className="text-xs text-tertiary">{event.detail}</span>
                                            </div>
                                            <span className="text-xs text-tertiary">{when(event.at).time}</span>
                                        </li>
                                    ))}
                                </ol>
                            </section>
                        </div>

                        <footer className="grid grid-cols-2 gap-3 border-t border-secondary px-6 py-4">
                            <Button variant="secondary" icon="printer" loading={printing} disabled={!order.bill} onClick={() => void reprint(order)}>
                                Reprint bill
                            </Button>
                            <Button variant="secondary" icon="link" disabled={!whatsapp} onClick={() => whatsapp && window.open(whatsapp, "_blank", "noopener")}>
                                Send on WhatsApp
                            </Button>
                            <Button variant="secondary" icon="refresh" disabled={!order.invoice || refundable <= 0} onClick={() => setRefundOpen(true)}>
                                Refund
                            </Button>
                            <Button variant="ghost" icon="x" disabled={order.status !== "in_progress"} onClick={() => setCancelOpen(true)}>
                                Cancel order
                            </Button>
                        </footer>

                        {order.invoice && (
                            <RefundDialog
                                isOpen={refundOpen}
                                onClose={() => setRefundOpen(false)}
                                maxRupees={refundable}
                                invoiceNumber={order.invoice.invoiceNumber}
                                onConfirm={async (input) => {
                                    await actions.refund.mutateAsync({ invoiceId: order.invoice!.id, ...input });
                                    onToast(`Refunded ${money(input.amountPaise / 100)}`, `Credit note issued on ${order.invoice!.invoiceNumber}`);
                                }}
                            />
                        )}
                        <CancelDialog
                            isOpen={cancelOpen}
                            onClose={() => setCancelOpen(false)}
                            number={order.number}
                            onConfirm={async (reason) => {
                                await actions.cancel.mutateAsync({ orderId: order.id, reason });
                                onToast(`Order ${order.number} cancelled`);
                            }}
                        />
                    </>
                )}
            </AriaModal>
        </AriaModalOverlay>
    );
};

/** A label and value in the details grid. */
const Field = ({ label, value }: { label: string; value: string }) => (
    <div className="flex flex-col gap-0.5">
        <dt className="text-tertiary">{label}</dt>
        <dd className="text-primary">{value}</dd>
    </div>
);

/** A label and amount in the bill breakdown. */
const Line = ({ label, value }: { label: string; value: string }) => (
    <div className="flex justify-between">
        <span>{label}</span>
        <span className="tabular-nums">{value}</span>
    </div>
);

/**
 * Refund (a GST credit note on the invoice): amount, reason and a manager PIN.
 */
const RefundDialog = ({
    isOpen,
    onClose,
    maxRupees,
    invoiceNumber,
    onConfirm,
}: {
    isOpen: boolean;
    onClose: () => void;
    maxRupees: number;
    invoiceNumber: string;
    onConfirm: (input: { amountPaise: number; reasonCode: string; managerPin: string }) => Promise<void>;
}) => {
    const [amount, setAmount] = useState("");
    const [reason, setReason] = useState("QUALITY");
    const [pin, setPin] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (isOpen) {
            setAmount(String(maxRupees));
            setReason("QUALITY");
            setPin("");
            setError(null);
        }
    }, [isOpen, maxRupees]);

    const value = Number(amount);
    const valid = value > 0 && value <= maxRupees && pin.length >= 4;

    const confirm = async () => {
        setBusy(true);
        setError(null);
        try {
            await onConfirm({ amountPaise: Math.round(value * 100), reasonCode: reason, managerPin: pin });
            onClose();
        } catch (caught) {
            setError(errorMessage(caught));
        } finally {
            setBusy(false);
        }
    };

    return (
        <RdsModal
            isOpen={isOpen}
            onClose={onClose}
            title="Refund"
            subtitle={`A GST credit note on ${invoiceNumber}. Up to ${money(maxRupees)}.`}
            icon="refresh"
            size="sm"
            footer={[
                <Button key="cancel" variant="secondary" onClick={onClose}>
                    Cancel
                </Button>,
                <Button key="ok" variant="danger" loading={busy} disabled={!valid || busy} onClick={() => void confirm()}>
                    {value > 0 ? `Refund ${money(value)}` : "Refund"}
                </Button>,
            ]}
        >
            <div className="flex flex-col gap-4">
                <TextField label="Amount" prefix="₹" inputMode="decimal" value={amount} error={value > maxRupees ? `Up to ${money(maxRupees)}` : undefined} onChange={(event) => setAmount(event.target.value.replace(/[^\d.]/g, ""))} />
                <ChipSelect size="sm" label="Reason" items={REFUND_REASONS} value={reason} onChange={(next: string) => setReason(next)} />
                <div className="flex flex-col gap-2">
                    <span className="text-sm font-medium text-secondary">Manager PIN</span>
                    <div className="flex h-12 items-center justify-center gap-3 rounded-lg bg-secondary" aria-label={`${pin.length} digits entered`}>
                        {Array.from({ length: Math.max(4, pin.length) }, (_, index) => (
                            <span key={index} className={index < pin.length ? "size-3 rounded-full bg-fg-primary" : "size-3 rounded-full border border-primary"} />
                        ))}
                    </div>
                    <NumericKeypad keys={["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"]} onKey={(key) => setPin((current) => (key === "⌫" ? current.slice(0, -1) : key && current.length < 6 ? current + key : current))} />
                </div>
                {error && (
                    <Alert tone="danger" title="Not refunded">
                        {error}
                    </Alert>
                )}
            </div>
        </RdsModal>
    );
};

/** Cancels an order still in progress, with a reason. */
const CancelDialog = ({ isOpen, onClose, number, onConfirm }: { isOpen: boolean; onClose: () => void; number: string; onConfirm: (reason: string) => Promise<void> }) => {
    const [reason, setReason] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (isOpen) {
            setReason("");
            setError(null);
        }
    }, [isOpen]);

    const confirm = async () => {
        setBusy(true);
        try {
            await onConfirm(reason.trim());
            onClose();
        } catch (caught) {
            setError(errorMessage(caught));
        } finally {
            setBusy(false);
        }
    };

    return (
        <RdsModal
            isOpen={isOpen}
            onClose={onClose}
            title={`Cancel order ${number}`}
            subtitle="The kitchen stops cooking it and the table is freed."
            icon="x"
            size="sm"
            footer={[
                <Button key="keep" variant="secondary" onClick={onClose}>
                    Keep order
                </Button>,
                <Button key="cancel" variant="danger" loading={busy} disabled={reason.trim().length < 3 || busy} onClick={() => void confirm()}>
                    Cancel order
                </Button>,
            ]}
        >
            <div className="flex flex-col gap-4">
                <TextField label="Reason" placeholder="e.g. Guest left before food arrived" value={reason} onChange={(event) => setReason(event.target.value)} />
                {error && (
                    <Alert tone="danger" title="Not cancelled">
                        {error}
                    </Alert>
                )}
            </div>
        </RdsModal>
    );
};
