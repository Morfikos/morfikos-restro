import { useEffect, useRef, useState } from "react";
import { Button, Icon } from "@morfikos/design-system";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RdsModal } from "@/components/rds-modal";
import { api } from "@/lib/api";
import { useAuthStore } from "@/stores/auth-store";

/** A message from the manager (Shift control). */
interface StaffMessage {
    id: string;
    kind: "message" | "call";
    text: string;
    from: string;
    createdAt: string;
    read: boolean;
}

interface Inbox {
    unread: number;
    messages: StaffMessage[];
}

/** "2 min ago" / "7:42 pm". */
function when(iso: string): string {
    const minutes = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes} min ago`;
    return new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
}

/** Short beep so a busy waiter notices a "go to the table" message. */
function beep() {
    try {
        const context = new AudioContext();
        const oscillator = context.createOscillator();
        oscillator.frequency.value = 880;
        oscillator.connect(context.destination);
        oscillator.start();
        oscillator.stop(context.currentTime + 0.18);
    } catch {
        // Sound is a bonus.
    }
}

/**
 * Messages from the manager: a bell with the unread count in the top bar,
 * a pop-up card when a new one arrives (with a beep for "go to table"
 * calls), and the list. Checks every 15 seconds.
 */
export const MessagesBell = () => {
    const queryClient = useQueryClient();
    const accessToken = useAuthStore((state) => state.accessToken);
    const [open, setOpen] = useState(false);
    const [popup, setPopup] = useState<StaffMessage | null>(null);
    const seen = useRef<Set<string> | null>(null);

    const { data } = useQuery({
        queryKey: ["staff-messages"],
        queryFn: () => api<Inbox>("/staff/me/messages"),
        enabled: Boolean(accessToken),
        refetchInterval: 15_000,
        refetchIntervalInBackground: true,
    });

    const markRead = useMutation({
        mutationFn: (ids?: string[]) => api("/staff/me/messages/read", { method: "POST", body: ids ? { ids } : {} }),
        onSettled: () => void queryClient.invalidateQueries({ queryKey: ["staff-messages"] }),
    });

    // Pop up messages that arrived since the last check.
    useEffect(() => {
        if (!data) return;
        if (seen.current === null) {
            seen.current = new Set(data.messages.map((message) => message.id));
            const newest = data.messages.find((message) => !message.read);
            if (newest) setPopup(newest);
            return;
        }
        const fresh = data.messages.filter((message) => !message.read && !seen.current!.has(message.id));
        fresh.forEach((message) => seen.current!.add(message.id));
        if (fresh[0]) {
            setPopup(fresh[0]);
            if (fresh.some((message) => message.kind === "call")) beep();
        }
    }, [data]);

    const unread = data?.unread ?? 0;

    return (
        <>
            <button
                type="button"
                className="relative flex size-10 items-center justify-center rounded-lg text-fg-quaternary transition duration-100 ease-linear hover:bg-primary_hover hover:text-fg-quaternary_hover"
                aria-label={unread ? `Messages, ${unread} unread` : "Messages"}
                onClick={() => {
                    setOpen(true);
                    setPopup(null);
                    if (unread) markRead.mutate(undefined);
                }}
            >
                <Icon name="bell" size={20} />
                {unread > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 flex min-w-5 items-center justify-center rounded-full bg-error-solid px-1 text-xs font-semibold text-white">{unread}</span>
                )}
            </button>

            {popup && !open && (
                <div role="alert" className="fixed top-4 left-1/2 z-50 w-[min(440px,calc(100%-32px))] -translate-x-1/2 rounded-xl border border-brand bg-primary p-4 shadow-xl">
                    <div className="flex items-start gap-3">
                        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand-secondary text-fg-brand-primary">
                            <Icon name={popup.kind === "call" ? "bell" : "note"} size={18} />
                        </span>
                        <div className="min-w-0 flex-1">
                            <p className="text-sm font-semibold text-primary">{popup.kind === "call" ? "Go now" : `Message from ${popup.from}`}</p>
                            <p className="mt-0.5 text-md text-secondary">{popup.text}</p>
                            <p className="mt-1 text-xs text-tertiary">
                                {popup.from} · {when(popup.createdAt)}
                            </p>
                        </div>
                    </div>
                    <div className="mt-3 flex justify-end">
                        <Button
                            variant="primary"
                            size="sm"
                            onClick={() => {
                                markRead.mutate([popup.id]);
                                setPopup(null);
                            }}
                        >
                            Got it
                        </Button>
                    </div>
                </div>
            )}

            <RdsModal isOpen={open} onClose={() => setOpen(false)} title="Messages" subtitle="From your manager" icon="bell" size="sm" footer={null}>
                <div className="flex flex-col">
                    {(data?.messages ?? []).map((message) => (
                        <div key={message.id} className="flex items-start gap-3 border-t border-secondary py-3 first:border-t-0">
                            <span className={message.kind === "call" ? "text-fg-warning-primary" : "text-fg-quaternary"}>
                                <Icon name={message.kind === "call" ? "bell" : "note"} size={18} />
                            </span>
                            <div className="min-w-0 flex-1">
                                <p className="text-sm text-primary">{message.text}</p>
                                <p className="text-xs text-tertiary">
                                    {message.from} · {when(message.createdAt)}
                                </p>
                            </div>
                        </div>
                    ))}
                    {(data?.messages.length ?? 0) === 0 && <p className="py-6 text-center text-sm text-tertiary">No messages yet.</p>}
                </div>
            </RdsModal>
        </>
    );
};
