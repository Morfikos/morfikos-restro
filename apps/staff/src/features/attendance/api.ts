import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useAuthStore } from "@/stores/auth-store";

/** One clock-in, from clock-in to clock-out. */
export interface Attendance {
    id: string;
    branchId: string;
    branchName: string;
    businessDate: string;
    clockInAt: string;
    clockOutAt: string | null;
    onBreak: boolean;
    breakStartedAt: string | null;
    breakMinutes: number;
    breaks: { start: string; end: string | null }[];
    workedMinutes: number;
}

export interface MyAttendance {
    open: Attendance | null;
    recent: Attendance[];
}

const KEY = ["my-attendance"];

/** The signed-in person's clock-in today. */
export function useMyAttendance() {
    const accessToken = useAuthStore((state) => state.accessToken);
    return useQuery({ queryKey: KEY, queryFn: () => api<MyAttendance>("/staff/me/attendance"), enabled: Boolean(accessToken), refetchInterval: 60_000 });
}

/** Clock in, breaks and clock out. */
export function useClockActions() {
    const client = useQueryClient();
    const save = (data: MyAttendance) => client.setQueryData(KEY, data);
    return {
        clockIn: useMutation({ mutationFn: (branchId: string) => api<MyAttendance>("/staff/me/clock-in", { method: "POST", body: { branchId } }), onSuccess: save }),
        startBreak: useMutation({ mutationFn: () => api<MyAttendance>("/staff/me/break/start", { method: "POST" }), onSuccess: save }),
        endBreak: useMutation({ mutationFn: () => api<MyAttendance>("/staff/me/break/end", { method: "POST" }), onSuccess: save }),
        clockOut: useMutation({ mutationFn: () => api<MyAttendance>("/staff/me/clock-out", { method: "POST" }), onSuccess: save }),
    };
}
