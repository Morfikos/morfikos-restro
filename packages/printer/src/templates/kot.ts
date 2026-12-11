import { EscPosBuilder } from "../escpos/builder.js";

/** What a KOT slip shows. */
export interface KotPrintData {
  kotNumber: number;
  orderNumber: string;
  /** "Table T2" or "Takeaway · Riya". */
  where: string;
  printedAt: Date;
  by: string;
  items: { quantity: number; name: string; detail?: string | null; note?: string | null }[];
  orderNote?: string | null;
  allergyNote?: string | null;
}

/**
 * Builds a kitchen order ticket.
 *
 * @param data - The KOT.
 * @param width - Characters per line.
 * @returns The ESC/POS bytes.
 */
export function buildKot(data: KotPrintData, width = 48): Buffer {
  const p = new EscPosBuilder(width);
  const time = data.printedAt.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });

  p.align("center").size("large").bold(true).line(`KOT #${data.kotNumber}`).size("normal").line(data.where).bold(false);
  p.line(`${data.orderNumber} - ${time} - ${data.by}`).align("left").rule();

  for (const item of data.items) {
    p.bold(true).size("large").line(`${item.quantity} x ${item.name}`).size("normal").bold(false);
    if (item.detail) p.line(`   ${item.detail}`);
    if (item.note) p.line(`   >> ${item.note}`);
  }

  p.rule();
  if (data.allergyNote) p.bold(true).line(`ALLERGY: ${data.allergyNote}`).bold(false);
  if (data.orderNote) p.line(`Note: ${data.orderNote}`);

  return p.cut().toBuffer();
}
