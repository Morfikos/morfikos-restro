import { Badge, Button, Checkbox, Select } from "@morfikos/design-system";
import type { StaffLimits, StaffPermission, StaffRole } from "./api";
import { PERMISSION_GROUPS, rupees } from "./format";

const MONEY_STEPS = [0, 100, 200, 500, 1000, 2000, 5000];
const COUNT_STEPS = [0, 1, 2, 3, 5, 10];

/** Options for a limit select, keeping the current value even if it isn't a preset. */
function limitOptions(kind: "money" | "count", current: number | null) {
    const steps = kind === "money" ? MONEY_STEPS : COUNT_STEPS;
    const values = current !== null && !steps.includes(current) ? [...steps, current].sort((a, b) => a - b) : steps;
    return [...values.map((value) => ({ value: String(value), label: kind === "money" ? rupees(value) : String(value) })), { value: "none", label: "No limit" }];
}

const LIMIT_COLUMNS: { key: keyof StaffLimits; label: string; kind: "money" | "count" }[] = [
    { key: "discountLimit", label: "Discount per bill", kind: "money" },
    { key: "refundLimit", label: "Refund per bill", kind: "money" },
    { key: "voidsPerShift", label: "Voids per shift", kind: "count" },
    { key: "drawerOpensPerShift", label: "Drawer opens per shift", kind: "count" },
];

interface RolesTabProps {
    roles: StaffRole[];
    pending: boolean;
    onToggle: (role: StaffRole, permission: StaffPermission, label: string, allowed: boolean, risky: boolean) => void;
    onLimit: (role: StaffRole, key: keyof StaffLimits, value: number | null) => void;
    onNewRole: () => void;
    onRename: (role: StaffRole) => void;
    onDelete: (role: StaffRole) => void;
}

/**
 * Roles & limits: tick what each role can do, and the per-bill and
 * per-shift limits above which a manager's PIN is needed.
 */
export const RolesTab = ({ roles, pending, onToggle, onLimit, onNewRole, onRename, onDelete }: RolesTabProps) => (
    <div className="flex flex-col gap-6">
        <section className="overflow-hidden rounded-2xl border border-secondary bg-primary shadow-xs">
            <header className="flex flex-wrap items-start justify-between gap-3 p-5">
                <div>
                    <h2 className="text-lg font-semibold text-primary">Permissions</h2>
                    <p className="text-sm text-tertiary">Tick what each role can do. Risky changes ask to confirm.</p>
                </div>
                <Button variant="secondary" icon="plus" onClick={onNewRole}>
                    New role
                </Button>
            </header>
            <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-sm">
                    <thead className="bg-secondary text-secondary">
                        <tr>
                            <th className="px-5 py-3 text-left font-medium">Permission</th>
                            {roles.map((role) => (
                                <th key={role.id} className="px-3 py-3 text-center font-medium">
                                    <div className="flex flex-col items-center">
                                        <span className="font-semibold text-primary">{role.name}</span>
                                        <span className="text-xs font-normal text-tertiary">
                                            {role.people} {role.people === 1 ? "person" : "people"}
                                        </span>
                                        {role.isCustom && role.editable && (
                                            <span className="mt-1 flex gap-1">
                                                <Button size="sm" variant="ghost" icon="edit" label={`Rename ${role.name}`} onClick={() => onRename(role)} />
                                                <Button size="sm" variant="ghost" icon="trash" label={`Delete ${role.name}`} onClick={() => onDelete(role)} />
                                            </span>
                                        )}
                                    </div>
                                </th>
                            ))}
                        </tr>
                    </thead>
                    {PERMISSION_GROUPS.map((group) => (
                        <tbody key={group.title} className="divide-y divide-secondary border-t border-secondary">
                            <tr className="bg-secondary/60">
                                <th colSpan={roles.length + 1} className="px-5 py-2.5 text-left font-semibold text-primary">
                                    {group.title}
                                </th>
                            </tr>
                            {group.items.map((item) => (
                                <tr key={item.code}>
                                    <td className="px-5 py-3">
                                        <div className="flex items-center gap-2">
                                            <span className="font-medium text-primary">{item.label}</span>
                                            {item.risky && (
                                                <Badge tone="warning" size="sm">
                                                    Risky
                                                </Badge>
                                            )}
                                        </div>
                                        <span className="text-xs text-tertiary">{item.hint}</span>
                                    </td>
                                    {roles.map((role) => {
                                        const on = role.permissions.includes(item.code);
                                        return (
                                            <td key={role.id} className="px-3 py-3">
                                                <div className="flex justify-center" title={role.editable ? undefined : "Only the owner can change this role"}>
                                                    <Checkbox
                                                        checked={on}
                                                        disabled={!role.editable || pending}
                                                        onChange={(next) => onToggle(role, item.code, item.label, next, Boolean(item.risky))}
                                                    />
                                                </div>
                                            </td>
                                        );
                                    })}
                                </tr>
                            ))}
                        </tbody>
                    ))}
                </table>
            </div>
        </section>

        <section className="rounded-2xl border border-secondary bg-primary p-5 shadow-xs">
            <h2 className="text-lg font-semibold text-primary">Limits per role</h2>
            <p className="text-sm text-tertiary">Above these, a manager PIN is needed</p>
            <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[760px] text-sm">
                    <thead className="text-secondary">
                        <tr className="border-b border-secondary">
                            <th className="py-2 pr-3 text-left font-medium">Role</th>
                            {LIMIT_COLUMNS.map((column) => (
                                <th key={column.key} className="px-1 py-2 text-left font-medium">
                                    {column.label}
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-secondary">
                        {roles.map((role) => (
                            <tr key={role.id}>
                                <td className="py-3 pr-3 font-semibold text-primary">{role.name}</td>
                                {LIMIT_COLUMNS.map((column) => {
                                    const value = role.limits[column.key];
                                    return (
                                        <td key={column.key} className="px-1 py-3">
                                            <Select
                                                options={limitOptions(column.kind, value)}
                                                value={value === null ? "none" : String(value)}
                                                disabled={!role.editable || pending}
                                                onChange={(next) => onLimit(role, column.key, next === "none" ? null : Number(next))}
                                            />
                                        </td>
                                    );
                                })}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </section>
    </div>
);
