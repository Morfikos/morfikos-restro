import type { UserRole } from "@morfikos/auth";

/** Events the live orders stream adds to the branch's event bus. */
export enum LiveOrderEventName {
  /** Something about the branch's orders changed (created, items, KOT, bill, payment, cancel…). */
  ORDERS_CHANGED = "orders_changed",
}

/** Everyone on the floor can watch the board. */
export const LIVE_VIEW_ROLES: UserRole[] = ["owner", "manager", "waiter", "staff"];

/** Moving orders to ready / handed over is kitchen and counter work (waiters can't bump, as in the kitchen). */
export const LIVE_ACTION_ROLES: UserRole[] = ["owner", "manager", "staff"];

/** Which board filter a channel belongs to. */
export type ChannelGroup = "tables" | "pickup" | "delivery";

/** Live board settings of a branch (under `liveOrders` in the branch settings JSON). */
export interface LiveOrderSettings {
  /** Minutes from order to hand-over before an order counts as late, per channel group. */
  targets: Record<ChannelGroup, number>;
  /** Minutes a new QR order may wait for acceptance before it needs attention. */
  acceptWithinMinutes: number;
  /** Dishes one kitchen station can cook at once (for the kitchen load bars). */
  stationCapacity: number;
}

/** Defaults until the owner changes them. */
export const DEFAULT_LIVE_ORDER_SETTINGS: LiveOrderSettings = {
  targets: { tables: 15, pickup: 10, delivery: 12 },
  acceptWithinMinutes: 2,
  stationCapacity: 8,
};

/** How long a held stream waits between keep-alive comments. */
export const LIVE_STREAM_HEARTBEAT_MS = 25_000;

/** Orders older than this are never on the live board. */
export const LIVE_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Reads the live board settings from a branch's settings JSON, with defaults.
 *
 * @param branchSettings - The branch's `settings` JSON.
 * @returns The settings.
 */
export function readLiveOrderSettings(branchSettings: unknown): LiveOrderSettings {
  const stored =
    typeof branchSettings === "object" && branchSettings !== null && "liveOrders" in branchSettings
      ? ((branchSettings as { liveOrders: unknown }).liveOrders as Partial<LiveOrderSettings> | null)
      : null;
  const minutes = (value: unknown, fallback: number) =>
    typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 240 ? value : fallback;

  return {
    targets: {
      tables: minutes(stored?.targets?.tables, DEFAULT_LIVE_ORDER_SETTINGS.targets.tables),
      pickup: minutes(stored?.targets?.pickup, DEFAULT_LIVE_ORDER_SETTINGS.targets.pickup),
      delivery: minutes(stored?.targets?.delivery, DEFAULT_LIVE_ORDER_SETTINGS.targets.delivery),
    },
    acceptWithinMinutes: minutes(stored?.acceptWithinMinutes, DEFAULT_LIVE_ORDER_SETTINGS.acceptWithinMinutes),
    stationCapacity: minutes(stored?.stationCapacity, DEFAULT_LIVE_ORDER_SETTINGS.stationCapacity),
  };
}
