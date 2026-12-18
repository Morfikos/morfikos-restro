import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, api } from "@/lib/api";
import { useAuthStore } from "@/stores/auth-store";

export type StaffPermission =
    | "staff.orders.take"
    | "staff.orders.void_after_kot"
    | "staff.tables.move_merge"
    | "staff.money.discount"
    | "staff.money.refund"
    | "staff.cash.drawer_open"
    | "staff.shift.close"
    | "staff.menu.edit"
    | "staff.menu.sold_out"
    | "staff.reports.view"
    | "staff.data.export";

export type StaffFeature =
    | "pos_billing"
    | "live_orders"
    | "void_fired"
    | "kds"
    | "kitchen_tasks"
    | "guest_calls"
    | "tables_qr"
    | "menu_edit"
    | "stock"
    | "reports"
    | "staff_manage"
    | "payroll";

export type ShiftPreset = "morning" | "evening" | "night" | "full_day" | "custom";
export type SalaryType = "monthly" | "daily" | "hourly";
export type OvertimeRule = "none" | "1x" | "1.5x" | "2x";
export type PayMethod = "bank" | "cash" | "upi";

export interface StaffLimits {
    discountLimit: number | null;
    refundLimit: number | null;
    voidsPerShift: number | null;
    drawerOpensPerShift: number | null;
}

export interface StaffRole {
    id: string;
    name: string;
    key: "manager" | "cashier" | "waiter" | "kitchen" | null;
    isCustom: boolean;
    baseRole: "owner" | "manager" | "waiter" | "staff";
    description: string | null;
    people: number;
    permissions: StaffPermission[];
    defaultFeatures: StaffFeature[];
    limits: StaffLimits;
    editable: boolean;
}

export type StatusNow =
    | { code: "deactivated" }
    | { code: "invite_sent"; expired: boolean }
    | { code: "on_shift"; since: string }
    | { code: "on_break"; breakMinutes: number; clockedInAt: string }
    | { code: "clocked_out"; clockedInAt: string; clockedOutAt: string }
    | { code: "late"; due: string }
    | { code: "not_started"; due: string }
    | { code: "absent"; due: string; end: string }
    | { code: "off_today"; nextDay: number | null }
    | { code: "no_shift" };

export interface StaffPerson {
    userId: string;
    name: string;
    phone: string | null;
    email: string | null;
    loginRole: string;
    role: { id: string; name: string; key: StaffRole["key"] } | null;
    status: "active" | "inactive";
    branches: { id: string; name: string }[];
    tables: { id: string; name: string; branchId: string }[];
    features: StaffFeature[];
    featuresCustom: boolean;
    shift: { preset: ShiftPreset | null; start: string | null; end: string | null; expectedHours: number | null; workDays: number[] };
    salary: { type: SalaryType | null; amount: number | null; overtimeRule: OvertimeRule | null; payMethod: PayMethod | null } | null;
    hasPin: boolean;
    invitePending: boolean;
    lastLoginAt: string | null;
    joinedAt: string;
    deactivatedAt: string | null;
    statusNow: StatusNow;
    today: { amount: number; orders: number; tickets: number };
}

export interface StaffTable {
    id: string;
    name: string;
    branchId: string;
    floor: { id: string; name: string } | null;
    waiterId: string | null;
    waiterName: string | null;
}

export interface StaffBoard {
    branches: { id: string; name: string }[];
    roles: StaffRole[];
    tables: StaffTable[];
    people: StaffPerson[];
    canSeeSalary: boolean;
    isOwner: boolean;
    summary: { onShift: number; onBreak: { name: string; minutes: number }[]; lateOrAbsent: string[]; invitesPending: number };
}

export interface StaffProfile {
    person: StaffPerson;
    clockLog: { at: string; label: string }[];
    workedMinutesToday: number;
    canDo: StaffPermission[];
    limits: StaffLimits;
    recent: { id: string; label: string; at: string | null }[];
}

export interface StaffActivityEntry {
    id: string;
    kind: "staff" | "role" | "permission" | "limit" | "security" | "cash";
    message: string;
    actorName: string;
    createdAt: string;
}

export interface StaffHours {
    weekStart: string;
    weekEnd: string;
    days: string[];
    canSeeSalary: boolean;
    staff: { userId: string; name: string; roleName: string; days: (number | null)[]; total: number; overtime: number; expectedHours: number | null }[];
}

/** Body of the Add / Edit staff form. */
export interface StaffFormBody {
    name: string;
    phone: string;
    roleId: string;
    branchIds: string[];
    tableIds: string[];
    features: StaffFeature[] | null;
    shiftPreset: ShiftPreset;
    shiftStart: string | null;
    shiftEnd: string | null;
    expectedHours: number | null;
    workDays: number[];
    salaryType: SalaryType | null;
    salary: number | null;
    overtimeRule: OvertimeRule | null;
    payMethod: PayMethod | null;
    pinMode?: "invite" | "pin";
    pin?: string;
}

/** Links to share after adding someone or resetting a PIN. */
export interface InviteLinks {
    inviteUrl: string | null;
    whatsappUrl: string | null;
}

const KEY = "staff";

export function useStaffBoard(branchId: string | null) {
    return useQuery({
        queryKey: [KEY, "board", branchId ?? "all"],
        queryFn: () => api<StaffBoard>("/staff/board", { query: { branchId: branchId ?? undefined } }),
        refetchInterval: 60_000,
    });
}

export function useStaffProfile(userId: string | null) {
    return useQuery({
        queryKey: [KEY, "profile", userId],
        queryFn: () => api<StaffProfile>(`/staff/people/${userId}`),
        enabled: userId !== null,
    });
}

export function useStaffActivity() {
    return useQuery({ queryKey: [KEY, "activity"], queryFn: () => api<StaffActivityEntry[]>("/staff/activity", { query: { limit: 200 } }) });
}

export function useStaffHours(branchId: string | null, weekStart: string | null) {
    return useQuery({
        queryKey: [KEY, "hours", branchId ?? "all", weekStart ?? "this"],
        queryFn: () => api<StaffHours>("/staff/hours", { query: { branchId: branchId ?? undefined, weekStart: weekStart ?? undefined } }),
    });
}

/** Every change on the Staff page, refreshing the page's data after. */
export function useStaffActions() {
    const client = useQueryClient();
    const refresh = () => client.invalidateQueries({ queryKey: [KEY] });

    return {
        create: useMutation({ mutationFn: (body: StaffFormBody) => api<InviteLinks & { userId: string }>("/staff/people", { method: "POST", body }), onSettled: refresh }),
        update: useMutation({
            mutationFn: ({ userId, ...body }: Partial<StaffFormBody> & { userId: string }) => api<StaffProfile>(`/staff/people/${userId}`, { method: "PUT", body }),
            onSettled: refresh,
        }),
        changeRole: useMutation({ mutationFn: ({ userId, roleId }: { userId: string; roleId: string }) => api(`/staff/people/${userId}/role`, { method: "PUT", body: { roleId } }), onSettled: refresh }),
        resetPin: useMutation({ mutationFn: (userId: string) => api<InviteLinks>(`/staff/people/${userId}/reset-pin`, { method: "POST" }), onSettled: refresh }),
        deactivate: useMutation({ mutationFn: ({ userId, reason }: { userId: string; reason?: string }) => api(`/staff/people/${userId}/deactivate`, { method: "POST", body: { reason } }), onSettled: refresh }),
        activate: useMutation({ mutationFn: (userId: string) => api(`/staff/people/${userId}/activate`, { method: "POST" }), onSettled: refresh }),
        createRole: useMutation({ mutationFn: (body: { name: string; copyFromRoleId: string }) => api<{ id: string }>("/staff/roles", { method: "POST", body }), onSettled: refresh }),
        setPermission: useMutation({
            mutationFn: ({ roleId, permission, allowed }: { roleId: string; permission: StaffPermission; allowed: boolean }) =>
                api<StaffRole[]>(`/staff/roles/${roleId}/permissions`, { method: "PUT", body: { permission, allowed } }),
            onSettled: refresh,
        }),
        setLimits: useMutation({
            mutationFn: ({ roleId, ...body }: Partial<StaffLimits> & { roleId: string }) => api<StaffRole[]>(`/staff/roles/${roleId}/limits`, { method: "PUT", body }),
            onSettled: refresh,
        }),
        renameRole: useMutation({ mutationFn: ({ roleId, name }: { roleId: string; name: string }) => api(`/staff/roles/${roleId}`, { method: "PUT", body: { name } }), onSettled: refresh }),
        deleteRole: useMutation({ mutationFn: (roleId: string) => api(`/staff/roles/${roleId}`, { method: "DELETE" }), onSettled: refresh }),
    };
}

/**
 * Downloads a file from the API (with sign-in) and saves it.
 *
 * @param path - API path with query.
 * @param fallbackName - File name when the server gives none.
 */
export async function downloadStaffFile(path: string, fallbackName: string): Promise<void> {
    const { accessToken, branchId } = useAuthStore.getState();
    const response = await fetch(`${import.meta.env.VITE_API_URL ?? ""}/api/v1${path}`, {
        headers: { ...(accessToken && { Authorization: `Bearer ${accessToken}` }), ...(branchId && { "x-branch-id": branchId }) },
    });

    if (!response.ok) {
        let message = "The file couldn't be created";
        try {
            message = ((await response.json()) as { message?: string }).message ?? message;
        } catch {
            // Not JSON.
        }
        throw new ApiError(message, "EXPORT_FAILED", response.status);
    }

    const name = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1] ?? fallbackName;
    const url = URL.createObjectURL(await response.blob());
    const link = Object.assign(document.createElement("a"), { href: url, download: name });
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** A readable message from an API error. */
export function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : "Something went wrong";
}
