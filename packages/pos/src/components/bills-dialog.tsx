import { useState } from "react";
import { Badge, Button, EmptyState, ListItem, Tabs, TextField } from "@morfikos/design-system";
import { errorMessage, usePosActions, useRunningOrders, useSettledToday } from "../api";
import { MANAGER_ROLES, usePos } from "../context";
import { rupees, toPaise } from "../pricing";
import type { Draft } from "../storage";
import type { OrderRow } from "../types";
import { PosModal } from "./modal";

const TYPE_LABEL: Record<string, string> = { DINE_IN: "Dine-in", TAKEAWAY: "Takeaway", DELIVERY: "Delivery" };

interface BillsDialogProps {
    isOpen: boolean;
    onClose: () => void;
    drafts: Draft[];
    onResumeOrder: (orderId: string) => void;
    onResumeDraft: (draft: Draft) => void;
    onDeleteDraft: (draftId: string) => void;
    /** Reprints a settled bill (on the selected printer). */
    onReprint: (orderId: string) => Promise<void>;
    /** Opens WhatsApp with the bill for the guest. */
    onWhatsApp: (orderId: string) => Promise<void>;
}

/**
 * Minutes since a time, as "12 min" or "1 h 5 min".
 *
 * @param iso - The time.
 * @returns The elapsed time.
 */
function since(iso: string): string {
    const minutes = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60_000));
    return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/**
 * Where an order is: "Table T2" or "Takeaway · Riya".
 *
 * @param order - The order.
 * @returns The label.
 */
function placeOf(order: OrderRow): string {
    return order.table ? `Table ${order.table.name}` : `${TYPE_LABEL[order.orderType] ?? order.orderType}${order.customerName ? ` · ${order.customerName}` : ""}`;
}

/**
 * Bills: held and running orders plus drafts saved on this device (resume
 * in one tap), and today's settled bills (reprint).
 */
export const BillsDialog = ({ isOpen, onClose, drafts, onResumeOrder, onResumeDraft, onDeleteDraft, onReprint, onWhatsApp }: BillsDialogProps) => {
    const { role } = usePos();
    const actions = usePosActions();
    const [tab, setTab] = useState("held");
    const running = useRunningOrders();
    const settled = useSettledToday(isOpen);
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [cancelling, setCancelling] = useState<string | null>(null);
    const [reason, setReason] = useState("");

    const isManager = MANAGER_ROLES.includes(role);
    const heldCount = (running.data?.length ?? 0) + drafts.length;

    const reprint = async (order: OrderRow, how: "print" | "whatsapp") => {
        setBusy(order.id + how);
        setError(null);
        try {
            await (how === "print" ? onReprint(order.id) : onWhatsApp(order.id));
        } catch (caught) {
            setError(errorMessage(caught));
        } finally {
            setBusy(null);
        }
    };

    const cancel = async (orderId: string) => {
        setBusy(orderId);
        setError(null);
        try {
            await actions.cancelOrder(orderId, reason.trim());
            setCancelling(null);
            setReason("");
        } catch (caught) {
            setError(errorMessage(caught));
        } finally {
            setBusy(null);
        }
    };

    return (
        <PosModal isOpen={isOpen} onClose={onClose} title="Bills" subtitle="Held, drafts and today's settled bills" icon="receipt" footer={null}>
            <div className="flex min-h-80 flex-col gap-4">
                <Tabs
                    variant="soft"
                    fill
                    value={tab}
                    onChange={setTab}
                    items={[
                        { value: "held", label: "Held & drafts", count: heldCount },
                        { value: "settled", label: "Settled today", count: settled.data?.length ?? 0 },
                    ]}
                />

                {error && <p className="text-sm text-error-primary">{error}</p>}

                {tab === "held" ? (
                    heldCount === 0 ? (
                        <EmptyState icon="clock" title="No held bills" description="Use Hold bill or Save draft to park an order here." variant="plain" />
                    ) : (
                        <div className="flex flex-col divide-y divide-secondary">
                            {(running.data ?? []).map((order) => (
                                <div key={order.id} className="flex flex-col gap-2 py-1">
                                    <ListItem
                                        icon={order.table ? "layout" : "shopping-bag"}
                                        title={placeOf(order)}
                                        description={`${order.orderNumber} · ${order.itemCount} ${order.itemCount === 1 ? "item" : "items"} · ${since(order.createdAt)}`}
                                        meta={
                                            <span className="flex flex-col items-end gap-1">
                                                <span className="font-semibold text-primary tabular-nums">{rupees(toPaise(order.billTotalAmount ?? order.totalAmount))}</span>
                                                <Badge size="sm" tone={order.status === "BILLED" ? "warning" : "primary"} dot>
                                                    {order.status === "BILLED" ? "Bill ready" : "Running"}
                                                </Badge>
                                            </span>
                                        }
                                        action={
                                            <span className="flex gap-2">
                                                {isManager && order.status === "OPEN" && (
                                                    <Button size="sm" variant="ghost" icon="x" label="Cancel order" onClick={() => setCancelling(cancelling === order.id ? null : order.id)} />
                                                )}
                                                <Button
                                                    size="sm"
                                                    variant="secondary"
                                                    onClick={() => {
                                                        onResumeOrder(order.id);
                                                        onClose();
                                                    }}
                                                >
                                                    Resume
                                                </Button>
                                            </span>
                                        }
                                    />
                                    {cancelling === order.id && (
                                        <div className="flex items-end gap-2 pb-2">
                                            <div className="flex-1">
                                                <TextField label="Why cancel this order?" placeholder="e.g. Guest left" value={reason} onChange={(event) => setReason(event.target.value)} />
                                            </div>
                                            <Button variant="danger" loading={busy === order.id} disabled={reason.trim().length < 3 || busy === order.id} onClick={() => void cancel(order.id)}>
                                                Cancel order
                                            </Button>
                                        </div>
                                    )}
                                </div>
                            ))}
                            {drafts.map((draft) => (
                                <ListItem
                                    key={draft.id}
                                    icon="note"
                                    title={`Draft · ${draft.customerName || (draft.orderType === "DINE_IN" ? "Dine-in" : "Takeaway")}`}
                                    description={`${draft.lines.length} ${draft.lines.length === 1 ? "item" : "items"} · saved ${since(draft.savedAt)} ago on this device`}
                                    meta={rupees(draft.lines.reduce((sum, line) => sum + toPaise(line.unitPrice * line.quantity), 0))}
                                    action={
                                        <span className="flex gap-2">
                                            <Button size="sm" variant="ghost" icon="trash" label="Delete draft" onClick={() => onDeleteDraft(draft.id)} />
                                            <Button
                                                size="sm"
                                                variant="secondary"
                                                onClick={() => {
                                                    onResumeDraft(draft);
                                                    onClose();
                                                }}
                                            >
                                                Resume
                                            </Button>
                                        </span>
                                    }
                                />
                            ))}
                        </div>
                    )
                ) : settled.isPending ? (
                    <EmptyState state="loading" title="Loading today's bills" variant="plain" />
                ) : (settled.data?.length ?? 0) === 0 ? (
                    <EmptyState icon="receipt" title="No settled bills yet today" description="Paid bills appear here so you can reprint them." variant="plain" />
                ) : (
                    <div className="flex flex-col divide-y divide-secondary">
                        {settled.data!.map((order) => (
                            <ListItem
                                key={order.id}
                                icon="check-circle"
                                title={placeOf(order)}
                                description={`${order.invoiceNumber ?? order.orderNumber} · paid ${order.paidAt ? since(order.paidAt) : ""} ago`}
                                meta={rupees(toPaise(order.billTotalAmount ?? order.totalAmount))}
                                action={
                                    <span className="flex gap-2">
                                        {order.customerPhone && (
                                            <Button size="sm" variant="ghost" icon="link" loading={busy === order.id + "whatsapp"} onClick={() => void reprint(order, "whatsapp")}>
                                                WhatsApp
                                            </Button>
                                        )}
                                        <Button size="sm" variant="secondary" icon="printer" loading={busy === order.id + "print"} onClick={() => void reprint(order, "print")}>
                                            Reprint
                                        </Button>
                                    </span>
                                }
                            />
                        ))}
                    </div>
                )}
            </div>
        </PosModal>
    );
};
