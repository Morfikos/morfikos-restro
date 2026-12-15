import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, ChipSelect, EmptyState, FileUpload, Icon, IconTile, OptionCard, ProgressBar, QuantityStepper, Select, SettingRow, TextField, Toast } from "@morfikos/design-system";
import { Link } from "react-router";
import { type AddressHit, type MenuMethod, type SetupState, type TeamInviteResult, errorMessage, searchAddress, useSetup, useSetupActions } from "./api";
import { dayLabel, shortDay, shortTime, spacedMobile, TIME_OPTIONS, upiBankName } from "./format";
import "./onboarding.css";

const STEPS = [
    { title: "Your café", text: "Name, address, hours" },
    { title: "Menu", text: "Photo, link or template" },
    { title: "Tables & QR", text: "One QR per table" },
    { title: "Team", text: "WhatsApp invites" },
    { title: "Payments", text: "UPI, cash, card" },
] as const;

const KINDS = ["Café", "Quick service", "Casual dining", "Fine dining", "Bar & pub", "Cloud kitchen"];
const AREAS = ["Indoor", "Outdoor", "Terrace", "First floor"];
const ROLES = [
    { value: "manager", label: "Manager" },
    { value: "cashier", label: "Cashier" },
    { value: "waiter", label: "Waiter" },
    { value: "kitchen", label: "Kitchen" },
];
const GST = [
    { value: "5", label: "5% (no input credit)" },
    { value: "18", label: "18% (with input credit)" },
    { value: "none", label: "Not registered" },
];
const MENU_OPTIONS: { value: MenuMethod; label: string; description: string; icon: "upload-cloud" | "link" | "file-text" | "edit"; tag?: string }[] = [
    { value: "upload", label: "Upload a photo or PDF of your menu", description: "We type it in for you", icon: "upload-cloud", tag: "Easiest" },
    { value: "link", label: "Copy from Zomato or Swiggy", description: "Paste your page link", icon: "link" },
    { value: "template", label: "Start from a café template", description: "24 popular dishes you can edit", icon: "file-text" },
    { value: "later", label: "I’ll add dishes myself", description: "Do it later in Menu", icon: "edit" },
];

/** The sticker preview's QR pattern (7 × 7). */
const QR_PATTERN = "1111111100000110111011011101101110110000011111111".split("").map((cell, index) => cell === "1" || (index % 3 === 0 && index > 14 && index < 34));

interface TeamRow {
    key: number;
    name: string;
    phone: string;
    role: string;
}

const emptyRows = (): TeamRow[] => [
    { key: 1, name: "", phone: "", role: "manager" },
    { key: 2, name: "", phone: "", role: "cashier" },
    { key: 3, name: "", phone: "", role: "waiter" },
];

/** Short text for the menu line of the "ready" screen. */
function menuSummary(menu: SetupState["menu"]): string {
    switch (menu.status) {
        case "received":
            return "Being typed in · ~2 h";
        case "waiting":
            return "Photo can come later";
        case "importing":
            return "Importing from your link";
        case "added":
            return `${menu.dishes} dishes`;
        case "later":
            return menu.dishes ? `${menu.dishes} dishes` : "Add later in Menu";
        default:
            return menu.dishes ? `${menu.dishes} dishes` : "Not added yet";
    }
}

/** "UPI + cash" style line for the payments that are on. */
function paymentsSummary(payments: SetupState["payments"]): string {
    const on = [payments.upi && "UPI", payments.cash && "cash", payments.card && "card"].filter(Boolean) as string[];
    if (on.length === 0) return "Not set";
    const [first, ...rest] = on;
    return [first, ...rest].join(" + ");
}

/**
 * Setup wizard (design board 06): café, menu, tables & QR, team and
 * payments, then "<café> is ready" with the trial countdown.
 */
export const SetupWizardPage = () => {
    const { data: setup, isPending, error: loadError, refetch } = useSetup();
    const actions = useSetupActions();

    const [step, setStep] = useState(1);
    const [loaded, setLoaded] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [toast, setToast] = useState<{ title: string; description?: string; tone?: "danger" } | null>(null);

    // Step 1
    const [cafeName, setCafeName] = useState("");
    const [area, setArea] = useState("");
    const [address, setAddress] = useState("");
    const [place, setPlace] = useState<{ city?: string; state?: string }>({});
    const [opensAt, setOpensAt] = useState("08:00");
    const [closesAt, setClosesAt] = useState("23:00");
    const [kind, setKind] = useState("Café");
    const [gstin, setGstin] = useState("");
    const [hits, setHits] = useState<AddressHit[]>([]);
    const searchTimer = useRef<number | null>(null);

    // Step 2
    const [menuMethod, setMenuMethod] = useState<MenuMethod>("upload");
    const [menuLink, setMenuLink] = useState("");

    // Step 3
    const [tables, setTables] = useState(12);
    const [areas, setAreas] = useState<string[]>(["Indoor"]);
    const [takeaway, setTakeaway] = useState(true);

    // Step 4
    const [rows, setRows] = useState<TeamRow[]>(emptyRows);
    const [invites, setInvites] = useState<TeamInviteResult | null>(null);

    // Step 5
    const [upiId, setUpiId] = useState("");
    const [cash, setCash] = useState(true);
    const [upi, setUpi] = useState(true);
    const [card, setCard] = useState(false);
    const [foodGst, setFoodGst] = useState<"5" | "18" | "none">("5");

    useEffect(() => {
        if (!setup || loaded) return;
        setLoaded(true);
        setStep(setup.finishedAt ? 6 : Math.min(Math.max(setup.step, 1), 6));
        setCafeName(setup.cafe.name);
        setArea(setup.cafe.area);
        setAddress(setup.cafe.address);
        setOpensAt(setup.cafe.opensAt);
        setClosesAt(setup.cafe.closesAt);
        setKind(KINDS.includes(setup.cafe.kind) ? setup.cafe.kind : "Café");
        setGstin(setup.cafe.gstin);
        setMenuMethod(setup.menu.method ?? "upload");
        setMenuLink(setup.menu.link ?? "");
        setTables(setup.tables.count);
        setAreas(setup.tables.areas.filter((name) => AREAS.includes(name)).length ? setup.tables.areas.filter((name) => AREAS.includes(name)) : ["Indoor"]);
        setTakeaway(setup.tables.takeaway);
        setUpiId(setup.payments.upiId);
        setCash(setup.payments.cash);
        setUpi(setup.payments.upi);
        setCard(setup.payments.card);
        setFoodGst(setup.payments.foodGst);
    }, [setup, loaded]);

    useEffect(() => {
        if (!toast) return;
        const timer = window.setTimeout(() => setToast(null), 4500);
        return () => window.clearTimeout(timer);
    }, [toast]);

    const upiValid = /^[a-z0-9.\-_]{2,256}@[a-z][a-z0-9.\-]{1,63}$/i.test(upiId.trim());
    const upiBank = useMemo(() => upiBankName(upiId), [upiId]);

    if (isPending) {
        return <EmptyState state="loading" title="Opening setup" variant="plain" />;
    }
    if (loadError || !setup) {
        return (
            <div className="p-8">
                <EmptyState state="error" title="Couldn't open setup" description={errorMessage(loadError)} actionLabel="Try again" actionIcon="refresh" onAction={() => void refetch()} variant="card" />
            </div>
        );
    }

    const done = step === 6;
    const trial = setup.trial;
    const busy = Object.values(actions).some((mutation) => mutation.isPending);

    const go = (next: number) => {
        setError(null);
        setInvites(null);
        setStep(next);
        window.scrollTo({ top: 0 });
    };

    const onAddress = (value: string) => {
        setAddress(value);
        setPlace({});
        if (searchTimer.current) window.clearTimeout(searchTimer.current);
        if (value.trim().length < 4) {
            setHits([]);
            return;
        }
        searchTimer.current = window.setTimeout(() => {
            searchAddress(value.trim())
                .then(setHits)
                .catch(() => setHits([]));
        }, 450);
    };

    const pickAddress = (hit: AddressHit) => {
        setAddress(hit.postcode && !hit.label.includes(hit.postcode) ? `${hit.label} ${hit.postcode}` : hit.label);
        if (!area.trim() && hit.area) setArea(hit.area);
        setPlace({ city: hit.city, state: hit.state });
        setHits([]);
    };

    const uploadMenu = async (files: FileList | null) => {
        if (!files?.length) return;
        setError(null);
        try {
            await actions.upload.mutateAsync([...files]);
            setToast({ title: "Menu received", description: "We’ll WhatsApp you when the dishes are in" });
        } catch (caught) {
            setError(errorMessage(caught));
        }
    };

    /** Saves the current step, then moves on. */
    const next = async () => {
        setError(null);
        try {
            if (step === 1) {
                await actions.cafe.mutateAsync({ name: cafeName.trim(), area: area.trim(), address: address.trim(), opensAt, closesAt, kind, gstin: gstin.trim(), ...place });
                go(2);
            } else if (step === 2) {
                if (menuMethod === "upload" && setup.menu.files.length === 0) {
                    setToast({ title: "Menu photo can come later", description: "We’ll remind you on WhatsApp" });
                }
                const state = await actions.menu.mutateAsync({ method: menuMethod, ...(menuMethod === "link" && { link: menuLink.trim() }) });
                if (menuMethod === "template") setToast({ title: "Café template added", description: `${state.menu.dishes} dishes are on your menu. Edit them any time in Menu.` });
                go(3);
            } else if (step === 3) {
                await actions.tables.mutateAsync({ count: tables, areas, takeaway });
                go(4);
            } else if (step === 4) {
                if (invites) {
                    go(5);
                    return;
                }
                const people = rows.filter((row) => row.name.trim() || row.phone.trim());
                if (people.length === 0) {
                    await actions.skip.mutateAsync(4);
                    go(5);
                    return;
                }
                const bad = people.find((row) => row.name.trim().length < 2 || !/^[6-9]\d{9}$/.test(row.phone.replace(/\D/g, "")));
                if (bad) {
                    setError(bad.name.trim().length < 2 ? "Enter each person’s name" : `Enter a 10-digit mobile number for ${bad.name.trim()}`);
                    return;
                }
                const result = await actions.team.mutateAsync(people.map((row) => ({ name: row.name.trim(), phone: row.phone.replace(/\D/g, ""), role: row.role })));
                setInvites(result);
                setRows(emptyRows());
                if (result.invites.length) setToast({ title: `${result.invites.length} ${result.invites.length === 1 ? "invite" : "invites"} ready`, description: "Send each one on WhatsApp" });
            } else if (step === 5) {
                await actions.payments.mutateAsync({ upiId: upiId.trim(), cash, upi, card, foodGst });
                go(6);
            }
        } catch (caught) {
            setError(errorMessage(caught));
        }
    };

    const skip = async () => {
        setError(null);
        try {
            await actions.skip.mutateAsync(step);
            go(step + 1);
        } catch (caught) {
            setError(errorMessage(caught));
        }
    };

    const stepDone = (n: number) => setup.completedSteps.includes(n);
    const stepSkipped = (n: number) => setup.skippedSteps.includes(n) && !setup.completedSteps.includes(n);
    const reminderDay = shortDay(trial.trialEndsAt, -3);

    return (
        <div className="flex min-h-dvh w-full flex-col" style={{ background: "var(--bg)", color: "var(--ink)", fontFamily: "var(--font-sans)" }}>
            <header className="flex flex-wrap items-center gap-4" style={{ padding: "16px 32px", background: "var(--surface)", borderBottom: "1px solid var(--border)" }}>
                <span className="ob-brand">M</span>
                <div className="rds-stack-0 rds-grow">
                    <span className="rds-t-heading">Setting up {setup.cafe.name}</span>
                    <span className="rds-t-caption rds-c-muted">
                        Step {Math.min(step, 5)} of 5 · about {Math.max(1, (6 - step) * 2)} min left
                    </span>
                </div>
                {trial.onTrial && (
                    <span className="ob-trial">
                        <Icon name="calendar" size={16} />
                        {trial.ended ? `Free trial ended ${dayLabel(trial.trialEndsAt)}` : `Free trial · ${trial.daysLeft} ${trial.daysLeft === 1 ? "day" : "days"} left · ends ${dayLabel(trial.trialEndsAt)}`}
                    </span>
                )}
                <Link to="/" className="rds-btn rds-btn-ghost rds-btn-sm" style={{ textDecoration: "none" }}>
                    Finish later
                </Link>
            </header>

            <div className="mx-auto flex w-full flex-1 flex-wrap gap-8" style={{ padding: 32, maxWidth: 1200, boxSizing: "border-box" }}>
                <nav aria-label="Setup steps" className="flex flex-col gap-1" style={{ flex: "1 1 240px", maxWidth: 280 }}>
                    {STEPS.map((entry, index) => {
                        const n = index + 1;
                        const on = n === step;
                        const isDone = !on && stepDone(n);
                        return (
                            <button key={entry.title} type="button" className={`ob-rail-item ${on ? "on" : isDone ? "done" : ""}`} aria-current={on ? "step" : undefined} onClick={() => go(n)}>
                                <span className="ob-num">{isDone ? "✓" : n}</span>
                                <span className="rds-stack-0 rds-grow">
                                    <span className="rds-t-small" style={{ fontWeight: 600, color: "inherit" }}>
                                        {entry.title}
                                    </span>
                                    <span className="rds-t-caption rds-c-muted">{stepSkipped(n) && !on ? "Skipped · finish later" : entry.text}</span>
                                </span>
                            </button>
                        );
                    })}
                    <div style={{ marginTop: 16 }}>
                        <ProgressBar value={done ? 100 : setup.percent} label="Setup" valueLabel={`${done ? 100 : setup.percent}%`} />
                    </div>
                </nav>

                <main className="flex min-w-0 flex-col gap-6" style={{ flex: "999 1 560px" }}>
                    <section className="rds-card" style={{ boxSizing: "border-box", gap: 24, padding: 32 }}>
                        {step === 1 && (
                            <>
                                <div className="rds-stack-1">
                                    <span className="rds-t-eyebrow rds-c-muted">Step 1</span>
                                    <h1 className="rds-t-page-title" style={{ margin: 0 }}>
                                        Your café
                                    </h1>
                                    <span className="rds-t-body rds-c-muted">This goes on bills, the QR menu and Google.</span>
                                </div>
                                <div className="ob-grid2">
                                    <TextField label="Café name" required value={cafeName} onChange={(event) => setCafeName(event.target.value)} placeholder="Demo Café" />
                                    <TextField label="Area / locality" value={area} onChange={(event) => setArea(event.target.value)} placeholder="Indiranagar, Bengaluru" />
                                </div>
                                <div className="relative">
                                    <TextField
                                        label="Full address"
                                        icon="search"
                                        value={address}
                                        autoComplete="off"
                                        onChange={(event) => onAddress(event.target.value)}
                                        onBlur={() => window.setTimeout(() => setHits([]), 200)}
                                        placeholder="12, 100 Feet Road, Indiranagar, Bengaluru 560038"
                                        help="Start typing and pick from the map suggestions."
                                    />
                                    {hits.length > 0 && (
                                        <ul className="ob-suggest" role="listbox" aria-label="Address suggestions" style={{ top: 76 }}>
                                            {hits.map((hit) => (
                                                <li key={hit.label}>
                                                    <button type="button" role="option" aria-selected={false} onMouseDown={(event) => event.preventDefault()} onClick={() => pickAddress(hit)}>
                                                        {hit.label}
                                                    </button>
                                                </li>
                                            ))}
                                        </ul>
                                    )}
                                </div>
                                <div className="ob-grid2">
                                    <Select label="Opens at" options={TIME_OPTIONS} value={opensAt} onChange={setOpensAt} />
                                    <Select label="Closes at" options={TIME_OPTIONS} value={closesAt} onChange={setClosesAt} />
                                </div>
                                <ChipSelect label="What kind of place?" items={KINDS} value={kind} onChange={(value: string) => setKind(value)} />
                                <TextField label="GSTIN" hint="Optional · add later" placeholder="29ABCDE1234F1Z5" value={gstin} maxLength={15} onChange={(event) => setGstin(event.target.value.toUpperCase())} />
                            </>
                        )}

                        {step === 2 && (
                            <>
                                <div className="rds-stack-1">
                                    <span className="rds-t-eyebrow rds-c-muted">Step 2</span>
                                    <h1 className="rds-t-page-title" style={{ margin: 0 }}>
                                        Add your menu
                                    </h1>
                                    <span className="rds-t-body rds-c-muted">Pick the fastest way for you. You can edit every dish later.</span>
                                </div>
                                <div className="flex flex-col gap-2.5">
                                    {MENU_OPTIONS.map((option) => (
                                        <OptionCard
                                            key={option.value}
                                            label={option.label}
                                            description={option.value === "template" && setup.menu.status === "added" ? `Added · ${setup.menu.dishes} dishes on your menu` : option.description}
                                            icon={option.icon}
                                            price={option.tag}
                                            selected={menuMethod === option.value}
                                            onSelect={() => setMenuMethod(option.value)}
                                        />
                                    ))}
                                </div>
                                {menuMethod === "upload" && (
                                    <div className="flex flex-col gap-3">
                                        <FileUpload
                                            variant="accent"
                                            title={actions.upload.isPending ? "Uploading…" : "Drop menu photos or a PDF"}
                                            hint="JPG, PNG or PDF · we type it in and WhatsApp you when it’s ready (usually under 2 hours)"
                                            icon="upload-cloud"
                                            accept="image/jpeg,image/png,image/webp,application/pdf"
                                            onChange={(event) => {
                                                void uploadMenu(event.target.files);
                                                event.target.value = "";
                                            }}
                                        />
                                        {setup.menu.files.length > 0 && (
                                            <div className="ob-files" aria-label="Menu files received">
                                                {setup.menu.files.map((file, index) => (
                                                    <a key={file} className="ob-file" href={file} target="_blank" rel="noreferrer">
                                                        <Icon name="check" size={14} />
                                                        {file.endsWith(".pdf") ? `Menu PDF ${index + 1}` : `Menu photo ${index + 1}`}
                                                    </a>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                )}
                                {menuMethod === "link" && (
                                    <TextField
                                        label="Your Zomato or Swiggy page link"
                                        icon="link"
                                        placeholder="https://www.zomato.com/bangalore/…"
                                        value={menuLink}
                                        onChange={(event) => setMenuLink(event.target.value)}
                                        help="We copy dish names, prices and photos. Nothing changes on Zomato or Swiggy."
                                    />
                                )}
                            </>
                        )}

                        {step === 3 && (
                            <>
                                <div className="rds-stack-1">
                                    <span className="rds-t-eyebrow rds-c-muted">Step 3</span>
                                    <h1 className="rds-t-page-title" style={{ margin: 0 }}>
                                        Tables &amp; QR codes
                                    </h1>
                                    <span className="rds-t-body rds-c-muted">Each table gets its own QR, so orders land on the right bill.</span>
                                </div>
                                <div className="flex flex-wrap items-start gap-8">
                                    <div className="flex min-w-0 flex-col gap-5" style={{ flex: "1 1 280px" }}>
                                        <div className="rds-stack-2">
                                            <span className="rds-field-label">How many tables?</span>
                                            <QuantityStepper value={tables} onChange={setTables} min={1} max={60} size="lg" />
                                        </div>
                                        <ChipSelect label="Areas" items={AREAS} value={areas} multiple onChange={(value: string[]) => setAreas(value.length ? value : areas)} />
                                        <SettingRow title="Takeaway & pickup counter" description="One extra QR for walk-ins and parcel orders" checked={takeaway} onChange={setTakeaway} />
                                        <span className="rds-t-small rds-c-muted" style={{ fontWeight: 400 }}>
                                            {setup.tables.existing > 0 ? `You already have ${setup.tables.existing} tables; we only add the missing ones. ` : ""}You can draw the real floor plan later in Live floor.
                                        </span>
                                    </div>
                                    <div className="ob-qr" aria-label="QR sticker preview">
                                        <span className="rds-t-heading">{setup.cafe.name}</span>
                                        <div className="ob-qr-code" aria-hidden="true">
                                            {QR_PATTERN.map((filled, index) => (
                                                <span key={index} className={filled ? "" : "o"} />
                                            ))}
                                        </div>
                                        <span className="rds-t-caption rds-c-muted">Scan to order · Table 1</span>
                                        <span className="rds-t-caption" style={{ fontWeight: 600 }}>
                                            {tables} stickers ready to print
                                        </span>
                                    </div>
                                </div>
                            </>
                        )}

                        {step === 4 && (
                            <>
                                <div className="rds-stack-1">
                                    <span className="rds-t-eyebrow rds-c-muted">Step 4</span>
                                    <h1 className="rds-t-page-title" style={{ margin: 0 }}>
                                        Invite your team
                                    </h1>
                                    <span className="rds-t-body rds-c-muted">They get a WhatsApp invite, set a 4-digit PIN and sign in on the POS, kitchen screen or waiter app.</span>
                                </div>

                                {invites ? (
                                    <div className="flex flex-col gap-3">
                                        {invites.invites.length > 0 && (
                                            <div className="rds-card rds-card-muted" style={{ boxSizing: "border-box", gap: 4, padding: 16 }}>
                                                <span className="rds-t-heading">Send the invites</span>
                                                <span className="rds-t-small rds-c-muted" style={{ fontWeight: 400 }}>
                                                    Tap to open WhatsApp with the invite ready. Each link works for 7 days.
                                                </span>
                                                <div style={{ marginTop: 8 }}>
                                                    {invites.invites.map((invite) => (
                                                        <div key={invite.phone} className="ob-invite">
                                                            <span className="rds-stack-0 rds-grow">
                                                                <span className="rds-t-small" style={{ fontWeight: 600 }}>
                                                                    {invite.name}
                                                                </span>
                                                                <span className="rds-t-caption rds-c-muted">
                                                                    {ROLES.find((role) => role.value === invite.role)?.label} · +91 {spacedMobile(invite.phone.replace(/^\+91/, ""))}
                                                                </span>
                                                            </span>
                                                            {invite.whatsappUrl && (
                                                                <a className="rds-btn rds-btn-secondary rds-btn-sm" style={{ textDecoration: "none" }} href={invite.whatsappUrl} target="_blank" rel="noreferrer">
                                                                    Send on WhatsApp
                                                                </a>
                                                            )}
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                        )}
                                        {invites.failed.map((failure) => (
                                            <Alert key={failure.name} tone="warning" title={`${failure.name} wasn’t added`}>
                                                {failure.reason}
                                            </Alert>
                                        ))}
                                        <div>
                                            <Button variant="secondary" icon="user-plus" onClick={() => setInvites(null)}>
                                                Invite more people
                                            </Button>
                                        </div>
                                    </div>
                                ) : (
                                    <>
                                        {setup.team.people.length > 0 && (
                                            <span className="rds-t-small rds-c-muted" style={{ fontWeight: 400 }}>
                                                Already on your team: {setup.team.people.map((person) => `${person.name} (${person.role})`).join(", ")}.
                                            </span>
                                        )}
                                        <div className="flex flex-col gap-3">
                                            {rows.map((row) => (
                                                <div key={row.key} className="ob-row">
                                                    <TextField label="Name" value={row.name} placeholder="Ravi Kumar" onChange={(event) => setRows((list) => list.map((item) => (item.key === row.key ? { ...item, name: event.target.value } : item)))} />
                                                    <TextField
                                                        label="Mobile"
                                                        prefix="+91"
                                                        inputMode="numeric"
                                                        placeholder="98450 22110"
                                                        value={spacedMobile(row.phone)}
                                                        onChange={(event) => setRows((list) => list.map((item) => (item.key === row.key ? { ...item, phone: event.target.value.replace(/\D/g, "").slice(0, 10) } : item)))}
                                                    />
                                                    <Select label="Role" options={ROLES} value={row.role} onChange={(value) => setRows((list) => list.map((item) => (item.key === row.key ? { ...item, role: value } : item)))} />
                                                    <button type="button" className="ob-x" aria-label={`Remove ${row.name || "this person"}`} onClick={() => setRows((list) => list.filter((item) => item.key !== row.key))}>
                                                        <Icon name="x" size={18} />
                                                    </button>
                                                </div>
                                            ))}
                                        </div>
                                        <div>
                                            <Button variant="secondary" icon="user-plus" onClick={() => setRows((list) => [...list, { key: Date.now(), name: "", phone: "", role: "waiter" }])}>
                                                Add person
                                            </Button>
                                        </div>
                                    </>
                                )}
                                <Alert tone="info" title="What each role sees">
                                    Manager: shift control and approvals. Cashier: POS and bills. Waiter: tables and orders. Kitchen: the order screen. Change it any time in Staff.
                                </Alert>
                            </>
                        )}

                        {step === 5 && (
                            <>
                                <div className="rds-stack-1">
                                    <span className="rds-t-eyebrow rds-c-muted">Step 5</span>
                                    <h1 className="rds-t-page-title" style={{ margin: 0 }}>
                                        How guests pay
                                    </h1>
                                    <span className="rds-t-body rds-c-muted">UPI payments go straight to your bank. We never hold your money.</span>
                                </div>
                                <TextField
                                    label="UPI ID for QR payments"
                                    value={upiId}
                                    placeholder="democafe@okaxis"
                                    autoComplete="off"
                                    icon={upiValid ? "check-circle" : undefined}
                                    onChange={(event) => setUpiId(event.target.value.trim().toLowerCase())}
                                    error={upiId && !upiValid ? "Enter a UPI ID like cafe@okhdfcbank" : undefined}
                                    help={upiValid ? `Looks right · ${setup.cafe.name}${upiBank ? ` (${upiBank})` : ""}. Make a ₹1 test payment to be sure.` : "The UPI ID your bank or UPI app shows, e.g. cafe@okhdfcbank"}
                                />
                                <div className="flex flex-col gap-1">
                                    <SettingRow title="Cash" description="Counted at shift close" icon="receipt" checked={cash} onChange={setCash} />
                                    <SettingRow title="UPI" description="Guests pay from the table QR or the counter" icon="percent" checked={upi} onChange={setUpi} />
                                    <SettingRow title="Card machine" description="Pine Labs, Paytm or Razorpay POS · connect in Settings" icon="printer" checked={card} onChange={setCard} />
                                </div>
                                <Select label="GST on food" options={GST} value={foodGst} onChange={(value) => setFoodGst(value as "5" | "18" | "none")} />
                            </>
                        )}

                        {done && (
                            <>
                                <div className="flex flex-wrap items-start gap-8">
                                    <div className="flex min-w-0 flex-col gap-4" style={{ flex: "1 1 320px" }}>
                                        <IconTile icon="check-circle" size="lg" tone="success" />
                                        <h1 className="rds-t-page-title" style={{ margin: 0 }}>
                                            {setup.cafe.name} is ready
                                        </h1>
                                        <span className="rds-t-body rds-c-muted">
                                            {setup.team.people.length > 0 ? "Your team has their invites. " : ""}Take a first test order to see it reach the kitchen.
                                        </span>
                                        <div>
                                            {[
                                                { icon: "file-text" as const, title: "Menu", value: menuSummary(setup.menu) },
                                                { icon: "layout" as const, title: "Tables & QR codes", value: `${setup.tables.existing} tables` },
                                                { icon: "users" as const, title: "Team invited", value: `${setup.team.people.length} ${setup.team.people.length === 1 ? "person" : "people"}` },
                                                { icon: "percent" as const, title: "Payments", value: paymentsSummary(setup.payments) },
                                                { icon: "clock" as const, title: "Open hours", value: `${shortTime(setup.cafe.opensAt)} – ${shortTime(setup.cafe.closesAt)}` },
                                            ].map((line) => (
                                                <div key={line.title} className="ob-check">
                                                    <Icon name={line.icon} size={18} />
                                                    <span className="rds-t-small rds-grow">{line.title}</span>
                                                    <span className="rds-t-caption rds-c-muted">{line.value}</span>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                    {trial.onTrial && (
                                        <div className="rds-card rds-card-muted" style={{ flex: "1 1 280px", boxSizing: "border-box", gap: 14 }}>
                                            <span className="rds-t-eyebrow rds-c-muted">Your free trial</span>
                                            <div className="flex items-baseline gap-2">
                                                <span className="rds-t-stat tnum">{trial.daysLeft} days</span>
                                                <span className="rds-t-small rds-c-muted">left</span>
                                            </div>
                                            <ProgressBar value={trial.day} max={trial.totalDays} label={`Day ${trial.day} of ${trial.totalDays}`} valueLabel={`Ends ${dayLabel(trial.trialEndsAt)}`} />
                                            <span className="rds-t-small rds-c-muted" style={{ fontWeight: 400 }}>
                                                Every feature is on. You’ll always see the days left at the bottom of your sidebar, and we WhatsApp you on {reminderDay} and on {shortDay(trial.trialEndsAt)}.
                                            </span>
                                            <Link to="/settings/plan" className="rds-t-small" style={{ color: "var(--primary-text)", fontWeight: 600 }}>
                                                See plans and prices
                                            </Link>
                                        </div>
                                    )}
                                </div>
                                <div className="flex flex-wrap gap-3">
                                    <Link to="/" className="rds-btn rds-btn-primary rds-btn-lg" style={{ textDecoration: "none" }}>
                                        Go to my dashboard
                                    </Link>
                                    <Link to="/pos-billing" className="rds-btn rds-btn-secondary rds-btn-lg" style={{ textDecoration: "none" }}>
                                        Open the POS
                                    </Link>
                                    <Link to="/live-floor" className="rds-btn rds-btn-ghost rds-btn-lg" style={{ textDecoration: "none" }}>
                                        Print table QR codes
                                    </Link>
                                </div>
                            </>
                        )}

                        {error && <Alert tone="danger">{error}</Alert>}

                        {!done && (
                            <div className="flex flex-wrap items-center gap-3" style={{ paddingTop: 20, borderTop: "1px solid var(--border)" }}>
                                {step > 1 && (
                                    <Button variant="ghost" icon="arrow-left" onClick={() => go(step - 1)} disabled={busy}>
                                        Back
                                    </Button>
                                )}
                                <span className="rds-grow" />
                                {step > 1 && (
                                    <Button variant="ghost" onClick={() => void skip()} disabled={busy}>
                                        Skip for now
                                    </Button>
                                )}
                                <Button variant="primary" size="lg" trailingIcon="arrow-right" loading={busy && !actions.upload.isPending} disabled={busy || (step === 1 && cafeName.trim().length < 2)} onClick={() => void next()}>
                                    {step === 5 ? "Finish setup" : "Continue"}
                                </Button>
                            </div>
                        )}
                    </section>
                    {done && (
                        <button type="button" className="au-link self-start" onClick={() => go(1)}>
                            Change setup answers
                        </button>
                    )}
                </main>
            </div>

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

