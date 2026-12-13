/**
 * Bill preview, calculated the same way as the API's billing module so the
 * numbers on screen match the printed bill before the bill exists.
 * All amounts are in paise.
 */

/** GST % on a service charge (restaurant services), as on the API. */
export const SERVICE_CHARGE_GST_RATE = 5;

/** A discount as the cashier typed it. */
export interface DiscountInput {
    type: "percentage" | "flat";
    /** Percent for "percentage", rupees for "flat". */
    value: number;
    reasonCode: string;
}

/** GST at one rate, split into CGST and SGST. */
export interface TaxLine {
    rate: number;
    cgstPaise: number;
    sgstPaise: number;
}

/** The preview totals. */
export interface BillTotals {
    subtotalPaise: number;
    discountPaise: number;
    serviceChargePaise: number;
    taxPaise: number;
    taxLines: TaxLine[];
    roundOffPaise: number;
    totalPaise: number;
}

/**
 * Rupees to paise.
 *
 * @param rupees - The amount in rupees.
 * @returns The amount in whole paise.
 */
export function toPaise(rupees: number): number {
    return Math.round(rupees * 100);
}

/**
 * Discount in paise for a subtotal (capped at the subtotal).
 *
 * @param discount - The discount, or null.
 * @param subtotalPaise - The bill subtotal.
 * @returns The discount in paise.
 */
export function discountPaise(discount: DiscountInput | null, subtotalPaise: number): number {
    if (!discount || !(discount.value > 0)) return 0;

    const amount = discount.type === "percentage" ? Math.round((subtotalPaise * Math.min(discount.value, 100)) / 100) : toPaise(discount.value);

    return Math.min(amount, subtotalPaise);
}

/**
 * Calculates the bill: the discount spread across lines by value (largest
 * remainder), GST per line after its share, service charge on the
 * discounted subtotal with its own GST, then rounding to the rupee.
 *
 * @param input - Lines (subtotal and GST rate each), discount, service charge and rounding.
 * @returns The totals in paise.
 */
export function calculateBill(input: {
    lines: { subtotalPaise: number; gstRate: number }[];
    discount: DiscountInput | null;
    serviceChargeRate: number;
    roundOff: boolean;
}): BillTotals {
    const subtotal = input.lines.reduce((sum, line) => sum + line.subtotalPaise, 0);
    const discount = discountPaise(input.discount, subtotal);

    const shares = input.lines.map((line) => {
        const exact = subtotal === 0 ? 0 : (discount * line.subtotalPaise) / subtotal;
        const floor = Math.floor(exact);
        return { line, share: floor, remainder: exact - floor };
    });

    let leftover = discount - shares.reduce((sum, entry) => sum + entry.share, 0);
    for (const entry of [...shares].sort((a, b) => b.remainder - a.remainder)) {
        if (leftover <= 0) break;
        entry.share += 1;
        leftover -= 1;
    }

    const taxByRate = new Map<number, number>();
    let tax = 0;

    for (const { line, share } of shares) {
        const lineTax = Math.round(((line.subtotalPaise - share) * line.gstRate) / 100);
        tax += lineTax;
        if (line.gstRate > 0) taxByRate.set(line.gstRate, (taxByRate.get(line.gstRate) ?? 0) + lineTax);
    }

    const serviceCharge = input.serviceChargeRate > 0 ? Math.round(((subtotal - discount) * input.serviceChargeRate) / 100) : 0;
    const serviceTax = Math.round((serviceCharge * SERVICE_CHARGE_GST_RATE) / 100);

    if (serviceCharge > 0) {
        tax += serviceTax;
        taxByRate.set(SERVICE_CHARGE_GST_RATE, (taxByRate.get(SERVICE_CHARGE_GST_RATE) ?? 0) + serviceTax);
    }

    const gross = subtotal - discount + serviceCharge + tax;
    const total = input.roundOff ? Math.round(gross / 100) * 100 : gross;

    return {
        subtotalPaise: subtotal,
        discountPaise: discount,
        serviceChargePaise: serviceCharge,
        taxPaise: tax,
        taxLines: [...taxByRate.entries()]
            .sort(([a], [b]) => a - b)
            .map(([rate, lineTax]) => {
                const cgst = Math.round(lineTax / 2);
                return { rate, cgstPaise: cgst, sgstPaise: lineTax - cgst };
            }),
        roundOffPaise: total - gross,
        totalPaise: total,
    };
}

/**
 * Formats paise as rupees: "₹ 1,240" or "₹ 1,240.50".
 *
 * @param paise - The amount in paise.
 * @param alwaysDecimals - Always show two decimals (for line prices).
 * @returns The formatted amount.
 */
export function rupees(paise: number, alwaysDecimals = false): string {
    const value = paise / 100;
    const whole = Number.isInteger(value);

    return `₹ ${Math.abs(value).toLocaleString("en-IN", {
        minimumFractionDigits: alwaysDecimals || !whole ? 2 : 0,
        maximumFractionDigits: 2,
    })}`;
}
