import { useAuthStore } from "@/stores/auth-store";

/**
 * Base URL of the Morfikos API. In development Vite forwards `/api` to the
 * API server (see vite.config.ts); in production set `VITE_API_URL`.
 */
const API_BASE = `${import.meta.env.VITE_API_URL ?? ""}/api/v1`;

/** Every API response is `{ success, message, data }` or `{ success: false, message, code }`. */
interface ApiEnvelope<T> {
    success: boolean;
    message: string;
    data?: T;
    code?: string;
}

/**
 * An error returned by the API, with its machine-readable code
 * (e.g. `BRANCH_ACCESS_DENIED`) and HTTP status.
 */
export class ApiError extends Error {
    constructor(
        message: string,
        public readonly code: string,
        public readonly status: number,
    ) {
        super(message);
        this.name = "ApiError";
    }
}

type QueryValue = string | number | boolean | null | undefined;

interface RequestOptions {
    method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
    body?: unknown;
    query?: Record<string, QueryValue>;
    /** Send the access token (default true). */
    auth?: boolean;
}

/** One refresh at a time, shared by every request that got a 401. */
let refreshing: Promise<boolean> | null = null;

/**
 * Exchanges the refresh token for a new access token.
 *
 * @returns True if the session was renewed.
 */
async function refreshSession(): Promise<boolean> {
    const { refreshToken, setTokens, logout } = useAuthStore.getState();

    if (!refreshToken) {
        return false;
    }

    try {
        const response = await fetch(`${API_BASE}/auth/refresh`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ refreshToken }),
        });
        const json = (await response.json()) as ApiEnvelope<{ accessToken: string; refreshToken: string }>;

        if (!response.ok || !json.success || !json.data) {
            logout();
            return false;
        }

        setTokens(json.data.accessToken, json.data.refreshToken);
        return true;
    } catch {
        return false;
    }
}

/**
 * Builds the URL with query parameters (empty values are left out).
 *
 * @param path - The API path, e.g. "/branches".
 * @param query - Query parameters.
 * @returns The full URL.
 */
function buildUrl(path: string, query?: Record<string, QueryValue>): string {
    const params = new URLSearchParams();

    for (const [key, value] of Object.entries(query ?? {})) {
        if (value !== undefined && value !== null && value !== "") {
            params.set(key, String(value));
        }
    }

    const search = params.toString();
    return `${API_BASE}${path}${search ? `?${search}` : ""}`;
}

/**
 * Calls the Morfikos API and returns the `data` of the response. Adds the
 * access token and the selected branch, renews an expired token once,
 * and throws an {@link ApiError} for failed responses.
 *
 * @param path - The API path, e.g. "/branches/123/reports/dashboard".
 * @param options - Method, body, query and auth.
 * @returns The response data.
 */
export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const { method = "GET", body, query, auth = true } = options;

    const send = () => {
        const { accessToken, branchId } = useAuthStore.getState();

        return fetch(buildUrl(path, query), {
            method,
            headers: {
                // FormData (file uploads) sets its own multipart Content-Type.
                ...(body !== undefined && !(body instanceof FormData) && { "Content-Type": "application/json" }),
                ...(auth && accessToken && { Authorization: `Bearer ${accessToken}` }),
                ...(branchId && { "x-branch-id": branchId }),
            },
            body: body instanceof FormData ? body : body !== undefined ? JSON.stringify(body) : undefined,
        });
    };

    let response = await send();

    if (response.status === 401 && auth) {
        refreshing ??= refreshSession().finally(() => {
            refreshing = null;
        });

        if (await refreshing) {
            response = await send();
        }
    }

    let json: ApiEnvelope<T>;

    try {
        json = (await response.json()) as ApiEnvelope<T>;
    } catch {
        throw new ApiError("The server sent an unexpected response", "BAD_RESPONSE", response.status);
    }

    if (!response.ok || !json.success) {
        if (response.status === 401 && auth) {
            useAuthStore.getState().logout();
        }

        throw new ApiError(json.message ?? "Request failed", json.code ?? "REQUEST_FAILED", response.status);
    }

    return json.data as T;
}
