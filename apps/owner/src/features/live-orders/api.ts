import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useAuthStore } from "@/stores/auth-store";

export type LiveStage = "new" | "cooking" | "ready";
export type ChannelGroup = "tables" | "pickup" | "delivery";
export type LiveChannel = "qr" | "waiter" | "counter" | "pickup" | "delivery";

/** One card on the board, from `GET /branches/:branchId/live-orders`. */
export interface LiveCard {
    id: string;
    kind: "order" | "qr";
    stage: LiveStage;
    number: string;
    orderNumber: string | null;
    channel: LiveChannel;
    channelGroup: ChannelGroup;
    tableName: string | null;
    guestName: string | null;
    staffName: string | null;
    placedAt: string;
    targetMinutes: number;
    late: boolean;
    lateByMinutes: number;
    items: { quantity: number; name: string }[];
    note: string | null;
    allergyNote: string | null;
    total: number;
    paid: boolean;
}

/** The whole board with its numbers. */
export interface LiveBoard {
    generatedAt: string;
    cards: LiveCard[];
    stats: {
        activeOrders: number;
        waitingToAccept: number;
        lateNow: number;
        oldestOpen: { minutes: number; number: string; tableName: string | null; guestName: string | null } | null;
        avgTicketMinutes: number | null;
        openValue: number;
        handedOverToday: number;
    };
    channels: { group: ChannelGroup; open: number; late: number; targetMinutes: number }[];
    kitchenLoad: { station: string; name: string; items: number; capacity: number }[];
    today: { handedOver: number; rejected: number; cancelled: number; allergyOpen: number };
}

/** Wait before reconnecting a dropped stream, in ms. */
const RECONNECT_DELAY_MS = 5_000;
/** Several changes in a burst refresh the board once. */
const REFRESH_DEBOUNCE_MS = 400;

/**
 * The live orders board. The stream refreshes it on every change; polling
 * every 30 s is the fallback when the stream is down.
 *
 * @param branchId - The branch.
 * @param live - Whether the stream is connected.
 * @returns The query.
 */
export function useLiveBoard(branchId: string | null, live: boolean) {
    return useQuery({
        queryKey: ["live-orders", branchId],
        queryFn: () => api<LiveBoard>(`/branches/${branchId}/live-orders`),
        enabled: Boolean(branchId),
        refetchInterval: live ? 60_000 : 30_000,
    });
}

/**
 * Connects to the branch's live orders stream (Server-Sent Events) and
 * refreshes the board whenever an order, KOT, bill, payment or QR order
 * changes. Reconnects with the latest token if the connection drops.
 *
 * @param branchId - The branch to listen to.
 * @returns Whether the stream is connected.
 */
export function useLiveOrdersStream(branchId: string | null, alsoRefresh: string[] = []): boolean {
    const queryClient = useQueryClient();
    const accessToken = useAuthStore((state) => state.accessToken);
    const [connected, setConnected] = useState(false);

    useEffect(() => {
        if (!branchId || !accessToken) return;

        let source: EventSource | null = null;
        let retry: ReturnType<typeof setTimeout> | undefined;
        let debounce: ReturnType<typeof setTimeout> | undefined;
        let closed = false;

        const refresh = () => {
            clearTimeout(debounce);
            debounce = setTimeout(() => {
                void queryClient.invalidateQueries({ queryKey: ["live-orders", branchId] });
                // The sidebar badge comes from the dashboard query.
                void queryClient.invalidateQueries({ queryKey: ["dashboard", branchId] });
                // Other live screens (e.g. the live floor) refresh on the same events.
                for (const key of alsoRefresh) void queryClient.invalidateQueries({ queryKey: [key, branchId] });
            }, REFRESH_DEBOUNCE_MS);
        };

        const connect = () => {
            // EventSource can't send headers, so the token goes in the URL.
            const token = useAuthStore.getState().accessToken ?? accessToken;
            const base = `${import.meta.env.VITE_API_URL ?? ""}/api/v1`;
            source = new EventSource(`${base}/branches/${branchId}/live-orders/stream?accessToken=${encodeURIComponent(token)}`);

            source.addEventListener("connected", () => {
                setConnected(true);
                refresh();
            });
            // Unnamed messages and every named event mean "something changed".
            source.onmessage = refresh;
            for (const name of [
                "orders_changed",
                "ticket_created",
                "ticket_updated",
                "ticket_status_changed",
                "order_late",
                "table_transferred",
                "qr.order_placed",
                "qr.order_pending",
                "qr.session_opened",
                "qr.session_closed",
            ]) {
                source.addEventListener(name, refresh);
            }

            source.onerror = () => {
                setConnected(false);
                source?.close();
                if (!closed) retry = setTimeout(connect, RECONNECT_DELAY_MS);
            };
        };

        connect();

        return () => {
            closed = true;
            clearTimeout(retry);
            clearTimeout(debounce);
            source?.close();
            setConnected(false);
        };
    }, [branchId, accessToken, queryClient]);

    return connected;
}

/**
 * Board actions: accept or reject a QR order, mark an order ready, hand it over.
 *
 * @param branchId - The branch.
 * @returns The mutation.
 */
export function useLiveActions(branchId: string | null) {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async (action: { type: "accept" | "reject" | "ready" | "handover"; card: LiveCard; reason?: string }) => {
            const { card } = action;

            if (action.type === "accept") return api(`/qr/orders/${card.id}/accept`, { method: "POST", body: {} });
            if (action.type === "reject") return api(`/qr/orders/${card.id}/reject`, { method: "POST", body: { reason: action.reason ?? "Not available" } });
            return api(`/branches/${branchId}/live-orders/${card.id}/${action.type === "ready" ? "ready" : "handover"}`, { method: "POST", body: {} });
        },
        // Move the card straight away; the stream and refetch confirm it.
        onMutate: async (action) => {
            await queryClient.cancelQueries({ queryKey: ["live-orders", branchId] });
            const previous = queryClient.getQueryData<LiveBoard>(["live-orders", branchId]);

            queryClient.setQueryData<LiveBoard>(["live-orders", branchId], (board) => {
                if (!board) return board;
                const cards = board.cards.flatMap((card) => {
                    if (card.id !== action.card.id) return [card];
                    if (action.type === "reject" || action.type === "handover") return [];
                    return [{ ...card, stage: action.type === "accept" ? ("cooking" as const) : ("ready" as const), late: action.type === "ready" ? false : card.late }];
                });
                return { ...board, cards };
            });

            return { previous };
        },
        onError: (_error, _action, context) => {
            if (context?.previous) queryClient.setQueryData(["live-orders", branchId], context.previous);
        },
        onSettled: () => {
            void queryClient.invalidateQueries({ queryKey: ["live-orders", branchId] });
        },
    });
}

/**
 * The current time, updated every `intervalMs`, so ages tick on screen.
 *
 * @param intervalMs - How often to update.
 * @returns The current time in ms.
 */
export function useNow(intervalMs: number): number {
    const [now, setNow] = useState(() => Date.now());

    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), intervalMs);
        return () => clearInterval(timer);
    }, [intervalMs]);

    return now;
}

/**
 * Plays a short two-note chime (no sound files; the browser makes it).
 */
export function playChime(): void {
    try {
        const AudioContextClass = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioContextClass) return;
        const context = new AudioContextClass();
        [880, 1320].forEach((frequency, index) => {
            const oscillator = context.createOscillator();
            const gain = context.createGain();
            const start = context.currentTime + index * 0.18;
            oscillator.frequency.value = frequency;
            gain.gain.setValueAtTime(0.0001, start);
            gain.gain.exponentialRampToValueAtTime(0.25, start + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.3);
            oscillator.connect(gain).connect(context.destination);
            oscillator.start(start);
            oscillator.stop(start + 0.32);
        });
        setTimeout(() => void context.close(), 1000);
    } catch {
        // Sound is a bonus; ignore browsers that block it.
    }
}

/**
 * Plays the chime when a new card appears (not on the first load).
 *
 * @param cards - The current cards.
 * @param enabled - The sound alerts toggle.
 */
export function useNewOrderChime(cards: LiveCard[] | undefined, enabled: boolean): void {
    const seen = useRef<Set<string> | null>(null);

    useEffect(() => {
        if (!cards) return;
        const ids = new Set(cards.map((card) => card.id));

        if (seen.current && enabled && cards.some((card) => !seen.current!.has(card.id) && (card.stage === "new" || card.stage === "cooking"))) {
            playChime();
        }

        seen.current = ids;
    }, [cards, enabled]);
}
