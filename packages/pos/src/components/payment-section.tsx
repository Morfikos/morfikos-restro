import { Badge, Button, ChipSelect, TextField } from "@morfikos/design-system";
import { errorCode, errorMessage, useUpiQr } from "../api";
import { rupees, toPaise } from "../pricing";
import type { PaymentMethod } from "../types";

const METHODS = [
    { value: "cash", label: "Cash" },
    { value: "upi", label: "UPI" },
    { value: "card", label: "Card" },
    { value: "split", label: "Split" },
];

/** The split amounts typed, in rupees. */
export interface SplitAmounts {
    cash: string;
    upi: string;
    card: string;
}

interface PaymentSectionProps {
    method: PaymentMethod;
    onMethodChange: (method: PaymentMethod) => void;
    /** What's due now, in paise. */
    duePaise: number;
    cashReceived: string;
    onCashReceivedChange: (value: string) => void;
    reference: string;
    onReferenceChange: (value: string) => void;
    split: SplitAmounts;
    onSplitChange: (split: SplitAmounts) => void;
    /** Tip on top of the bill, in rupees (kept out of sales). */
    tip: string;
    onTipChange: (value: string) => void;
}

/**
 * Cleans an amount being typed.
 *
 * @param value - The text typed.
 * @returns Digits with at most one decimal point.
 */
function amountText(value: string): string {
    const [whole = "", ...rest] = value.replace(/[^\d.]/g, "").split(".");
    return rest.length ? `${whole}.${rest.join("").slice(0, 2)}` : whole;
}

/**
 * How the guest pays, as in the design: cash with Exact / ₹500 / ₹1,000 /
 * ₹2,000 and the change; a UPI QR for the exact amount with the café's UPI
 * ID; card; or a split across all three.
 */
export const PaymentSection = (props: PaymentSectionProps) => {
    const { method, duePaise, cashReceived, split } = props;
    const tipPaise = Number(props.tip) > 0 ? toPaise(Number(props.tip)) : 0;
    const collectPaise = duePaise + tipPaise;
    const upi = useUpiQr(collectPaise, method === "upi");

    const receivedPaise = cashReceived === "" ? collectPaise : toPaise(Number(cashReceived));
    const changePaise = receivedPaise - collectPaise;
    const splitPaise = toPaise(Number(split.cash || 0)) + toPaise(Number(split.upi || 0)) + toPaise(Number(split.card || 0));
    const splitLeft = duePaise - splitPaise;

    return (
        <div className="flex flex-col gap-3">
            <ChipSelect size="sm" label="Payment method" items={METHODS} value={method} onChange={(value: PaymentMethod) => props.onMethodChange(value)} />
            <div className="flex items-end gap-3">
                <div className="w-36">
                    <TextField label="Tip (optional)" prefix="₹" inputMode="decimal" placeholder="0" value={props.tip} onChange={(event) => props.onTipChange(amountText(event.target.value))} />
                </div>
                {tipPaise > 0 && <span className="pb-3 text-sm text-secondary">Collect {rupees(collectPaise)} · tip isn't part of sales</span>}
            </div>

            {method === "cash" && (
                <>
                    <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="secondary" onClick={() => props.onCashReceivedChange("")}>
                            Exact
                        </Button>
                        {[50_000, 100_000, 200_000].map((note) => (
                            <Button key={note} size="sm" variant="secondary" disabled={note < duePaise} onClick={() => props.onCashReceivedChange(String(note / 100))}>
                                {rupees(note)}
                            </Button>
                        ))}
                    </div>
                    <div className="flex items-end gap-3">
                        <div className="flex-1">
                            <TextField
                                label="Cash received"
                                prefix="₹"
                                inputMode="decimal"
                                placeholder={String(collectPaise / 100)}
                                value={cashReceived}
                                onChange={(event) => props.onCashReceivedChange(amountText(event.target.value))}
                            />
                        </div>
                        <span className={changePaise < 0 ? "pb-3 text-sm text-error-primary" : "pb-3 text-sm text-secondary"}>
                            {cashReceived === "" || changePaise === 0 ? "Exact cash" : changePaise < 0 ? `Short ${rupees(-changePaise)}` : `Change ${rupees(changePaise)}`}
                        </span>
                    </div>
                </>
            )}

            {method === "upi" && (
                <div className="flex gap-4 rounded-xl bg-secondary p-3">
                    <div className="flex size-32 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-primary p-1">
                        {upi.data ? (
                            <img src={upi.data.qrDataUrl} alt={`UPI QR for ${rupees(collectPaise)}`} className="size-full" />
                        ) : (
                            <span className="px-2 text-center text-xs text-tertiary">{duePaise < 100 ? "Add items to show a QR" : upi.isError ? "No QR" : "Making QR…"}</span>
                        )}
                    </div>
                    <div className="flex min-w-0 flex-col gap-1">
                        <span className="text-xs text-tertiary">Scan with any UPI app</span>
                        <span className="text-2xl font-semibold text-primary tabular-nums">{rupees(collectPaise)}</span>
                        {upi.data && <span className="truncate text-xs text-tertiary">{upi.data.vpa}</span>}
                        {upi.isError ? (
                            <span className="text-xs text-error-primary">
                                {errorCode(upi.error) === "UPI_NOT_SET" ? "Add the café's UPI ID in payment settings to show a QR." : errorMessage(upi.error)}
                            </span>
                        ) : (
                            duePaise >= 100 && (
                                <span>
                                    <Badge tone="warning" dot size="sm">
                                        Waiting for payment
                                    </Badge>
                                </span>
                            )
                        )}
                        <span className="text-xs text-tertiary">When it shows in your UPI app, tap KOT & bill or Settle.</span>
                    </div>
                </div>
            )}

            {method === "card" && (
                <TextField label="Card slip / last 4 digits" placeholder="Optional" value={props.reference} onChange={(event) => props.onReferenceChange(event.target.value)} />
            )}

            {method === "split" && (
                <div className="flex flex-col gap-2 rounded-xl bg-secondary p-3">
                    <div className="flex justify-between text-sm">
                        <span className="font-medium text-secondary">Split amount</span>
                        <span className="text-tertiary">Total {rupees(duePaise)}</span>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                        {(["cash", "upi", "card"] as const).map((key) => (
                            <TextField
                                key={key}
                                label={key === "upi" ? "UPI" : key === "cash" ? "Cash" : "Card"}
                                prefix="₹"
                                inputMode="decimal"
                                placeholder="0"
                                value={split[key]}
                                onChange={(event) => props.onSplitChange({ ...split, [key]: amountText(event.target.value) })}
                            />
                        ))}
                    </div>
                    <div className="flex justify-between text-sm">
                        <span className="text-tertiary">Entered {rupees(splitPaise)}</span>
                        {splitLeft === 0 ? (
                            <Badge tone="success" dot size="sm">
                                Matches the bill
                            </Badge>
                        ) : (
                            <Badge tone="warning" dot size="sm">
                                {splitLeft > 0 ? `${rupees(splitLeft)} left` : `${rupees(-splitLeft)} too much`}
                            </Badge>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
};
