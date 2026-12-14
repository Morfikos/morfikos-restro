import { useMemo, useState } from "react";
import { Badge, Button, EmptyState, Select, TextField } from "@morfikos/design-system";
import { cx } from "@/utils/cx";
import type { StaffBoard, StaffPerson } from "./api";
import { initials, rupees, shiftLabel, STATUS_FILTERS, statusText, whenLabel } from "./format";

/** A summary card with a Show / Clear link that filters the table. */
const SummaryCard = ({ label, value, caption, tone, active, onToggle }: { label: string; value: number; caption: string; tone: "success" | "neutral" | "danger"; active: boolean; onToggle: () => void }) => (
    <article className={cx("flex flex-col gap-1 rounded-xl border bg-primary p-4 shadow-xs", active ? "border-brand ring-1 ring-brand" : "border-secondary")}>
        <span className="text-sm text-tertiary">{label}</span>
        <span className={cx("text-display-xs font-semibold tabular-nums", tone === "success" && value > 0 ? "text-success-primary" : tone === "danger" && value > 0 ? "text-error-primary" : "text-primary")}>{value}</span>
        <div className="flex items-center justify-between gap-2">
            <span className="truncate text-sm text-tertiary">{caption}</span>
            <button type="button" className="shrink-0 text-sm font-semibold text-secondary hover:text-primary" onClick={onToggle}>
                {active ? "Clear" : "Show"}
            </button>
        </div>
    </article>
);

/** The "…" menu on a row. */
const RowMenu = ({ person, onClose, onChangeRole, onResetPin, onDeactivate, onActivate }: { person: StaffPerson; onClose: () => void; onChangeRole: () => void; onResetPin: () => void; onDeactivate: () => void; onActivate: () => void }) => {
    const item = "rounded-lg px-3 py-2 text-left text-sm text-secondary hover:bg-secondary hover:text-primary";
    const run = (action: () => void) => () => {
        onClose();
        action();
    };
    return (
        <div role="menu" className="absolute top-full right-0 z-20 mt-1 flex w-48 flex-col rounded-xl border border-secondary bg-primary p-1.5 shadow-lg" onMouseLeave={onClose}>
            {person.status === "active" ? (
                <>
                    <button role="menuitem" type="button" className={item} onClick={run(onChangeRole)}>
                        Change role
                    </button>
                    <button role="menuitem" type="button" className={item} onClick={run(onResetPin)}>
                        {person.invitePending ? "Resend invite" : "Reset PIN"}
                    </button>
                    <button role="menuitem" type="button" className={cx(item, "text-error-primary hover:text-error-primary")} onClick={run(onDeactivate)}>
                        Deactivate
                    </button>
                </>
            ) : (
                <button role="menuitem" type="button" className={item} onClick={run(onActivate)}>
                    Reactivate
                </button>
            )}
        </div>
    );
};

interface PeopleTabProps {
    board: StaffBoard;
    branchId: string | null;
    onBranchChange: (branchId: string | null) => void;
    onOpenProfile: (person: StaffPerson) => void;
    onEdit: (person: StaffPerson) => void;
    onChangeRole: (person: StaffPerson) => void;
    onResetPin: (person: StaffPerson) => void;
    onDeactivate: (person: StaffPerson) => void;
    onActivate: (person: StaffPerson) => void;
    onAdd: () => void;
}

/**
 * People: who's on shift, on break, late, or hasn't set their PIN, and
 * everyone's role, status, shift, last login and today's numbers.
 */
export const PeopleTab = ({ board, branchId, onBranchChange, onOpenProfile, onEdit, onChangeRole, onResetPin, onDeactivate, onActivate, onAdd }: PeopleTabProps) => {
    const [search, setSearch] = useState("");
    const [roleFilter, setRoleFilter] = useState("all");
    const [statusFilter, setStatusFilter] = useState("all");
    const [menuFor, setMenuFor] = useState<string | null>(null);

    const people = useMemo(() => {
        const query = search.trim().toLowerCase();
        const status = STATUS_FILTERS.find((entry) => entry.value === statusFilter);
        return board.people.filter(
            (person) =>
                (statusFilter === "deactivated" || person.status === "active") &&
                (roleFilter === "all" || person.role?.id === roleFilter) &&
                (!status || status.match(person)) &&
                (!query || person.name.toLowerCase().includes(query) || (person.phone ?? "").replace(/\s/g, "").includes(query.replace(/\s/g, ""))),
        );
    }, [board.people, search, roleFilter, statusFilter]);

    const toggle = (value: string) => setStatusFilter((current) => (current === value ? "all" : value));
    const { summary } = board;
    const breakCaption = summary.onBreak.length ? summary.onBreak.map((entry) => `${entry.name.split(" ")[0]} · ${entry.minutes} min`).join(", ") : "Nobody on break";
    const lateCaption = summary.lateOrAbsent.length ? `${summary.lateOrAbsent.map((name) => name.split(" ")[0]).join(", ")} not clocked in` : "Everyone's on time";
    const deactivatedCount = board.people.filter((person) => person.status !== "active").length;

    return (
        <div className="flex flex-col gap-6">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <SummaryCard label="On shift now" value={summary.onShift} caption="Clocked in and working" tone="success" active={statusFilter === "on_shift"} onToggle={() => toggle("on_shift")} />
                <SummaryCard label="On break" value={summary.onBreak.length} caption={breakCaption} tone="neutral" active={statusFilter === "on_break"} onToggle={() => toggle("on_break")} />
                <SummaryCard label="Late or absent" value={summary.lateOrAbsent.length} caption={lateCaption} tone="danger" active={statusFilter === "late"} onToggle={() => toggle("late")} />
                <SummaryCard label="Invites pending" value={summary.invitesPending} caption="Haven't set their PIN yet" tone="neutral" active={statusFilter === "invite"} onToggle={() => toggle("invite")} />
            </div>

            <div className="flex flex-wrap gap-3">
                <div className="min-w-64 flex-1">
                    <TextField icon="search" placeholder="Search name or phone" value={search} onChange={(event) => setSearch(event.target.value)} aria-label="Search staff" />
                </div>
                <div className="w-44">
                    <Select options={[{ value: "all", label: "All roles" }, ...board.roles.map((role) => ({ value: role.id, label: role.name }))]} value={roleFilter} onChange={setRoleFilter} />
                </div>
                <div className="w-44">
                    <Select
                        options={[
                            { value: "all", label: "All statuses" },
                            ...STATUS_FILTERS.filter((entry) => entry.value !== "deactivated" || deactivatedCount > 0).map((entry) => ({ value: entry.value, label: entry.label })),
                        ]}
                        value={statusFilter}
                        onChange={setStatusFilter}
                    />
                </div>
                {board.branches.length > 1 && (
                    <div className="w-44">
                        <Select
                            options={[{ value: "all", label: "All outlets" }, ...board.branches.map((branch) => ({ value: branch.id, label: branch.name }))]}
                            value={branchId ?? "all"}
                            onChange={(value) => onBranchChange(value === "all" ? null : value)}
                        />
                    </div>
                )}
            </div>

            {board.people.length === 0 ? (
                <EmptyState icon="users" title="No staff yet" description="Add your managers, cashiers, waiters and kitchen team. They sign in with their phone and a PIN." actionLabel="Add staff" actionIcon="user-plus" onAction={onAdd} variant="card" />
            ) : people.length === 0 ? (
                <EmptyState state="no-results" title="Nobody matches" description="Try another search or filter." actionLabel="Clear filters" onAction={() => { setSearch(""); setRoleFilter("all"); setStatusFilter("all"); }} variant="card" />
            ) : (
                <div className="overflow-x-auto rounded-xl border border-secondary bg-primary shadow-xs">
                    <table className="w-full min-w-[960px] text-left text-sm">
                        <thead className="bg-secondary text-secondary">
                            <tr>
                                <th className="px-4 py-3 font-medium">Name</th>
                                <th className="px-4 py-3 font-medium">Role</th>
                                <th className="px-4 py-3 font-medium">Status now</th>
                                <th className="px-4 py-3 font-medium">Shift today</th>
                                <th className="px-4 py-3 font-medium">Last login</th>
                                <th className="px-4 py-3 text-right font-medium">Today</th>
                                <th className="px-4 py-3 text-right font-medium">Actions</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-secondary">
                            {people.map((person) => {
                                const status = statusText(person.statusNow);
                                const today = person.today;
                                return (
                                    <tr key={person.userId} className={cx("hover:bg-secondary/50", person.status !== "active" && "opacity-60")}>
                                        <td className="px-4 py-3">
                                            <button type="button" className="flex items-center gap-3 text-left" onClick={() => onOpenProfile(person)}>
                                                <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-brand-primary text-xs font-semibold text-brand-secondary">{initials(person.name)}</span>
                                                <span className="flex flex-col">
                                                    <span className="font-semibold text-primary">{person.name}</span>
                                                    <span className="text-xs text-tertiary">{person.phone ?? person.email ?? ""}</span>
                                                </span>
                                            </button>
                                        </td>
                                        <td className="px-4 py-3">
                                            <Badge tone="neutral" variant="outline" size="sm">
                                                {person.role?.name ?? "No role"}
                                            </Badge>
                                        </td>
                                        <td className="px-4 py-3">
                                            <div className="flex flex-col items-start gap-1">
                                                <Badge tone={status.tone} size="sm" dot>
                                                    {status.label}
                                                </Badge>
                                                <span className="text-xs text-tertiary">{status.detail}</span>
                                            </div>
                                        </td>
                                        <td className="px-4 py-3 text-primary">{shiftLabel(person.shift)}</td>
                                        <td className="px-4 py-3 text-secondary">{whenLabel(person.lastLoginAt)}</td>
                                        <td className="px-4 py-3 text-right">
                                            <div className="flex flex-col items-end">
                                                <span className="font-semibold text-primary tabular-nums">{today.amount > 0 ? rupees(today.amount) : "—"}</span>
                                                {today.tickets > 0 ? (
                                                    <span className="text-xs text-tertiary">{today.tickets} tickets</span>
                                                ) : today.orders > 0 ? (
                                                    <span className="text-xs text-tertiary">
                                                        {today.orders} {today.orders === 1 ? "order" : "orders"}
                                                    </span>
                                                ) : null}
                                            </div>
                                        </td>
                                        <td className="px-4 py-3">
                                            <div className="relative flex justify-end gap-1">
                                                <Button size="sm" variant="ghost" icon="search" label="Open profile" onClick={() => onOpenProfile(person)} />
                                                <Button size="sm" variant="ghost" icon="edit" label="Edit" disabled={person.status !== "active"} onClick={() => onEdit(person)} />
                                                <Button size="sm" variant="ghost" icon="more-horizontal" label="More" onClick={() => setMenuFor(menuFor === person.userId ? null : person.userId)} />
                                                {menuFor === person.userId && (
                                                    <RowMenu
                                                        person={person}
                                                        onClose={() => setMenuFor(null)}
                                                        onChangeRole={() => onChangeRole(person)}
                                                        onResetPin={() => onResetPin(person)}
                                                        onDeactivate={() => onDeactivate(person)}
                                                        onActivate={() => onActivate(person)}
                                                    />
                                                )}
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}
        </div>
    );
};
