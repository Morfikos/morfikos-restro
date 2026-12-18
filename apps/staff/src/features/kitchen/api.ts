import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useAuthStore } from "@/stores/auth-store";

/** Ticket status as the API returns it. */
export type KitchenTicketStatus = "open" | "in_progress" | "ready" | "served";

/** One dish on a kitchen ticket. */
export interface KitchenTicketItem {
    index: number;
    id: string;
    name: string;
    variantName: string | null;
    addons: string[];
    qty: number;
    note: string | null;
    allergens: string[];
    ready: boolean;
    readyAt: string | null;
}

/** A kitchen ticket: one KOT's dishes for one station. */
export interface KitchenTicket {
    id: string;
    orderId: string;
    kotNumber: number;
    roundNo: number;
    orderNumber: string;
    tableName: string | null;
    /** "dine_in", "takeaway" or "delivery". */
    channel: string;
    customerName: string | null;
    station: string;
    stationName: string;
    status: KitchenTicketStatus;
    items: KitchenTicketItem[];
    allergyNote: string | null;
    orderNote: string | null;
    placedAt: string;
    createdAt: string;
    expectedReadyAt: string;
    late: boolean;
    /** A manager pushed this order to the top (Shift control). */
    rushed?: boolean;
}

/** A station with its tickets, from `GET /branches/:branchId/kitchen/tickets`. */
export interface KitchenStation {
    station: string;
    name: string;
    totalTickets: number;
    tickets: KitchenTicket[];
}

interface KitchenTicketsResponse {
    total: number;
    stations: KitchenStation[];
}

/** Events on the kitchen stream that change what's on the board. */
const BOARD_EVENTS = ["ticket_created", "ticket_updated", "ticket_status_changed", "order_late", "table_transferred"];

/** Wait before reconnecting a dropped stream, in ms. */
const RECONNECT_DELAY_MS = 5_000;

/**
 * Every ticket still on the board (new, preparing and ready), grouped by
 * station, oldest first.
 *
 * @param branchId - The branch whose kitchen to show.
 * @param live - Whether the live stream is connected; without it the board polls.
 * @returns The query.
 */
export function useKitchenTickets(branchId: string | null, live: boolean) {
    return useQuery({
        queryKey: ["kitchen-tickets", branchId],
        queryFn: () => api<KitchenTicketsResponse>(`/branches/${branchId}/kitchen/tickets`, { query: { limit: 200 } }),
        enabled: Boolean(branchId),
        // The stream pushes changes; polling is the fallback and keeps "late" fresh.
        refetchInterval: live ? 60_000 : 15_000,
    });
}

/**
 * Moves a ticket to its next step: new → preparing → ready → served.
 *
 * @returns The mutation; call it with the ticket ID.
 */
export function useBumpTicket() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (ticketId: string) => api(`/kitchen/tickets/${ticketId}/bump`, { method: "POST", body: {} }),
        // Move the card straight away; the server confirms (or we roll back).
        onMutate: async (ticketId) => {
            await queryClient.cancelQueries({ queryKey: ["kitchen-tickets"] });
            const previous = queryClient.getQueriesData<KitchenTicketsResponse>({ queryKey: ["kitchen-tickets"] });

            queryClient.setQueriesData<KitchenTicketsResponse>({ queryKey: ["kitchen-tickets"] }, (data) =>
                data
                    ? {
                          ...data,
                          stations: data.stations.map((station) => ({
                              ...station,
                              tickets: station.tickets.flatMap((ticket) => {
                                  if (ticket.id !== ticketId) return [ticket];
                                  const status = NEXT_STATUS[ticket.status];
                                  // Served tickets leave the board.
                                  return status === "served" ? [] : [{ ...ticket, status, late: status === "ready" ? false : ticket.late }];
                              }),
                          })),
                      }
                    : data,
            );

            return { previous };
        },
        onError: (_error, _ticketId, context) => {
            context?.previous.forEach(([key, data]) => queryClient.setQueryData(key, data));
        },
        onSettled: () => queryClient.invalidateQueries({ queryKey: ["kitchen-tickets"] }),
    });
}

/** Where a bump moves a ticket. */
const NEXT_STATUS: Record<KitchenTicketStatus, KitchenTicketStatus> = {
    open: "in_progress",
    in_progress: "ready",
    ready: "served",
    served: "served",
};

/**
 * Connects to the branch's live kitchen stream (server-sent events) and
 * refreshes the board whenever a ticket changes. Reconnects with the latest
 * access token if the connection drops.
 *
 * @param branchId - The branch to listen to.
 * @returns Whether the stream is connected.
 */
export function useKitchenStream(branchId: string | null): boolean {
    const queryClient = useQueryClient();
    const accessToken = useAuthStore((state) => state.accessToken);
    const [connected, setConnected] = useState(false);

    useEffect(() => {
        if (!branchId || !accessToken) {
            return;
        }

        let source: EventSource | null = null;
        let retry: ReturnType<typeof setTimeout> | undefined;
        let closed = false;

        const refresh = () => void queryClient.invalidateQueries({ queryKey: ["kitchen-tickets", branchId] });

        const connect = () => {
            // EventSource can't send headers, so the token goes in the URL.
            const token = useAuthStore.getState().accessToken ?? accessToken;
            const base = `${import.meta.env.VITE_API_URL ?? ""}/api/v1`;
            source = new EventSource(`${base}/branches/${branchId}/kitchen/stream?accessToken=${encodeURIComponent(token)}`);

            source.addEventListener("connected", () => {
                setConnected(true);
                refresh();
            });
            BOARD_EVENTS.forEach((name) => source?.addEventListener(name, refresh));

            source.onerror = () => {
                setConnected(false);
                source?.close();

                if (!closed) {
                    retry = setTimeout(connect, RECONNECT_DELAY_MS);
                }
            };
        };

        connect();

        return () => {
            closed = true;
            clearTimeout(retry);
            source?.close();
            setConnected(false);
        };
    }, [branchId, accessToken, queryClient]);

    return connected;
}
