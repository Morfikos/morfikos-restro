import { useState } from "react";
import { Badge, Button, Card, DataTable, EmptyState, PageHeader, StatCard } from "@morfikos/design-system";
import { useMe } from "@/features/auth/api";
import { ApiError } from "@/lib/api";
import { formatAmount, formatClock } from "@/lib/format";
import { useAuthStore } from "@/stores/auth-store";
import { EXPENSE_CATEGORIES, type Shift, useCurrentShift, useRecentShifts, useShiftActions } from "./api";
import { CashMovementDialog, CloseShiftDialog, ExpenseDialog, OpenShiftDialog } from "./shift-dialogs";

/** Only these roles may open, close and move cash (the API enforces it too). */
const MANAGER_ROLES = ["owner", "manager"];

type DialogName = "open" | "cash" | "expense" | "close" | null;

/**
 * A readable message for a failed request.
 *
 * @param error - The error.
 * @returns The message, or null when there's no error.
 */
function errorMessage(error: unknown): string | null {
    if (!error) return null;
    return error instanceof ApiError ? error.message : "Something went wrong. Check your connection and try again.";
}

/**
 * A date as "4 Dec".
 *
 * @param iso - The date.
 * @returns The short date.
 */
function shortDate(iso: string): string {
    return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

/**
 * Cash difference as badge text with a tone.
 *
 * @param variance - Counted minus expected.
 * @returns The badge cell for the table.
 */
function varianceCell(variance: number | null) {
    if (variance === null) return "—";
    if (variance === 0) return { badge: "success", text: "Matches" };
    return variance < 0 ? { badge: "danger", text: `Short ${formatAmount(-variance)}` } : { badge: "warning", text: `Over ${formatAmount(variance)}` };
}

/**
 * Shift: the cash drawer for the signed-in cashier. Open a shift with the
 * opening cash, see sales by method and the expected drawer cash live,
 * record pay ins/outs and expenses, and close with the counted cash.
 * Owners and managers do the cash actions; staff see their own shift.
 */
export const ShiftPage = () => {
    const branchId = useAuthStore((state) => state.branchId);
    const { data: me, isPending: meLoading } = useMe();
    const current = useCurrentShift(branchId);
    const recent = useRecentShifts(branchId);
    const actions = useShiftActions();
    const [dialog, setDialog] = useState<DialogName>(null);
    const [closedShift, setClosedShift] = useState<Shift | null>(null);

    const isManager = MANAGER_ROLES.includes(me?.user.role ?? "");
    const shift = current.data ?? null;
    const summary = shift?.summary;

    const closeDialog = () => {
        setDialog(null);
        Object.values(actions).forEach((mutation) => mutation.reset());
    };

    if (!branchId) {
        return (
            <div className="p-6 lg:p-8">
                <EmptyState state="locked" title="No branch selected" description="Your account isn't linked to a branch yet. Ask your manager to add you to one." variant="card" />
            </div>
        );
    }

    const history = (
        <section className="flex flex-col gap-4">
            <h2 className="text-lg font-semibold text-primary">Recent shifts</h2>
            <DataTable
                pagination={false}
                loading={recent.isPending}
                emptyText="No shifts yet. Your first closed shift will appear here."
                columns={[
                    { key: "shift", label: "Shift" },
                    { key: "date", label: "Date" },
                    { key: "cashier", label: "Cashier" },
                    { key: "status", label: "Status" },
                    { key: "opening", label: "Opening cash", align: "end" },
                    { key: "expected", label: "Expected cash", align: "end" },
                    { key: "counted", label: "Counted", align: "end" },
                    { key: "variance", label: "Difference" },
                ]}
                rows={(recent.data ?? []).map((entry) => ({
                    shift: `#${entry.shiftNumber}`,
                    date: `${shortDate(entry.openedAt)} · ${formatClock(entry.openedAt)}${entry.closedAt ? `–${formatClock(entry.closedAt)}` : ""}`,
                    cashier: entry.staff?.name ?? "—",
                    status: entry.status === "open" ? { badge: "primary", text: "Open" } : { badge: "neutral", text: "Closed" },
                    opening: formatAmount(entry.openingCash),
                    expected: entry.expectedCash !== null ? formatAmount(entry.expectedCash) : "—",
                    counted: entry.countedCash !== null ? formatAmount(entry.countedCash) : "—",
                    variance: varianceCell(entry.variance),
                }))}
            />
        </section>
    );

    const dialogs = (
        <>
            <OpenShiftDialog
                isOpen={dialog === "open"}
                onClose={closeDialog}
                isSubmitting={actions.open.isPending}
                error={errorMessage(actions.open.error)}
                onConfirm={(input) => actions.open.mutate({ branchId, ...input }, { onSuccess: () => { setClosedShift(null); setDialog(null); } })}
            />
            {shift && (
                <>
                    <CashMovementDialog
                        isOpen={dialog === "cash"}
                        onClose={closeDialog}
                        isSubmitting={actions.cashMovement.isPending}
                        error={errorMessage(actions.cashMovement.error)}
                        onConfirm={(input) => actions.cashMovement.mutate({ shiftId: shift.id, ...input }, { onSuccess: () => setDialog(null) })}
                    />
                    <ExpenseDialog
                        isOpen={dialog === "expense"}
                        onClose={closeDialog}
                        isSubmitting={actions.expense.isPending}
                        error={errorMessage(actions.expense.error)}
                        onConfirm={(input) => actions.expense.mutate({ branchId, shiftId: shift.id, ...input }, { onSuccess: () => setDialog(null) })}
                    />
                    <CloseShiftDialog
                        isOpen={dialog === "close"}
                        onClose={closeDialog}
                        isSubmitting={actions.close.isPending}
                        error={errorMessage(actions.close.error)}
                        expectedCash={summary?.expectedCash ?? 0}
                        onConfirm={(input) =>
                            actions.close.mutate(
                                { shiftId: shift.id, ...input },
                                {
                                    onSuccess: (closed) => {
                                        setClosedShift(closed);
                                        setDialog(null);
                                    },
                                },
                            )
                        }
                    />
                </>
            )}
        </>
    );

    // No open shift (yet, or just closed).
    if (!shift) {
        return (
            <div className="flex flex-col gap-6 p-6 lg:p-8">
                <PageHeader eyebrow="Cash drawer" title="Shift" subtitle="Open a shift before taking cash, and close it at the end of the day." />

                {current.isPending || meLoading ? (
                    <EmptyState state="loading" title="Loading your shift" variant="plain" />
                ) : current.isError ? (
                    <EmptyState state="error" title="Couldn't load your shift" description={errorMessage(current.error) ?? undefined} actionLabel="Try again" actionIcon="refresh" onAction={() => void current.refetch()} variant="card" />
                ) : closedShift ? (
                    <EmptyState
                        state="success"
                        title={`Shift #${closedShift.shiftNumber} closed`}
                        description={`Counted ${formatAmount(closedShift.countedCash ?? 0)} against ${formatAmount(closedShift.expectedCash ?? 0)} expected${
                            closedShift.variance ? ` (${closedShift.variance < 0 ? "short" : "over"} ${formatAmount(Math.abs(closedShift.variance))})` : ", it matches"
                        }.`}
                        actionLabel={isManager ? "Open a new shift" : undefined}
                        actionIcon="plus"
                        onAction={() => setDialog("open")}
                        variant="card"
                    />
                ) : isManager ? (
                    <EmptyState
                        icon="clock"
                        title="No shift open"
                        description="Count the cash in the drawer and open a shift. Every cash, UPI and card payment you take will be added to it."
                        actionLabel="Open shift"
                        actionIcon="plus"
                        onAction={() => setDialog("open")}
                    />
                ) : (
                    <EmptyState
                        icon="clock"
                        title="No shift open for you"
                        description="Shifts are opened and closed by the owner or a manager. Ask them to open one in your name."
                    />
                )}

                {isManager && history}
                {dialogs}
            </div>
        );
    }

    const movements = [
        ...shift.cashMovements.map((movement) => ({
            id: movement.id,
            at: movement.createdAt,
            title: movement.type === "pay_in" ? "Pay in" : "Pay out",
            detail: movement.reason,
            amount: movement.type === "pay_in" ? movement.amount : -movement.amount,
        })),
        ...shift.expenses.map((expense) => ({
            id: expense.id,
            at: expense.createdAt,
            title: `Expense · ${EXPENSE_CATEGORIES.find((entry) => entry.value === expense.category)?.label ?? expense.category}`,
            detail: `${expense.description}${expense.paymentMode !== "cash" ? ` (paid by ${expense.paymentMode.replace("_", " ")})` : ""}`,
            amount: -expense.amount,
        })),
    ].sort((a, b) => b.at.localeCompare(a.at));

    const drawerRows: [string, number][] = summary
        ? [
              ["Opening cash", summary.openingCash],
              ["Cash sales", summary.cashSales],
              ["Pay ins", summary.payIns],
              ["Pay outs", -summary.payOuts],
              ["Cash expenses", -summary.cashExpenses],
          ]
        : [];

    return (
        <div className="flex flex-col gap-6 p-6 lg:p-8">
            <PageHeader
                eyebrow="Cash drawer"
                title={`Shift #${shift.shiftNumber}`}
                subtitle={`Opened ${shortDate(shift.openedAt)} at ${formatClock(shift.openedAt)}${shift.staff ? ` · ${shift.staff.name}` : ""}`}
                actions={
                    isManager ? (
                        <>
                            <Button variant="secondary" icon="refresh" onClick={() => setDialog("cash")}>
                                Pay in / out
                            </Button>
                            <Button variant="secondary" icon="receipt" onClick={() => setDialog("expense")}>
                                Add expense
                            </Button>
                            <Button icon="check-circle" onClick={() => setDialog("close")}>
                                Close shift
                            </Button>
                        </>
                    ) : (
                        <Badge tone="primary" dot>
                            Open
                        </Badge>
                    )
                }
            />

            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <StatCard label="Total sales" icon="pie-chart" value={formatAmount(summary?.totalSales ?? 0)} caption={`${summary?.paymentsCount ?? 0} payments · ${summary?.settledBills ?? 0} bills settled`} />
                <StatCard label="Cash" icon="receipt" value={formatAmount(summary?.cashSales ?? 0)} caption="Goes into the drawer" />
                <StatCard label="UPI" icon="link" value={formatAmount(summary?.upiSales ?? 0)} caption="Straight to the bank" />
                <StatCard label="Card" icon="file-text" value={formatAmount(summary?.cardSales ?? 0)} caption="Settled by the card machine" />
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <Card title="Expected in the drawer" description="What you should count when you close." icon="package">
                    <div className="flex flex-col gap-2">
                        {drawerRows.map(([label, value]) => (
                            <div key={label} className="flex justify-between text-sm">
                                <span className="text-tertiary">{label}</span>
                                <span className="text-primary tabular-nums">{value < 0 ? `− ${formatAmount(-value)}` : formatAmount(Math.abs(value))}</span>
                            </div>
                        ))}
                        <hr className="my-2 border-secondary" />
                        <div className="flex items-baseline justify-between">
                            <span className="font-semibold text-primary">Expected cash</span>
                            <span className="text-2xl font-semibold text-primary tabular-nums">{formatAmount(summary?.expectedCash ?? 0)}</span>
                        </div>
                    </div>
                </Card>

                <Card title="Cash movements & expenses" description="Everything that moved cash outside of sales." icon="refresh">
                    {movements.length === 0 ? (
                        <p className="py-6 text-center text-sm text-tertiary">Nothing yet. Pay ins, pay outs and expenses will be listed here.</p>
                    ) : (
                        <ul className="flex flex-col divide-y divide-secondary">
                            {movements.map((entry) => (
                                <li key={entry.id} className="flex items-start justify-between gap-4 py-3">
                                    <div className="min-w-0">
                                        <p className="text-sm font-medium text-primary">{entry.title}</p>
                                        <p className="truncate text-xs text-tertiary">
                                            {formatClock(entry.at)} · {entry.detail}
                                        </p>
                                    </div>
                                    <span className={entry.amount < 0 ? "text-sm font-semibold text-primary tabular-nums" : "text-sm font-semibold text-success-primary tabular-nums"}>
                                        {entry.amount < 0 ? `− ${formatAmount(-entry.amount)}` : `+ ${formatAmount(entry.amount)}`}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    )}
                </Card>
            </div>

            {isManager && history}
            {dialogs}
        </div>
    );
};
