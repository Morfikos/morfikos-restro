import { Dialog as AriaDialog, Modal as AriaModal, ModalOverlay as AriaModalOverlay } from "react-aria-components";
import { Badge, Button, EmptyState } from "@morfikos/design-system";
import { cx } from "@/utils/cx";
import { errorMessage, type StaffLimits, useStaffProfile } from "./api";
import { clock, DAY_SHORT, initials, PERMISSION_LABEL, rupees, shiftLabel, statusText, whenLabel } from "./format";

/** "discount ₹ 200 · refund ₹ 0 · voids 0 per shift · drawer opens 1". */
function limitsLine(limits: StaffLimits): string {
    const money = (value: number | null) => (value === null ? "No limit" : rupees(value));
    const count = (value: number | null) => (value === null ? "No limit" : String(value));
    return `Limits · discount ${money(limits.discountLimit)} · refund ${money(limits.refundLimit)} · voids ${count(limits.voidsPerShift)} per shift · drawer opens ${count(limits.drawerOpensPerShift)}`;
}

/**
 * A person's profile, sliding in from the right: details, weekly schedule,
 * today's clock log, what they can do, limits and recent activity.
 */
export const ProfilePanel = ({
    userId,
    onClose,
    onEdit,
    onResetPin,
    onDeactivate,
    onActivate,
    busy,
}: {
    userId: string | null;
    onClose: () => void;
    onEdit: () => void;
    onResetPin: () => void;
    onDeactivate: () => void;
    onActivate: () => void;
    busy: boolean;
}) => {
    const profile = useStaffProfile(userId);
    const data = profile.data;
    const person = data?.person;
    const status = person ? statusText(person.statusNow) : null;

    return (
        <AriaModalOverlay isOpen={userId !== null} onOpenChange={(open) => !open && onClose()} isDismissable className="fixed inset-0 z-50 flex justify-end bg-overlay/40">
            <AriaModal className="flex h-full w-full max-w-lg flex-col bg-primary shadow-xl outline-hidden">
                <AriaDialog aria-label={person?.name ?? "Staff profile"} className="flex h-full flex-col outline-hidden">
                    {!data || !person ? (
                        <div className="flex flex-1 items-center justify-center p-6">
                            {profile.isError ? (
                                <EmptyState state="error" title="Couldn't load the profile" description={errorMessage(profile.error)} actionLabel="Close" onAction={onClose} variant="plain" />
                            ) : (
                                <EmptyState state="loading" title="Loading profile" variant="plain" />
                            )}
                        </div>
                    ) : (
                        <>
                            <header className="flex items-start gap-4 border-b border-secondary p-6">
                                <span className="flex size-14 shrink-0 items-center justify-center rounded-full bg-brand-primary text-lg font-semibold text-brand-secondary">{initials(person.name)}</span>
                                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                                    <h2 className="truncate text-lg font-semibold text-primary">{person.name}</h2>
                                    <div className="flex flex-wrap gap-1.5">
                                        <Badge tone="neutral" variant="outline" size="sm">
                                            {person.role?.name ?? "No role"}
                                        </Badge>
                                        {status && (
                                            <Badge tone={status.tone} size="sm" dot>
                                                {status.label}
                                            </Badge>
                                        )}
                                    </div>
                                </div>
                                <Button variant="ghost" size="sm" icon="x" label="Close" onClick={onClose} />
                            </header>

                            <div className="flex flex-1 flex-col gap-6 overflow-y-auto p-6">
                                <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                                    <div>
                                        <dt className="text-tertiary">Phone</dt>
                                        <dd className="text-primary">{person.phone ?? "—"}</dd>
                                    </div>
                                    <div>
                                        <dt className="text-tertiary">Outlets</dt>
                                        <dd className="text-primary">{person.branches.map((branch) => branch.name).join(", ") || "—"}</dd>
                                    </div>
                                    <div>
                                        <dt className="text-tertiary">Shift</dt>
                                        <dd className="text-primary">{shiftLabel(person.shift)}</dd>
                                    </div>
                                    <div>
                                        <dt className="text-tertiary">Last login</dt>
                                        <dd className="text-primary">{whenLabel(person.lastLoginAt)}</dd>
                                    </div>
                                    {person.tables.length > 0 && (
                                        <div className="col-span-2">
                                            <dt className="text-tertiary">Tables</dt>
                                            <dd className="text-primary">{person.tables.map((table) => table.name).join(", ")}</dd>
                                        </div>
                                    )}
                                    {person.salary?.amount !== null && person.salary?.amount !== undefined && (
                                        <div className="col-span-2">
                                            <dt className="text-tertiary">Salary</dt>
                                            <dd className="text-primary">
                                                {rupees(person.salary.amount)} {person.salary.type === "monthly" ? "/ month" : person.salary.type === "daily" ? "/ day" : "/ hour"}
                                            </dd>
                                        </div>
                                    )}
                                </dl>

                                <section className="flex flex-col gap-2">
                                    <h3 className="text-md font-semibold text-primary">Weekly schedule</h3>
                                    <div className="flex flex-wrap gap-1.5">
                                        {DAY_SHORT.map((day, index) => (
                                            <span
                                                key={day}
                                                className={cx("rounded-full px-2.5 py-0.5 text-xs font-medium", person.shift.workDays.includes(index + 1) ? "bg-brand-primary text-brand-secondary" : "bg-secondary text-tertiary")}
                                            >
                                                {day}
                                            </span>
                                        ))}
                                    </div>
                                </section>

                                <section className="flex flex-col gap-2">
                                    <h3 className="text-md font-semibold text-primary">Clock log today</h3>
                                    {data.clockLog.length === 0 ? (
                                        <div className="flex justify-between border-b border-secondary pb-2 text-sm text-secondary">
                                            <span>{person.statusNow.code === "off_today" ? "No shift today" : "Not clocked in yet"}</span>
                                            <span>—</span>
                                        </div>
                                    ) : (
                                        <ul className="flex flex-col">
                                            {data.clockLog.map((entry, index) => (
                                                <li key={`${entry.at}-${index}`} className="flex justify-between border-b border-secondary py-2 text-sm text-secondary">
                                                    <span>{entry.label}</span>
                                                    <span className="tabular-nums">{clock(entry.at)}</span>
                                                </li>
                                            ))}
                                            <li className="pt-2 text-xs text-tertiary">
                                                Worked {Math.floor(data.workedMinutesToday / 60)} h {data.workedMinutesToday % 60} min today
                                            </li>
                                        </ul>
                                    )}
                                </section>

                                <section className="flex flex-col gap-2">
                                    <h3 className="text-md font-semibold text-primary">Can do ({data.canDo.length})</h3>
                                    <div className="flex flex-wrap gap-1.5">
                                        {data.canDo.map((code) => (
                                            <span key={code} className="rounded-md bg-secondary px-2 py-1 text-xs font-medium text-secondary">
                                                {PERMISSION_LABEL[code]}
                                            </span>
                                        ))}
                                        {data.canDo.length === 0 && <span className="text-sm text-tertiary">Nothing yet. Tick permissions for their role.</span>}
                                    </div>
                                    <p className="text-xs text-tertiary">{limitsLine(data.limits)}</p>
                                </section>

                                <section className="flex flex-col gap-2">
                                    <h3 className="text-md font-semibold text-primary">Recent activity</h3>
                                    {data.recent.length === 0 ? (
                                        <p className="text-sm text-tertiary">Nothing yet today.</p>
                                    ) : (
                                        <ul className="flex flex-col">
                                            {data.recent.map((entry) => (
                                                <li key={entry.id} className="flex justify-between gap-3 border-b border-secondary py-2 text-sm">
                                                    <span className="text-primary">{entry.label}</span>
                                                    <span className="shrink-0 text-xs text-tertiary">{entry.at ? whenLabel(entry.at).replace(/^Today /, "") : "Today"}</span>
                                                </li>
                                            ))}
                                        </ul>
                                    )}
                                </section>
                            </div>

                            <footer className="flex gap-2 border-t border-secondary p-4">
                                <Button variant="secondary" icon="edit" block onClick={onEdit} disabled={person.status !== "active"}>
                                    Edit
                                </Button>
                                <Button variant="secondary" icon="refresh" block onClick={onResetPin} loading={busy} disabled={person.status !== "active"}>
                                    {person.invitePending ? "Resend invite" : "Reset PIN"}
                                </Button>
                                {person.status === "active" ? (
                                    <Button variant="ghost" block onClick={onDeactivate}>
                                        Deactivate
                                    </Button>
                                ) : (
                                    <Button variant="ghost" block onClick={onActivate}>
                                        Reactivate
                                    </Button>
                                )}
                            </footer>
                        </>
                    )}
                </AriaDialog>
            </AriaModal>
        </AriaModalOverlay>
    );
};
