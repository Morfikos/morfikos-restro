import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { LoginResponse } from "@/features/auth/api";
import { ApiError, api } from "@/lib/api";
import { useAuthStore } from "@/stores/auth-store";

// ─── Types ──────────────────────────────────────────────────────────────

/** Trial countdown, from the API. */
export interface TrialStatus {
    onTrial: boolean;
    trialStartsAt: string;
    trialEndsAt: string;
    graceEndsAt: string;
    totalDays: number;
    daysLeft: number;
    day: number;
    ended: boolean;
}

/** The sidebar's trial box. */
export interface TrialSummary extends TrialStatus {
    status: "trialing" | "scheduled" | "active" | "cancelled";
    plan: string | null;
    planStartsAt: string | null;
}

/** Which sign-in options are on. */
export interface SignupConfig {
    googleClientId: string | null;
    whatsapp: boolean;
    devCodes: boolean;
}

export interface SendCodeResult {
    phone: string;
    channel: "whatsapp" | "sms" | "dev";
    resendInSeconds: number;
    existingAccount: boolean;
    devCode?: string;
}

/** After a code or Google: signed straight in, or on to "About you". */
export type VerifyResult =
    | { status: "signed_in"; session: LoginResponse }
    | { status: "new_account"; signupToken: string; phone?: string; name?: string; email?: string };

export type SetupStep = 1 | 2 | 3 | 4 | 5 | 6;
export type MenuMethod = "upload" | "link" | "template" | "later";

export interface SetupState {
    step: SetupStep;
    completedSteps: number[];
    skippedSteps: number[];
    percent: number;
    finishedAt: string | null;
    branchId: string;
    trial: TrialStatus;
    cafe: { name: string; area: string; address: string; city: string; state: string; opensAt: string; closesAt: string; kind: string; gstin: string };
    menu: { method: MenuMethod | null; files: string[]; link: string | null; status: string | null; dishes: number };
    tables: { count: number; existing: number; areas: string[]; takeaway: boolean };
    team: { invited: number; people: { name: string; phone: string | null; role: string; hasPin: boolean }[] };
    payments: { upiId: string; upiBank: string | null; cash: boolean; upi: boolean; card: boolean; foodGst: "5" | "18" | "none" };
}

export interface TeamInviteResult {
    setup: SetupState;
    invites: { name: string; phone: string; role: string; whatsappUrl: string | null; inviteUrl: string | null }[];
    failed: { name: string; reason: string }[];
}

export interface AddressHit {
    label: string;
    area: string;
    city: string;
    state: string;
    postcode: string;
}

export type PlanKey = "starter" | "growth" | "pro";
export type PlanCycle = "monthly" | "yearly";

export interface PlanPage {
    status: TrialSummary["status"];
    trial: TrialStatus;
    outlets: number;
    recommended: PlanKey;
    current: {
        plan: PlanKey;
        name: string;
        cycle: PlanCycle | null;
        payMethod: "upi" | "card" | null;
        amountPaise: number | null;
        gstPaise: number | null;
        startsAt: string | null;
        renewsAt: string | null;
        confirmed: boolean;
    } | null;
    plans: { key: PlanKey; name: string; monthly: number; yearly: number }[];
    onlinePayment: boolean;
}

export interface CheckoutInfo {
    keyId: string;
    subscriptionId: string;
    name: string;
    description: string;
    method: "upi" | "card";
    prefill: { name: string; contact: string; email: string };
}

// ─── Sign up / sign in ──────────────────────────────────────────────────

export function useSignupConfig() {
    return useQuery({
        queryKey: ["signup-config"],
        queryFn: () => api<SignupConfig>("/auth/signup-config", { auth: false }),
        staleTime: Infinity,
    });
}

export const sendCode = (body: { phone: string; intent: "signup" | "signin"; channel: "whatsapp" | "sms" }) =>
    api<SendCodeResult>("/auth/code/send", { method: "POST", body, auth: false });

export const verifyCode = (body: { phone: string; code: string }) =>
    api<VerifyResult>("/auth/code/verify", { method: "POST", body: { ...body, rememberMe: true }, auth: false });

export const googleSignIn = (accessToken: string) => api<VerifyResult>("/auth/google", { method: "POST", body: { accessToken }, auth: false });

export const completeSignup = (body: { signupToken: string; name: string; cafeName: string; outlets: "1" | "2-3" | "4+"; phone?: string }) =>
    api<LoginResponse>("/auth/signup/complete", { method: "POST", body, auth: false });

// ─── Setup wizard ───────────────────────────────────────────────────────

export function useSetup() {
    const accessToken = useAuthStore((state) => state.accessToken);
    return useQuery({ queryKey: ["setup"], queryFn: () => api<SetupState>("/setup"), enabled: Boolean(accessToken) });
}

/** Saves a step and puts the new wizard state in the cache. */
export function useSetupActions() {
    const queryClient = useQueryClient();
    const keep = (state: SetupState) => {
        queryClient.setQueryData(["setup"], state);
        void queryClient.invalidateQueries({ queryKey: ["trial"] });
        void queryClient.invalidateQueries({ queryKey: ["me"] });
        return state;
    };

    return {
        cafe: useMutation({ mutationFn: (body: Omit<SetupState["cafe"], "city" | "state"> & { city?: string; state?: string }) => api<SetupState>("/setup/cafe", { method: "PUT", body }).then(keep) }),
        menu: useMutation({ mutationFn: (body: { method: MenuMethod; link?: string }) => api<SetupState>("/setup/menu", { method: "PUT", body }).then(keep) }),
        upload: useMutation({
            mutationFn: (files: File[]) => {
                const form = new FormData();
                files.forEach((file) => form.append("files", file));
                return api<{ files: string[] }>("/setup/menu/files", { method: "POST", body: form });
            },
            onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["setup"] }),
        }),
        tables: useMutation({ mutationFn: (body: { count: number; areas: string[]; takeaway: boolean }) => api<SetupState>("/setup/tables", { method: "PUT", body }).then(keep) }),
        team: useMutation({
            mutationFn: (people: { name: string; phone: string; role: string }[]) =>
                api<TeamInviteResult>("/setup/team", { method: "POST", body: { people } }).then((result) => {
                    keep(result.setup);
                    return result;
                }),
        }),
        payments: useMutation({ mutationFn: (body: Omit<SetupState["payments"], "upiBank">) => api<SetupState>("/setup/payments", { method: "PUT", body }).then(keep) }),
        skip: useMutation({ mutationFn: (step: number) => api<SetupState>("/setup/skip", { method: "POST", body: { step } }).then(keep) }),
        goTo: useMutation({ mutationFn: (step: number) => api<SetupState>("/setup/step", { method: "POST", body: { step } }).then(keep) }),
    };
}

export const searchAddress = (q: string) => api<AddressHit[]>("/setup/address-search", { query: { q } });

// ─── Trial & plans ──────────────────────────────────────────────────────

export function useTrial() {
    const accessToken = useAuthStore((state) => state.accessToken);
    return useQuery({ queryKey: ["trial"], queryFn: () => api<TrialSummary>("/billing/trial"), enabled: Boolean(accessToken), staleTime: 5 * 60_000 });
}

export function usePlanPage() {
    return useQuery({ queryKey: ["plan"], queryFn: () => api<PlanPage>("/billing/plan") });
}

export function usePlanActions() {
    const queryClient = useQueryClient();
    const keep = (page: PlanPage) => {
        queryClient.setQueryData(["plan"], page);
        void queryClient.invalidateQueries({ queryKey: ["trial"] });
        return page;
    };

    return {
        checkout: useMutation({ mutationFn: (body: { plan: PlanKey; cycle: PlanCycle; payMethod: "upi" | "card" }) => api<CheckoutInfo>("/billing/plan/checkout", { method: "POST", body }) }),
        confirm: useMutation({
            mutationFn: (body: { razorpay_payment_id: string; razorpay_subscription_id: string; razorpay_signature: string }) =>
                api<PlanPage>("/billing/plan/confirm", { method: "POST", body }).then(keep),
        }),
        cancel: useMutation({ mutationFn: () => api<PlanPage>("/billing/plan/cancel", { method: "POST" }).then(keep) }),
    };
}

/** A readable message from any error. */
export function errorMessage(error: unknown): string {
    if (error instanceof ApiError) return error.message;
    if (error instanceof Error) return error.message;
    return "Something went wrong. Please try again.";
}
