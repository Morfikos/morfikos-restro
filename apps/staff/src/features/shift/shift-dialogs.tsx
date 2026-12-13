import { useEffect, useState } from "react";
import { Alert, Button, ChipSelect, NumericKeypad, Select, TextField } from "@morfikos/design-system";
import { RdsModal } from "@/components/rds-modal";
import { formatAmount } from "@/lib/format";
import { EXPENSE_CATEGORIES } from "./api";

interface BaseDialogProps {
    isOpen: boolean;
    onClose: () => void;
    isSubmitting: boolean;
    error: string | null;
}

/**
 * Keeps only digits and one decimal point with at most 2 decimals.
 *
 * @param value - What was typed.
 * @returns The cleaned amount text.
 */
function cleanAmount(value: string): string {
    const [whole = "", ...rest] = value.replace(/[^\d.]/g, "").split(".");

    return rest.length > 0 ? `${whole}.${rest.join("").slice(0, 2)}` : whole;
}

/**
 * Applies a keypad key to an amount being typed.
 *
 * @param current - The amount so far.
 * @param key - The key pressed ("0"–"9", "." or "⌫").
 * @returns The new amount text.
 */
function pressKey(current: string, key: string): string {
    if (key === "⌫") return current.slice(0, -1);
    return cleanAmount((current === "0" && key !== "." ? "" : current) + key);
}

/** Cancel + one confirm button, for every dialog here. */
function footer(onClose: () => void, label: string, onConfirm: () => void, disabled: boolean, loading: boolean) {
    return [
        <Button key="cancel" variant="secondary" onClick={onClose}>
            Cancel
        </Button>,
        <Button key="confirm" icon="check" disabled={disabled || loading} loading={loading} onClick={onConfirm}>
            {label}
        </Button>,
    ];
}

/** Shows the request error, if any. */
const ErrorAlert = ({ error }: { error: string | null }) =>
    error ? (
        <Alert tone="danger" title="Not saved">
            {error}
        </Alert>
    ) : null;

/**
 * Opens a cash drawer shift with the cash counted in the drawer.
 */
export const OpenShiftDialog = ({ isOpen, onClose, isSubmitting, error, onConfirm }: BaseDialogProps & { onConfirm: (input: { openingCash: number; note?: string }) => void }) => {
    const [cash, setCash] = useState("");
    const [note, setNote] = useState("");

    useEffect(() => {
        if (isOpen) {
            setCash("");
            setNote("");
        }
    }, [isOpen]);

    const confirm = () => onConfirm({ openingCash: Number(cash || 0), note: note.trim() || undefined });

    return (
        <RdsModal isOpen={isOpen} onClose={onClose} title="Open shift" subtitle="Count the cash in the drawer before the first bill." icon="clock" size="sm" footer={footer(onClose, "Open shift", confirm, false, isSubmitting)}>
            <div className="flex flex-col gap-4">
                <div className="flex items-baseline justify-between rounded-lg bg-secondary px-4 py-3">
                    <span className="text-sm text-tertiary">Opening cash</span>
                    <span className="text-2xl font-semibold text-primary tabular-nums">{formatAmount(Number(cash || 0))}</span>
                </div>
                <NumericKeypad onKey={(key) => setCash((current) => pressKey(current, key))} />
                <TextField label="Note" placeholder="Optional, e.g. ₹500 in coins" value={note} onChange={(event) => setNote(event.target.value)} />
                <ErrorAlert error={error} />
            </div>
        </RdsModal>
    );
};

/**
 * Records cash put into (pay in) or taken out of (pay out) the drawer.
 */
export const CashMovementDialog = ({ isOpen, onClose, isSubmitting, error, onConfirm }: BaseDialogProps & { onConfirm: (input: { type: "pay_in" | "pay_out"; amount: number; reason: string }) => void }) => {
    const [type, setType] = useState<"pay_in" | "pay_out">("pay_out");
    const [amount, setAmount] = useState("");
    const [reason, setReason] = useState("");

    useEffect(() => {
        if (isOpen) {
            setType("pay_out");
            setAmount("");
            setReason("");
        }
    }, [isOpen]);

    const valid = Number(amount) > 0 && reason.trim().length > 0;

    return (
        <RdsModal
            isOpen={isOpen}
            onClose={onClose}
            title="Pay in / pay out"
            subtitle="Cash added to or taken from the drawer, outside of sales."
            icon="refresh"
            size="sm"
            footer={footer(onClose, type === "pay_in" ? "Record pay in" : "Record pay out", () => onConfirm({ type, amount: Number(amount), reason: reason.trim() }), !valid, isSubmitting)}
        >
            <div className="flex flex-col gap-4">
                <ChipSelect
                    label="Type"
                    items={[
                        { value: "pay_out", label: "Pay out (cash taken)" },
                        { value: "pay_in", label: "Pay in (cash added)" },
                    ]}
                    value={type}
                    onChange={(value: "pay_in" | "pay_out") => setType(value)}
                />
                <TextField label="Amount" prefix="₹" inputMode="decimal" required value={amount} onChange={(event) => setAmount(cleanAmount(event.target.value))} />
                <TextField label="Reason" required placeholder={type === "pay_out" ? "e.g. Change sent to bank" : "e.g. Extra change from owner"} value={reason} onChange={(event) => setReason(event.target.value)} />
                <ErrorAlert error={error} />
            </div>
        </RdsModal>
    );
};

/**
 * Records an expense paid during the shift (cash ones come out of the drawer).
 */
export const ExpenseDialog = ({
    isOpen,
    onClose,
    isSubmitting,
    error,
    onConfirm,
}: BaseDialogProps & { onConfirm: (input: { category: string; amount: number; description: string; paymentMode: string }) => void }) => {
    const [category, setCategory] = useState("supplies");
    const [amount, setAmount] = useState("");
    const [description, setDescription] = useState("");
    const [paymentMode, setPaymentMode] = useState("cash");

    useEffect(() => {
        if (isOpen) {
            setCategory("supplies");
            setAmount("");
            setDescription("");
            setPaymentMode("cash");
        }
    }, [isOpen]);

    const valid = Number(amount) > 0 && description.trim().length > 0;

    return (
        <RdsModal
            isOpen={isOpen}
            onClose={onClose}
            title="Add expense"
            subtitle="Cash expenses are taken out of the expected drawer cash."
            icon="receipt"
            size="sm"
            footer={footer(onClose, "Add expense", () => onConfirm({ category, amount: Number(amount), description: description.trim(), paymentMode }), !valid, isSubmitting)}
        >
            <div className="flex flex-col gap-4">
                <Select label="Category" options={EXPENSE_CATEGORIES} value={category} onChange={setCategory} />
                <TextField label="Amount" prefix="₹" inputMode="decimal" required value={amount} onChange={(event) => setAmount(cleanAmount(event.target.value))} />
                <TextField label="What was it for?" required placeholder="e.g. Milk and bread" value={description} onChange={(event) => setDescription(event.target.value)} />
                <ChipSelect
                    label="Paid by"
                    size="sm"
                    items={[
                        { value: "cash", label: "Cash" },
                        { value: "upi", label: "UPI" },
                        { value: "card", label: "Card" },
                        { value: "bank_transfer", label: "Bank transfer" },
                    ]}
                    value={paymentMode}
                    onChange={(value: string) => setPaymentMode(value)}
                />
                <ErrorAlert error={error} />
            </div>
        </RdsModal>
    );
};

/**
 * Closes the shift: count the drawer, see the difference from what's
 * expected, then close.
 */
export const CloseShiftDialog = ({
    isOpen,
    onClose,
    isSubmitting,
    error,
    expectedCash,
    onConfirm,
}: BaseDialogProps & { expectedCash: number; onConfirm: (input: { countedCash: number; note?: string }) => void }) => {
    const [counted, setCounted] = useState("");
    const [note, setNote] = useState("");

    useEffect(() => {
        if (isOpen) {
            setCounted("");
            setNote("");
        }
    }, [isOpen]);

    const countedValue = Number(counted || 0);
    const variance = Math.round((countedValue - expectedCash) * 100) / 100;
    const needsNote = counted !== "" && variance !== 0 && note.trim().length === 0;

    return (
        <RdsModal
            isOpen={isOpen}
            onClose={onClose}
            title="Close shift"
            subtitle={`Expected in the drawer: ${formatAmount(expectedCash)}`}
            icon="check-circle"
            size="sm"
            footer={footer(onClose, "Close shift", () => onConfirm({ countedCash: countedValue, note: note.trim() || undefined }), counted === "", isSubmitting)}
        >
            <div className="flex flex-col gap-4">
                <div className="flex items-baseline justify-between rounded-lg bg-secondary px-4 py-3">
                    <span className="text-sm text-tertiary">Cash counted</span>
                    <span className="text-2xl font-semibold text-primary tabular-nums">{formatAmount(countedValue)}</span>
                </div>
                <NumericKeypad onKey={(key) => setCounted((current) => pressKey(current, key))} />
                {counted !== "" && (
                    <div className="flex items-baseline justify-between">
                        <span className="text-sm font-medium text-secondary">Difference</span>
                        <span className={variance === 0 ? "font-semibold text-success-primary" : variance < 0 ? "font-semibold text-error-primary" : "font-semibold text-warning-primary"}>
                            {variance === 0 ? "Matches" : variance < 0 ? `Short ${formatAmount(-variance)}` : `Over ${formatAmount(variance)}`}
                        </span>
                    </div>
                )}
                <TextField
                    label="Note"
                    placeholder={variance !== 0 && counted !== "" ? "Why is the cash different?" : "Optional"}
                    help={needsNote ? "Add a short note explaining the difference." : undefined}
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                />
                <ErrorAlert error={error} />
            </div>
        </RdsModal>
    );
};
