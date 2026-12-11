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
 * (e.g. `TABLE_NOT_FOUND`) and HTTP status.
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

interface RequestOptions {
    method?: "GET" | "POST";
    body?: unknown;
}

/**
 * Calls the public (no login) guest API and returns the response `data`.
 * Guests are identified by the table QR code, and later by their table
 * session token, which is part of the URL.
 *
 * @param path - The API path, e.g. "/public/t/abc123/menu".
 * @param options - Method and body.
 * @returns The response data.
 */
export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const { method = "GET", body } = options;

    const response = await fetch(`${API_BASE}${path}`, {
        method,
        headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
        body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    let json: ApiEnvelope<T>;

    try {
        json = (await response.json()) as ApiEnvelope<T>;
    } catch {
        throw new ApiError("The server sent an unexpected response", "BAD_RESPONSE", response.status);
    }

    if (!response.ok || !json.success) {
        throw new ApiError(json.message ?? "Request failed", json.code ?? "REQUEST_FAILED", response.status);
    }

    return json.data as T;
}
