import type { FastifyReply, FastifyRequest } from "fastify";
import type { StaffPermission } from "@morfikos/validation";

import { getAuthContext, getOrganizationId } from "../../utils/auth-helpers.js";
import { ErrorCode } from "../../utils/error-codes.js";
import { sendError } from "../../utils/response.js";
import { accessAllows, getStaffAccess, PERMISSION_LABEL } from "./access.js";

declare module "fastify" {
  interface FastifyRequest {
    /** Set when a staff permission allowed this request (lets non-managers through role-only checks). */
    staffGranted?: boolean;
  }
}

/**
 * A preHandler (after `authenticate`) that lets the request through only
 * when the person's role allows the permission. Owners always pass.
 *
 * @param pick - The permission needed, or a function choosing it from the request
 *   (return null to skip the check).
 */
export function requireStaffPermission(pick: StaffPermission | ((request: FastifyRequest) => StaffPermission | null | Promise<StaffPermission | null>)) {
  return async function staffPermissionGuard(request: FastifyRequest, reply: FastifyReply) {
    const context = getAuthContext(request);
    const organizationId = getOrganizationId(request);
    if (!context || !organizationId) return; // authenticate / the controller answer this.

    const permission = typeof pick === "function" ? await pick(request) : pick;
    if (permission === null) return;

    const access = await getStaffAccess({ userId: context.userId, role: context.role, organizationId });
    if (!accessAllows(access, permission)) {
      return sendError(reply, 403, `Your role (${access.roleName}) can't ${PERMISSION_LABEL[permission]}. Ask the owner to allow it on the Staff page.`, ErrorCode.FORBIDDEN);
    }
    request.staffGranted = true;
  };
}
