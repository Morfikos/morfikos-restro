import { Badge, Button, EmptyState } from "@morfikos/design-system";
import { cx } from "@/utils/cx";
import { errorMessage, type StaffActivityEntry, type StaffHours } from "./api";
import { ACTIVITY_KIND, DAY_SHORT, initials, whenLabel } from "./format";

/** Activity: every change to staff, roles, permissions and limits. */
export const ActivityTab = ({
    entries,
    loading,
    error,
    exporting,
    onExport,
}: {
    entries: StaffActivityEntry[] | undefined;
    loading: boolean;
    error: unknown;
    exporting: boolean;
    onExport: () => void;
}) => (
    <section className="rounded-2xl border border-secondary bg-primary p-6 shadow-xs">
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-secondary pb-4">
            <div>
                <h2 className="text-lg font-semibold text-primary">Activity</h2>
                <p className="text-sm text-tertiary">Every change to staff, roles, permissions and limits</p>
            </div>
            <Button variant="secondary" icon="download" loading={exporting} onClick={onExport} disabled={!entries?.length}>
                Export log
            </Button>
        </header>
        {error ? (
            <EmptyState state="error" title="Couldn't load the activity" description={errorMessage(error)} variant="plain" />
        ) : loading || !entries ? (
            <EmptyState state="loading" title="Loading activity" variant="plain" />
        ) : entries.length === 0 ? (
            <EmptyState icon="inbox" title="Nothing yet" description="Changes to staff, roles, permissions and limits show here." variant="plain" />
        ) : (
            <ul className="divide-y divide-secondary">
                {entries.map((entry) => {
                    const kind = ACTIVITY_KIND[entry.kind] ?? { label: entry.kind, tone: "neutral" as const };
                    return (
                        <li key={entry.id} className="flex items-center gap-4 py-3.5">
                            <span className="w-32 shrink-0 text-sm text-tertiary">{whenLabel(entry.createdAt)}</span>
                            <div className="flex min-w-0 flex-1 flex-col">
                                <span className="text-sm font-medium text-primary">{entry.message}</span>
                                <span className="text-xs text-tertiary">by {entry.actorName}</span>
                            </div>
                            <Badge tone={kind.tone} size="sm">
                                {kind.label}
                            </Badge>
                        </li>
                    );
                })}
            </ul>
        )}
    </section>
);

/** "26 Oct – 1 Nov" */
function weekLabel(start: string, end: string): string {
    const format = (value: string) => new Date(`${value}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
    return `${format(start)} – ${format(end)}`;
}

/** Hours: per person per day from clock-in and clock-out, with overtime. */
export const HoursTab = ({
    hours,
    loading,
    error,
    exporting,
    isThisWeek,
    onExport,
    onWeek,
}: {
    hours: StaffHours | undefined;
    loading: boolean;
    error: unknown;
    exporting: boolean;
    isThisWeek: boolean;
    onExport: () => void;
    onWeek: (direction: -1 | 1 | 0) => void;
}) => (
    <section className="overflow-hidden rounded-2xl border border-secondary bg-primary shadow-xs">
        <header className="flex flex-wrap items-start justify-between gap-3 p-5">
            <div>
                <h2 className="text-lg font-semibold text-primary">{isThisWeek ? "Hours this week" : "Hours"}</h2>
                <p className="text-sm text-tertiary">From clock-in and clock-out{hours ? ` · ${weekLabel(hours.weekStart, hours.weekEnd)}` : ""}</p>
            </div>
            <div className="flex flex-wrap gap-2">
                <Button variant="ghost" icon="chevron-left" label="Previous week" onClick={() => onWeek(-1)} />
                {!isThisWeek && (
                    <Button variant="ghost" onClick={() => onWeek(0)}>
                        This week
                    </Button>
                )}
                <Button variant="ghost" icon="chevron-right" label="Next week" disabled={isThisWeek} onClick={() => onWeek(1)} />
                <Button variant="secondary" icon="download" loading={exporting} onClick={onExport} disabled={!hours?.staff.length}>
                    Export for payroll
                </Button>
            </div>
        </header>
        {error ? (
            <EmptyState state="error" title="Couldn't load hours" description={errorMessage(error)} variant="plain" />
        ) : loading || !hours ? (
            <EmptyState state="loading" title="Loading hours" variant="plain" />
        ) : hours.staff.length === 0 ? (
            <EmptyState icon="clock" title="No staff yet" description="Hours show here once your team clocks in." variant="plain" />
        ) : (
            <div className="overflow-x-auto">
                <table className="w-full min-w-[860px] text-sm">
                    <thead className="bg-secondary text-secondary">
                        <tr>
                            <th className="px-5 py-3 text-left font-medium">Staff</th>
                            {DAY_SHORT.map((day) => (
                                <th key={day} className="px-2 py-3 text-center font-medium">
                                    {day}
                                </th>
                            ))}
                            <th className="px-3 py-3 text-right font-medium">Total</th>
                            <th className="px-5 py-3 text-right font-medium">Overtime</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-secondary">
                        {hours.staff.map((person) => {
                            const longDay = (value: number | null) => value !== null && value > Math.max(person.expectedHours ?? 0, 10);
                            return (
                                <tr key={person.userId}>
                                    <td className="px-5 py-3">
                                        <div className="flex items-center gap-3">
                                            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-brand-primary text-xs font-semibold text-brand-secondary">{initials(person.name)}</span>
                                            <span className="flex flex-col">
                                                <span className="font-semibold text-primary">{person.name}</span>
                                                <span className="text-xs text-tertiary">{person.roleName}</span>
                                            </span>
                                        </div>
                                    </td>
                                    {person.days.map((value, index) => (
                                        <td key={index} className={cx("px-2 py-3 text-center tabular-nums", value === null ? "text-tertiary" : longDay(value) ? "font-medium text-warning-primary" : "text-primary")}>
                                            {value === null ? "—" : value}
                                        </td>
                                    ))}
                                    <td className="px-3 py-3 text-right text-md font-semibold text-primary tabular-nums">{person.total} h</td>
                                    <td className={cx("px-5 py-3 text-right tabular-nums", person.overtime > 0 ? "text-warning-primary" : "text-tertiary")}>{person.overtime > 0 ? `${person.overtime} h` : "—"}</td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
                <p className="px-5 py-3 text-xs text-tertiary">Overtime is hours above 48 in the week. Days over 10 hours are highlighted.</p>
            </div>
        )}
    </section>
);
