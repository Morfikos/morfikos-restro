import { create } from "zustand";
import { persist } from "zustand/middleware";

/** Roles that may use the kitchen & waiter app (everyone on the floor). */
export const STAFF_APP_ROLES = ["owner", "manager", "waiter", "staff"] as const;

/** The signed-in user, as returned by `POST /auth/login`. */
export interface SessionUser {
    id: string;
    name: string;
    role: string;
    organizations: { id: string; name: string; role: string }[];
    /** IDs of the branches this user can access. */
    branches: string[];
}

interface AuthState {
    accessToken: string | null;
    refreshToken: string | null;
    user: SessionUser | null;
    /** The branch the dashboard is showing. */
    branchId: string | null;
    setSession: (session: { accessToken: string; refreshToken: string; user: SessionUser }) => void;
    setTokens: (accessToken: string, refreshToken: string) => void;
    setBranch: (branchId: string) => void;
    logout: () => void;
}

/**
 * Session state, kept in localStorage so a refresh keeps the user signed in.
 */
export const useAuthStore = create<AuthState>()(
    persist(
        (set, get) => ({
            accessToken: null,
            refreshToken: null,
            user: null,
            branchId: null,
            setSession: ({ accessToken, refreshToken, user }) =>
                set({
                    accessToken,
                    refreshToken,
                    user,
                    // Keep the last branch if the user still has it, else the first one.
                    branchId: user.branches.includes(get().branchId ?? "") ? get().branchId : (user.branches[0] ?? null),
                }),
            setTokens: (accessToken, refreshToken) => set({ accessToken, refreshToken }),
            setBranch: (branchId) => set({ branchId }),
            logout: () => set({ accessToken: null, refreshToken: null, user: null }),
        }),
        { name: "morfikos-staff-auth" },
    ),
);
