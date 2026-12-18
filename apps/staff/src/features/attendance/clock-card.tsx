import { useEffect, useState } from "react";
import { Clock } from "@untitledui/icons";
import { Button } from "@/components/base/buttons/button";
import { ApiError } from "@/lib/api";
import { useAuthStore } from "@/stores/auth-store";
import { useClockActions, useMyAttendance } from "./api";

const time = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true }).toLowerCase();
const hoursMinutes = (minutes: number) => `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;

/**
 * My shift: clock in, take a break and clock out. Hours feed the owner's
 * Staff page and the payroll export.
 */
export const ClockCard = () => {
    const branchId = useAuthStore((state) => state.branchId);
    const attendance = useMyAttendance();
    const actions = useClockActions();
    const [error, setError] = useState<string | null>(null);
    const [, tick] = useState(0);

    // Keep the timers moving.
    useEffect(() => {
        const id = window.setInterval(() => tick((value) => value + 1), 30_000);
        return () => window.clearInterval(id);
    }, []);

    const run = (mutation: { mutate: (arg: never, options: { onError: (error: unknown) => void; onSuccess: () => void }) => void }, arg?: string) => {
        setError(null);
        mutation.mutate(arg as never, { onSuccess: () => setError(null), onError: (caught) => setError(caught instanceof ApiError ? caught.message : "Something went wrong") });
    };

    const open = attendance.data?.open ?? null;
    const lastClosed = attendance.data?.recent.find((entry) => entry.clockOutAt) ?? null;
    const workedNow = open ? Math.max(0, Math.round((Date.now() - new Date(open.clockInAt).getTime()) / 60000) - open.breakMinutes) : 0;
    const busy = actions.clockIn.isPending || actions.clockOut.isPending || actions.startBreak.isPending || actions.endBreak.isPending;

    return (
        <section className="flex flex-wrap items-center gap-4 rounded-xl bg-primary p-5 shadow-xs ring-1 ring-secondary">
            <div className="flex size-12 shrink-0 items-center justify-center rounded-lg bg-brand-primary">
                <Clock className="size-6 text-fg-brand-primary" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
                {attendance.isLoading ? (
                    <p className="text-md text-tertiary">Checking your shift…</p>
                ) : open ? (
                    <>
                        <p className="text-lg font-semibold text-primary">{open.onBreak ? "On break" : "On shift"}</p>
                        <p className="text-sm text-tertiary">
                            Clocked in {time(open.clockInAt)} at {open.branchName} · worked {hoursMinutes(workedNow)}
                            {open.breakMinutes > 0 ? ` · breaks ${open.breakMinutes} min` : ""}
                        </p>
                    </>
                ) : (
                    <>
                        <p className="text-lg font-semibold text-primary">Not clocked in</p>
                        <p className="text-sm text-tertiary">{lastClosed?.clockOutAt ? `Last shift ${time(lastClosed.clockInAt)} – ${time(lastClosed.clockOutAt)}` : "Clock in when you start work."}</p>
                    </>
                )}
                {error && <p className="mt-1 text-sm text-error-primary">{error}</p>}
            </div>
            <div className="flex gap-2">
                {open ? (
                    <>
                        {open.onBreak ? (
                            <Button color="secondary" isDisabled={busy} isLoading={actions.endBreak.isPending} onClick={() => run(actions.endBreak)}>
                                End break
                            </Button>
                        ) : (
                            <Button color="secondary" isDisabled={busy} isLoading={actions.startBreak.isPending} onClick={() => run(actions.startBreak)}>
                                Start break
                            </Button>
                        )}
                        <Button color="primary-destructive" isDisabled={busy} isLoading={actions.clockOut.isPending} onClick={() => run(actions.clockOut)}>
                            Clock out
                        </Button>
                    </>
                ) : (
                    <Button isDisabled={busy || !branchId} isLoading={actions.clockIn.isPending} onClick={() => branchId && run(actions.clockIn, branchId)}>
                        Clock in
                    </Button>
                )}
            </div>
        </section>
    );
};
