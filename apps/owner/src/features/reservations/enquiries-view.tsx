import { useEffect, useState } from "react";
import { Avatar, Badge, Button, EmptyState, Select, TextField } from "@morfikos/design-system";
import { type Enquiry, type EnquiryStage, type ReservationBoard, STAGES, STAGE_LABEL, STAGE_TONE, fetchFile, money, phoneLabel, saveBlob, useReservationActions, withWhatsApp } from "./api";
import type { Done, Fail } from "./booking-dialogs";

const TYPES = ["All types", "Party", "Birthday", "Corporate", "Catering"];
const LOST = ["—", "Went elsewhere", "Too expensive", "Date not free", "No reply"];
const ADVANCE = ["0%", "25%", "50%"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-11-28" → "28 Nov". */
export const eventDay = (date: string | null) => {
    if (!date) return "Date not set";
    const [, month, day] = date.split("-").map(Number);
    return `${day} ${MONTHS[(month ?? 1) - 1]}`;
};

const timeAgo = (iso: string) => {
    const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes} min ago`;
    if (minutes < 24 * 60) return `${Math.round(minutes / 60)} h ago`;
    return `${Math.round(minutes / 1440)} d ago`;
};

const quoteState = (enquiry: Enquiry) => (enquiry.quoteStatus ? `Quote ${enquiry.quoteStatus}` : "—");

interface Props {
    board: ReservationBoard;
    onDone: Done;
    onFail: Fail;
    onFormSettings: () => void;
    onBook: (enquiry: Enquiry) => void;
}

export const EnquiriesView = ({ board, onDone, onFail, onFormSettings, onBook }: Props) => {
    const [stage, setStage] = useState<EnquiryStage | "">("");
    const [query, setQuery] = useState("");
    const [type, setType] = useState("All types");
    const [openId, setOpenId] = useState<string | null>(null);
    const target = board.enquiryForm.replyTargetMinutes;
    const all = board.enquiries;
    const value = (enquiry: Enquiry) => enquiry.quote.subtotal;
    const isOpen = (enquiry: Enquiry) => ["new", "replied", "quote_sent"].includes(enquiry.stage);
    const overdue = all.filter((enquiry) => enquiry.stage === "new" && enquiry.ageMinutes > target);
    const monthStart = `${board.today.slice(0, 7)}-01`;
    const booked = all.filter((enquiry) => enquiry.stage === "booked" && enquiry.createdAt.slice(0, 10) >= monthStart);
    const decided = all.filter((enquiry) => enquiry.stage === "booked" || enquiry.stage === "lost");
    const won = decided.filter((enquiry) => enquiry.stage === "booked");

    const stats = [
        { l: "Open", v: String(all.filter(isOpen).length) },
        { l: "Overdue", v: String(overdue.length) },
        { l: "Booked", v: money(booked.reduce((sum, enquiry) => sum + value(enquiry), 0)) },
        { l: "Win rate", v: decided.length ? `${Math.round((won.length / decided.length) * 100)}%` : "—" },
    ];
    const q = query.trim().toLowerCase();
    const rows = all.filter((enquiry) => (!stage || enquiry.stage === stage) && (type === "All types" || enquiry.type === type) && (!q || `${enquiry.name} ${enquiry.title}`.toLowerCase().includes(q)));
    const open = all.find((enquiry) => enquiry.id === openId) ?? null;

    const copyLink = async () => {
        try {
            await navigator.clipboard.writeText(board.enquiryUrl);
            onDone("Enquiry link copied", board.enquiryUrl.replace(/^https?:\/\//, ""));
        } catch {
            onDone("Your enquiry link", board.enquiryUrl);
        }
    };

    return (
        <>
            <div style={{ display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
                {stats.map((stat) => (
                    <span key={stat.l} className="rds-t-small">
                        <span className="rds-c-muted">{stat.l}</span> <b className="tnum">{stat.v}</b>
                    </span>
                ))}
                <span className="rds-grow" />
                <Button variant="ghost" size="sm" onClick={onFormSettings} icon="settings">
                    Form settings
                </Button>
                <Button variant="secondary" size="sm" onClick={() => void copyLink()} icon="link">
                    Copy enquiry link
                </Button>
            </div>
            <div className="gr-pipe">
                {STAGES.map((entry) => {
                    const list = all.filter((enquiry) => enquiry.stage === entry);
                    return (
                        <button key={entry} type="button" className={`gr-stage ${stage === entry ? "on" : ""}`} onClick={() => setStage(stage === entry ? "" : entry)}>
                            <span className="rds-t-small" style={{ fontWeight: 600 }}>
                                {STAGE_LABEL[entry]}
                            </span>
                            <span className="rds-t-caption rds-c-muted tnum">
                                {list.length} · {money(list.reduce((sum, enquiry) => sum + value(enquiry), 0))}
                            </span>
                        </button>
                    );
                })}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <div style={{ flex: "1 1 240px", maxWidth: 360 }}>
                    <TextField placeholder="Search name or event" icon="search" value={query} onChange={(event) => setQuery(event.target.value)} />
                </div>
                <div style={{ width: 170 }}>
                    <Select options={TYPES} value={type} onChange={setType} />
                </div>
                {stage && (
                    <Button variant="ghost" size="sm" onClick={() => setStage("")} icon="x">
                        Show all stages
                    </Button>
                )}
            </div>
            <div className="rds-card" style={{ boxSizing: "border-box", padding: 0, gap: 0, overflow: "auto" }}>
                <div className="gr-row gr-e gr-head">
                    <span className="rds-t-small rv-th">Who</span>
                    <span className="rds-t-small rv-th">Event</span>
                    <span className="rds-t-small rv-th" style={{ textAlign: "right" }}>
                        Value
                    </span>
                    <span className="rds-t-small rv-th">Stage</span>
                    <span className="rds-t-small rv-th">Reply</span>
                    <span className="rds-t-small rv-th">Owner</span>
                    <span />
                </div>
                {rows.map((enquiry) => {
                    const late = enquiry.stage === "new" && enquiry.ageMinutes > target;
                    return (
                        <div key={enquiry.id} className={`gr-row gr-e ${openId === enquiry.id ? "sel" : ""}`}>
                            <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                                <Avatar name={enquiry.name} size="sm" variant="soft" />
                                <div className="rds-stack-0" style={{ minWidth: 0 }}>
                                    <Button variant="ghost" size="sm" onClick={() => setOpenId(enquiry.id)}>
                                        {enquiry.name}
                                    </Button>
                                    <span className="rds-t-caption rds-c-muted" style={{ paddingLeft: 12 }}>
                                        via {enquiry.source}
                                    </span>
                                </div>
                            </div>
                            <div className="rds-stack-0">
                                <span className="rds-t-small">{enquiry.title}</span>
                                <span className="rds-t-caption rds-c-muted">
                                    {eventDay(enquiry.eventDate)} · {enquiry.guests} guests
                                </span>
                            </div>
                            <span className="rds-t-small tnum" style={{ textAlign: "right", fontWeight: 600 }}>
                                {money(value(enquiry))}
                            </span>
                            <div>
                                <Badge tone={STAGE_TONE[enquiry.stage]} dot size="sm">
                                    {STAGE_LABEL[enquiry.stage]}
                                </Badge>
                            </div>
                            <div>
                                {enquiry.stage === "new" ? (
                                    <Badge tone={late ? "danger" : "warning"} size="sm">
                                        {late ? `Overdue ${Math.round(((enquiry.ageMinutes - target) / 60) * 10) / 10} h` : `Reply in ${target - enquiry.ageMinutes} min`}
                                    </Badge>
                                ) : (
                                    <span className="rds-t-caption rds-c-muted">{quoteState(enquiry)}</span>
                                )}
                            </div>
                            <span className="rds-t-small">{enquiry.owner?.name ?? "Unassigned"}</span>
                            <div style={{ display: "flex", justifyContent: "flex-end" }}>
                                <Button variant="ghost" size="sm" icon="arrow-right" label="Open" onClick={() => setOpenId(enquiry.id)} />
                            </div>
                        </div>
                    );
                })}
                {rows.length === 0 && (
                    <div style={{ padding: 24 }}>
                        <EmptyState
                            state="empty"
                            title={all.length ? "No enquiries here" : "No enquiries yet"}
                            description="Share your enquiry link on Instagram and Google so parties and offices can reach you."
                            actionLabel="Copy enquiry link"
                            onAction={() => void copyLink()}
                            variant="plain"
                        />
                    </div>
                )}
            </div>
            {open && <EnquiryDrawer key={open.id} enquiry={open} board={board} onClose={() => setOpenId(null)} onDone={onDone} onFail={onFail} onBook={onBook} />}
        </>
    );
};

// ─── Drawer ────────────────────────────────────────────────────────────

const EnquiryDrawer = ({ enquiry, board, onClose, onDone, onFail, onBook }: { enquiry: Enquiry; board: ReservationBoard; onClose: () => void; onDone: Done; onFail: Fail; onBook: (enquiry: Enquiry) => void }) => {
    const actions = useReservationActions();
    const [reply, setReply] = useState("");
    const [guests, setGuests] = useState(String(enquiry.guests));
    useEffect(() => setGuests(String(enquiry.guests)), [enquiry.guests]);
    useEffect(() => {
        const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [onClose]);

    const menuLabel = (menu: { name: string; perHead: number }) => `${menu.name} ${money(menu.perHead)}`;
    const menus = board.setMenus.map(menuLabel);
    const currentMenu = board.setMenus.find((menu) => menu.name === enquiry.quote.menu);
    const ownerName = enquiry.owner?.name ?? "Unassigned";
    const owners = ["Unassigned", ...board.staff.map((member) => member.name)];
    const quoteTone = enquiry.quoteStatus === "accepted" ? "success" : enquiry.quoteStatus ? "warning" : "neutral";
    const facts = [
        { l: "Event", v: enquiry.title },
        { l: "Date", v: eventDay(enquiry.eventDate) },
        { l: "Guests", v: String(enquiry.guests) },
        { l: "Type", v: enquiry.type },
        { l: "Came from", v: enquiry.source },
        { l: "Budget", v: enquiry.budget ?? "Not shared" },
    ];
    if (enquiry.foodPreference) facts.push({ l: "Food", v: enquiry.foodPreference });
    if (enquiry.email) facts.push({ l: "Email", v: enquiry.email });

    const update = async (body: Parameters<typeof actions.updateEnquiry.mutateAsync>[0]["body"]) => {
        try {
            await actions.updateEnquiry.mutateAsync({ id: enquiry.id, body });
        } catch (caught) {
            onFail(caught);
        }
    };
    const send = async () => {
        if (!reply.trim()) return;
        try {
            await withWhatsApp(Boolean(enquiry.phone), () => actions.reply.mutateAsync({ id: enquiry.id, body: reply.trim() }));
            setReply("");
            onDone("Sent on WhatsApp", enquiry.name);
        } catch (caught) {
            onFail(caught);
        }
    };
    const quote = async () => {
        try {
            await withWhatsApp(Boolean(enquiry.phone), () => actions.quote.mutateAsync(enquiry.id));
            saveBlob(await fetchFile(actions.quotePdfPath(enquiry.id)), `quote-${enquiry.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.pdf`);
            onDone("Quote sent on WhatsApp", `${money(enquiry.quote.total)} · advance ${money(enquiry.quote.advance)} · PDF downloaded to attach`);
        } catch (caught) {
            onFail(caught);
        }
    };
    const lost = async () => {
        try {
            await actions.lost.mutateAsync(enquiry.id);
            onClose();
            onDone(`${enquiry.name} marked lost`, enquiry.lostReason ?? "Add a reason to learn from it");
        } catch (caught) {
            onFail(caught);
        }
    };

    return (
        <>
            <div className="gr-scrim" onClick={onClose} />
            <aside className="gr-drawer" aria-label="Enquiry">
                <div style={{ display: "flex", alignItems: "flex-start", gap: 12, padding: "20px 24px", borderBottom: "1px solid var(--border)" }}>
                    <Avatar name={enquiry.name} size="lg" variant="soft" />
                    <div className="rds-stack-0 rds-grow" style={{ gap: 4 }}>
                        <span className="rds-t-title">{enquiry.name}</span>
                        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                            <Badge tone={STAGE_TONE[enquiry.stage]} dot size="sm">
                                {STAGE_LABEL[enquiry.stage]}
                            </Badge>
                            <span className="rds-t-caption rds-c-muted">{phoneLabel(enquiry.phone)}</span>
                        </div>
                    </div>
                    <Button variant="ghost" size="sm" icon="x" label="Close" onClick={onClose} />
                </div>
                <div style={{ flex: "1 1 auto", minHeight: 0, overflowY: "auto", padding: "20px 24px", display: "flex", flexDirection: "column", gap: 18 }}>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px 16px" }}>
                        {facts.map((fact) => (
                            <div key={fact.l} className="rds-stack-0">
                                <span className="rds-t-caption rds-c-muted">{fact.l}</span>
                                <span className="rds-t-small">{fact.v}</span>
                            </div>
                        ))}
                    </div>
                    <div className="rds-stack-2" style={{ gap: 6 }}>
                        <span className="rds-t-heading">Messages</span>
                        <div className="gr-thread">
                            {enquiry.messages.map((message) => (
                                <div key={message.id} className={`gr-msg ${message.direction}`} title={timeAgo(message.createdAt)}>
                                    {message.body}
                                    <div className="gr-msg-at">
                                        {message.direction === "in" ? `via ${enquiry.source}` : message.kind === "quote" ? `PDF · ${enquiry.quoteStatus ?? "sent"}` : ownerName === "Unassigned" ? "You" : ownerName}
                                    </div>
                                </div>
                            ))}
                        </div>
                        <div style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
                            <div className="rds-grow">
                                <TextField placeholder="Reply on WhatsApp…" value={reply} onChange={(event) => setReply(event.target.value)} onKeyDown={(event) => event.key === "Enter" && void send()} />
                            </div>
                            <Button variant="primary" size="md" onClick={() => void send()} icon="inbox" loading={actions.reply.isPending}>
                                Send
                            </Button>
                        </div>
                    </div>
                    <div className="rds-stack-2" style={{ gap: 10, paddingTop: 14, borderTop: "1px solid var(--border)" }}>
                        <div className="rds-kv rds-kv-center">
                            <span className="rds-t-heading">Quote</span>
                            <Badge tone={quoteTone} size="sm">
                                {enquiry.quoteStatus ? `Quote ${enquiry.quoteStatus}` : "No quote yet"}
                            </Badge>
                        </div>
                        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.5fr) minmax(0, 1fr) minmax(0, 1fr)", gap: 10 }}>
                            <Select
                                label="Menu"
                                options={menus}
                                value={currentMenu ? menuLabel(currentMenu) : undefined}
                                onChange={(label) => {
                                    const menu = board.setMenus.find((entry) => menuLabel(entry) === label);
                                    if (menu) void update({ setMenu: menu.name });
                                }}
                            />
                            <TextField
                                label="Guests"
                                value={guests}
                                inputMode="numeric"
                                onChange={(event) => setGuests(event.target.value.replace(/\D/g, ""))}
                                onBlur={() => {
                                    const count = parseInt(guests, 10);
                                    if (count > 0 && count !== enquiry.guests) void update({ guests: count });
                                    else setGuests(String(enquiry.guests));
                                }}
                            />
                            <Select label="Advance" options={ADVANCE} value={`${enquiry.advancePercent}%`} onChange={(label) => void update({ advancePercent: parseInt(label, 10) })} />
                        </div>
                        {[
                            { l: `${enquiry.quote.menu} ${money(enquiry.quote.perHead)} × ${enquiry.guests}`, v: money(enquiry.quote.subtotal), w: 400 },
                            { l: "GST 5%", v: money(enquiry.quote.gst), w: 400 },
                            { l: "Total", v: money(enquiry.quote.total), w: 700 },
                            { l: `Advance to confirm (${enquiry.advancePercent}%)`, v: money(enquiry.quote.advance), w: 600 },
                        ].map((row) => (
                            <div key={row.l} className="gr-kv">
                                <span className="rds-t-small rds-c-muted">{row.l}</span>
                                <span className="rds-t-small tnum" style={{ fontWeight: row.w }}>
                                    {row.v}
                                </span>
                            </div>
                        ))}
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 10 }}>
                        <Select
                            label="Owner"
                            options={owners}
                            value={ownerName}
                            onChange={(name) => void update({ ownerId: board.staff.find((member) => member.name === name)?.id ?? null })}
                        />
                        <Select label="If lost, why" options={LOST} value={enquiry.lostReason ?? "—"} onChange={(reason) => void update({ lostReason: reason === "—" ? null : reason })} />
                    </div>
                </div>
                <div style={{ padding: "16px 24px", borderTop: "1px solid var(--border)", display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
                    <Button variant="ghost" size="md" onClick={() => void lost()} block disabled={enquiry.stage === "lost"}>
                        Mark lost
                    </Button>
                    <Button variant="secondary" size="md" onClick={() => onBook(enquiry)} icon="calendar" block disabled={enquiry.stage === "booked"}>
                        Book a table
                    </Button>
                    <Button variant="primary" size="md" block icon="receipt" onClick={() => void quote()} loading={actions.quote.isPending}>
                        {enquiry.quoteStatus ? "Resend quote" : "Send quote PDF"}
                    </Button>
                </div>
            </aside>
        </>
    );
};
