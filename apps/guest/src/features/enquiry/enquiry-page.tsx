import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useParams, useSearchParams } from "react-router";
import { Alert, Button, ChipSelect, EmptyState, Select, TextField } from "@morfikos/design-system";
import { ApiError, api } from "@/lib/api";

interface EnquiryFormInfo {
    restaurant: string;
    place: string | null;
    fields: string[];
    replyTargetMinutes: number;
}

const TYPES = ["Party", "Birthday", "Corporate", "Catering"];
const SOURCES: Record<string, string> = { instagram: "Instagram link", google: "Google", whatsapp: "WhatsApp bot" };

/** Today in the guest's timezone, YYYY-MM-DD. */
const todayIso = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

/**
 * Public party & catering enquiry form (/enquire/<branchId>). The café
 * shares this link on Instagram, Google and its page; enquiries land in
 * Reservations → Event enquiries.
 */
export const EnquiryPage = () => {
    const { branchId = "" } = useParams();
    const [search] = useSearchParams();
    const { data: info, isPending, error } = useQuery({
        queryKey: ["enquiry-form", branchId],
        queryFn: () => api<EnquiryFormInfo>(`/public/b/${branchId}/enquiry-form`),
        retry: false,
    });
    const [form, setForm] = useState({ name: "", phone: "", email: "", type: "Party", date: "", guests: "", budget: "", food: "", notes: "", website: "" });
    const [problem, setProblem] = useState("");
    const [sending, setSending] = useState(false);
    const [sent, setSent] = useState(false);
    const set = (key: keyof typeof form) => (value: unknown) => setForm((current) => ({ ...current, [key]: value && typeof value === "object" && "target" in (value as object) ? (value as { target: { value: string } }).target.value : value }));

    if (isPending) return <EmptyState state="loading" title="Loading the form" variant="plain" />;
    if (error || !info) {
        return (
            <div className="mx-auto max-w-[520px] p-6">
                <EmptyState state="error" title="This link isn’t working" description={error instanceof ApiError ? error.message : "Please check the link and try again."} variant="card" />
            </div>
        );
    }

    const asks = (field: string) => info.fields.includes(field);
    const hours = info.replyTargetMinutes >= 60 ? `${info.replyTargetMinutes / 60} ${info.replyTargetMinutes === 60 ? "hour" : "hours"}` : `${info.replyTargetMinutes} min`;

    const submit = async () => {
        const guests = parseInt(form.guests, 10);
        if (!form.name.trim()) return setProblem("Add your name.");
        if (form.phone.replace(/\D/g, "").length < 10) return setProblem("Add a phone number we can WhatsApp.");
        if (!(guests > 0)) return setProblem("How many guests are you expecting?");
        setProblem("");
        setSending(true);
        try {
            await api(`/public/b/${branchId}/enquiries`, {
                method: "POST",
                body: {
                    name: form.name.trim(),
                    phone: form.phone.trim(),
                    email: form.email.trim(),
                    eventType: form.type,
                    eventDate: form.date || null,
                    guests,
                    budget: form.budget.trim(),
                    foodPreference: form.food.trim(),
                    notes: form.notes.trim(),
                    source: SOURCES[search.get("from") ?? ""] ?? "Café page",
                    website: form.website,
                },
            });
            setSent(true);
        } catch (caught) {
            setProblem(caught instanceof ApiError ? caught.message : "Couldn’t send. Please try again.");
        } finally {
            setSending(false);
        }
    };

    return (
        <main className="mx-auto flex min-h-dvh max-w-[560px] flex-col gap-6 p-6">
            <div className="rds-stack-0" style={{ gap: 4 }}>
                <span className="rds-t-caption rds-c-muted" style={{ letterSpacing: ".08em", fontWeight: 600 }}>
                    PARTIES & CATERING
                </span>
                <span className="rds-t-title">{info.restaurant}</span>
                <span className="rds-t-small rds-c-muted">
                    Planning a party, team lunch or catering{info.place ? ` near ${info.place}` : ""}? Tell us a little and we’ll reply on WhatsApp within {hours}.
                </span>
            </div>
            {sent ? (
                <EmptyState state="success" title="Enquiry sent" description={`Thanks! ${info.restaurant} will WhatsApp you within ${hours}.`} variant="card" />
            ) : (
                <div className="rds-card" style={{ boxSizing: "border-box", gap: 16 }}>
                    <ChipSelect label="What’s the occasion?" items={TYPES} value={form.type} onChange={set("type")} size="sm" />
                    <TextField label="Your name" value={form.name} onChange={set("name")} required autoComplete="name" />
                    <TextField label="Phone (WhatsApp)" value={form.phone} onChange={set("phone")} prefix="+91" inputMode="tel" required autoComplete="tel" />
                    {asks("Email") && <TextField label="Email" value={form.email} onChange={set("email")} inputMode="email" autoComplete="email" />}
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                        {asks("Date") && <TextField label="Date" type="date" value={form.date} min={todayIso()} onChange={set("date")} />}
                        <TextField label="Guests" value={form.guests} onChange={(event) => set("guests")(event.target.value.replace(/\D/g, ""))} inputMode="numeric" required />
                    </div>
                    {asks("Budget") && <Select label="Budget per head" options={["Under ₹ 300", "₹ 300 – 500", "₹ 500 – 800", "₹ 800+"]} value={form.budget || undefined} placeholder="Pick a range" onChange={set("budget")} />}
                    {asks("Food preference") && <Select label="Food preference" options={["Veg only", "Veg + non-veg", "Jain options", "Vegan options"]} value={form.food || undefined} placeholder="Pick one" onChange={set("food")} />}
                    {asks("Notes") && <TextField label="Anything else?" value={form.notes} onChange={set("notes")} multiline placeholder="A corner for the cake, invoice to company…" />}
                    <input type="text" name="website" value={form.website} onChange={(event) => set("website")(event.target.value)} tabIndex={-1} autoComplete="off" aria-hidden style={{ position: "absolute", left: -9999, width: 1, height: 1, opacity: 0 }} />
                    {problem && (
                        <Alert tone="danger" title="Almost there">
                            {problem}
                        </Alert>
                    )}
                    <Button variant="primary" size="lg" block loading={sending} onClick={() => void submit()}>
                        Send enquiry
                    </Button>
                </div>
            )}
        </main>
    );
};
