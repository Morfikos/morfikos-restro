import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { type SessionUser, useAuthStore } from "@/stores/auth-store";

/** Response of `POST /auth/login`. */
export interface LoginResponse {
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
    user: SessionUser;
}

/** A branch the user can open, from `GET /auth/me`. */
export interface MeBranch {
    id: string;
    name: string;
    code: string | null;
    city: string;
}

/** Response of `GET /auth/me`. */
export interface MeResponse {
    user: {
        id: string;
        name: string;
        email: string;
        role: string;
        organization: { id: string; name: string; businessType: string; city: string; state: string; role: string } | null;
        branches: MeBranch[];
        selectedBranch: { id: string; name: string } | null;
    };
}

/**
 * Signs in with email and password.
 *
 * @param input - Email, password and remember-me.
 * @returns The tokens and user.
 */
export function login(input: { email: string; password: string; rememberMe: boolean }) {
    return api<LoginResponse>("/auth/login", { method: "POST", body: input, auth: false });
}

/**
 * Signs out on the server (revokes the refresh token) and clears the session.
 */
export async function logout(): Promise<void> {
    const { refreshToken, logout: clear } = useAuthStore.getState();

    try {
        if (refreshToken) {
            await api("/auth/logout", { method: "POST", body: { refreshToken } });
        }
    } finally {
        clear();
    }
}

/**
 * The signed-in user's profile, organization and branches.
 *
 * @returns The query.
 */
export function useMe() {
    const accessToken = useAuthStore((state) => state.accessToken);

    return useQuery({
        queryKey: ["me"],
        queryFn: () => api<MeResponse>("/auth/me"),
        enabled: Boolean(accessToken),
        staleTime: 5 * 60_000,
    });
}

/**
 * Signs in with phone and PIN. Signing in also clocks the person in.
 *
 * @param input - Phone (+91…), PIN and remember-me.
 * @returns The tokens and user.
 */
export function pinLogin(input: { phone: string; pin: string; rememberMe: boolean }) {
    return api<LoginResponse>("/auth/pin-login", { method: "POST", body: input, auth: false });
}

/** What an invite link shows: who it's for, where and as what. */
export interface StaffInvite {
    name: string;
    restaurant: string;
    role: string;
    phone: string;
    phoneHint: string | null;
}

/** Loads an invite from its link. */
export function getInvite(token: string) {
    return api<StaffInvite>(`/public/staff-invites/${encodeURIComponent(token)}`, { auth: false });
}

/** Sets the PIN from an invite link. */
export function acceptInvite(token: string, pin: string) {
    return api<{ phone: string | null; name: string }>(`/public/staff-invites/${encodeURIComponent(token)}`, { method: "POST", body: { pin, confirmPin: pin }, auth: false });
}

/** The phone and name of whoever signed in last on this device (for "Welcome back"). */
const LAST_USER_KEY = "morfikos-staff-last-user";

export function rememberStaffUser(user: { phone: string; name: string }) {
    localStorage.setItem(LAST_USER_KEY, JSON.stringify(user));
}

export function lastStaffUser(): { phone: string; name: string } | null {
    try {
        const value = JSON.parse(localStorage.getItem(LAST_USER_KEY) ?? "null") as { phone?: string; name?: string } | null;
        return value?.phone ? { phone: value.phone, name: value.name ?? "" } : null;
    } catch {
        return null;
    }
}

export function forgetStaffUser() {
    localStorage.removeItem(LAST_USER_KEY);
}
