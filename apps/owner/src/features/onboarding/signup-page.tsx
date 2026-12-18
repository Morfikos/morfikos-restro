import { type FormEvent, useEffect, useState } from "react";
import { Alert, Button, ChipSelect, Icon, TextField, Toast } from "@morfikos/design-system";
import { Navigate, useLocation, useNavigate } from "react-router";
import { type LoginResponse, login } from "@/features/auth/api";
import { OWNER_APP_ROLES, useAuthStore } from "@/stores/auth-store";
import { type SendCodeResult, completeSignup, errorMessage, googleSignIn, sendCode, useSignupConfig, verifyCode, type VerifyResult } from "./api";
import { dayLabel, spacedMobile } from "./format";
import { getGoogleAccessToken } from "./google";
import "./onboarding.css";

type Mode = "up" | "in";
type Step = "start" | "otp" | "about";

const OUTLETS = [
    { value: "1", label: "1" },
    { value: "2-3", label: "2–3" },
    { value: "4+", label: "4 or more" },
] as const;

const PERKS = [
    { icon: "clock", title: "Live in about 15 minutes", text: "Send us a photo of your menu and we type it in." },
    { icon: "check-circle", title: "Everything included for 14 days", text: "Pick a plan only if you want to keep going." },
    { icon: "bell", title: "No surprise charges", text: "We remind you on WhatsApp 3 days before the trial ends." },
] as const;

/**
 * Owner sign up / sign in (design board 05): mobile number → 6-digit code
 * on WhatsApp → "About you" for new accounts, or Google. Starting the free
 * trial creates the café and opens the setup wizard.
 */
export const SignupPage = ({ initialMode = "up" }: { initialMode?: Mode }) => {
    const navigate = useNavigate();
    const location = useLocation();
    const accessToken = useAuthStore((state) => state.accessToken);
    const setSession = useAuthStore((state) => state.setSession);
    const { data: config } = useSignupConfig();

    const [mode, setMode] = useState<Mode>(initialMode);
    const [step, setStep] = useState<Step>("start");
    const [phone, setPhone] = useState("");
    const [code, setCode] = useState("");
    const [name, setName] = useState("");
    const [cafe, setCafe] = useState("");
    const [outlets, setOutlets] = useState<"1" | "2-3" | "4+">("1");
    const [aboutPhone, setAboutPhone] = useState("");
    const [signupToken, setSignupToken] = useState<string | null>(null);
    const [fromGoogle, setFromGoogle] = useState(false);
    const [sent, setSent] = useState<SendCodeResult | null>(null);
    const [resendIn, setResendIn] = useState(0);
    const [tried, setTried] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState<"send" | "verify" | "google" | "start" | null>(null);
    const [toast, setToast] = useState<{ title: string; description?: string; tone?: "danger" } | null>(null);
    const [emailMode, setEmailMode] = useState(false);

    useEffect(() => {
        if (resendIn <= 0) return;
        const timer = window.setTimeout(() => setResendIn((value) => value - 1), 1000);
        return () => window.clearTimeout(timer);
    }, [resendIn]);

    useEffect(() => {
        if (!toast) return;
        const timer = window.setTimeout(() => setToast(null), 4500);
        return () => window.clearTimeout(timer);
    }, [toast]);

    if (accessToken && step !== "about") {
        return <Navigate to="/" replace />;
    }

    const digits = phone.replace(/\D/g, "").slice(0, 10);
    const phoneOk = /^[6-9]\d{9}$/.test(digits);
    const aboutDigits = aboutPhone.replace(/\D/g, "").slice(0, 10);
    const aboutReady = name.trim().length >= 2 && cafe.trim().length >= 2 && (!fromGoogle || /^[6-9]\d{9}$/.test(aboutDigits));
    const trialEnds = dayLabel(new Date(), 13);

    /** Saves the session and opens the dashboard (or where they were going). */
    const enter = (session: LoginResponse, to?: string) => {
        if (!OWNER_APP_ROLES.some((role) => role === session.user.role)) {
            setError("This dashboard is for owners and managers. Staff sign in with their PIN on the POS, kitchen screen or waiter app.");
            return;
        }
        setSession(session);
        const from = (location.state as { from?: string } | null)?.from;
        navigate(to ?? from ?? "/", { replace: true });
    };

    /** A code or Google proved who they are. */
    const afterVerify = (result: VerifyResult, google = false) => {
        if (result.status === "signed_in") {
            enter(result.session);
            return;
        }
        setSignupToken(result.signupToken);
        setFromGoogle(google);
        if (google && result.name) setName(result.name);
        setMode("up");
        setStep("about");
    };

    const send = async (channel: "whatsapp" | "sms" = "whatsapp") => {
        setError(null);
        if (!phoneOk) {
            setTried(true);
            return;
        }
        setBusy("send");
        try {
            const result = await sendCode({ phone: digits, intent: mode === "up" ? "signup" : "signin", channel });
            setSent(result);
            setResendIn(result.resendInSeconds);
            setCode("");
            setStep("otp");
            setToast(
                result.channel === "dev"
                    ? { title: "Code ready", description: "Development mode: the code is shown on screen" }
                    : { title: result.channel === "sms" ? "Code sent by SMS" : "Code sent on WhatsApp", description: `+91 ${spacedMobile(digits)}` },
            );
        } catch (caught) {
            setError(errorMessage(caught));
        } finally {
            setBusy(null);
        }
    };

    const verify = async () => {
        if (code.length !== 6) return;
        setError(null);
        setBusy("verify");
        try {
            afterVerify(await verifyCode({ phone: digits, code }));
        } catch (caught) {
            setError(errorMessage(caught));
        } finally {
            setBusy(null);
        }
    };

    const google = async () => {
        setError(null);
        if (!config?.googleClientId) {
            setToast({ title: "Google sign-in isn't set up yet", description: "Use your mobile number for now", tone: "danger" });
            return;
        }
        setBusy("google");
        try {
            const token = await getGoogleAccessToken(config.googleClientId);
            afterVerify(await googleSignIn(token), true);
        } catch (caught) {
            setError(errorMessage(caught));
        } finally {
            setBusy(null);
        }
    };

    const start = async () => {
        if (!aboutReady || !signupToken) return;
        setError(null);
        setBusy("start");
        try {
            const session = await completeSignup({
                signupToken,
                name: name.trim(),
                cafeName: cafe.trim(),
                outlets,
                ...(fromGoogle && { phone: aboutDigits }),
            });
            enter(session, "/setup");
        } catch (caught) {
            setError(errorMessage(caught));
        } finally {
            setBusy(null);
        }
    };

    const switchMode = (next: Mode) => {
        setMode(next);
        setError(null);
        setEmailMode(false);
    };

    const stepClass = (which: Step) => {
        const order: Step[] = ["start", "otp", "about"];
        return order.indexOf(which) === order.indexOf(step) ? "on" : order.indexOf(which) < order.indexOf(step) ? "done" : "";
    };

    return (
        <div className="flex min-h-dvh w-full flex-wrap" style={{ background: "var(--bg)", color: "var(--ink)", fontFamily: "var(--font-sans)" }}>
            <section aria-label="Why Morfikos" className="au-panel flex min-w-0 flex-col justify-between gap-10" style={{ flex: "1 1 520px", padding: "48px 56px", boxSizing: "border-box" }}>
                <div className="flex items-center gap-2.5">
                    <span className="au-logo">M</span>
                    <span style={{ font: "700 18px/24px var(--font-sans)" }}>Morfikos</span>
                </div>
                <div className="flex flex-col gap-7" style={{ maxWidth: 520 }}>
                    <span className="au-badge">14-day free trial · no card needed</span>
                    <h1 style={{ margin: 0, font: "700 40px/48px var(--font-sans)" }}>Run your whole café from one screen.</h1>
                    <p className="au-soft" style={{ margin: 0, font: "400 17px/26px var(--font-sans)" }}>
                        Billing, QR ordering, kitchen, staff and WhatsApp marketing. Every feature is on during your trial.
                    </p>
                    <div className="flex flex-col gap-[18px]">
                        {PERKS.map((perk) => (
                            <div key={perk.title} className="au-perk">
                                <span className="au-perk-ic">
                                    <Icon name={perk.icon} size={18} />
                                </span>
                                <div className="flex flex-col gap-0.5">
                                    <span style={{ font: "600 15px/22px var(--font-sans)" }}>{perk.title}</span>
                                    <span className="au-softer" style={{ font: "400 14px/20px var(--font-sans)" }}>
                                        {perk.text}
                                    </span>
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
                <span className="au-soft" style={{ font: "500 13px/18px var(--font-sans)" }}>
                    © Morfikos
                </span>
            </section>

            <main className="flex min-w-0 items-center justify-center" style={{ flex: "1 1 520px", padding: "48px 32px", boxSizing: "border-box" }}>
                <div className="flex w-full flex-col gap-6" style={{ maxWidth: 440 }}>
                    {mode === "up" && (
                        <div className="flex flex-wrap gap-4">
                            <span className={`au-step ${stepClass("start")}`}>
                                <b>1</b>Phone
                            </span>
                            <span className={`au-step ${stepClass("otp")}`}>
                                <b>2</b>Verify
                            </span>
                            <span className={`au-step ${stepClass("about")}`}>
                                <b>3</b>About you
                            </span>
                        </div>
                    )}

                    {step === "start" && !emailMode && (
                        <>
                            <div className="flex flex-col gap-2">
                                <h2 className="rds-t-page-title" style={{ margin: 0 }}>
                                    {mode === "up" ? "Start your free trial" : "Welcome back"}
                                </h2>
                                <p className="rds-t-body rds-c-muted" style={{ margin: 0 }}>
                                    {mode === "up" ? "14 days, every feature, no card. Use the number you want bills and alerts on." : "Sign in with the mobile number on your account."}
                                </p>
                            </div>
                            <div className="rds-tabs rds-tabs-solid rds-tabs-fill" role="tablist" aria-label="Sign up or sign in">
                                <button type="button" role="tab" className="rds-tab" aria-selected={mode === "up"} onClick={() => switchMode("up")}>
                                    Start free trial
                                </button>
                                <button type="button" role="tab" className="rds-tab" aria-selected={mode === "in"} onClick={() => switchMode("in")}>
                                    Sign in
                                </button>
                            </div>
                            <form
                                className="flex flex-col gap-6"
                                onSubmit={(event: FormEvent) => {
                                    event.preventDefault();
                                    void send();
                                }}
                            >
                                <TextField
                                    label="Mobile number"
                                    prefix="+91"
                                    size="lg"
                                    inputMode="numeric"
                                    autoComplete="tel-national"
                                    placeholder="98450 12345"
                                    value={spacedMobile(digits)}
                                    onChange={(event) => {
                                        setPhone(event.target.value.replace(/\D/g, "").slice(0, 10));
                                        setTried(false);
                                    }}
                                    error={tried && !phoneOk ? "Enter a 10-digit mobile number" : undefined}
                                    help="We send a 6-digit code on WhatsApp. SMS if WhatsApp isn’t on this number."
                                />
                                {error && <Alert tone="danger">{error}</Alert>}
                                <Button type="submit" variant="primary" size="lg" block trailingIcon="arrow-right" loading={busy === "send"}>
                                    Get code on WhatsApp
                                </Button>
                            </form>
                            <div className="au-or">or</div>
                            <Button variant="secondary" size="lg" block loading={busy === "google"} onClick={() => void google()}>
                                Continue with Google
                            </Button>
                            <p className="rds-t-caption rds-c-muted" style={{ margin: 0 }}>
                                By continuing you agree to the Terms and Privacy policy. Staff don’t sign in here: they use a 4-digit PIN on the POS, kitchen screen or waiter app.
                                {mode === "in" && (
                                    <>
                                        {" "}
                                        <button type="button" className="au-link" style={{ fontSize: 12 }} onClick={() => setEmailMode(true)}>
                                            Sign in with email instead
                                        </button>
                                    </>
                                )}
                            </p>
                        </>
                    )}

                    {step === "start" && emailMode && <EmailSignIn onBack={() => setEmailMode(false)} onSignedIn={(session) => enter(session)} />}

                    {step === "otp" && (
                        <>
                            <div className="flex flex-col gap-2">
                                <h2 className="rds-t-page-title" style={{ margin: 0 }}>
                                    Enter the code
                                </h2>
                                <p className="rds-t-body rds-c-muted" style={{ margin: 0 }}>
                                    Sent on {sent?.channel === "sms" ? "SMS" : "WhatsApp"} to{" "}
                                    <b className="tnum" style={{ color: "var(--ink)" }}>
                                        +91 {spacedMobile(digits)}
                                    </b>
                                    .{" "}
                                    <button
                                        type="button"
                                        className="au-link"
                                        onClick={() => {
                                            setStep("start");
                                            setCode("");
                                            setError(null);
                                        }}
                                    >
                                        Change number
                                    </button>
                                </p>
                            </div>
                            {sent?.devCode && (
                                <Alert tone="warning" title={`Development mode · your code is ${sent.devCode}`}>
                                    WhatsApp isn’t connected on this server yet, so the code is shown here and in the API log.
                                </Alert>
                            )}
                            <form
                                className="flex flex-col gap-6"
                                onSubmit={(event: FormEvent) => {
                                    event.preventDefault();
                                    void verify();
                                }}
                            >
                                <div className="flex flex-col gap-2">
                                    <label htmlFor="au-code" className="rds-field-label">
                                        6-digit code
                                    </label>
                                    <input
                                        id="au-code"
                                        className="au-otp"
                                        inputMode="numeric"
                                        autoComplete="one-time-code"
                                        maxLength={6}
                                        placeholder="······"
                                        autoFocus
                                        value={code}
                                        aria-invalid={Boolean(error)}
                                        aria-describedby="au-code-help"
                                        onChange={(event) => {
                                            setCode(event.target.value.replace(/\D/g, "").slice(0, 6));
                                            setError(null);
                                        }}
                                    />
                                    <span id="au-code-help" className="rds-t-caption rds-c-muted">
                                        Didn’t get it?{" "}
                                        {resendIn > 0 ? (
                                            <>Resend in 0:{String(resendIn).padStart(2, "0")}</>
                                        ) : (
                                            <button type="button" className="au-link" style={{ fontSize: 12 }} disabled={busy === "send"} onClick={() => void send("whatsapp")}>
                                                Resend on WhatsApp
                                            </button>
                                        )}{" "}
                                        · or{" "}
                                        <button type="button" className="au-link" style={{ fontSize: 12 }} disabled={resendIn > 0 || busy === "send"} onClick={() => void send("sms")}>
                                            send by SMS
                                        </button>
                                    </span>
                                </div>
                                {error && <Alert tone="danger">{error}</Alert>}
                                <Button type="submit" variant="primary" size="lg" block trailingIcon="arrow-right" disabled={code.length !== 6} loading={busy === "verify"}>
                                    {mode === "in" ? "Verify & sign in" : "Verify"}
                                </Button>
                            </form>
                            {mode === "in" && (
                                <Alert tone="info" title="Signing in on a new computer?">
                                    We’ll tell you on WhatsApp so you know it was you.
                                </Alert>
                            )}
                        </>
                    )}

                    {step === "about" && (
                        <form
                            className="flex flex-col gap-6"
                            onSubmit={(event: FormEvent) => {
                                event.preventDefault();
                                void start();
                            }}
                        >
                            <div className="flex flex-col gap-2">
                                <h2 className="rds-t-page-title" style={{ margin: 0 }}>
                                    Tell us about your place
                                </h2>
                                <p className="rds-t-body rds-c-muted" style={{ margin: 0 }}>
                                    Two quick things, then we set up your menu and tables.
                                </p>
                            </div>
                            <TextField label="Your name" size="lg" placeholder="Priya Sharma" required value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" />
                            <TextField
                                label="Café or restaurant name"
                                size="lg"
                                placeholder="Demo Café"
                                required
                                value={cafe}
                                onChange={(event) => setCafe(event.target.value)}
                                help="Shown on bills, QR menus and WhatsApp messages."
                            />
                            {fromGoogle && (
                                <TextField
                                    label="Mobile number"
                                    prefix="+91"
                                    size="lg"
                                    inputMode="numeric"
                                    required
                                    placeholder="98450 12345"
                                    value={spacedMobile(aboutDigits)}
                                    onChange={(event) => setAboutPhone(event.target.value.replace(/\D/g, "").slice(0, 10))}
                                    help="For bills and alerts. You can sign in with it later too."
                                />
                            )}
                            <ChipSelect label="How many outlets?" items={OUTLETS.map((option) => ({ ...option }))} value={outlets} onChange={(value: "1" | "2-3" | "4+") => setOutlets(value)} />
                            <div className="rds-card rds-card-muted" style={{ boxSizing: "border-box", gap: 6, padding: 16 }}>
                                <div className="flex items-center gap-2">
                                    <Icon name="calendar" size={18} />
                                    <span className="rds-t-heading">Your free trial: 14 days</span>
                                </div>
                                <span className="rds-t-small rds-c-muted" style={{ fontWeight: 400 }}>
                                    Starts today, ends <b style={{ color: "var(--ink)" }}>{trialEnds}</b>. No card needed. We remind you on WhatsApp 3 days before and on the last day.
                                </span>
                            </div>
                            {error && <Alert tone="danger">{error}</Alert>}
                            <Button type="submit" variant="primary" size="lg" block disabled={!aboutReady} loading={busy === "start"}>
                                Start my free trial
                            </Button>
                        </form>
                    )}
                </div>
            </main>

            {toast && (
                <div style={{ position: "fixed", right: 24, bottom: 24, zIndex: 30, width: 360 }}>
                    <Toast
                        title={toast.title}
                        description={toast.description ?? null}
                        icon={toast.tone === "danger" ? "alert-circle" : "check-circle"}
                        tone={toast.tone ?? "success"}
                        actionLabel={null}
                        onClose={() => setToast(null)}
                    />
                </div>
            )}
        </div>
    );
};

/** The older email + password sign-in, for accounts made before mobile sign-in. */
const EmailSignIn = ({ onBack, onSignedIn }: { onBack: () => void; onSignedIn: (session: LoginResponse) => void }) => {
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    const submit = async (event: FormEvent) => {
        event.preventDefault();
        setError(null);
        setBusy(true);
        try {
            onSignedIn(await login({ email, password, rememberMe: true }));
        } catch (caught) {
            setError(errorMessage(caught));
        } finally {
            setBusy(false);
        }
    };

    return (
        <form className="flex flex-col gap-6" onSubmit={(event) => void submit(event)}>
            <div className="flex flex-col gap-2">
                <h2 className="rds-t-page-title" style={{ margin: 0 }}>
                    Sign in with email
                </h2>
                <p className="rds-t-body rds-c-muted" style={{ margin: 0 }}>
                    For accounts made with an email and password.
                </p>
            </div>
            <TextField label="Email" type="email" size="lg" required autoComplete="email" placeholder="you@restaurant.com" value={email} onChange={(event) => setEmail(event.target.value)} />
            <TextField label="Password" type="password" size="lg" required autoComplete="current-password" placeholder="••••••••" value={password} onChange={(event) => setPassword(event.target.value)} />
            {error && <Alert tone="danger">{error}</Alert>}
            <Button type="submit" variant="primary" size="lg" block loading={busy}>
                Sign in
            </Button>
            <button type="button" className="au-link self-start" onClick={onBack}>
                Use my mobile number instead
            </button>
        </form>
    );
};
