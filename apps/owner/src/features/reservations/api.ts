import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, api } from "@/lib/api";
import { useAuthStore } from "@/stores/auth-store";

export type BookingStatus = "pending" | "booked" | "arrived" | "seated" | "left" | "cancelled" | "no_show";
export type MessageState = "confirmation_sent" | "guest_confirmed" | "reminder_sent" | "done";

export interface Booking {
    id: string;
    date: string;
    time: number;
    dur: number;
    name: string;
    phone: string | null;
    guests: number;
    tableIds: string[];
    table: string;
    status: BookingStatus;
    source: string;
    occasion: string | null;
    prefs: string[];
    highChair: boolean;
    allergies: string | null;
    depositLabel: string | null;
    depositPaid: boolean;
    preOrdered: boolean;
    note: string | null;
    messageState: MessageState;
    enquiryId: string | null;
    visits: number;
    guestNote: string | null;
    /** Allergy noted on an earlier booking by the same phone. */
    guestAllergy: string | null;
}

export interface RvTable {
    id: string;
    name: string;
    seats: number;
    floorId: string | null;
    outOfService: boolean;
    /** Position on the floor map (null when not placed). */
    x: number | null;
    y: number | null;
}

export interface WaitEntry {
    id: string;
    name: string;
    phone: string | null;
    guests: number;
    source: string;
    note: string | null;
    waitingMinutes: number;
    notifiedMinutes: number | null;
    heldTableId: string | null;
}

export type EnquiryStage = "new" | "replied" | "quote_sent" | "booked" | "lost";

export interface Enquiry {
    id: string;
    name: string;
    phone: string | null;
    email: string | null;
    type: string;
    title: string;
    eventDate: string | null;
    guests: number;
    budget: string | null;
    foodPreference: string | null;
    notes: string | null;
    source: string;
    stage: EnquiryStage;
    ageMinutes: number;
    owner: { id: string; name: string } | null;
    advancePercent: number;
    quoteStatus: "sent" | "viewed" | "accepted" | null;
    lostReason: string | null;
    reservationId: string | null;
    quote: { menu: string; perHead: number; subtotal: number; gst: number; total: number; advance: number };
    messages: { id: string; direction: "in" | "out"; kind: string; body: string; createdAt: string }[];
    createdAt: string;
}

export interface RvSettings {
    onlineBooking: boolean;
    maxOnlineParty: number;
    windowDays: number;
    lunchSlot: "12:00-16:00" | "12:30-15:30" | "none";
    eveningSlot: "18:00-23:00" | "19:00-23:00" | "18:30-22:30";
    defaultDuration: number;
    reminder: "2h" | "4h" | "morning" | "none";
    noShowRule: "deposit_after_2" | "block_after_3" | "flag";
}

export interface EnquiryForm {
    fields: string[];
    places: string[];
    replyTargetMinutes: 60 | 120 | 240;
}

export interface ReservationBoard {
    today: string;
    nowMinutes: number;
    from: string;
    restaurant: string;
    tables: RvTable[];
    bookings: Booking[];
    waitlist: WaitEntry[];
    enquiries: Enquiry[];
    settings: RvSettings;
    enquiryForm: EnquiryForm;
    setMenus: { name: string; perHead: number }[];
    staff: { id: string; name: string }[];
    enquiryUrl: string;
}

/** Booking dialog body. */
export interface BookingBody {
    guestName: string;
    guestPhone: string;
    guests: number;
    date: string;
    time: number;
    durationMinutes: number;
    tableIds: string[];
    source: string;
    occasion: string | null;
    seatingPrefs: string[];
    allergies: string;
    highChair: boolean;
    preOrdered: boolean;
    depositLabel: string | null;
    note: string;
    status?: BookingStatus;
    enquiryId?: string;
}

type WithLink<T> = T & { whatsappUrl: string | null };
type BookingResult = WithLink<{ booking: Booking }>;

/** The board for the 7 days from `from` (null = from today). */
export function useReservationBoard(from: string | null) {
    const branchId = useAuthStore((state) => state.branchId);
    return useQuery({
        queryKey: ["reservations", branchId, from ?? "today"],
        queryFn: () => api<ReservationBoard>(`/branches/${branchId}/reservations/board`, { query: { from: from ?? undefined } }),
        enabled: Boolean(branchId),
        refetchInterval: 30_000,
        placeholderData: (previous) => previous,
    });
}

/** Every change on the page; each refreshes the board (and the live floor). */
export function useReservationActions() {
    const queryClient = useQueryClient();
    const branchId = useAuthStore((state) => state.branchId)!;
    const base = `/branches/${branchId}`;
    const refresh = () => {
        void queryClient.invalidateQueries({ queryKey: ["reservations", branchId] });
        void queryClient.invalidateQueries({ queryKey: ["live-floor"] });
    };
    const mutation = <TInput, TResult>(fn: (input: TInput) => Promise<TResult>) => useMutation({ mutationFn: fn, onSuccess: refresh });

    return {
        branchId,
        create: mutation((body: BookingBody) => api<BookingResult>(`${base}/bookings`, { method: "POST", body })),
        update: mutation((input: { id: string; body: BookingBody }) => api<BookingResult>(`${base}/bookings/${input.id}`, { method: "PUT", body: input.body })),
        status: mutation((input: { id: string; status: BookingStatus }) => api<BookingResult>(`${base}/bookings/${input.id}/status`, { method: "POST", body: { status: input.status } })),
        move: mutation((input: { id: string; date: string; time: number; tableIds?: string[] }) =>
            api<BookingResult>(`${base}/bookings/${input.id}/move`, { method: "POST", body: { date: input.date, time: input.time, tableIds: input.tableIds } }),
        ),
        message: mutation((input: { id: string; kind: "confirmation" | "reminder" | "replied" }) => api<BookingResult>(`${base}/bookings/${input.id}/message`, { method: "POST", body: { kind: input.kind } })),
        deposit: mutation((input: { id: string; paid: boolean }) => api<{ booking: Booking }>(`${base}/bookings/${input.id}/deposit`, { method: "POST", body: { paid: input.paid } })),
        remind: mutation((ids: string[]) => api<{ count: number; messages: { id: string; name: string; url: string }[] }>(`${base}/bookings/remind`, { method: "POST", body: { ids } })),
        saveSettings: mutation((body: RvSettings) => api(`${base}/reservations/settings`, { method: "PUT", body })),
        lookupGuest: (phone: string) => api<{ guest: { id: string | null; name: string | null; visits: number; note: string | null; allergies: string | null } | null }>(`${base}/reservations/guest`, { query: { phone } }),
        exportPath: (date: string, ids: string[] = []) => `${base}/reservations/export?${ids.length ? `ids=${ids.join(",")}` : `date=${date}`}`,
        addWait: mutation((body: { guestName: string; guestPhone: string; guests: number; source: string; note?: string }) => api<WithLink<{ id: string; name: string }>>(`${base}/waitlist`, { method: "POST", body })),
        ready: mutation((input: { id: string; tableId: string | null }) => api<WithLink<{ held: string | null }>>(`${base}/waitlist/${input.id}/ready`, { method: "POST", body: { tableId: input.tableId } })),
        release: mutation((id: string) => api(`${base}/waitlist/${id}/release`, { method: "POST" })),
        seat: mutation((input: { id: string; tableId: string }) => api<{ bookingId: string; table: string }>(`${base}/waitlist/${input.id}/seat`, { method: "POST", body: { tableId: input.tableId } })),
        removeWait: mutation((id: string) => api(`${base}/waitlist/${id}`, { method: "DELETE" })),
        updateEnquiry: mutation((input: { id: string; body: Partial<{ setMenu: string; guests: number; advancePercent: number; ownerId: string | null; lostReason: string | null }> }) =>
            api<Enquiry>(`${base}/enquiries/${input.id}`, { method: "PATCH", body: input.body }),
        ),
        reply: mutation((input: { id: string; body: string }) => api<WithLink<{ enquiry: Enquiry }>>(`${base}/enquiries/${input.id}/reply`, { method: "POST", body: { body: input.body } })),
        quote: mutation((id: string) => api<WithLink<{ enquiry: Enquiry }>>(`${base}/enquiries/${id}/quote`, { method: "POST" })),
        lost: mutation((id: string) => api<Enquiry>(`${base}/enquiries/${id}/lost`, { method: "POST" })),
        saveForm: mutation((body: EnquiryForm) => api(`${base}/enquiries/form`, { method: "PUT", body })),
        quotePdfPath: (id: string) => `${base}/enquiries/${id}/quote.pdf`,
    };
}

/** Fetches a file from the API with the session token. */
export async function fetchFile(path: string): Promise<Blob> {
    const token = useAuthStore.getState().accessToken;
    const response = await fetch(`${import.meta.env.VITE_API_URL ?? ""}/api/v1${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!response.ok) throw new Error("The file couldn’t be made. Try again.");
    return response.blob();
}

/** Downloads a blob as a file. */
export function saveBlob(blob: Blob, fileName: string) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function errorMessage(error: unknown): string {
    if (error instanceof ApiError) return error.message;
    if (error instanceof Error) return error.message;
    return "Something went wrong. Please try again.";
}

/**
 * Runs a request that may return a WhatsApp link. The tab is opened before
 * the request (browsers block pop-ups opened later) and closed if no link.
 */
export async function withWhatsApp<T extends { whatsappUrl: string | null }>(wanted: boolean, work: () => Promise<T>): Promise<T> {
    const popup = wanted ? window.open("", "_blank") : null;
    try {
        const result = await work();
        if (popup && result.whatsappUrl) popup.location.href = result.whatsappUrl;
        else popup?.close();
        return result;
    } catch (caught) {
        popup?.close();
        throw caught;
    }
}

// ─── Time & day helpers (design: T0 = 12 pm, an 11-hour day) ───────────

export const T0 = 12 * 60;
export const SPAN = 11 * 60;
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function addDays(date: string, days: number): string {
    const value = new Date(`${date}T00:00:00Z`);
    value.setUTCDate(value.getUTCDate() + days);
    return value.toISOString().slice(0, 10);
}

export function dayDiff(a: string, b: string): number {
    return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** Day `offset` from today: "Today" / "Tomorrow" / "Wed 4 Nov". */
export function dayInfo(today: string, offset: number) {
    const date = addDays(today, offset);
    const value = new Date(`${date}T12:00:00Z`);
    const dow = DOW[value.getUTCDay()]!;
    const dt = value.getUTCDate();
    const mon = MON[value.getUTCMonth()]!;
    return { date, offset, dow, dt, mon, month: MONTH_LONG[value.getUTCMonth()]!, year: value.getUTCFullYear(), l: offset === 0 ? "Today" : offset === 1 ? "Tomorrow" : `${dow} ${dt} ${mon}` };
}

/** ISO week number of a date. */
export function weekNumber(date: string): number {
    const value = new Date(`${date}T00:00:00Z`);
    const day = value.getUTCDay() || 7;
    value.setUTCDate(value.getUTCDate() + 4 - day);
    const yearStart = Date.UTC(value.getUTCFullYear(), 0, 1);
    return Math.ceil(((value.getTime() - yearStart) / 86_400_000 + 1) / 7);
}

/** 1170 → "7:30 pm". */
export const tl = (minutes: number) => {
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    return `${hours % 12 || 12}:${String(mins).padStart(2, "0")}${hours < 12 || hours === 24 ? " am" : " pm"}`;
};

export const money = (value: number) => `₹ ${Math.round(value).toLocaleString("en-IN")}`;

/** "+919845011223" → "+91 98450 11223". */
export function phoneLabel(phone: string | null): string {
    if (!phone) return "No phone";
    const digits = phone.replace(/\D/g, "");
    if (digits.length === 12 && digits.startsWith("91")) return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
    return phone;
}

/** "+919845011223" → "98450 11223" for the form field. */
export function phoneField(phone: string | null): string {
    if (!phone) return "";
    const digits = phone.replace(/\D/g, "");
    if (digits.length === 12 && digits.startsWith("91")) return `${digits.slice(2, 7)} ${digits.slice(7)}`;
    return phone;
}

export const STATUS_LABEL: Record<BookingStatus, string> = { pending: "Pending", booked: "Confirmed", arrived: "Arrived", seated: "Seated", left: "Left", cancelled: "Cancelled", no_show: "No-show" };
export const STATUS_FROM_LABEL = Object.fromEntries(Object.entries(STATUS_LABEL).map(([key, label]) => [label, key])) as Record<string, BookingStatus>;
export const STATUS_TONE: Record<BookingStatus, "primary" | "warning" | "success" | "neutral" | "danger"> = {
    booked: "primary",
    pending: "warning",
    arrived: "warning",
    seated: "success",
    left: "neutral",
    no_show: "danger",
    cancelled: "neutral",
};
/** Bookings that hold a table. */
export const ACTIVE: BookingStatus[] = ["pending", "booked", "arrived", "seated"];

export const STAGE_LABEL: Record<EnquiryStage, string> = { new: "New", replied: "Replied", quote_sent: "Quote sent", booked: "Booked", lost: "Lost" };
export const STAGE_TONE: Record<EnquiryStage, "primary" | "neutral" | "warning" | "success"> = { new: "primary", replied: "neutral", quote_sent: "warning", booked: "success", lost: "neutral" };
export const STAGES: EnquiryStage[] = ["new", "replied", "quote_sent", "booked", "lost"];

// Settings labels (the dialog shows the design's wording).
export const LUNCH_LABEL: Record<RvSettings["lunchSlot"], string> = { "12:00-16:00": "12:00 – 4:00 pm", "12:30-15:30": "12:30 – 3:30 pm", none: "No lunch bookings" };
export const EVENING_LABEL: Record<RvSettings["eveningSlot"], string> = { "18:00-23:00": "6:00 – 11:00 pm", "19:00-23:00": "7:00 – 11:00 pm", "18:30-22:30": "6:30 – 10:30 pm" };
export const REMINDER_LABEL: Record<RvSettings["reminder"], string> = { "2h": "2 hours before", "4h": "4 hours before", morning: "Morning of the day", none: "No reminder" };
export const NOSHOW_LABEL: Record<RvSettings["noShowRule"], string> = {
    deposit_after_2: "Ask for a deposit after 2 no-shows",
    block_after_3: "Block online booking after 3 no-shows",
    flag: "Just flag the guest",
};
