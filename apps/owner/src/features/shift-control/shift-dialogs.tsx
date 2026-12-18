import { useEffect, useState } from "react";
import { Alert, Button, Icon, TextField } from "@morfikos/design-system";
import { useNavigate } from "react-router";
import { RdsModal } from "@/components/rds-modal";
import { type DayReport, type ShiftBoard, errorMessage, rupees, useShiftActions } from "./api";

const WIDE = "w-full max-w-[560px] [&_.rds-dialog]:max-w-none!";
const NARROW = "w-full max-w-[440px] [&_.rds-dialog]:max-w-none!";

/** Rupees typed by a person → paise ("" when empty). */
function toPaise(value: string): number | null {
    const digits = value.replace(/[^\d.]/g, "");
    if (!digits) return null;
    return Math.round(Number(digits) * 100);
}

/** "Over by ₹ 200" / "Short by ₹ 50" / "Matches expected". */
export function differenceLabel(differencePaise: number): string {
    if (differencePaise === 0) return "Matches expected";
    return `${differencePaise > 0 ? "Over" : "Short"} by ${rupees(Math.abs(differencePaise))}`;
}

interface CheckRow {
    ok: boolean;
    title: string;
    detail: string;
    action?: { label: string; onClick: () => void; busy?: boolean };
}

/**
 * Close the day (design board 31): the checklist (bills, orders, stock,
 * cash), the final count per open drawer, then closing.
 */
export const CloseDayDialog = ({ isOpen, board, onClose, onClosed }: { isOpen: boolean; board: ShiftBoard; onClose: () => void; onClosed: (report: DayReport) => void }) => {
    const navigate = useNavigate();
    const actions = useShiftActions();
    const [counts, setCounts] = useState<Record<string, string>>({});
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (isOpen) {
            setCounts({});
            setError(null);
        }
    }, [isOpen]);

    const close = board.close;
    const drawers = close.drawers;
    const counted = drawers.map((drawer) => ({ drawer, paise: toPaise(counts[drawer.shiftId] ?? "") }));
    const allCounted = counted.every((entry) => entry.paise !== null);
    const expected = drawers.reduce((sum, drawer) => sum + drawer.expectedPaise, 0);
    const total = counted.reduce((sum, entry) => sum + (entry.paise ?? 0), 0);

    const rows: CheckRow[] = [
        {
            ok: close.openBills.length === 0,
            title: close.openBills.length ? `${close.openBills.length} ${close.openBills.length === 1 ? "bill" : "bills"} still open` : "All bills settled",
            detail: close.openBills.length ? `${close.openBills.map((bill) => bill.label).slice(0, 3).join(", ")} are still running` : "Nothing left open",
            action: close.openBills[0]?.orderId ? { label: "Settle", onClick: () => navigate(`/pos-billing?order=${close.openBills[0]!.orderId}`) } : undefined,
        },
        {
            ok: close.notHandedOver.length === 0,
            title: close.notHandedOver.length ? `${close.notHandedOver.length} ${close.notHandedOver.length === 1 ? "order" : "orders"} not handed over` : "All orders handed over",
            detail: close.notHandedOver.length ? close.notHandedOver.map((order) => order.label).slice(0, 3).join(", ") : "Kitchen is clear",
            action: close.notHandedOver[0]
                ? {
                      label: "Mark done",
                      busy: actions.handOver.isPending,
                      onClick: () => actions.handOver.mutate(close.notHandedOver[0]!.orderId, { onError: (caught) => setError(errorMessage(caught)) }),
                  }
                : undefined,
        },
        {
            ok: close.stockCounted,
            title: close.stockCounted ? "Stock count done" : "Stock count not done",
            detail: close.stockCounted ? "Closing stock is counted" : "Count milk, paneer, coffee and anything that runs low",
            action: { label: "Mark counted", busy: actions.stockCounted.isPending, onClick: () => actions.stockCounted.mutate(undefined, { onError: (caught) => setError(errorMessage(caught)) }) },
        },
        {
            ok: allCounted,
            title: drawers.length === 0 ? "No cash drawer open" : allCounted ? "Cash counted" : "Cash not counted yet",
            detail: drawers.length === 0 ? "Nothing to count" : allCounted ? differenceLabel(total - expected) : "Enter the final count below",
        },
    ];
    const blockers = rows.filter((row) => !row.ok).map((row) => row.title.toLowerCase());

    const confirm = () => {
        setError(null);
        if (blockers.length) {
            setError(`Finish the checklist first: ${blockers[0]}.`);
            return;
        }
        actions.closeDay.mutate(
            { counts: counted.map((entry) => ({ shiftId: entry.drawer.shiftId, countedPaise: entry.paise ?? 0 })) },
            { onSuccess: (report) => onClosed(report), onError: (caught) => setError(errorMessage(caught)) },
        );
    };

    return (
        <RdsModal
            isOpen={isOpen}
            onClose={onClose}
            className={WIDE}
            title="Close the day"
            subtitle="Check these before closing"
            icon="check-circle"
            footer={
                <div className="flex w-full justify-end gap-2">
                    <Button variant="secondary" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button variant="primary" loading={actions.closeDay.isPending} onClick={confirm}>
                        Close day
                    </Button>
                </div>
            }
        >
            <div className="rds-stack-2" style={{ gap: 4 }}>
                {rows.map((row) => (
                    <div key={row.title} className="mg-row">
                        <span className={row.ok ? "mg-good" : "mg-warn"} style={{ display: "inline-flex" }}>
                            <Icon name={row.ok ? "check-circle" : "alert-triangle"} size={18} />
                        </span>
                        <div className="rds-stack-0 rds-grow">
                            <span className="rds-t-small" style={{ fontWeight: 600 }}>
                                {row.title}
                            </span>
                            <span className="rds-t-caption rds-c-muted">{row.detail}</span>
                        </div>
                        {!row.ok && row.action && (
                            <Button variant="secondary" size="sm" loading={row.action.busy} onClick={row.action.onClick}>
                                {row.action.label}
                            </Button>
                        )}
                    </div>
                ))}
                {drawers.map((drawer) => {
                    const paise = toPaise(counts[drawer.shiftId] ?? "");
                    return (
                        <div key={drawer.shiftId} style={{ paddingTop: 12 }}>
                            <TextField
                                label={drawers.length > 1 ? `Final cash count · ${drawer.name} (${drawer.staffName})` : "Final cash count"}
                                prefix="₹"
                                inputMode="numeric"
                                value={counts[drawer.shiftId] ?? ""}
                                onChange={(event) => setCounts((current) => ({ ...current, [drawer.shiftId]: event.target.value.replace(/[^\d.]/g, "") }))}
                                placeholder={`Expected ${rupees(drawer.expectedPaise)}`}
                                help={paise === null ? "Count the drawer and enter the total" : paise === drawer.expectedPaise ? "Matches the expected cash" : `${differenceLabel(paise - drawer.expectedPaise)} · it will be noted on the report`}
                            />
                        </div>
                    );
                })}
                {blockers.length > 0 && (
                    <Alert tone="warning" title="Not ready to close">
                        {`Still to do: ${blockers.join(", ")}.`}
                    </Alert>
                )}
                {error && <Alert tone="danger">{error}</Alert>}
            </div>
        </RdsModal>
    );
};

/** Writes a message to one person's staff app. */
export const MessageDialog = ({ person, onClose, onSent }: { person: { userId: string; name: string } | null; onClose: () => void; onSent: (to: string) => void }) => {
    const actions = useShiftActions();
    const [text, setText] = useState("");
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        setText("");
        setError(null);
    }, [person]);

    const send = () => {
        if (!person || !text.trim()) return;
        actions.message.mutate(
            { toUserId: person.userId, text: text.trim() },
            { onSuccess: (result) => onSent(result.to), onError: (caught) => setError(errorMessage(caught)) },
        );
    };

    return (
        <RdsModal
            isOpen={Boolean(person)}
            onClose={onClose}
            className={NARROW}
            title={`Message ${person?.name ?? ""}`}
            subtitle="Pops up in their staff app"
            icon="note"
            footer={
                <div className="flex w-full justify-end gap-2">
                    <Button variant="secondary" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button variant="primary" loading={actions.message.isPending} disabled={!text.trim()} onClick={send}>
                        Send
                    </Button>
                </div>
            }
        >
            <TextField label="Message" multiline placeholder="e.g. Please check T4, they’ve asked twice" value={text} onChange={(event) => setText(event.target.value)} maxLength={500} />
            {error && <Alert tone="danger">{error}</Alert>}
        </RdsModal>
    );
};

/** Sets the daily sales target shown on "Sales vs target". */
export const TargetDialog = ({ isOpen, current, onClose, onSaved }: { isOpen: boolean; current: number | null; onClose: () => void; onSaved: () => void }) => {
    const actions = useShiftActions();
    const [value, setValue] = useState("");
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (isOpen) {
            setValue(current ? String(Math.round(current / 100)) : "");
            setError(null);
        }
    }, [isOpen, current]);

    return (
        <RdsModal
            isOpen={isOpen}
            onClose={onClose}
            className={NARROW}
            title="Daily sales target"
            subtitle="Shown on Shift control for every day"
            icon="pie-chart"
            footer={
                <div className="flex w-full justify-end gap-2">
                    <Button variant="secondary" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button
                        variant="primary"
                        loading={actions.target.isPending}
                        onClick={() => actions.target.mutate(toPaise(value) ?? 0, { onSuccess: onSaved, onError: (caught) => setError(errorMessage(caught)) })}
                    >
                        Save target
                    </Button>
                </div>
            }
        >
            <TextField label="Target for the day" prefix="₹" inputMode="numeric" placeholder="65000" value={value} onChange={(event) => setValue(event.target.value.replace(/[^\d]/g, ""))} help="Leave empty to remove the target" />
            {error && <Alert tone="danger">{error}</Alert>}
        </RdsModal>
    );
};

/** The saved day report after closing. */
export const ReportDialog = ({ report, closedBy, onClose }: { report: DayReport | null; closedBy?: string; onClose: () => void }) => {
    const rows: [string, string][] = report
        ? [
              ["Sales", rupees(report.salesPaise)],
              ["Orders", `${report.orders} · avg ${rupees(report.averagePaise)}`],
              ...Object.entries(report.payments).map(([method, paise]) => [`Paid by ${method.toUpperCase()}`, rupees(paise)] as [string, string]),
              ["Discounts", rupees(report.discountsPaise)],
              ["Voids", String(report.voids)],
              ["Refunds", `${report.refunds.count} · ${rupees(report.refunds.amountPaise)}`],
              ["Cash expected", rupees(report.cash.expectedPaise)],
              ["Cash counted", rupees(report.cash.countedPaise)],
              ["Difference", differenceLabel(report.cash.differencePaise)],
              ...report.staffHours.map((entry) => [entry.name, `${Math.floor(entry.minutes / 60)} h ${entry.minutes % 60} min`] as [string, string]),
          ]
        : [];

    return (
        <RdsModal
            isOpen={Boolean(report)}
            onClose={onClose}
            className={WIDE}
            title="Day report"
            subtitle={report ? `${report.businessDate}${closedBy ? ` · closed by ${closedBy}` : ""}` : ""}
            icon="file-text"
            footer={
                <div className="flex w-full justify-end gap-2">
                    <Button variant="secondary" icon="printer" onClick={() => window.print()}>
                        Print
                    </Button>
                    <Button variant="primary" onClick={onClose}>
                        Done
                    </Button>
                </div>
            }
        >
            <div className="flex flex-col">
                {rows.map(([label, value]) => (
                    <div key={label} className="rds-kv rds-kv-center" style={{ padding: "8px 0", borderTop: "1px solid var(--border)" }}>
                        <span className="rds-t-small">{label}</span>
                        <span className="rds-t-heading tnum">{value}</span>
                    </div>
                ))}
                {report?.notes.length ? (
                    <div style={{ paddingTop: 12 }}>
                        <span className="rds-t-small" style={{ fontWeight: 600 }}>
                            Handover notes
                        </span>
                        {report.notes.map((note) => (
                            <p key={note} className="rds-t-small rds-c-muted" style={{ margin: "4px 0 0" }}>
                                {note}
                            </p>
                        ))}
                    </div>
                ) : null}
            </div>
        </RdsModal>
    );
};
