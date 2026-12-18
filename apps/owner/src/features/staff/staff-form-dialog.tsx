import { useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, ChipSelect, Icon, OptionCard, Select, TextField } from "@morfikos/design-system";
import { RdsModal } from "@/components/rds-modal";
import { cx } from "@/utils/cx";
import type { OvertimeRule, PayMethod, SalaryType, ShiftPreset, StaffBoard, StaffFeature, StaffFormBody, StaffPerson } from "./api";
import { DAY_SHORT, FEATURES, SHIFT_PRESETS, shiftHours, TIME_OPTIONS, timeLabel } from "./format";

interface StaffFormDialogProps {
    isOpen: boolean;
    onClose: () => void;
    board: StaffBoard;
    /** The person being edited; add a new one when missing. */
    person?: StaffPerson | null;
    /** Outlet the page is showing (preselected for new people). */
    branchId: string | null;
    saving: boolean;
    error: string | null;
    onSubmit: (body: StaffFormBody) => void;
}

const SALARY_LABEL: Record<SalaryType, string> = { monthly: "Monthly fixed salary", daily: "Daily wage", hourly: "Hourly wage" };
const SALARY_AMOUNT_LABEL: Record<SalaryType, string> = { monthly: "Monthly salary (₹)", daily: "Daily wage (₹)", hourly: "Hourly wage (₹)" };
const OVERTIME_LABEL: Record<OvertimeRule, string> = { none: "Not paid", "1x": "Paid at normal rate", "1.5x": "Paid at 1.5×", "2x": "Paid at 2×" };
const PAY_LABEL: Record<PayMethod, string> = { bank: "Bank transfer", cash: "Cash", upi: "UPI" };

/** Phone shown without +91 for typing. */
const localPhone = (phone: string | null | undefined) => (phone ?? "").replace(/^\+91/, "");

/**
 * Add staff / Edit staff: details, role, outlets, tables they look after,
 * feature access, shift, salary and how they get their login PIN.
 */
export const StaffFormDialog = ({ isOpen, onClose, board, person, branchId, saving, error, onSubmit }: StaffFormDialogProps) => {
    const editing = Boolean(person);
    const defaultRole = board.roles.find((role) => role.key === "waiter") ?? board.roles[0];

    const [name, setName] = useState("");
    const [phone, setPhone] = useState("");
    const [roleId, setRoleId] = useState(defaultRole?.id ?? "");
    const [branchIds, setBranchIds] = useState<string[]>([]);
    const [tableIds, setTableIds] = useState<string[]>([]);
    const [features, setFeatures] = useState<StaffFeature[] | null>(null);
    const [preset, setPreset] = useState<ShiftPreset>("morning");
    const [start, setStart] = useState<string | null>("09:00");
    const [end, setEnd] = useState<string | null>("21:00");
    const [expected, setExpected] = useState("12");
    const [workDays, setWorkDays] = useState<number[]>([1, 2, 3, 4, 5]);
    const [salaryType, setSalaryType] = useState<SalaryType>("monthly");
    const [salary, setSalary] = useState("");
    const [overtime, setOvertime] = useState<OvertimeRule>("none");
    const [payMethod, setPayMethod] = useState<PayMethod>("bank");
    const [pinMode, setPinMode] = useState<"invite" | "pin" | "keep">("invite");
    const [pin, setPin] = useState("");
    const [touched, setTouched] = useState(false);

    // Fill the form when it opens.
    useEffect(() => {
        if (!isOpen) return;
        setTouched(false);
        if (person) {
            setName(person.name);
            setPhone(localPhone(person.phone));
            setRoleId(person.role?.id ?? defaultRole?.id ?? "");
            setBranchIds(person.branches.map((branch) => branch.id));
            setTableIds(person.tables.map((table) => table.id));
            setFeatures(person.featuresCustom ? person.features : null);
            setPreset(person.shift.preset ?? "custom");
            setStart(person.shift.start);
            setEnd(person.shift.end);
            setExpected(person.shift.expectedHours === null ? String(shiftHours(person.shift.start, person.shift.end) ?? "") : String(person.shift.expectedHours));
            setWorkDays(person.shift.workDays);
            setSalaryType(person.salary?.type ?? "monthly");
            setSalary(person.salary?.amount === null || person.salary?.amount === undefined ? "" : String(person.salary.amount));
            setOvertime(person.salary?.overtimeRule ?? "none");
            setPayMethod(person.salary?.payMethod ?? "bank");
            setPinMode("keep");
        } else {
            setName("");
            setPhone("");
            setRoleId(defaultRole?.id ?? "");
            setBranchIds(branchId ? [branchId] : board.branches.slice(0, 1).map((branch) => branch.id));
            setTableIds([]);
            setFeatures(null);
            setPreset("morning");
            setStart("09:00");
            setEnd("21:00");
            setExpected("12");
            setWorkDays([1, 2, 3, 4, 5]);
            setSalaryType("monthly");
            setSalary("");
            setOvertime("none");
            setPayMethod("bank");
            setPinMode("invite");
        }
        setPin("");
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, person?.userId]);

    const role = board.roles.find((entry) => entry.id === roleId) ?? defaultRole;
    const shownFeatures = features ?? role?.defaultFeatures ?? [];
    const isWaiterRole = role?.baseRole === "waiter";

    // Tables of the chosen outlets, grouped by floor.
    const tableGroups = useMemo(() => {
        const groups = new Map<string, { title: string; tables: StaffBoard["tables"] }>();
        for (const table of board.tables.filter((entry) => branchIds.includes(entry.branchId))) {
            const branchName = board.branches.find((branch) => branch.id === table.branchId)?.name;
            const key = `${table.branchId}:${table.floor?.id ?? "none"}`;
            const title = `${branchIds.length > 1 && branchName ? `${branchName} · ` : ""}${table.floor?.name ?? "No floor"}`;
            const group = groups.get(key) ?? { title, tables: [] };
            group.tables.push(table);
            groups.set(key, group);
        }
        return [...groups.values()].map((group) => {
            const sorted = group.tables.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
            const range = sorted.length > 1 ? `${sorted[0].name}–${sorted[sorted.length - 1].name}` : (sorted[0]?.name ?? "");
            return { title: `${group.title} · ${range}`, tables: sorted };
        });
    }, [board.tables, board.branches, branchIds]);

    const nameError = touched && name.trim().length < 2 ? "Enter their name" : undefined;
    const phoneDigits = phone.replace(/\D/g, "");
    const phoneError = touched && phoneDigits.length < 10 ? "Enter a 10-digit phone number" : undefined;
    const pinError = touched && pinMode === "pin" && !/^\d{4,6}$/.test(pin) ? "PIN must be 4 to 6 digits" : undefined;
    const branchError = touched && branchIds.length === 0 ? "Pick at least one outlet" : undefined;
    const hours = shiftHours(start, end);

    const choosePreset = (value: ShiftPreset) => {
        setPreset(value);
        const found = SHIFT_PRESETS.find((entry) => entry.value === value);
        if (found?.start && found.end) {
            setStart(found.start);
            setEnd(found.end);
            setExpected(String(shiftHours(found.start, found.end) ?? ""));
        }
    };

    const toggleFeature = (code: StaffFeature) => {
        const next = shownFeatures.includes(code) ? shownFeatures.filter((entry) => entry !== code) : [...shownFeatures, code];
        setFeatures(next);
    };

    const toggleTable = (id: string) => setTableIds((current) => (current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]));

    const submit = () => {
        setTouched(true);
        if (name.trim().length < 2 || phoneDigits.length < 10 || branchIds.length === 0 || !roleId || (pinMode === "pin" && !/^\d{4,6}$/.test(pin))) return;
        const defaults = role?.defaultFeatures ?? [];
        const sameAsDefaults = features === null || (features.length === defaults.length && features.every((feature) => defaults.includes(feature)));
        onSubmit({
            name: name.trim(),
            phone: phoneDigits.length === 10 ? `+91${phoneDigits}` : `+${phoneDigits}`,
            roleId,
            branchIds,
            tableIds: isWaiterRole ? tableIds.filter((id) => board.tables.some((table) => table.id === id && branchIds.includes(table.branchId))) : [],
            features: sameAsDefaults ? null : features,
            shiftPreset: preset,
            shiftStart: start,
            shiftEnd: end,
            expectedHours: expected.trim() === "" ? null : Number(expected),
            workDays: [...workDays].sort(),
            salaryType: board.canSeeSalary ? salaryType : null,
            salary: board.canSeeSalary && salary.trim() !== "" ? Number(salary) : null,
            overtimeRule: board.canSeeSalary ? overtime : null,
            payMethod: board.canSeeSalary ? payMethod : null,
            ...(editing ? (pinMode === "pin" ? { pin } : {}) : { pinMode: pinMode === "pin" ? "pin" : "invite", ...(pinMode === "pin" && { pin }) }),
        });
    };

    const assignedCount = tableIds.filter((id) => board.tables.some((table) => table.id === id && branchIds.includes(table.branchId))).length;

    return (
        <RdsModal
            isOpen={isOpen}
            onClose={onClose}
            title={editing ? "Edit staff" : "Add staff"}
            subtitle={role ? `${role.name}: ${(role.description ?? "").toLowerCase() || "custom role"}` : undefined}
            icon={editing ? "edit" : "user-plus"}
            className="w-full max-w-[780px] [&_.rds-dialog]:max-w-none!"
            footer={
                <div className="flex w-full justify-end gap-2">
                    <Button variant="secondary" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button loading={saving} onClick={submit}>
                        {editing ? "Save changes" : pinMode === "pin" ? "Add staff" : "Add & send invite"}
                    </Button>
                </div>
            }
        >
            <div className="flex flex-col gap-5">
                <div className="grid gap-4 sm:grid-cols-2">
                    <TextField label="Full name" required placeholder="e.g. Sana Sheikh" value={name} onChange={(event) => setName(event.target.value)} error={nameError} />
                    <TextField label="Phone" prefix="+91" placeholder="98xxx xxxxx" inputMode="numeric" value={phone} onChange={(event) => setPhone(event.target.value)} error={phoneError} />
                </div>

                <div className="flex flex-col gap-2">
                    <span className="text-sm font-medium text-secondary">Role</span>
                    <div className="grid gap-2 sm:grid-cols-2">
                        {board.roles.map((entry) => (
                            <OptionCard
                                key={entry.id}
                                label={entry.name}
                                description={entry.description ?? undefined}
                                selected={entry.id === roleId}
                                disabled={!board.isOwner && entry.baseRole === "manager"}
                                onSelect={() => {
                                    setRoleId(entry.id);
                                    setFeatures(null);
                                }}
                            />
                        ))}
                    </div>
                </div>

                {board.branches.length > 0 && (
                    <div className="flex flex-col gap-2">
                        <ChipSelect
                            label="Outlets"
                            multiple
                            items={board.branches.map((branch) => ({ value: branch.id, label: branch.name }))}
                            value={branchIds}
                            onChange={(value: string[]) => setBranchIds(value)}
                        />
                        {branchError && <span className="text-sm text-error-primary">{branchError}</span>}
                    </div>
                )}

                {isWaiterRole && (
                    <section className="flex flex-col gap-3 border-t border-secondary pt-5">
                        <div className="flex items-center gap-2">
                            <Icon name="layout" size={18} />
                            <h3 className="flex-1 text-md font-semibold text-primary">Tables they look after</h3>
                            <Badge tone={assignedCount ? "primary" : "neutral"} size="sm">
                                {assignedCount ? `${assignedCount} ${assignedCount === 1 ? "table" : "tables"}` : "None yet"}
                            </Badge>
                        </div>
                        <p className="text-sm text-tertiary">Their app opens on these tables, and guest calls and orders from them ring their phone. They can still cover other tables if a teammate is away.</p>
                        {tableGroups.map((group) => {
                            const allOn = group.tables.every((table) => tableIds.includes(table.id));
                            return (
                                <div key={group.title} className="flex flex-col gap-2">
                                    <div className="flex items-center justify-between">
                                        <span className="text-sm font-semibold text-primary">{group.title}</span>
                                        <Button
                                            size="sm"
                                            variant="ghost"
                                            onClick={() =>
                                                setTableIds((current) =>
                                                    allOn ? current.filter((id) => !group.tables.some((table) => table.id === id)) : [...new Set([...current, ...group.tables.map((table) => table.id)])],
                                                )
                                            }
                                        >
                                            {allOn ? "Clear" : "Select all"}
                                        </Button>
                                    </div>
                                    <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
                                        {group.tables.map((table) => {
                                            const on = tableIds.includes(table.id);
                                            const other = table.waiterId && table.waiterId !== person?.userId ? table.waiterName : null;
                                            return (
                                                <button
                                                    key={table.id}
                                                    type="button"
                                                    aria-pressed={on}
                                                    onClick={() => toggleTable(table.id)}
                                                    className={cx(
                                                        "flex flex-col items-center rounded-lg border px-1 py-2 transition duration-100 ease-linear",
                                                        on ? "border-brand bg-brand-primary" : "border-secondary bg-primary hover:bg-secondary",
                                                    )}
                                                >
                                                    <span className="text-sm font-semibold text-primary">{table.name}</span>
                                                    <span className="w-full truncate text-center text-xs text-tertiary">{on ? (name.split(" ")[0] || "This person") : (other?.split(" ")[0] ?? "—")}</span>
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            );
                        })}
                        {tableGroups.length === 0 && <p className="text-sm text-tertiary">This outlet has no tables yet.</p>}
                        {assignedCount === 0 && tableGroups.length > 0 && <p className="text-sm text-tertiary">No tables yet. Without tables they see the whole floor.</p>}
                    </section>
                )}

                <section className="flex flex-col gap-3 border-t border-secondary pt-5">
                    <div className="flex flex-wrap items-center gap-2">
                        <Icon name="check-circle" size={18} />
                        <h3 className="flex-1 text-md font-semibold text-primary">Feature permissions</h3>
                        <Button size="sm" variant="ghost" onClick={() => setFeatures(null)}>
                            Reset to {role?.name ?? "role"} defaults
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setFeatures(FEATURES.map((feature) => feature.code))}>
                            Select all
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setFeatures([])}>
                            Clear all
                        </Button>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                        {FEATURES.map((feature) => {
                            const on = shownFeatures.includes(feature.code);
                            return (
                                <button
                                    key={feature.code}
                                    type="button"
                                    aria-pressed={on}
                                    onClick={() => toggleFeature(feature.code)}
                                    className={cx(
                                        "flex items-center gap-3 rounded-xl border p-3 text-left transition duration-100 ease-linear",
                                        on ? "border-brand bg-brand-primary ring-1 ring-brand" : "border-secondary bg-primary hover:bg-secondary",
                                    )}
                                >
                                    <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-secondary text-fg-tertiary">
                                        <Icon name={feature.icon} size={18} />
                                    </span>
                                    <span className="flex min-w-0 flex-1 flex-col">
                                        <span className="text-sm font-semibold text-primary">{feature.label}</span>
                                        {feature.managerRight && <span className="text-xs text-tertiary">Manager right</span>}
                                    </span>
                                    {on && <Icon name="check-circle" size={18} />}
                                </button>
                            );
                        })}
                    </div>
                    <p className="text-sm text-tertiary">
                        {shownFeatures.length} of {FEATURES.length} features on
                        {shownFeatures.some((code) => FEATURES.find((feature) => feature.code === code)?.managerRight)
                            ? ` · includes ${shownFeatures.filter((code) => FEATURES.find((feature) => feature.code === code)?.managerRight).length} manager rights`
                            : ""}
                        {features === null ? ` · ${role?.name ?? ""} defaults` : " · custom"}
                    </p>
                </section>

                <section className="flex flex-col gap-3 border-t border-secondary pt-5">
                    <div className="flex items-center gap-2">
                        <Icon name="clock" size={18} />
                        <h3 className="flex-1 text-md font-semibold text-primary">Shift & timing</h3>
                        {hours !== null && (
                            <Badge tone="primary" size="sm" icon="clock">
                                {`${hours} hrs / shift`}
                            </Badge>
                        )}
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                        {SHIFT_PRESETS.map((entry) => (
                            <OptionCard
                                key={entry.value}
                                align="center"
                                label={entry.label}
                                description={entry.start && entry.end ? `${timeLabel(entry.start)} – ${timeLabel(entry.end)}` : "Flexible"}
                                selected={preset === entry.value}
                                onSelect={() => choosePreset(entry.value)}
                            />
                        ))}
                    </div>
                    <div className="grid gap-3 rounded-xl bg-secondary p-3 sm:grid-cols-3">
                        <Select
                            label="Shift start"
                            icon="clock"
                            options={TIME_OPTIONS}
                            value={start ?? undefined}
                            placeholder="Start"
                            onChange={(value) => {
                                setStart(value);
                                setPreset("custom");
                                setExpected(String(shiftHours(value, end) ?? expected));
                            }}
                        />
                        <Select
                            label="Shift end"
                            icon="clock"
                            options={TIME_OPTIONS}
                            value={end ?? undefined}
                            placeholder="End"
                            onChange={(value) => {
                                setEnd(value);
                                setPreset("custom");
                                setExpected(String(shiftHours(start, value) ?? expected));
                            }}
                        />
                        <TextField label="Expected hours" suffix="h" inputMode="decimal" value={expected} onChange={(event) => setExpected(event.target.value.replace(/[^\d.]/g, ""))} />
                    </div>
                    <ChipSelect
                        label="Works on"
                        multiple
                        items={DAY_SHORT.map((day, index) => ({ value: String(index + 1), label: day }))}
                        value={workDays.map(String)}
                        onChange={(value: string[]) => setWorkDays(value.map(Number))}
                    />
                </section>

                {board.canSeeSalary && (
                    <section className="flex flex-col gap-3 border-t border-secondary pt-5">
                        <div className="flex items-center gap-2">
                            <Icon name="receipt" size={18} />
                            <h3 className="text-md font-semibold text-primary">Salary & payroll</h3>
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                            <Select
                                label="Payment schedule"
                                options={(Object.keys(SALARY_LABEL) as SalaryType[]).map((value) => ({ value, label: SALARY_LABEL[value] }))}
                                value={salaryType}
                                onChange={(value) => setSalaryType(value as SalaryType)}
                            />
                            <TextField label={SALARY_AMOUNT_LABEL[salaryType]} prefix="₹" placeholder="e.g. 15000" inputMode="numeric" value={salary} onChange={(event) => setSalary(event.target.value.replace(/[^\d.]/g, ""))} />
                            <Select
                                label="Overtime"
                                options={(Object.keys(OVERTIME_LABEL) as OvertimeRule[]).map((value) => ({ value, label: OVERTIME_LABEL[value] }))}
                                value={overtime}
                                onChange={(value) => setOvertime(value as OvertimeRule)}
                            />
                            <Select
                                label="Paid by"
                                options={(Object.keys(PAY_LABEL) as PayMethod[]).map((value) => ({ value, label: PAY_LABEL[value] }))}
                                value={payMethod}
                                onChange={(value) => setPayMethod(value as PayMethod)}
                            />
                        </div>
                        <p className="text-sm text-tertiary">Only owners and staff with the payroll right can see salaries.</p>
                    </section>
                )}

                <section className="flex flex-col gap-3 border-t border-secondary pt-5">
                    <h3 className="text-md font-semibold text-primary">Login PIN</h3>
                    <ChipSelect
                        items={
                            editing
                                ? [
                                      { value: "keep", label: person?.hasPin ? "Keep current PIN" : "Keep as is" },
                                      { value: "pin", label: "Set new PIN now" },
                                  ]
                                : [
                                      { value: "invite", label: "Invite sets PIN" },
                                      { value: "pin", label: "Set PIN now" },
                                  ]
                        }
                        value={pinMode}
                        onChange={(value: string) => setPinMode(value as "invite" | "pin" | "keep")}
                    />
                    {pinMode === "pin" ? (
                        <div className="max-w-xs">
                            <TextField label="PIN" type="password" inputMode="numeric" placeholder="4 to 6 digits" value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, "").slice(0, 6))} error={pinError} />
                        </div>
                    ) : (
                        <p className="text-sm text-tertiary">
                            {editing
                                ? person?.hasPin
                                    ? "They keep signing in with their PIN. Use Reset PIN to send a new invite link."
                                    : "They haven't set a PIN yet. Use Reset PIN to send a new invite link."
                                : "They get a WhatsApp link to set their own PIN."}
                        </p>
                    )}
                </section>

                {error && <Alert tone="danger" title={error} />}
            </div>
        </RdsModal>
    );
};
