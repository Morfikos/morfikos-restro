import { createContext, type ReactNode, useContext } from "react";

/** Options for one API call (the same shape as each app's `api()` helper). */
export interface PosApiOptions {
    method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
    body?: unknown;
    query?: Record<string, string | number | boolean | null | undefined>;
}

/** Calls the Morfikos API and returns the response's `data`; throws on errors (with a `code`). */
export type PosApi = <T>(path: string, options?: PosApiOptions) => Promise<T>;

/** What the POS needs from the app hosting it. */
export interface PosContextValue {
    /** The app's API helper (adds the token, branch header and refresh). */
    api: PosApi;
    /** The branch the counter is billing for. */
    branchId: string;
    organizationId: string | null;
    /** The signed-in user's role: owner, manager, waiter or staff. */
    role: string;
    userName: string;
    /** For the receipt header when the order doesn't carry it yet. */
    organizationName: string;
    branchName: string;
    /** Distance from the top of the window to where the POS starts, so the bill panel fits the screen. */
    stickyTop: number;
}

const PosContext = createContext<PosContextValue | null>(null);

/**
 * Makes the app's API helper and session available to the POS.
 */
export const PosProvider = ({ value, children }: { value: PosContextValue; children: ReactNode }) => (
    <PosContext.Provider value={value}>{children}</PosContext.Provider>
);

/**
 * The POS context.
 *
 * @returns The host app's API helper and session.
 * @throws If used outside a {@link PosProvider}.
 */
export function usePos(): PosContextValue {
    const value = useContext(PosContext);

    if (!value) {
        throw new Error("usePos must be used inside <PosProvider>");
    }

    return value;
}

/** Roles that may change POS settings, void sent items and cancel orders. */
export const MANAGER_ROLES = ["owner", "manager"];
