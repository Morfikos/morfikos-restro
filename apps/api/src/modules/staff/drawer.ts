import { createPrismaClient } from "@morfikos/database";
import type { OpenDrawerInput } from "@morfikos/validation";

import { accessAllows, currentShiftStart, findPinApprover, getStaffAccess, logStaffActivity, type AccessActor } from "./access.js";
import { StaffServiceError } from "./service.js";

const prisma = createPrismaClient();

/**
 * Opens the cash drawer without a sale. Allowed when the role has the
 * permission and is under its drawer-opens-per-shift limit; otherwise a
 * manager's PIN is needed. Every opening is logged.
 *
 * @param actor - The signed-in person.
 * @param branchIds - Outlets they can access.
 * @param branchId - The outlet.
 * @param input - Reason and an optional manager PIN.
 * @returns Who approved and how many openings this shift.
 */
export async function openCashDrawer(actor: AccessActor, branchIds: string[], branchId: string, input: OpenDrawerInput) {
  if (!branchIds.includes(branchId)) throw new StaffServiceError("BRANCH_ACCESS_DENIED", "You can't use this outlet's drawer");

  const access = await getStaffAccess(actor);
  const since = await currentShiftStart(actor.userId);
  const opens = await prisma.staffActivity.count({ where: { organizationId: actor.organizationId, actorId: actor.userId, kind: "cash", createdAt: { gte: since } } });
  const allowed = accessAllows(access, "staff.cash.drawer_open");
  const limit = access.limits.drawerOpensPerShift;
  const underLimit = limit === null || opens < limit;

  let approvedBy: string | null = null;
  if (!allowed || !underLimit) {
    if (!input.managerPin) {
      throw new StaffServiceError(
        "FORBIDDEN",
        !allowed ? "Opening the drawer without a sale needs a manager's PIN" : `You've used your ${limit} drawer ${limit === 1 ? "opening" : "openings"} this shift. A manager's PIN is needed.`,
      );
    }
    approvedBy = await findPinApprover(actor.organizationId, input.managerPin, "staff.cash.drawer_open");
    if (!approvedBy) throw new StaffServiceError("FORBIDDEN", "Wrong manager PIN");
  }

  const approver = approvedBy ? await prisma.user.findUnique({ where: { id: approvedBy }, select: { name: true } }) : null;
  await logStaffActivity({
    organizationId: actor.organizationId,
    actorId: actor.userId,
    branchId,
    kind: "cash",
    message: `Opened cash drawer without a sale${input.reason ? ` · ${input.reason}` : ""}${approver ? ` · approved by ${approver.name}` : ""}`,
    meta: { approvedBy },
  });

  return { approvedBy: approver?.name ?? null, opensThisShift: opens + 1, limit };
}
