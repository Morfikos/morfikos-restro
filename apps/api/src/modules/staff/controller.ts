import type { FastifyReply, FastifyRequest } from "fastify";

import {
  acceptStaffInviteSchema,
  changeStaffRoleSchema,
  clockInSchema,
  createStaffRoleSchema,
  createStaffSchema,
  deactivateStaffSchema,
  openDrawerSchema,
  renameStaffRoleSchema,
  staffActivityQuerySchema,
  staffBoardQuerySchema,
  staffHoursQuerySchema,
  staffInviteParamsSchema,
  staffRoleParamsSchema,
  staffUserParamsSchema,
  updateStaffRoleLimitsSchema,
  updateStaffRolePermissionSchema,
  updateStaffSchema,
} from "@morfikos/validation";
import { z } from "zod";

import { getAuthContext, getOrganizationId } from "../../utils/auth-helpers.js";
import { toCsv } from "../../utils/csv.js";
import { ErrorCode } from "../../utils/error-codes.js";
import { sendError, sendSuccess } from "../../utils/response.js";
import { accessAllows, getStaffAccess, staffCan } from "./access.js";
import { AttendanceError, clockIn, clockOut, endBreak, getMyAttendance, startBreak } from "./attendance.js";
import { openCashDrawer } from "./drawer.js";
import {
  acceptStaffInvite,
  activateStaff,
  changeStaffRole,
  createStaff,
  createStaffRole,
  deactivateStaff,
  deleteStaffRole,
  exportStaffHours,
  getStaffBoard,
  getStaffHours,
  getStaffInvite,
  getStaffProfile,
  listStaffActivity,
  listStaffRoles,
  renameStaffRole,
  resetStaffPin,
  setStaffRoleLimits,
  setStaffRolePermission,
  StaffServiceError,
  updateStaff,
  type StaffActor,
} from "./service.js";

type Request = FastifyRequest<{ Params: Record<string, string>; Querystring: Record<string, string> }>;

const STAFF_ERROR_STATUS: Record<StaffServiceError["code"], number> = {
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  ROLE_NOT_FOUND: 404,
  ROLE_NOT_ASSIGNABLE: 403,
  BRANCH_ACCESS_DENIED: 403,
  PHONE_TAKEN: 409,
  CANNOT_MANAGE_SELF: 403,
  ROLE_IN_USE: 409,
  ROLE_NAME_TAKEN: 409,
  INVITE_INVALID: 410,
};

const ATTENDANCE_ERROR_STATUS: Record<AttendanceError["code"], number> = {
  BRANCH_ACCESS_DENIED: 403,
  ALREADY_CLOCKED_IN: 409,
  NOT_CLOCKED_IN: 409,
  ON_BREAK: 409,
  NOT_ON_BREAK: 409,
};

/**
 * The signed-in user with their organization, or null after a 401/403.
 */
function actorOf(request: FastifyRequest, reply: FastifyReply): StaffActor | null {
  const context = getAuthContext(request);
  if (!context) {
    sendError(reply, 401, "Authentication required", ErrorCode.UNAUTHENTICATED);
    return null;
  }
  const organizationId = getOrganizationId(request);
  if (!organizationId) {
    sendError(reply, 403, "No organization selected", ErrorCode.FORBIDDEN);
    return null;
  }
  return { userId: context.userId, role: context.role, organizationId, branchIds: context.branchIds };
}

/** Parses input or sends a 400. */
function parsed<T>(reply: FastifyReply, result: { success: true; data: T } | { success: false; error: { issues: { message: string }[] } }): T | null {
  if (!result.success) {
    sendError(reply, 400, result.error.issues[0]?.message ?? "Invalid request", ErrorCode.VALIDATION_ERROR);
    return null;
  }
  return result.data;
}

/** Runs the work and maps staff and attendance errors to responses. */
async function run(request: FastifyRequest, reply: FastifyReply, work: () => Promise<[number, string, unknown] | null>, notFound = "Staff member not found") {
  try {
    const result = await work();
    if (result === null) return sendError(reply, 404, notFound, "NOT_FOUND");
    return sendSuccess(reply, result[0], result[1], result[2]);
  } catch (error: unknown) {
    if (error instanceof StaffServiceError) return sendError(reply, STAFF_ERROR_STATUS[error.code], error.message, error.code);
    if (error instanceof AttendanceError) return sendError(reply, ATTENDANCE_ERROR_STATUS[error.code], error.message, error.code);
    request.log.error({ err: error }, "Staff request failed");
    return sendError(reply, 500, "Something went wrong. Please try again.", "INTERNAL_ERROR");
  }
}

/** Throws unless the actor may export data. */
async function assertExport(actor: StaffActor) {
  if (!(await staffCan(actor, "staff.data.export"))) throw new StaffServiceError("FORBIDDEN", "Your role can't export data");
}

// ─── People ─────────────────────────────────────────────────────────────

export async function getStaffBoardController(request: Request, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  if (!actor) return;
  const query = parsed(reply, staffBoardQuerySchema.safeParse(request.query));
  if (!query) return;
  return run(request, reply, async () => [200, "Staff loaded", await getStaffBoard(actor, query.branchId)]);
}

export async function getStaffProfileController(request: Request, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  if (!actor) return;
  const params = parsed(reply, staffUserParamsSchema.safeParse(request.params));
  if (!params) return;
  return run(request, reply, async () => {
    const profile = await getStaffProfile(actor, params.userId);
    return profile ? [200, "Profile loaded", profile] : null;
  });
}

export async function createStaffController(request: Request, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  if (!actor) return;
  const body = parsed(reply, createStaffSchema.safeParse(request.body));
  if (!body) return;
  return run(request, reply, async () => [201, body.pinMode === "invite" ? "Staff added. Send them the invite." : "Staff added", await createStaff(actor, body)]);
}

export async function updateStaffController(request: Request, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  if (!actor) return;
  const params = parsed(reply, staffUserParamsSchema.safeParse(request.params));
  const body = params && parsed(reply, updateStaffSchema.safeParse(request.body));
  if (!params || !body) return;
  return run(request, reply, async () => {
    const profile = await updateStaff(actor, params.userId, body);
    return profile ? [200, "Changes saved", profile] : null;
  });
}

export async function changeStaffRoleController(request: Request, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  if (!actor) return;
  const params = parsed(reply, staffUserParamsSchema.safeParse(request.params));
  const body = params && parsed(reply, changeStaffRoleSchema.safeParse(request.body));
  if (!params || !body) return;
  return run(request, reply, async () => {
    const profile = await changeStaffRole(actor, params.userId, body.roleId);
    return profile ? [200, "Role changed", profile] : null;
  });
}

export async function resetStaffPinController(request: Request, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  if (!actor) return;
  const params = parsed(reply, staffUserParamsSchema.safeParse(request.params));
  if (!params) return;
  return run(request, reply, async () => {
    const links = await resetStaffPin(actor, params.userId);
    return links ? [200, "PIN reset", links] : null;
  });
}

export async function deactivateStaffController(request: Request, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  if (!actor) return;
  const params = parsed(reply, staffUserParamsSchema.safeParse(request.params));
  const body = params && parsed(reply, deactivateStaffSchema.safeParse(request.body ?? {}));
  if (!params || !body) return;
  return run(request, reply, async () => {
    const result = await deactivateStaff(actor, params.userId, body.reason);
    return result ? [200, "Deactivated", result] : null;
  });
}

export async function activateStaffController(request: Request, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  if (!actor) return;
  const params = parsed(reply, staffUserParamsSchema.safeParse(request.params));
  if (!params) return;
  return run(request, reply, async () => {
    const result = await activateStaff(actor, params.userId);
    return result ? [200, "Reactivated", result] : null;
  });
}

// ─── Roles & limits ─────────────────────────────────────────────────────

export async function listStaffRolesController(request: Request, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  if (!actor) return;
  return run(request, reply, async () => [200, "Roles loaded", await listStaffRoles(actor)]);
}

export async function createStaffRoleController(request: Request, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  if (!actor) return;
  const body = parsed(reply, createStaffRoleSchema.safeParse(request.body));
  if (!body) return;
  return run(request, reply, async () => [201, "Role created", await createStaffRole(actor, body)]);
}

export async function setStaffRolePermissionController(request: Request, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  if (!actor) return;
  const params = parsed(reply, staffRoleParamsSchema.safeParse(request.params));
  const body = params && parsed(reply, updateStaffRolePermissionSchema.safeParse(request.body));
  if (!params || !body) return;
  return run(request, reply, async () => [200, "Permission saved", await setStaffRolePermission(actor, params.roleId, body.permission, body.allowed)]);
}

export async function setStaffRoleLimitsController(request: Request, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  if (!actor) return;
  const params = parsed(reply, staffRoleParamsSchema.safeParse(request.params));
  const body = params && parsed(reply, updateStaffRoleLimitsSchema.safeParse(request.body));
  if (!params || !body) return;
  return run(request, reply, async () => [200, "Limits saved", await setStaffRoleLimits(actor, params.roleId, body)]);
}

export async function renameStaffRoleController(request: Request, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  if (!actor) return;
  const params = parsed(reply, staffRoleParamsSchema.safeParse(request.params));
  const body = params && parsed(reply, renameStaffRoleSchema.safeParse(request.body));
  if (!params || !body) return;
  return run(request, reply, async () => [200, "Role renamed", await renameStaffRole(actor, params.roleId, body.name)]);
}

export async function deleteStaffRoleController(request: Request, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  if (!actor) return;
  const params = parsed(reply, staffRoleParamsSchema.safeParse(request.params));
  if (!params) return;
  return run(request, reply, async () => [200, "Role deleted", await deleteStaffRole(actor, params.roleId)]);
}

// ─── Activity and hours ─────────────────────────────────────────────────

export async function listStaffActivityController(request: Request, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  if (!actor) return;
  const query = parsed(reply, staffActivityQuerySchema.safeParse(request.query));
  if (!query) return;
  return run(request, reply, async () => [200, "Activity loaded", await listStaffActivity(actor, query.limit, query.kind)]);
}

export async function exportStaffActivityController(request: Request, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  if (!actor) return;
  try {
    await assertExport(actor);
    const entries = await listStaffActivity(actor, 5000);
    const csv = toCsv(entries, [
      { header: "When", value: (entry) => entry.createdAt.toISOString() },
      { header: "What", value: (entry) => entry.message },
      { header: "By", value: (entry) => entry.actorName },
      { header: "Kind", value: (entry) => entry.kind },
    ]);
    return reply
      .header("Content-Type", "text/csv; charset=utf-8")
      .header("Content-Disposition", `attachment; filename="staff-activity-${new Date().toISOString().slice(0, 10)}.csv"`)
      .send(`﻿${csv}`);
  } catch (error: unknown) {
    if (error instanceof StaffServiceError) return sendError(reply, STAFF_ERROR_STATUS[error.code], error.message, error.code);
    request.log.error({ err: error }, "Activity export failed");
    return sendError(reply, 500, "Couldn't export the log", "INTERNAL_ERROR");
  }
}

export async function getStaffHoursController(request: Request, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  if (!actor) return;
  const query = parsed(reply, staffHoursQuerySchema.safeParse(request.query));
  if (!query) return;
  return run(request, reply, async () => [200, "Hours loaded", await getStaffHours(actor, query.branchId, query.weekStart)]);
}

export async function exportStaffHoursController(request: Request, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  if (!actor) return;
  const query = parsed(reply, staffHoursQuerySchema.safeParse(request.query));
  if (!query) return;
  try {
    await assertExport(actor);
    const file = await exportStaffHours(actor, query.branchId, query.weekStart);
    return reply
      .header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .header("Content-Disposition", `attachment; filename="staff-hours-${file.weekStart}.xlsx"`)
      .header("X-Staff-Count", String(file.people))
      .send(file.buffer);
  } catch (error: unknown) {
    if (error instanceof StaffServiceError) return sendError(reply, STAFF_ERROR_STATUS[error.code], error.message, error.code);
    request.log.error({ err: error }, "Hours export failed");
    return sendError(reply, 500, "Couldn't export hours", "INTERNAL_ERROR");
  }
}

// ─── Me: access and clock-in ────────────────────────────────────────────

export async function getMyAccessController(request: Request, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  if (!actor) return;
  return run(request, reply, async () => {
    const access = await getStaffAccess(actor);
    return [
      200,
      "Access loaded",
      {
        isOwner: access.isOwner,
        role: { id: access.roleId, key: access.roleKey, name: access.roleName },
        permissions: [...access.permissions].filter((permission) => accessAllows(access, permission)),
        features: [...access.features],
        limits: {
          discountLimit: access.limits.discountLimitPaise === null ? null : access.limits.discountLimitPaise / 100,
          refundLimit: access.limits.refundLimitPaise === null ? null : access.limits.refundLimitPaise / 100,
          voidsPerShift: access.limits.voidsPerShift,
          drawerOpensPerShift: access.limits.drawerOpensPerShift,
        },
      },
    ];
  });
}

export async function getMyAttendanceController(request: Request, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  if (!actor) return;
  return run(request, reply, async () => [200, "Attendance loaded", await getMyAttendance(actor)]);
}

export async function clockInController(request: Request, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  if (!actor) return;
  const body = parsed(reply, clockInSchema.safeParse(request.body));
  if (!body) return;
  return run(request, reply, async () => [200, "Clocked in", await clockIn(actor, body.branchId)]);
}

export async function startBreakController(request: Request, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  if (!actor) return;
  return run(request, reply, async () => [200, "Break started", await startBreak(actor)]);
}

export async function endBreakController(request: Request, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  if (!actor) return;
  return run(request, reply, async () => [200, "Break ended", await endBreak(actor)]);
}

export async function clockOutController(request: Request, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  if (!actor) return;
  return run(request, reply, async () => [200, "Clocked out", await clockOut(actor)]);
}

// ─── Cash drawer ────────────────────────────────────────────────────────

export async function openDrawerController(request: Request, reply: FastifyReply) {
  const actor = actorOf(request, reply);
  if (!actor) return;
  const params = parsed(reply, z.object({ branchId: z.uuid() }).safeParse(request.params));
  const body = params && parsed(reply, openDrawerSchema.safeParse(request.body ?? {}));
  if (!params || !body) return;
  return run(request, reply, async () => [200, "Drawer opened", await openCashDrawer(actor, actor.branchIds, params.branchId, body)]);
}

// ─── Invites (public) ───────────────────────────────────────────────────

export async function getStaffInviteController(request: Request, reply: FastifyReply) {
  const params = parsed(reply, staffInviteParamsSchema.safeParse(request.params));
  if (!params) return;
  return run(request, reply, async () => [200, "Invite loaded", await getStaffInvite(params.token)]);
}

export async function acceptStaffInviteController(request: Request, reply: FastifyReply) {
  const params = parsed(reply, staffInviteParamsSchema.safeParse(request.params));
  const body = params && parsed(reply, acceptStaffInviteSchema.safeParse(request.body));
  if (!params || !body) return;
  return run(request, reply, async () => [200, "PIN set. You can sign in now.", await acceptStaffInvite(params.token, body.pin)]);
}
