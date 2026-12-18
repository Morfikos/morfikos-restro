import { type FormEvent, useEffect, useState } from "react";
import { Mail01, Phone } from "@untitledui/icons";
import { Navigate, useLocation, useNavigate } from "react-router";
import { Button } from "@/components/base/buttons/button";
import { Checkbox } from "@/components/base/checkbox/checkbox";
import { Input } from "@/components/base/input/input";
import { ApiError } from "@/lib/api";
import { STAFF_APP_ROLES, useAuthStore } from "@/stores/auth-store";
import { cx } from "@/utils/cx";
import { forgetStaffUser, lastStaffUser, type LoginResponse, login, pinLogin, rememberStaffUser } from "./api";

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "clear", "0", "back"];

/** Initials for the avatar. */
const initials = (name: string) =>
    name
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase())
        .join("");

/** 10-digit Indian numbers get +91. */
const toE164 = (value: string) => {
    const digits = value.replace(/\D/g, "");
    return digits.length === 10 ? `+91${digits}` : `+${digits}`;
};

/**
 * Sign-in for floor and kitchen staff: phone and PIN on a keypad (signing
 * in starts the shift), or email and password.
 */
export const LoginPage = () => {
    const navigate = useNavigate();
    const location = useLocation();
    const accessToken = useAuthStore((state) => state.accessToken);
    const setSession = useAuthStore((state) => state.setSession);

    const [mode, setMode] = useState<"pin" | "email">("pin");
    const [known, setKnown] = useState(lastStaffUser);
    const [phone, setPhone] = useState(() => (lastStaffUser()?.phone ?? "").replace(/^\+91/, ""));
    const [pin, setPin] = useState("");
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [rememberMe, setRememberMe] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [isSubmitting, setIsSubmitting] = useState(false);

    // A phone handed over from the invite page.
    useEffect(() => {
        const handed = (location.state as { phone?: string } | null)?.phone;
        if (handed) {
            setPhone(handed.replace(/^\+91/, ""));
            setKnown(null);
        }
    }, [location.state]);

    if (accessToken) {
        return <Navigate to="/" replace />;
    }

    const finish = (session: LoginResponse, phoneUsed?: string) => {
        if (!STAFF_APP_ROLES.some((role) => role === session.user.role)) {
            setError("Your account can't use the staff app. Please contact your manager.");
            return;
        }
        if (phoneUsed) rememberStaffUser({ phone: phoneUsed, name: session.user.name });
        setSession(session);
        const from = (location.state as { from?: string } | null)?.from;
        navigate(from ?? "/", { replace: true });
    };

    const submitPin = async (value: string) => {
        const digits = phone.replace(/\D/g, "");
        if (digits.length < 10) {
            setError("Enter your 10-digit phone number");
            return;
        }
        setError(null);
        setIsSubmitting(true);
        try {
            const phoneE164 = toE164(phone);
            finish(await pinLogin({ phone: phoneE164, pin: value, rememberMe: true }), phoneE164);
        } catch (caught) {
            setPin("");
            setError(caught instanceof ApiError ? caught.message : "Could not sign in. Please try again.");
        } finally {
            setIsSubmitting(false);
        }
    };

    const press = (key: string) => {
        if (isSubmitting) return;
        setError(null);
        if (key === "clear") return setPin("");
        if (key === "back") return setPin((current) => current.slice(0, -1));
        const next = (pin + key).slice(0, 6);
        setPin(next);
    };

    const onSubmitEmail = async (event: FormEvent) => {
        event.preventDefault();
        setError(null);
        setIsSubmitting(true);
        try {
            finish(await login({ email, password, rememberMe }));
        } catch (caught) {
            setError(caught instanceof ApiError ? caught.message : "Could not sign in. Please try again.");
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <main className="flex min-h-dvh items-center justify-center bg-secondary px-4 py-12">
            <div className="w-full max-w-sm rounded-2xl bg-primary p-8 shadow-lg ring-1 ring-secondary">
                <div className="flex size-10 items-center justify-center rounded-lg bg-brand-solid text-sm font-bold text-white">M</div>

                {mode === "pin" ? (
                    <div className="mt-6 flex flex-col items-center gap-5">
                        {known ? (
                            <>
                                <div className="flex size-14 items-center justify-center rounded-full bg-brand-solid text-lg font-semibold text-white">{initials(known.name)}</div>
                                <div className="text-center">
                                    <h1 className="text-lg font-semibold text-primary">Welcome back, {known.name.split(" ")[0]}</h1>
                                    <p className="text-sm text-tertiary">Enter your PIN to sign in</p>
                                    <button
                                        type="button"
                                        className="mt-1 text-sm font-semibold text-brand-secondary underline"
                                        onClick={() => {
                                            forgetStaffUser();
                                            setKnown(null);
                                            setPhone("");
                                            setPin("");
                                        }}
                                    >
                                        Not you?
                                    </button>
                                </div>
                            </>
                        ) : (
                            <div className="w-full">
                                <h1 className="text-display-xs font-semibold text-primary">Sign in</h1>
                                <p className="mt-1 text-sm text-tertiary">Your phone number and PIN. Signing in starts your shift.</p>
                                <div className="mt-5">
                                    <Input label="Phone" placeholder="98xxx xxxxx" icon={Phone} inputMode="numeric" autoComplete="tel" value={phone} onChange={setPhone} />
                                </div>
                            </div>
                        )}

                        <div className="flex gap-3" aria-label={`${pin.length} digits entered`}>
                            {Array.from({ length: Math.max(4, pin.length) }, (_, index) => (
                                <span key={index} className={cx("size-3.5 rounded-full border-2", index < pin.length ? "border-brand-solid bg-brand-solid" : "border-primary")} />
                            ))}
                        </div>

                        <div className="grid w-full grid-cols-3 gap-2.5">
                            {KEYS.map((key) =>
                                key === "clear" || key === "back" ? (
                                    <button key={key} type="button" onClick={() => press(key)} className="h-14 rounded-xl text-sm font-semibold text-secondary hover:bg-secondary" aria-label={key === "back" ? "Delete" : "Clear"}>
                                        {key === "back" ? "⌫" : "Clear"}
                                    </button>
                                ) : (
                                    <button key={key} type="button" onClick={() => press(key)} className="h-14 rounded-xl bg-primary text-xl font-semibold text-primary ring-1 ring-secondary hover:bg-secondary">
                                        {key}
                                    </button>
                                ),
                            )}
                        </div>

                        {error && (
                            <p role="alert" className="w-full rounded-lg bg-error-primary px-3 py-2 text-sm text-error-primary">
                                {error}
                            </p>
                        )}

                        <Button size="lg" className="w-full" isDisabled={pin.length < 4} isLoading={isSubmitting} showTextWhileLoading onClick={() => void submitPin(pin)}>
                            Sign in & start shift
                        </Button>

                        <p className="text-center text-sm text-tertiary">Forgot PIN? Ask your manager to reset it.</p>
                        <button type="button" className="text-sm font-semibold text-secondary hover:text-primary" onClick={() => { setError(null); setMode("email"); }}>
                            Sign in with email instead
                        </button>
                    </div>
                ) : (
                    <>
                        <h1 className="mt-6 text-display-xs font-semibold text-primary">Welcome back</h1>
                        <p className="mt-2 text-md text-tertiary">Sign in to the Morfikos kitchen & waiter app.</p>

                        <form className="mt-8 flex flex-col gap-5" onSubmit={onSubmitEmail}>
                            <Input label="Email" type="email" placeholder="you@restaurant.com" icon={Mail01} isRequired hideRequiredIndicator autoComplete="email" value={email} onChange={setEmail} />
                            <Input label="Password" type="password" placeholder="••••••••" isRequired hideRequiredIndicator autoComplete="current-password" value={password} onChange={setPassword} />
                            <Checkbox label="Keep me signed in for 30 days" isSelected={rememberMe} onChange={setRememberMe} />

                            {error && (
                                <p role="alert" className="rounded-lg bg-error-primary px-3 py-2 text-sm text-error-primary">
                                    {error}
                                </p>
                            )}

                            <Button type="submit" size="lg" isLoading={isSubmitting} showTextWhileLoading>
                                Sign in
                            </Button>
                            <button type="button" className="text-sm font-semibold text-secondary hover:text-primary" onClick={() => { setError(null); setMode("pin"); }}>
                                Sign in with phone & PIN
                            </button>
                        </form>
                    </>
                )}
            </div>
        </main>
    );
};
