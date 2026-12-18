const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** Trials run on Indian time. */
const IST_OFFSET_MS = 330 * 60 * 1000;

/** The IST calendar date of a moment, as UTC fields. */
function istDate(value: string | Date): Date {
    return new Date(new Date(value).getTime() + IST_OFFSET_MS);
}

/**
 * "Sun, 6 Dec".
 *
 * @param value - ISO date or Date.
 * @param addDays - Days to add first.
 */
export function dayLabel(value: string | Date, addDays = 0): string {
    const date = istDate(value);
    date.setUTCDate(date.getUTCDate() + addDays);
    return `${DOW[date.getUTCDay()]}, ${date.getUTCDate()} ${MON[date.getUTCMonth()]}`;
}

/** "6 Dec". */
export function shortDay(value: string | Date, addDays = 0): string {
    const date = istDate(value);
    date.setUTCDate(date.getUTCDate() + addDays);
    return `${date.getUTCDate()} ${MON[date.getUTCMonth()]}`;
}

/** "₹ 2,499". */
export function rupees(amount: number): string {
    return `₹ ${Math.round(amount).toLocaleString("en-IN")}`;
}

/** "98450 12345" from 10 digits. */
export function spacedMobile(digits: string): string {
    return digits.length > 5 ? `${digits.slice(0, 5)} ${digits.slice(5)}` : digits;
}

/** "08:00" → "8:00 am". */
export function timeLabel(value: string): string {
    const [hours = 0, minutes = 0] = value.split(":").map(Number);
    const suffix = hours >= 12 ? "pm" : "am";
    const hour = hours % 12 === 0 ? 12 : hours % 12;
    return `${hour}:${String(minutes).padStart(2, "0")} ${suffix}`;
}

/** "8:00" → "8 am", for the short "Open hours" line. */
export function shortTime(value: string): string {
    const [hours = 0, minutes = 0] = value.split(":").map(Number);
    const suffix = hours >= 12 ? "pm" : "am";
    const hour = hours % 12 === 0 ? 12 : hours % 12;
    return minutes ? `${hour}:${String(minutes).padStart(2, "0")} ${suffix}` : `${hour} ${suffix}`;
}

/** Half-hour times for the "Opens at" / "Closes at" lists. */
export const TIME_OPTIONS = Array.from({ length: 48 }, (_, index) => {
    const value = `${String(Math.floor(index / 2)).padStart(2, "0")}:${index % 2 ? "30" : "00"}`;
    return { value, label: timeLabel(value) };
});

/** UPI handle → bank or app, to show whose UPI ID it is. */
const UPI_HANDLES: Record<string, string> = {
    okhdfcbank: "HDFC Bank",
    hdfcbank: "HDFC Bank",
    okaxis: "Axis Bank",
    axisbank: "Axis Bank",
    oksbi: "SBI",
    sbi: "SBI",
    okicici: "ICICI Bank",
    icici: "ICICI Bank",
    ybl: "PhonePe",
    ibl: "PhonePe",
    axl: "PhonePe",
    paytm: "Paytm",
    pthdfc: "Paytm",
    ptsbi: "Paytm",
    ptyes: "Paytm",
    ptaxis: "Paytm",
    upi: "BHIM",
    apl: "Amazon Pay",
    kotak: "Kotak Bank",
    yesbank: "Yes Bank",
    idfcbank: "IDFC First Bank",
    federal: "Federal Bank",
    indus: "IndusInd Bank",
    freecharge: "Freecharge",
    jupiteraxis: "Jupiter",
};

/** "HDFC Bank" for "cafe@okhdfcbank", or null for unknown handles. */
export function upiBankName(upiId: string): string | null {
    const handle = upiId.split("@")[1]?.toLowerCase();
    return handle ? (UPI_HANDLES[handle] ?? null) : null;
}
