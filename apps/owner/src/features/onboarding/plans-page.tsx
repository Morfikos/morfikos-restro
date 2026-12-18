import { useEffect, useRef, useState } from "react";
import { Alert, Button, EmptyState, Icon, IconTile, OptionCard, PageHeader, ProgressBar, Toast } from "@morfikos/design-system";
import { Link } from "react-router";
import { RdsModal } from "@/components/rds-modal";
import { useMe } from "@/features/auth/api";
import { type PlanCycle, type PlanKey, type PlanPage, errorMessage, usePlanActions, usePlanPage } from "./api";
import { dayLabel, rupees } from "./format";
import { openRazorpayCheckout } from "./razorpay";
import "./onboarding.css";

/** What each plan includes and who it's for (design board 07). */
const PLAN_COPY: Record<PlanKey, { for: string; features: string[] }> = {
    starter: { for: "Billing for a single counter", features: ["POS billing & KOT", "Menu & stock basics", "Cash, UPI & card", "1 outlet · 3 staff"] },
    growth: {
        for: "For cafés that want regulars back",
        features: ["Everything in Starter", "Table QR ordering & split bills", "WhatsApp campaigns & offers", "Loyalty, gift cards & games", "1 outlet · 10 staff"],
    },
    pro: { for: "For busy kitchens and more outlets", features: ["Everything in Growth", "Up to 3 outlets", "Payment reconciliation", "Copilot alerts on WhatsApp", "Unlimited staff"] },
};

const FAQ = [
    { q: "Do I need a card for the trial?", a: "No. You only add a payment method when you pick a plan." },
    { q: "When will you remind me?", a: "On WhatsApp 3 days before, the day before and on the last day. The sidebar always shows the days left." },
    { q: "Can my staff keep working if I forget?", a: "Yes. Billing and the kitchen screen work for 3 days after the trial ends." },
];

/**
 * Settings · Plan & billing (design board 07): the trial countdown, what
 * happens when it ends, the three plans (monthly / yearly), checkout with
 * UPI autopay or card through Razorpay, and billing settings.
 */
export const PlansPage = () => {
    const { data: page, isPending, error, refetch } = usePlanPage();
    const { data: me } = useMe();
    const actions = usePlanActions();
    const checkoutRef = useRef<HTMLElement>(null);

    const [cycle, setCycle] = useState<PlanCycle>("monthly");
    const [pick, setPick] = useState<PlanKey | null>(null);
    const [payBy, setPayBy] = useState<"upi" | "card">("upi");
    const [paid, setPaid] = useState(false);
    const [paying, setPaying] = useState(false);
    const [payError, setPayError] = useState<string | null>(null);
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [toast, setToast] = useState<{ title: string; description?: string; tone?: "danger" } | null>(null);

    useEffect(() => {
        if (!toast) return;
        const timer = window.setTimeout(() => setToast(null), 4500);
        return () => window.clearTimeout(timer);
    }, [toast]);

    useEffect(() => {
        if (pick) checkoutRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }, [pick]);

    if (isPending) return <EmptyState state="loading" title="Loading your plan" variant="plain" />;
    if (error || !page) {
        return (
            <div className="p-8">
                <EmptyState state="error" title="Couldn't load your plan" description={errorMessage(error)} actionLabel="Try again" actionIcon="refresh" onAction={() => void refetch()} variant="card" />
            </div>
        );
    }

    const isOwner = me?.user?.role === "owner" || me?.user?.role === "admin";
    const trial = page.trial;
    const { ended, daysLeft } = trial;
    const last = !ended && daysLeft === 1;
    const soon = daysLeft > 1 && daysLeft <= 3;
    const tone = ended || last ? "bad" : soon ? "warn" : "";
    const endLabel = dayLabel(trial.trialEndsAt);
    const graceLabel = dayLabel(trial.graceEndsAt);
    const startsLabel = ended ? "today" : dayLabel(trial.trialEndsAt, 1);
    const yearly = cycle === "yearly";
    const outlets = page.outlets;
    const plan = page.plans.find((entry) => entry.key === pick) ?? null;
    const subtotal = plan ? (yearly ? plan.yearly : plan.monthly) * outlets : 0;
    const scheduled = page.current?.confirmed ? page.current : null;

    const pay = async () => {
        if (!pick) return;
        setPayError(null);
        setPaying(true);
        try {
            const info = await actions.checkout.mutateAsync({ plan: pick, cycle, payMethod: payBy });
            const result = await openRazorpayCheckout(info);
            await actions.confirm.mutateAsync(result);
            setPaid(true);
        } catch (caught) {
            setPayError(errorMessage(caught));
        } finally {
            setPaying(false);
        }
    };

    const choose = (key: PlanKey) => {
        if (!isOwner) {
            setToast({ title: "Only the owner can pick a plan", description: "Ask them to choose one from their account", tone: "danger" });
            return;
        }
        setPick(key);
        setPaid(false);
        setPayError(null);
    };

    return (
        <div className="flex min-w-0 flex-col gap-8" style={{ padding: 32, boxSizing: "border-box", color: "var(--ink)", fontFamily: "var(--font-sans)" }}>
            <div className="flex flex-wrap items-end gap-4">
                <div className="min-w-0" style={{ flex: "1 1 420px" }}>
                    <PageHeader
                        eyebrow="Settings · Plan & billing"
                        title={page.status === "active" ? `Your plan: ${page.current?.name ?? ""}` : "Your free trial"}
                        subtitle={page.status === "active" ? "Thanks for choosing Morfikos. Change or cancel any time." : "Every feature is on until your trial ends. Pick a plan any time to keep going."}
                    />
                </div>
                <div className="rds-pagehead-actions">
                    <Button variant="secondary" onClick={() => setSettingsOpen(true)}>
                        Billing settings
                    </Button>
                </div>
            </div>

            {page.status !== "active" && (
                <section className={`pl-hero ${tone}`} aria-label="Trial status">
                    <div className="pl-count" style={{ "--p": `${Math.round((daysLeft / trial.totalDays) * 100)}%` } as React.CSSProperties} role="img" aria-label={ended ? "Trial ended" : `${daysLeft} of ${trial.totalDays} trial days left`}>
                        <div>
                            <span className="rds-t-stat tnum" style={{ fontSize: 36, lineHeight: "40px" }}>
                                {ended ? "0" : last ? "Today" : daysLeft}
                            </span>
                            <span className="rds-t-caption rds-c-muted">{last ? "last day" : "days left"}</span>
                        </div>
                    </div>
                    <div className="flex min-w-0 flex-col gap-2.5" style={{ flex: "1 1 320px" }}>
                        <span className="rds-t-title" style={{ fontSize: 22, lineHeight: "30px" }}>
                            {ended ? "Your free trial has ended" : last ? "Your free trial ends tonight at 11:59 pm" : `${daysLeft} days left in your free trial`}
                        </span>
                        <span className="rds-t-body rds-c-muted">
                            {ended
                                ? `It ended on ${endLabel}. Billing keeps working till ${graceLabel}. Reports, campaigns and QR ordering are paused until you pick a plan.`
                                : scheduled
                                  ? `Started ${dayLabel(trial.trialStartsAt)} · ends ${endLabel} at 11:59 pm. ${scheduled.name} starts on ${dayLabel(scheduled.startsAt ?? trial.trialEndsAt)}.`
                                  : `Started ${dayLabel(trial.trialStartsAt)} · ends ${endLabel} at 11:59 pm. All features are on. No card is on file, so nothing is charged.`}
                        </span>
                        <div style={{ maxWidth: 460 }}>
                            <ProgressBar
                                value={ended ? trial.totalDays : trial.day}
                                max={trial.totalDays}
                                label={ended ? `All ${trial.totalDays} days used` : `Day ${trial.day} of ${trial.totalDays}`}
                                valueLabel={ended ? `Ended ${endLabel}` : `Ends ${endLabel}`}
                                tone={ended || last ? "danger" : soon ? "warning" : undefined}
                            />
                        </div>
                    </div>
                    <div className="flex flex-col gap-2" style={{ flex: "0 1 220px" }}>
                        <Button variant="primary" size="lg" block onClick={() => choose(pick ?? page.recommended)}>
                            {scheduled ? "Change plan" : "Choose a plan"}
                        </Button>
                        <span className="rds-t-caption rds-c-muted" style={{ textAlign: "center" }}>
                            {ended ? "Takes 1 minute · everything comes back" : "Pay now or later · plan starts after the trial"}
                        </span>
                    </div>
                </section>
            )}

            <section className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))" }} aria-label="What happens when the trial ends">
                {[
                    {
                        icon: "receipt" as const,
                        tone: "success" as const,
                        title: "Billing never stops mid-service",
                        text: ended ? `POS and kitchen keep working till ${graceLabel} so tonight’s service is safe.` : "If the trial ends, the POS and kitchen keep running for 3 more days.",
                    },
                    { icon: "pie-chart" as const, tone: "warning" as const, title: "Reports & marketing pause", text: "Dashboards, campaigns, Copilot and QR ordering pause until you pick a plan." },
                    { icon: "check-circle" as const, tone: "primary" as const, title: "Your data stays safe", text: "Menu, guests and sales are kept for 90 days. Pick a plan and everything is back." },
                ].map((card) => (
                    <div key={card.title} className="rds-card" style={{ boxSizing: "border-box", gap: 10 }}>
                        <div className="pl-what">
                            <IconTile icon={card.icon} size="sm" tone={card.tone} />
                            <div className="rds-stack-0" style={{ gap: 4 }}>
                                <span className="rds-t-heading">{card.title}</span>
                                <span className="rds-t-small rds-c-muted" style={{ fontWeight: 400 }}>
                                    {card.text}
                                </span>
                            </div>
                        </div>
                    </div>
                ))}
            </section>

            <section className="flex flex-col gap-5" aria-labelledby="pl-plans-h">
                <div className="flex flex-wrap items-center gap-4">
                    <div className="rds-stack-0 rds-grow">
                        <h2 id="pl-plans-h" className="rds-t-title" style={{ margin: 0 }}>
                            Pick a plan
                        </h2>
                        <span className="rds-t-small rds-c-muted" style={{ fontWeight: 400 }}>
                            Prices per outlet, plus 18% GST. Change or cancel any time.{outlets > 1 ? ` You have ${outlets} outlets.` : ""}
                        </span>
                    </div>
                    <div className="rds-tabs rds-tabs-soft" role="tablist" aria-label="Billing period">
                        <button type="button" role="tab" className="rds-tab" aria-selected={!yearly} onClick={() => setCycle("monthly")}>
                            Monthly
                        </button>
                        <button type="button" role="tab" className="rds-tab" aria-selected={yearly} onClick={() => setCycle("yearly")}>
                            Yearly · 2 months free
                        </button>
                    </div>
                </div>
                <div className="pl-plans">
                    {page.plans.map((entry) => {
                        const rec = entry.key === page.recommended;
                        const selected = pick === entry.key;
                        const current = scheduled?.plan === entry.key && scheduled.cycle === cycle;
                        return (
                            <div key={entry.key} className={`pl-plan ${rec ? "rec" : ""} ${selected ? "sel" : ""}`}>
                                {rec && <span className="pl-tag">Fits how you used your trial</span>}
                                <div className="rds-stack-0" style={{ gap: 4 }}>
                                    <span className="rds-t-title">{entry.name}</span>
                                    <span className="rds-t-small rds-c-muted" style={{ fontWeight: 400 }}>
                                        {PLAN_COPY[entry.key].for}
                                    </span>
                                </div>
                                <div className="flex items-baseline gap-1.5">
                                    <span className="rds-t-stat tnum">{rupees(yearly ? entry.yearly : entry.monthly)}</span>
                                    <span className="rds-t-small rds-c-muted">{yearly ? "/ year" : "/ month"}</span>
                                </div>
                                <span className="rds-t-caption rds-c-muted">{yearly ? `Same as ${rupees(entry.yearly / 12)} a month` : "Billed monthly · cancel any time"}</span>
                                <div className="flex flex-1 flex-col gap-2">
                                    {PLAN_COPY[entry.key].features.map((feature) => (
                                        <span key={feature} className="pl-feat">
                                            <span className="ic">
                                                <Icon name="check" size={16} />
                                            </span>
                                            {feature}
                                        </span>
                                    ))}
                                </div>
                                <Button variant={rec || selected ? "primary" : "secondary"} size="lg" block disabled={current} onClick={() => choose(entry.key)}>
                                    {current ? "Your plan" : selected ? "Selected" : `Choose ${entry.name}`}
                                </Button>
                            </div>
                        );
                    })}
                </div>
            </section>

            {plan && (
                <section ref={checkoutRef} className="rds-card" style={{ boxSizing: "border-box", gap: 20, padding: 28 }} aria-label="Checkout">
                    {!paid ? (
                        <div className="flex flex-wrap items-start gap-8">
                            <div className="flex min-w-0 flex-col gap-3.5" style={{ flex: "1 1 320px" }}>
                                <span className="rds-t-title">Confirm {plan.name}</span>
                                <div>
                                    <div className="pl-sum">
                                        <span className="rds-t-small rds-c-muted">
                                            {plan.name} · {yearly ? "1 year" : "1 month"}
                                            {outlets > 1 ? ` · ${outlets} outlets` : ""}
                                        </span>
                                        <span className="rds-t-small tnum">{rupees(subtotal)}</span>
                                    </div>
                                    <div className="pl-sum">
                                        <span className="rds-t-small rds-c-muted">GST 18%</span>
                                        <span className="rds-t-small tnum">{rupees(subtotal * 0.18)}</span>
                                    </div>
                                    <div className="pl-sum" style={{ borderTop: "1px solid var(--border)", paddingTop: 10 }}>
                                        <span className="rds-t-heading">Total</span>
                                        <span className="rds-t-heading tnum">{rupees(subtotal * 1.18)}</span>
                                    </div>
                                </div>
                                <Alert tone="success" title={ended ? "Charged today" : `Nothing charged until ${startsLabel}`}>
                                    {ended
                                        ? "Everything switches back on as soon as the payment goes through."
                                        : `You keep the rest of your free trial. ${plan.name} starts on ${startsLabel} and renews ${yearly ? "yearly" : "monthly"}.`}
                                </Alert>
                            </div>
                            <div className="flex min-w-0 flex-col gap-3" style={{ flex: "1 1 280px" }}>
                                <span className="rds-field-label">Pay with</span>
                                <OptionCard label="UPI autopay" description="Approve once in your UPI app · any bank" icon="percent" selected={payBy === "upi"} onSelect={() => setPayBy("upi")} />
                                <OptionCard label="Card" description="Visa, Mastercard, RuPay" icon="receipt" selected={payBy === "card"} onSelect={() => setPayBy("card")} />
                                {!page.onlinePayment && (
                                    <Alert tone="warning" title="Online payment isn’t connected yet">
                                        Add the Razorpay keys (RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET) to the API settings to take payments.
                                    </Alert>
                                )}
                                {payError && <Alert tone="danger">{payError}</Alert>}
                                <Button variant="primary" size="lg" block loading={paying} disabled={!page.onlinePayment} onClick={() => void pay()}>
                                    {ended ? `Pay ${rupees(subtotal * 1.18)}` : payBy === "upi" ? "Set up UPI autopay" : "Save card"}
                                </Button>
                                <Button variant="ghost" block onClick={() => setPick(null)}>
                                    Not now
                                </Button>
                            </div>
                        </div>
                    ) : (
                        <>
                            <EmptyState
                                state="success"
                                title={ended ? `${plan.name} is on` : "You’re all set"}
                                description={
                                    ended
                                        ? "Reports, campaigns and QR ordering are back. Razorpay sends the receipt by email and SMS."
                                        : `Enjoy the rest of your trial. ${plan.name} starts on ${startsLabel}. Razorpay sends the invoice when it’s charged.`
                                }
                                variant="plain"
                            />
                            <div className="flex justify-center">
                                <Link to="/" className="rds-btn rds-btn-primary rds-btn-md" style={{ textDecoration: "none" }}>
                                    Back to Home
                                </Link>
                            </div>
                        </>
                    )}
                </section>
            )}

            <section className="rds-card rds-card-muted" style={{ boxSizing: "border-box", gap: 12 }} aria-label="Questions">
                <span className="rds-t-heading">Good to know</span>
                {FAQ.map((item) => (
                    <div key={item.q} className="rds-stack-0" style={{ gap: 2 }}>
                        <span className="rds-t-small" style={{ fontWeight: 600 }}>
                            {item.q}
                        </span>
                        <span className="rds-t-small rds-c-muted" style={{ fontWeight: 400 }}>
                            {item.a}
                        </span>
                    </div>
                ))}
            </section>

            <BillingSettingsDialog
                isOpen={settingsOpen}
                page={page}
                isOwner={isOwner}
                onClose={() => setSettingsOpen(false)}
                onCancelled={() => {
                    setSettingsOpen(false);
                    setPick(null);
                    setPaid(false);
                    setToast({ title: "Plan cancelled", description: ended ? "Billing stops at the end of the grace days" : "You’re back on the free trial" });
                }}
            />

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

/** Plan, payment method and cancel. */
const BillingSettingsDialog = ({ isOpen, page, isOwner, onClose, onCancelled }: { isOpen: boolean; page: PlanPage; isOwner: boolean; onClose: () => void; onCancelled: () => void }) => {
    const { cancel } = usePlanActions();
    const [confirming, setConfirming] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const current = page.current?.confirmed ? page.current : null;
    const total = current?.amountPaise != null ? (current.amountPaise + (current.gstPaise ?? 0)) / 100 : 0;

    const rows: [string, string][] = current
        ? [
              ["Plan", `${current.name} · ${current.cycle === "yearly" ? "yearly" : "monthly"}`],
              ["Status", page.status === "active" ? "Active" : `Starts ${current.startsAt ? dayLabel(current.startsAt) : "after the trial"}`],
              ["Pays with", current.payMethod === "card" ? "Card (Razorpay)" : "UPI autopay (Razorpay)"],
              [current.cycle === "yearly" ? "Each year" : "Each month", `${rupees(total)} incl. GST`],
              ...(current.renewsAt ? ([["Next renewal", dayLabel(current.renewsAt)]] as [string, string][]) : []),
          ]
        : [
              ["Plan", page.trial.ended ? "Free trial ended" : `Free trial · ${page.trial.daysLeft} days left`],
              ["Payment method", "None on file"],
              ["Outlets", String(page.outlets)],
          ];

    return (
        <RdsModal
            isOpen={isOpen}
            onClose={() => {
                setConfirming(false);
                setError(null);
                onClose();
            }}
            title="Billing settings"
            subtitle={current ? "Your Morfikos plan and how you pay" : "You haven’t picked a plan yet"}
            icon="settings"
            size="sm"
            footer={
                current && isOwner ? (
                    confirming ? (
                        <div className="flex w-full flex-wrap justify-end gap-2">
                            <Button variant="ghost" onClick={() => setConfirming(false)}>
                                Keep my plan
                            </Button>
                            <Button
                                variant="danger"
                                loading={cancel.isPending}
                                onClick={() =>
                                    cancel.mutate(undefined, {
                                        onSuccess: () => {
                                            setConfirming(false);
                                            onCancelled();
                                        },
                                        onError: (caught) => setError(errorMessage(caught)),
                                    })
                                }
                            >
                                Cancel plan
                            </Button>
                        </div>
                    ) : (
                        <div className="flex w-full flex-wrap justify-between gap-2">
                            <Button variant="ghost" onClick={() => setConfirming(true)}>
                                Cancel plan
                            </Button>
                            <Button variant="primary" onClick={onClose}>
                                Done
                            </Button>
                        </div>
                    )
                ) : (
                    <div className="flex w-full justify-end">
                        <Button variant="primary" onClick={onClose}>
                            Done
                        </Button>
                    </div>
                )
            }
        >
            <div className="flex flex-col">
                {rows.map(([label, value]) => (
                    <div key={label} className="pl-sum">
                        <span className="rds-t-small rds-c-muted">{label}</span>
                        <span className="rds-t-small" style={{ fontWeight: 600 }}>
                            {value}
                        </span>
                    </div>
                ))}
            </div>
            {confirming && (
                <Alert tone="warning" title="Cancel your plan?">
                    {page.trial.ended ? "Autopay stops. Reports, campaigns and QR ordering pause after the grace days." : "Autopay stops and you go back to the free trial. Nothing is charged."}
                </Alert>
            )}
            {error && <Alert tone="danger">{error}</Alert>}
        </RdsModal>
    );
};
