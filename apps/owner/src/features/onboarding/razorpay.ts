import type { CheckoutInfo } from "./api";

/** What Razorpay Checkout returns after a successful payment / mandate. */
export interface RazorpaySuccess {
    razorpay_payment_id: string;
    razorpay_subscription_id: string;
    razorpay_signature: string;
}

interface RazorpayInstance {
    open: () => void;
    on: (event: "payment.failed", handler: (response: { error?: { description?: string } }) => void) => void;
}

declare global {
    interface Window {
        Razorpay?: new (options: Record<string, unknown>) => RazorpayInstance;
    }
}

const SCRIPT_URL = "https://checkout.razorpay.com/v1/checkout.js";
let loading: Promise<void> | null = null;

/** Loads Razorpay Checkout once. */
function loadRazorpay(): Promise<void> {
    if (window.Razorpay) return Promise.resolve();

    loading ??= new Promise<void>((resolve, reject) => {
        const script = document.createElement("script");
        script.src = SCRIPT_URL;
        script.async = true;
        script.onload = () => resolve();
        script.onerror = () => {
            loading = null;
            reject(new Error("Couldn't reach Razorpay. Check your internet and try again."));
        };
        document.head.appendChild(script);
    });

    return loading;
}

/**
 * Opens Razorpay Checkout for a plan subscription (UPI autopay or card).
 *
 * @param info - From `POST /billing/plan/checkout`.
 * @returns Razorpay's IDs and signature, for the API to verify.
 * @throws Error When the payment fails or the window is closed.
 */
export async function openRazorpayCheckout(info: CheckoutInfo): Promise<RazorpaySuccess> {
    await loadRazorpay();

    return new Promise<RazorpaySuccess>((resolve, reject) => {
        const checkout = new window.Razorpay!({
            key: info.keyId,
            subscription_id: info.subscriptionId,
            name: info.name,
            description: info.description,
            prefill: { ...info.prefill, method: info.method },
            theme: { color: getComputedStyle(document.documentElement).getPropertyValue("--primary").trim() || undefined },
            handler: (response: RazorpaySuccess) => resolve(response),
            modal: { ondismiss: () => reject(new Error("Payment window closed. Nothing was charged.")) },
        });
        checkout.on("payment.failed", (response) => reject(new Error(response.error?.description ?? "The payment didn't go through. Nothing was charged.")));
        checkout.open();
    });
}
