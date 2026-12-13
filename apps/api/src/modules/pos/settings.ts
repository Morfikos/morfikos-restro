import { z } from "zod";

/** A thermal printer on the café's network (raw TCP, usually port 9100). */
export const posPrinterSchema = z.object({
  id: z.uuid(),
  name: z.string().trim().min(1).max(40),
  /** IP address or host name on the local network. */
  host: z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9.-]+$/, "Enter an IP address like 192.168.1.50"),
  port: z.number().int().min(1).max(65535),
  /** Characters per line: 48 for 80 mm paper, 32 for 58 mm. */
  width: z.union([z.literal(48), z.literal(32)]),
});

export type PosPrinter = z.infer<typeof posPrinterSchema>;

/**
 * POS counter settings of a branch. They live under `pos` in the branch's
 * `settings` JSON, so they need no table of their own.
 */
export const posSettingsSchema = z.object({
  /** Print the KOT as soon as items are sent to the kitchen. */
  autoPrintKot: z.boolean(),
  /** Print a second (customer) copy of every bill. */
  printCustomerCopy: z.boolean(),
  /** Takeaway/parcel orders need the guest's phone (to send the bill). */
  phoneRequiredForParcel: z.boolean(),
  /** Round bill totals to the nearest rupee. */
  roundOff: z.boolean(),
  /** GST % for custom (off-menu) items. */
  customItemGstRate: z.number().min(0).max(28),
  /** Service charge % offered on dine-in bills; 0 turns it off. */
  serviceChargeRate: z.number().min(0).max(20),
  /** Where bills and KOTs print: "browser" (this device) or a printer's ID. */
  billPrinter: z.string().min(1).max(64),
  /** The branch's network printers. */
  printers: z.array(posPrinterSchema).max(10),
});

export type PosSettings = z.infer<typeof posSettingsSchema>;

/** Settings until the owner changes them. */
export const DEFAULT_POS_SETTINGS: PosSettings = {
  autoPrintKot: true,
  printCustomerCopy: false,
  phoneRequiredForParcel: false,
  roundOff: true,
  customItemGstRate: 5,
  serviceChargeRate: 5,
  billPrinter: "browser",
  printers: [],
};

/** GST % charged on a service charge (restaurant services). */
export const SERVICE_CHARGE_GST_RATE = 5;

/**
 * Reads a branch's POS settings, filling in defaults for anything missing
 * or invalid.
 *
 * @param branchSettings - The branch's `settings` JSON.
 * @returns The complete POS settings.
 */
export function readPosSettings(branchSettings: unknown): PosSettings {
  const stored =
    typeof branchSettings === "object" && branchSettings !== null && "pos" in branchSettings
      ? (branchSettings as { pos: unknown }).pos
      : undefined;

  const result: PosSettings = { ...DEFAULT_POS_SETTINGS, printers: [] };

  if (typeof stored !== "object" || stored === null) {
    return result;
  }

  // Keep each stored value that is still valid on its own.
  for (const key of Object.keys(DEFAULT_POS_SETTINGS) as (keyof PosSettings)[]) {
    const parsed = posSettingsSchema.shape[key].safeParse((stored as Record<string, unknown>)[key]);

    if (parsed.success) {
      (result as Record<string, unknown>)[key] = parsed.data;
    }
  }

  // A deleted printer can't stay selected.
  if (result.billPrinter !== "browser" && !result.printers.some((printer) => printer.id === result.billPrinter)) {
    result.billPrinter = "browser";
  }

  return result;
}
