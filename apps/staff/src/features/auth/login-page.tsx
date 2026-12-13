import { type FormEvent, useState } from "react";
import { Mail01 } from "@untitledui/icons";
import { Navigate, useLocation, useNavigate } from "react-router";
import { Button } from "@/components/base/buttons/button";
import { Checkbox } from "@/components/base/checkbox/checkbox";
import { Input } from "@/components/base/input/input";
import { ApiError } from "@/lib/api";
import { STAFF_APP_ROLES, useAuthStore } from "@/stores/auth-store";
import { login } from "./api";

/**
 * Sign-in screen for floor and kitchen staff.
 */
export const LoginPage = () => {
    const navigate = useNavigate();
    const location = useLocation();
    const accessToken = useAuthStore((state) => state.accessToken);
    const setSession = useAuthStore((state) => state.setSession);

    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [rememberMe, setRememberMe] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [isSubmitting, setIsSubmitting] = useState(false);

    if (accessToken) {
        return <Navigate to="/" replace />;
    }

    const onSubmit = async (event: FormEvent) => {
        event.preventDefault();
        setError(null);
        setIsSubmitting(true);

        try {
            const session = await login({ email, password, rememberMe });

            if (!STAFF_APP_ROLES.some((role) => role === session.user.role)) {
                setError("Your account can't use the staff app. Please contact your manager.");
                return;
            }

            setSession(session);
            const from = (location.state as { from?: string } | null)?.from;
            navigate(from ?? "/", { replace: true });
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
                <h1 className="mt-6 text-display-xs font-semibold text-primary">Welcome back</h1>
                <p className="mt-2 text-md text-tertiary">Sign in to the Morfikos kitchen & waiter app.</p>

                <form className="mt-8 flex flex-col gap-5" onSubmit={onSubmit}>
                    <Input
                        label="Email"
                        type="email"
                        placeholder="you@restaurant.com"
                        icon={Mail01}
                        isRequired
                        hideRequiredIndicator
                        autoComplete="email"
                        value={email}
                        onChange={setEmail}
                    />
                    <Input
                        label="Password"
                        type="password"
                        placeholder="••••••••"
                        isRequired
                        hideRequiredIndicator
                        autoComplete="current-password"
                        value={password}
                        onChange={setPassword}
                    />
                    <Checkbox label="Keep me signed in for 30 days" isSelected={rememberMe} onChange={setRememberMe} />

                    {error && (
                        <p role="alert" className="rounded-lg bg-error-primary px-3 py-2 text-sm text-error-primary">
                            {error}
                        </p>
                    )}

                    <Button type="submit" size="lg" isLoading={isSubmitting} showTextWhileLoading>
                        Sign in
                    </Button>
                </form>
            </div>
        </main>
    );
};
