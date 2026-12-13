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
