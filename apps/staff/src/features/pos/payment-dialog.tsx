import { useEffect, useState } from "react";
import { Alert, Button, ChipSelect, NumericKeypad, TextField } from "@morfikos/design-system";
import { RdsModal } from "@/components/rds-modal";
import { formatAmount } from "@/lib/format";
import type { PaymentInput, PaymentMethod } from "./api";

const METHODS = [
    { value: "CASH", label: "Cash" },
    { value: "UPI", label: "UPI" },
    { value: "CARD", label: "Card" },
];

interface PaymentDialogProps {
    isOpen: boolean;
    onClose: () => void;
    /** What's still to pay, in rupees. */
    balanceDue: number;
    /** "Bill & pay" on an open order, or "Take payment" on a billed one. */
    title: string;
    isSubmitting: boolean;
    error: string | null;
    onConfirm: (payment: PaymentInput) => void;
}

/**
 * Round-up notes a guest is likely to hand over: exact, next ₹100, ₹500, ₹2,000.
 *
 * @param amount - The amount due.
 * @returns Up to four distinct suggestions.
 */
function cashSuggestions(amount: number): number[] {
    const values = [Math.ceil(amount), Math.ceil(amount / 100) * 100, Math.ceil(amount / 500) * 500, Math.ceil(amount / 2000) * 2000];

    return [...new Set(values)].filter((value) => value >= amount).slice(0, 4);
}

/**
 * Takes one payment: cash (with the amount handed over and change due),
 * UPI or card (with an optional reference).
 */
export const PaymentDialog = ({ isOpen, onClose, balanceDue, title, isSubmitting, error, onConfirm }: PaymentDialogProps) => {
    const [method, setMethod] = useState<PaymentMethod>("CASH");
    const [amount, setAmount] = useState("");
    const [tendered, setTendered] = useState("");
    const [reference, setReference] = useState("");

    // Start each payment fresh, for the full amount due.
    useEffect(() => {
        if (isOpen) {
            setMethod("CASH");
            setAmount(String(balanceDue));
            setTendered("");
            setReference("");
        }
    }, [isOpen, balanceDue]);

    const amountValue = Number(amount);
    const tenderedValue = tendered === "" ? amountValue : Number(tendered);
    const change = tenderedValue - amountValue;

    const invalid =
        !(amountValue > 0) ? "Enter the amount" : amountValue > balanceDue + 0.001 ? `Can't be more than ${formatAmount(balanceDue)}` : method === "CASH" && change < 0 ? "Cash received is less than the amount" : null;

    const pressKey = (key: string) =>
        setTendered((current) => {
            if (key === "⌫") return current.slice(0, -1);
            if (key === "." && current.includes(".")) return current;
            if (current.includes(".") && current.split(".")[1]!.length >= 2) return current;
            return (current === "0" ? "" : current) + key;
        });

    const confirm = () => {
        if (invalid) return;

        onConfirm({
            method,
            amount: Math.round(amountValue * 100) / 100,
            ...(method === "CASH" && tendered !== "" && { tenderedAmount: tenderedValue }),
            ...(method !== "CASH" && reference.trim() && { reference: reference.trim() }),
        });
    };

    return (
        <RdsModal
            isOpen={isOpen}
            onClose={onClose}
            title={title}
            subtitle={`Due ${formatAmount(balanceDue)}`}
            icon="receipt"
            size="sm"
            footer={[
                <Button key="cancel" variant="secondary" onClick={onClose}>
                    Cancel
                </Button>,
                <Button key="confirm" icon="check" loading={isSubmitting} disabled={Boolean(invalid) || isSubmitting} onClick={confirm}>
                    {`Record ${amountValue > 0 ? formatAmount(amountValue) : "payment"}`}
                </Button>,
            ]}
        >
            <div className="flex flex-col gap-4">
                <ChipSelect label="Payment method" items={METHODS} value={method} onChange={(value: PaymentMethod) => setMethod(value)} />

                <TextField
                    label="Amount"
                    prefix="₹"
                    inputMode="decimal"
                    value={amount}
                    onChange={(event) => setAmount(event.target.value.replace(/[^\d.]/g, ""))}
                    help={amountValue > 0 && amountValue < balanceDue ? `Part payment. ${formatAmount(balanceDue - amountValue)} will still be due.` : undefined}
                />

                {method === "CASH" ? (
                    <>
                        <div className="flex flex-col gap-2">
                            <span className="text-sm font-medium text-secondary">Cash received</span>
                            <div className="flex flex-wrap gap-2">
                                {cashSuggestions(amountValue || balanceDue).map((value) => (
                                    <Button key={value} size="sm" variant="secondary" onClick={() => setTendered(String(value))}>
                                        {formatAmount(value)}
                                    </Button>
                                ))}
                            </div>
                            <div className="flex items-baseline justify-between rounded-lg bg-secondary px-4 py-3">
                                <span className="text-sm text-tertiary">Received</span>
                                <span className="text-xl font-semibold text-primary tabular-nums">{formatAmount(tenderedValue || 0)}</span>
                            </div>
                            <NumericKeypad onKey={pressKey} />
                        </div>
                        <div className="flex items-baseline justify-between">
                            <span className="text-sm font-medium text-secondary">Change to return</span>
                            <span className={change < 0 ? "text-lg font-semibold text-error-primary tabular-nums" : "text-lg font-semibold text-primary tabular-nums"}>
                                {change < 0 ? `Short ${formatAmount(-change)}` : formatAmount(change)}
                            </span>
                        </div>
                    </>
                ) : (
                    <TextField
                        label={method === "UPI" ? "UPI reference (UTR)" : "Card slip / last 4 digits"}
                        placeholder="Optional"
                        value={reference}
                        onChange={(event) => setReference(event.target.value)}
                    />
                )}

                {(error || (invalid && amount !== "")) && (
                    <Alert tone="danger" title={error ? "Payment not recorded" : "Check the amount"}>
                        {error ?? invalid}
                    </Alert>
                )}
            </div>
        </RdsModal>
    );
};
