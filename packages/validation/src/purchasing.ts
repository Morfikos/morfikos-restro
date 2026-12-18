import { z } from "zod";
import { createPurchaseOrderSchema } from "./recipes-stock.js";

export const PO_ISSUES = ["short", "damaged", "wrong_item", "quality"] as const;
export const PAID_METHODS = ["upi", "bank", "cash", "cheque"] as const;
export const STANDING_REPEATS = ["daily", "weekdays", "mwf", "saturday"] as const;

export const purchaseOrderParamsSchema = z.object({ branchId: z.uuid(), orderId: z.uuid() });
export const standingOrderParamsSchema = z.object({ branchId: z.uuid(), standingId: z.uuid() });

/** Editing a draft (same fields as creating). */
export const updatePurchaseOrderSchema = createPurchaseOrderSchema;

/** "Receive goods": what arrived now, the billed price and any issue, per line. */
export const receivePurchaseOrderSchema = z.object({
  lines: z
    .array(
      z.object({
        lineId: z.uuid(),
        quantity: z.number().min(0).max(1_000_000),
        billedUnitCost: z.number().min(0).max(1_000_000).optional(),
        issue: z.enum(PO_ISSUES).nullable().optional(),
      }),
    )
    .min(1)
    .max(100),
  billUrl: z.string().trim().max(300).optional(),
});

export const markPaidSchema = z.object({
  method: z.enum(PAID_METHODS),
  ref: z.string().trim().max(60).optional(),
});

export const standingOrderSchema = z.object({
  supplierId: z.uuid(),
  inventoryItemId: z.uuid(),
  quantity: z.number().positive("Enter a quantity").max(1_000_000),
  repeat: z.enum(STANDING_REPEATS),
});

export const toggleStandingSchema = z.object({ active: z.boolean() });

export type ReceivePurchaseOrderInput = z.infer<typeof receivePurchaseOrderSchema>;
export type MarkPaidInput = z.infer<typeof markPaidSchema>;
export type StandingOrderInput = z.infer<typeof standingOrderSchema>;
