import type { FastifyInstance } from "fastify";

import { authenticate } from "../../middleware/authenticate.js";
import {
  acceptStaffInviteController,
  activateStaffController,
  changeStaffRoleController,
  clockInController,
  clockOutController,
  createStaffController,
  createStaffRoleController,
  deactivateStaffController,
  deleteStaffRoleController,
  endBreakController,
  exportStaffActivityController,
  exportStaffHoursController,
  getMyAccessController,
  getMyAttendanceController,
  getStaffBoardController,
  getStaffHoursController,
  getStaffInviteController,
  getStaffProfileController,
  listStaffActivityController,
  listStaffRolesController,
  openDrawerController,
  renameStaffRoleController,
  resetStaffPinController,
  setStaffRoleLimitsController,
  setStaffRolePermissionController,
  startBreakController,
  updateStaffController,
} from "./controller.js";

type StaffRoute = { Params: Record<string, string>; Querystring: Record<string, string> };

const auth = { preHandler: authenticate };
const BASE = "/api/v1/staff";

/**
 * Registers the Staff, roles & limits routes: people, roles and limits,
 * activity, hours, clock-in, the no-sale drawer and staff invites.
 *
 * @param app - Fastify application instance.
 */
export async function staffRoutes(app: FastifyInstance) {
  // People
  app.get<StaffRoute>(`${BASE}/board`, auth, getStaffBoardController);
  app.post<StaffRoute>(`${BASE}/people`, auth, createStaffController);
  app.get<StaffRoute>(`${BASE}/people/:userId`, auth, getStaffProfileController);
  app.put<StaffRoute>(`${BASE}/people/:userId`, auth, updateStaffController);
  app.put<StaffRoute>(`${BASE}/people/:userId/role`, auth, changeStaffRoleController);
  app.post<StaffRoute>(`${BASE}/people/:userId/reset-pin`, auth, resetStaffPinController);
  app.post<StaffRoute>(`${BASE}/people/:userId/deactivate`, auth, deactivateStaffController);
  app.post<StaffRoute>(`${BASE}/people/:userId/activate`, auth, activateStaffController);

  // Roles & limits
  app.get<StaffRoute>(`${BASE}/roles`, auth, listStaffRolesController);
  app.post<StaffRoute>(`${BASE}/roles`, auth, createStaffRoleController);
  app.put<StaffRoute>(`${BASE}/roles/:roleId`, auth, renameStaffRoleController);
  app.delete<StaffRoute>(`${BASE}/roles/:roleId`, auth, deleteStaffRoleController);
  app.put<StaffRoute>(`${BASE}/roles/:roleId/permissions`, auth, setStaffRolePermissionController);
  app.put<StaffRoute>(`${BASE}/roles/:roleId/limits`, auth, setStaffRoleLimitsController);

  // Activity and hours
  app.get<StaffRoute>(`${BASE}/activity`, auth, listStaffActivityController);
  app.get<StaffRoute>(`${BASE}/activity/export`, auth, exportStaffActivityController);
  app.get<StaffRoute>(`${BASE}/hours`, auth, getStaffHoursController);
  app.get<StaffRoute>(`${BASE}/hours/export`, auth, exportStaffHoursController);

  // The signed-in person: access, clock in/out and breaks
  app.get<StaffRoute>(`${BASE}/me/access`, auth, getMyAccessController);
  app.get<StaffRoute>(`${BASE}/me/attendance`, auth, getMyAttendanceController);
  app.post<StaffRoute>(`${BASE}/me/clock-in`, auth, clockInController);
  app.post<StaffRoute>(`${BASE}/me/break/start`, auth, startBreakController);
  app.post<StaffRoute>(`${BASE}/me/break/end`, auth, endBreakController);
  app.post<StaffRoute>(`${BASE}/me/clock-out`, auth, clockOutController);

  // Cash drawer without a sale
  app.post<StaffRoute>("/api/v1/branches/:branchId/drawer/open", auth, openDrawerController);

  // Invites (no sign-in: the link is the key)
  app.get<StaffRoute>("/api/v1/public/staff-invites/:token", getStaffInviteController);
  app.post<StaffRoute>("/api/v1/public/staff-invites/:token", acceptStaffInviteController);
}
