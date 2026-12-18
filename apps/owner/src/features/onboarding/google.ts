/** Google Identity Services, loaded on demand. */
interface GoogleTokenClient {
    requestAccessToken: () => void;
}

interface GoogleIdentity {
    accounts: {
        oauth2: {
            initTokenClient: (config: {
                client_id: string;
                scope: string;
                callback: (response: { access_token?: string; error?: string; error_description?: string }) => void;
                error_callback?: (error: { type?: string; message?: string }) => void;
            }) => GoogleTokenClient;
        };
    };
}

declare global {
    interface Window {
        google?: GoogleIdentity;
    }
}

const SCRIPT_URL = "https://accounts.google.com/gsi/client";
let loading: Promise<GoogleIdentity> | null = null;

/** Loads the Google Identity Services script once. */
function loadGoogle(): Promise<GoogleIdentity> {
    if (window.google?.accounts?.oauth2) return Promise.resolve(window.google);

    loading ??= new Promise<GoogleIdentity>((resolve, reject) => {
        const script = document.createElement("script");
        script.src = SCRIPT_URL;
        script.async = true;
        script.onload = () => (window.google ? resolve(window.google) : reject(new Error("Google sign-in didn't load")));
        script.onerror = () => {
            loading = null;
            reject(new Error("Couldn't reach Google. Check your internet and try again."));
        };
        document.head.appendChild(script);
    });

    return loading;
}

/**
 * Opens Google's account picker and returns an access token for the
 * person's name and email.
 *
 * @param clientId - The Google OAuth client ID.
 * @returns The access token.
 */
export async function getGoogleAccessToken(clientId: string): Promise<string> {
    const google = await loadGoogle();

    return new Promise<string>((resolve, reject) => {
        const client = google.accounts.oauth2.initTokenClient({
            client_id: clientId,
            scope: "openid email profile",
            callback: (response) => {
                if (response.access_token) resolve(response.access_token);
                else reject(new Error(response.error_description ?? "Google sign-in was cancelled"));
            },
            error_callback: (error) => reject(new Error(error.type === "popup_closed" ? "Google sign-in was cancelled" : (error.message ?? "Google sign-in didn't work"))),
        });
        client.requestAccessToken();
    });
}
