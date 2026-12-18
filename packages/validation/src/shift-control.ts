import { z } from "zod";

/** Kinds of "Ask manager" requests. */
export const APPROVAL_KINDS = ["discount", "refund", "void", "comp"] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];

const reasonSchema = z.string().trim().min(2, "Add a short reason").max(300);
const paiseSchema = z.number().int().min(1).max(100_000_000);

/** A staff member asks the manager on duty to approve something. */
export const createApprovalSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("discount"),
    branchId: z.uuid(),
    billId: z.uuid(),
    discount: z.object({
      type: z.enum(["percentage", "flat"]),
      /** Percent, or paise for flat. */
      value: z.number().min(0).max(100_000_000),
      reasonCode: z.string().trim().max(60).optional(),
    }),
    reason: reasonSchema,
  }),
  z.object({
    kind: z.literal("refund"),
    branchId: z.uuid(),
    invoiceId: z.uuid(),
    amountPaise: paiseSchema,
    reason: reasonSchema,
  }),
  z.object({
    kind: z.enum(["void", "comp"]),
    branchId: z.uuid(),
    orderId: z.uuid(),
    itemId: z.uuid(),
    reason: reasonSchema,
  }),
]);

export const approvalParamsSchema = z.object({ approvalId: z.uuid() });
export const decideApprovalSchema = z.object({ note: z.string().trim().max(300).optional() });

export const shiftBranchParamsSchema = z.object({ branchId: z.uuid() });

export const sendStaffMessageSchema = z.object({
  toUserId: z.uuid(),
  text: z.string().trim().min(1, "Write a message").max(500),
  kind: z.enum(["message", "call"]).default("message"),
  orderId: z.uuid().optional(),
  tableId: z.uuid().optional(),
});

export const staffMessageParamsSchema = z.object({ messageId: z.uuid() });

/** Point a waiter at a section: one floor, or every floor ("all"). */
export const setSectionSchema = z.object({
  userId: z.uuid(),
  section: z.union([z.uuid(), z.literal("all")]),
});

/** Move all tables of one waiter to another (cover a late or absent waiter). */
export const coverWaiterSchema = z.object({
  fromUserId: z.uuid(),
  toUserId: z.uuid(),
});

export const staffBreakSchema = z.object({
  userId: z.uuid(),
  action: z.enum(["start", "end"]),
});

export const cashCountSchema = z.object({ countedPaise: z.number().int().min(0).max(100_000_000) });

export const handoverNoteSchema = z.object({ text: z.string().trim().min(2, "Write the note").max(500) });
export const handoverNoteParamsSchema = z.object({ branchId: z.uuid(), noteId: z.uuid() });

export const salesTargetSchema = z.object({ targetPaise: z.number().int().min(0).max(1_000_000_000) });

export const rushOrderParamsSchema = z.object({ branchId: z.uuid(), orderId: z.uuid() });

export const closeDaySchema = z.object({
  /** Final count per open cash drawer (cashier shift). */
  counts: z.array(z.object({ shiftId: z.uuid(), countedPaise: z.number().int().min(0).max(100_000_000) })).max(20).default([]),
  note: z.string().trim().max(500).optional(),
});

export type CreateApprovalInput = z.infer<typeof createApprovalSchema>;
export type SendStaffMessageInput = z.infer<typeof sendStaffMessageSchema>;
export type SetSectionInput = z.infer<typeof setSectionSchema>;
export type CloseDayInput = z.infer<typeof closeDaySchema>;
