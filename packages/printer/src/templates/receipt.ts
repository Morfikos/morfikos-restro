import { EscPosBuilder } from "../escpos/builder.js";

/** What a bill or tax invoice shows. Amounts are in paise. */
export interface BillPrintData {
  restaurant: { name: string; address: string; phone?: string | null; gstin: string; fssaiNo?: string | null };
  /** "Bill #12" or "Tax invoice SMB/26-27/00001". */
  title: string;
  where: string;
  orderNumber: string;
  customerName?: string | null;
  printedAt: Date;
  items: { quantity: number; name: string; amountPaise: number }[];
  subtotalPaise: number;
  discountPaise: number;
  serviceCharge?: { rate: number; amountPaise: number } | null;
  taxes: { rate: number; cgstPaise: number; sgstPaise: number }[];
  taxPaise: number;
  roundOffPaise: number;
  totalPaise: number;
  payments: { method: string; amountPaise: number; changePaise?: number | null }[];
  balanceDuePaise: number;
  /** Prints "CUSTOMER COPY" on top. */
  customerCopy?: boolean;
}

/**
 * Rupees with two decimals, e.g. "Rs.1,240.50".
 *
 * @param paise - The amount.
 * @returns The text.
 */
function money(paise: number): string {
  const sign = paise < 0 ? "-" : "";
  return `${sign}Rs.${(Math.abs(paise) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * Builds the guest's bill (or tax invoice once paid).
 *
 * @param data - The bill.
 * @param width - Characters per line.
 * @returns The ESC/POS bytes.
 */
export function buildBill(data: BillPrintData, width = 48): Buffer {
  const p = new EscPosBuilder(width);
  const r = data.restaurant;
  const when = data.printedAt.toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });

  p.align("center");
  if (data.customerCopy) p.line("CUSTOMER COPY");
  p.size("large").bold(true).line(r.name).size("normal").bold(false);
  p.line(r.address);
  p.line(`${r.phone ? `Ph ${r.phone} - ` : ""}GSTIN ${r.gstin}`);
  if (r.fssaiNo) p.line(`FSSAI ${r.fssaiNo}`);
  p.rule().bold(true).line(data.title).bold(false).align("left");
  p.pair(`${data.where}${data.customerName ? ` - ${data.customerName}` : ""}`, data.orderNumber);
  p.line(when).rule();

  for (const item of data.items) p.pair(`${item.quantity} x ${item.name}`, money(item.amountPaise));

  p.rule().pair("Subtotal", money(data.subtotalPaise));
  if (data.discountPaise > 0) p.pair("Discount", `-${money(data.discountPaise)}`);
  if (data.serviceCharge && data.serviceCharge.amountPaise > 0) p.pair(`Service charge ${data.serviceCharge.rate}%`, money(data.serviceCharge.amountPaise));

  if (data.taxes.length > 0) {
    for (const tax of data.taxes) {
      p.pair(`CGST ${tax.rate / 2}%`, money(tax.cgstPaise));
      p.pair(`SGST ${tax.rate / 2}%`, money(tax.sgstPaise));
    }
  } else {
    p.pair("GST", money(data.taxPaise));
  }

  if (data.roundOffPaise !== 0) p.pair("Round-off", money(data.roundOffPaise));
  p.rule().size("large").bold(true).pair("TOTAL", money(data.totalPaise), Math.floor(width / 2)).size("normal").bold(false);

  if (data.payments.length > 0) {
    p.rule();
    for (const payment of data.payments) {
      p.pair(`Paid - ${payment.method.toUpperCase()}`, money(payment.amountPaise));
      if (payment.changePaise) p.pair("  Change", money(payment.changePaise));
    }
  }

  if (data.balanceDuePaise > 0) p.bold(true).pair("Balance due", money(data.balanceDuePaise)).bold(false);

  return p.rule().align("center").line("Thank you, visit again!").cut().toBuffer();
}

/**
 * A short test page, to check a printer is set up.
 *
 * @param name - The printer's name.
 * @param width - Characters per line.
 * @returns The ESC/POS bytes.
 */
export function buildTestPage(name: string, width = 48): Buffer {
  return new EscPosBuilder(width)
    .align("center")
    .bold(true)
    .size("large")
    .line("Morfikos")
    .size("normal")
    .line("Printer test")
    .bold(false)
    .line(name)
    .rule()
    .line("If you can read this, the printer works.")
    .cut()
    .toBuffer();
}
