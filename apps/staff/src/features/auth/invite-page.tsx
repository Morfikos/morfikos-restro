import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams } from "react-router";
import { Button } from "@/components/base/buttons/button";
import { Input } from "@/components/base/input/input";
import { ApiError } from "@/lib/api";
import { acceptInvite, getInvite, rememberStaffUser } from "./api";

/**
 * Invite link from WhatsApp: the new staff member sets their own login PIN,
 * then signs in with their phone and that PIN.
 */
export const InvitePage = () => {
    const { token = "" } = useParams();
    const navigate = useNavigate();
    const invite = useQuery({ queryKey: ["staff-invite", token], queryFn: () => getInvite(token), retry: false });
    const [pin, setPin] = useState("");
    const [confirm, setConfirm] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [done, setDone] = useState<{ phone: string | null; name: string } | null>(null);

    const submit = async () => {
        setError(null);
        if (!/^\d{4,6}$/.test(pin)) return setError("PIN must be 4 to 6 digits");
        if (pin !== confirm) return setError("The two PINs don't match");
        setSaving(true);
        try {
            const result = await acceptInvite(token, pin);
            if (result.phone) rememberStaffUser({ phone: result.phone, name: result.name });
            setDone(result);
        } catch (caught) {
            setError(caught instanceof ApiError ? caught.message : "Couldn't set your PIN. Please try again.");
        } finally {
            setSaving(false);
        }
    };

    return (
        <main className="flex min-h-dvh items-center justify-center bg-secondary px-4 py-12">
            <div className="w-full max-w-sm rounded-2xl bg-primary p-8 shadow-lg ring-1 ring-secondary">
                <div className="flex size-10 items-center justify-center rounded-lg bg-brand-solid text-sm font-bold text-white">M</div>

                {invite.isLoading ? (
                    <p className="mt-6 text-md text-tertiary">Opening your invite…</p>
                ) : invite.isError || !invite.data ? (
                    <>
                        <h1 className="mt-6 text-display-xs font-semibold text-primary">Link not valid</h1>
                        <p className="mt-2 text-md text-tertiary">{invite.error instanceof ApiError ? invite.error.message : "This invite has expired or was already used. Ask your manager for a new one."}</p>
                        <Button className="mt-6 w-full" color="secondary" onClick={() => navigate("/login")}>
                            Go to sign in
                        </Button>
                    </>
                ) : done ? (
                    <>
                        <h1 className="mt-6 text-display-xs font-semibold text-primary">You're all set, {done.name.split(" ")[0]}</h1>
                        <p className="mt-2 text-md text-tertiary">Sign in with your phone number and the PIN you just chose. Signing in starts your shift.</p>
                        <Button className="mt-6 w-full" size="lg" onClick={() => navigate("/login", { replace: true, state: { phone: done.phone ?? undefined } })}>
                            Sign in
                        </Button>
                    </>
                ) : (
                    <>
                        <h1 className="mt-6 text-display-xs font-semibold text-primary">Hi {invite.data.name.split(" ")[0]}</h1>
                        <p className="mt-2 text-md text-tertiary">
                            You've been added to <span className="font-semibold text-secondary">{invite.data.restaurant}</span> as {invite.data.role}. Choose a 4 to 6 digit PIN to sign in
                            {invite.data.phoneHint ? ` with ${invite.data.phoneHint}` : ""}.
                        </p>
                        <form
                            className="mt-6 flex flex-col gap-4"
                            onSubmit={(event) => {
                                event.preventDefault();
                                void submit();
                            }}
                        >
                            <Input label="New PIN" type="password" inputMode="numeric" autoComplete="new-password" placeholder="4 to 6 digits" value={pin} onChange={(value) => setPin(value.replace(/\D/g, "").slice(0, 6))} />
                            <Input label="Type it again" type="password" inputMode="numeric" autoComplete="new-password" placeholder="Same PIN" value={confirm} onChange={(value) => setConfirm(value.replace(/\D/g, "").slice(0, 6))} />
                            {error && (
                                <p role="alert" className="rounded-lg bg-error-primary px-3 py-2 text-sm text-error-primary">
                                    {error}
                                </p>
                            )}
                            <Button type="submit" size="lg" isLoading={saving} showTextWhileLoading>
                                Set my PIN
                            </Button>
                            <p className="text-sm text-tertiary">Keep your PIN to yourself. Every sale and refund is recorded under it.</p>
                        </form>
                    </>
                )}
            </div>
        </main>
    );
};
