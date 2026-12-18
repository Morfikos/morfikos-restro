import type { CartLine, DeliveryApp, OrderType } from "./types";

/** A cart parked on this device without creating an order. */
export interface Draft {
    id: string;
    savedAt: string;
    orderType: OrderType;
    /** Delivery orders: the app it came from. */
    deliveryApp?: DeliveryApp | null;
    tableId: string;
    customerName: string;
    phone: string;
    orderNote: string;
    lines: CartLine[];
}

const MAX_DRAFTS = 20;
const MAX_RECENT = 6;

/**
 * Reads a JSON value from localStorage.
 *
 * @param key - The storage key.
 * @param fallback - Returned when missing or unreadable.
 * @returns The stored value.
 */
function read<T>(key: string, fallback: T): T {
    try {
        const raw = localStorage.getItem(key);
        return raw ? (JSON.parse(raw) as T) : fallback;
    } catch {
        return fallback;
    }
}

/**
 * Writes a JSON value to localStorage (ignores a full or blocked storage).
 *
 * @param key - The storage key.
 * @param value - The value.
 */
function write(key: string, value: unknown): void {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch {
        // Storage unavailable: drafts just won't be kept.
    }
}

const draftsKey = (branchId: string) => `morfikos-pos-drafts:${branchId}`;
const recentKey = (branchId: string) => `morfikos-pos-recent:${branchId}`;

/** Drafts saved on this device for the branch, newest first. */
export function loadDrafts(branchId: string): Draft[] {
    return read<Draft[]>(draftsKey(branchId), []);
}

/** Saves a draft (newest first, at most 20). */
export function saveDraft(branchId: string, draft: Draft): void {
    write(draftsKey(branchId), [draft, ...loadDrafts(branchId).filter((entry) => entry.id !== draft.id)].slice(0, MAX_DRAFTS));
}

/** Deletes a draft. */
export function deleteDraft(branchId: string, draftId: string): void {
    write(
        draftsKey(branchId),
        loadDrafts(branchId).filter((entry) => entry.id !== draftId),
    );
}

/** Dish IDs added recently on this device, most recent first. */
export function loadRecent(branchId: string): string[] {
    return read<string[]>(recentKey(branchId), []);
}

/** Remembers a dish as recently ordered. */
export function rememberRecent(branchId: string, menuItemId: string): string[] {
    const next = [menuItemId, ...loadRecent(branchId).filter((id) => id !== menuItemId)].slice(0, MAX_RECENT);
    write(recentKey(branchId), next);
    return next;
}
