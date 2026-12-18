import { z } from "zod";
import { INVENTORY_UNITS } from "./inventory.js";

const quantitySchema = z.number().positive("Enter a quantity").max(1_000_000);
const costSchema = z.number().min(0).max(1_000_000);

/** "Add recipe": attach to a menu dish, or create the dish too. */
export const addRecipeSchema = z
  .object({
    menuItemId: z.uuid().optional(),
    newDish: z
      .object({
        name: z.string().trim().min(2, "Add a dish name").max(100),
        /** Rupees. */
        price: z.number().positive("Add a selling price").max(1_000_000),
        category: z.string().trim().min(1).max(60),
      })
      .optional(),
    ingredients: z
      .array(z.object({ inventoryItemId: z.uuid(), quantity: quantitySchema, unit: z.enum(INVENTORY_UNITS).optional() }))
      .min(1, "Add at least one ingredient with a quantity")
      .max(50),
  })
  .refine((data) => Boolean(data.menuItemId) !== Boolean(data.newDish), { message: "Pick a menu dish or add a new one", path: ["menuItemId"] });

/** "Create purchase order" from To buy (or Stock → Add to purchase order). */
export const createPurchaseOrderSchema = z.object({
  supplierId: z.uuid(),
  lines: z
    .array(z.object({ inventoryItemId: z.uuid(), quantity: quantitySchema, unitCost: costSchema }))
    .min(1, "Add at least one item")
    .max(100),
  /** "whatsapp": also open WhatsApp with the order for the supplier. */
  sendVia: z.enum(["whatsapp", "none"]).default("whatsapp"),
  notes: z.string().trim().max(300).optional(),
  /** "draft" saves without sending. */
  status: z.enum(["draft", "sent"]).default("sent"),
  expectedAt: z.iso.datetime({ offset: true }).nullable().optional(),
  paymentTerms: z.string().trim().min(1).max(60).optional(),
  gstPercent: z.number().min(0).max(28).default(5),
  source: z.enum(["manual", "suggested", "reorder", "standing"]).default("manual"),
});

/** "Restock suggested": add the suggested quantities as deliveries. */
export const restockSuggestedSchema = z.object({
  items: z.array(z.object({ inventoryItemId: z.uuid(), quantity: quantitySchema })).min(1).max(200),
});

export const stockExportQuerySchema = z.object({
  /** Comma-separated ingredient IDs; all when empty. */
  ids: z.string().max(20_000).optional(),
});

export type AddRecipeInput = z.infer<typeof addRecipeSchema>;
export type CreatePurchaseOrderInput = z.infer<typeof createPurchaseOrderSchema>;
export type RestockSuggestedInput = z.infer<typeof restockSuggestedSchema>;
