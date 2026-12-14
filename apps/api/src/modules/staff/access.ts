import { createPrismaClient } from "@morfikos/database";
import { verifyPassword, type UserRole } from "@morfikos/auth";
import { STAFF_FEATURES, STAFF_PERMISSIONS, type StaffFeature, type StaffPermission, type StaffRoleKey } from "@morfikos/validation";

const prisma = createPrismaClient();

/** A signed-in user, as the modules pass it around. */
export interface AccessActor {
  userId: string;
  role: UserRole;
  organizationId: string;
}

/** Limits per bill / per shift, in paise and counts. Null = no limit. */
export interface StaffLimits {
  discountLimitPaise: number | null;
  refundLimitPaise: number | null;
  voidsPerShift: number | null;
  drawerOpensPerShift: number | null;
}

/** What one person can do right now. */
export interface StaffAccess {
  /** Owners (and platform admins) can do everything. */
  isOwner: boolean;
  roleId: string | null;
  roleKey: StaffRoleKey | null;
  roleName: string;
  permissions: Set<StaffPermission>;
  features: Set<StaffFeature>;
  limits: StaffLimits;
}

/** Built-in roles every organization starts with (from the design). */
export const BUILT_IN_ROLES: Record<
  StaffRoleKey,
  { name: string; description: string; baseRole: UserRole; sortOrder: number; permissions: StaffPermission[]; features: StaffFeature[]; limits: StaffLimits }
> = {
  manager: {
    name: "Manager",
    description: "Runs the floor and approves",
    baseRole: "manager",
    sortOrder: 1,
    permissions: [...STAFF_PERMISSIONS],
    features: [...STAFF_FEATURES],
    limits: { discountLimitPaise: null, refundLimitPaise: null, voidsPerShift: null, drawerOpensPerShift: null },
  },
  cashier: {
    name: "Cashier",
    description: "Orders, bills and redemptions",
    baseRole: "staff",
    sortOrder: 2,
    permissions: ["staff.orders.take", "staff.tables.move_merge", "staff.money.discount", "staff.shift.close", "staff.menu.sold_out"],
    features: ["pos_billing", "live_orders", "guest_calls", "menu_edit"],
    limits: { discountLimitPaise: 20_000, refundLimitPaise: 0, voidsPerShift: 0, drawerOpensPerShift: 1 },
  },
  waiter: {
    name: "Waiter",
    description: "Tables, orders and guest calls",
    baseRole: "waiter",
    sortOrder: 3,
    permissions: ["staff.orders.take", "staff.tables.move_merge"],
    features: ["live_orders", "guest_calls", "tables_qr", "menu_edit"],
    limits: { discountLimitPaise: 0, refundLimitPaise: 0, voidsPerShift: 0, drawerOpensPerShift: 0 },
  },
  kitchen: {
    name: "Kitchen",
    description: "Kitchen display only",
    baseRole: "staff",
    sortOrder: 4,
    permissions: ["staff.menu.sold_out"],
    features: ["kds", "kitchen_tasks", "stock", "menu_edit"],
    limits: { discountLimitPaise: 0, refundLimitPaise: 0, voidsPerShift: 0, drawerOpensPerShift: 0 },
  },
};

/** Which built-in role existing accounts get, by their login role. */
const DEFAULT_ROLE_FOR_LOGIN_ROLE: Partial<Record<UserRole, StaffRoleKey>> = {
  manager: "manager",
  waiter: "waiter",
  staff: "cashier",
};

/**
 * Feature a permission also needs. A person's feature toggles can only
 * narrow what their role allows.
 */
const FEATURE_FOR_PERMISSION: Partial<Record<StaffPermission, StaffFeature>> = {
  "staff.orders.void_after_kot": "void_fired",
  "staff.menu.edit": "menu_edit",
  "staff.menu.sold_out": "menu_edit",
  "staff.reports.view": "reports",
  "staff.data.export": "reports",
};

/** Features a role gets when it is created: built-in defaults, or what its permissions imply. */
export function defaultFeaturesForRole(role: { key: string | null; baseRole: UserRole | null; permissions: string[] }): StaffFeature[] {
  if (role.key && role.key in BUILT_IN_ROLES) {
    return BUILT_IN_ROLES[role.key as StaffRoleKey].features;
  }

  const fromBase = role.baseRole === "manager" ? BUILT_IN_ROLES.manager : role.baseRole === "waiter" ? BUILT_IN_ROLES.waiter : BUILT_IN_ROLES.cashier;
  return fromBase.features;
}

/** Roles checked recently, per organization (so setup runs once). */
const setUpOrganizations = new Set<string>();

/**
 * Creates the four built-in staff roles for an organization if missing,
 * and gives existing staff without a job role the one matching their
 * login role (manager → Manager, waiter → Waiter, staff → Cashier).
 *
 * @param organizationId - The organization.
 */
export async function ensureStaffRoles(organizationId: string): Promise<void> {
  if (setUpOrganizations.has(organizationId)) return;

  const existing = await prisma.role.findMany({ where: { organizationId, key: { not: null } }, select: { id: true, key: true } });
  const byKey = new Map(existing.map((role) => [role.key, role.id]));

  for (const [key, definition] of Object.entries(BUILT_IN_ROLES) as [StaffRoleKey, (typeof BUILT_IN_ROLES)[StaffRoleKey]][]) {
    if (byKey.has(key)) continue;
    try {
      const role = await prisma.role.create({
        data: {
          organizationId,
          name: definition.name,
          key,
          baseRole: definition.baseRole,
          description: definition.description,
          sortOrder: definition.sortOrder,
          ...definition.limits,
          permissions: { create: definition.permissions.map((permissionCode) => ({ permissionCode })) },
        },
        select: { id: true },
      });
      byKey.set(key, role.id);
    } catch {
      // Another request created it at the same time.
      const role = await prisma.role.findFirst({ where: { organizationId, key }, select: { id: true } });
      if (role) byKey.set(key, role.id);
    }
  }

  const unassigned = await prisma.membership.findMany({
    where: { organizationId, staffRoleId: null, user: { role: { in: ["manager", "waiter", "staff"] } } },
    select: { id: true, user: { select: { role: true } } },
  });

  for (const membership of unassigned) {
    const key = DEFAULT_ROLE_FOR_LOGIN_ROLE[membership.user.role];
    const roleId = key ? byKey.get(key) : undefined;
    if (roleId) await prisma.membership.update({ where: { id: membership.id }, data: { staffRoleId: roleId } });
  }

  setUpOrganizations.add(organizationId);
}

/** Cached access per organization + user, for a short time. */
const accessCache = new Map<string, { access: StaffAccess; expires: number }>();
const ACCESS_CACHE_MS = 15_000;

/**
 * Forgets cached access so changes to roles, permissions, limits or a
 * person's features apply on their next request.
 *
 * @param organizationId - The organization to clear (all when missing).
 */
export function invalidateStaffAccess(organizationId?: string): void {
  if (!organizationId) {
    accessCache.clear();
    return;
  }
  for (const key of accessCache.keys()) if (key.startsWith(`${organizationId}:`)) accessCache.delete(key);
}

const FULL_ACCESS = (roleName: string): StaffAccess => ({
  isOwner: true,
  roleId: null,
  roleKey: null,
  roleName,
  permissions: new Set(STAFF_PERMISSIONS),
  features: new Set(STAFF_FEATURES),
  limits: { discountLimitPaise: null, refundLimitPaise: null, voidsPerShift: null, drawerOpensPerShift: null },
});

/**
 * Loads what a person may do: their job role's permissions and limits and
 * their own feature access. Owners get everything.
 *
 * @param actor - The signed-in user.
 * @returns Their access.
 */
export async function getStaffAccess(actor: AccessActor): Promise<StaffAccess> {
  if (actor.role === "owner" || actor.role === "admin") return FULL_ACCESS(actor.role === "owner" ? "Owner" : "Admin");

  const cacheKey = `${actor.organizationId}:${actor.userId}`;
  const cached = accessCache.get(cacheKey);
  if (cached && cached.expires > Date.now()) return cached.access;

  await ensureStaffRoles(actor.organizationId);

  const membership = await prisma.membership.findUnique({
    where: { organizationId_userId: { organizationId: actor.organizationId, userId: actor.userId } },
    select: {
      features: true,
      featuresCustom: true,
      staffRole: {
        select: {
          id: true,
          key: true,
          name: true,
          baseRole: true,
          discountLimitPaise: true,
          refundLimitPaise: true,
          voidsPerShift: true,
          drawerOpensPerShift: true,
          permissions: { select: { permissionCode: true } },
        },
      },
    },
  });

  const role = membership?.staffRole;
  const permissions = new Set(
    (role?.permissions ?? []).map((entry) => entry.permissionCode).filter((code): code is StaffPermission => (STAFF_PERMISSIONS as readonly string[]).includes(code)),
  );
  const features = new Set<StaffFeature>(
    membership?.featuresCustom
      ? membership.features.filter((feature): feature is StaffFeature => (STAFF_FEATURES as readonly string[]).includes(feature))
      : role
        ? defaultFeaturesForRole({ key: role.key, baseRole: role.baseRole, permissions: [...permissions] })
        : [],
  );

  const access: StaffAccess = {
    isOwner: false,
    roleId: role?.id ?? null,
    roleKey: (role?.key as StaffRoleKey | null) ?? null,
    roleName: role?.name ?? "No role",
    permissions,
    features,
    limits: {
      discountLimitPaise: role ? role.discountLimitPaise : 0,
      refundLimitPaise: role ? role.refundLimitPaise : 0,
      voidsPerShift: role ? role.voidsPerShift : 0,
      drawerOpensPerShift: role ? role.drawerOpensPerShift : 0,
    },
  };

  accessCache.set(cacheKey, { access, expires: Date.now() + ACCESS_CACHE_MS });
  return access;
}

/**
 * Whether the access allows a permission (role tick and the person's feature).
 *
 * @param access - The person's access.
 * @param permission - The permission.
 */
export function accessAllows(access: StaffAccess, permission: StaffPermission): boolean {
  if (access.isOwner) return true;
  if (!access.permissions.has(permission)) return false;
  const feature = FEATURE_FOR_PERMISSION[permission];
  return feature ? access.features.has(feature) : true;
}

/**
 * Whether a signed-in user may do something.
 *
 * @param actor - The signed-in user.
 * @param permission - The permission.
 */
export async function staffCan(actor: AccessActor, permission: StaffPermission): Promise<boolean> {
  return accessAllows(await getStaffAccess(actor), permission);
}

/**
 * Whether a signed-in user has a feature (app area).
 *
 * @param actor - The signed-in user.
 * @param feature - The feature.
 */
export async function staffHasFeature(actor: AccessActor, feature: StaffFeature): Promise<boolean> {
  const access = await getStaffAccess(actor);
  return access.isOwner || access.features.has(feature);
}

/** Plain words for each permission, for error messages. */
export const PERMISSION_LABEL: Record<StaffPermission, string> = {
  "staff.orders.take": "take orders",
  "staff.orders.void_after_kot": "void items after KOT",
  "staff.tables.move_merge": "move or merge tables",
  "staff.money.discount": "give discounts",
  "staff.money.refund": "issue refunds",
  "staff.cash.drawer_open": "open the cash drawer without a sale",
  "staff.shift.close": "close the shift or day",
  "staff.menu.edit": "edit the menu and prices",
  "staff.menu.sold_out": "mark items sold out",
  "staff.reports.view": "see sales reports",
  "staff.data.export": "export data",
};

/**
 * Throws the module's own "forbidden" error unless the user may do this.
 *
 * @param actor - The signed-in user.
 * @param permission - The permission needed.
 * @param forbidden - Builds the module's error from a message.
 */
export async function assertStaffCan(actor: AccessActor, permission: StaffPermission, forbidden: (message: string) => Error): Promise<StaffAccess> {
  const access = await getStaffAccess(actor);
  if (!accessAllows(access, permission)) {
    throw forbidden(`Your role (${access.roleName}) can't ${PERMISSION_LABEL[permission]}. Ask the owner to allow it on the Staff page.`);
  }
  return access;
}

/**
 * Finds a manager or owner whose approval PIN matches and who is allowed
 * the permission themselves.
 *
 * @param organizationId - The organization.
 * @param pin - The PIN entered.
 * @param permission - What is being approved.
 * @returns The approver's user ID, or null.
 */
export async function findPinApprover(organizationId: string, pin: string, permission: StaffPermission): Promise<string | null> {
  const approvers = await prisma.membership.findMany({
    where: { organizationId, status: "active", pinHash: { not: null }, user: { status: "active", role: { in: ["owner", "manager"] } } },
    select: { userId: true, pinHash: true, user: { select: { role: true } } },
  });

  for (const approver of approvers) {
    if (approver.pinHash && (await verifyPassword(pin, approver.pinHash))) {
      if (await staffCan({ userId: approver.userId, role: approver.user.role, organizationId }, permission)) return approver.userId;
    }
  }
  return null;
}

/**
 * When the current "shift" started for per-shift limits: the open clock-in,
 * else the open cash drawer shift, else 12 hours ago.
 *
 * @param userId - The person.
 */
export async function currentShiftStart(userId: string): Promise<Date> {
  const [attendance, drawer] = await Promise.all([
    prisma.staffAttendance.findFirst({ where: { userId, clockOutAt: null }, orderBy: { clockInAt: "desc" }, select: { clockInAt: true } }),
    prisma.shift.findFirst({ where: { staffId: userId, status: "OPEN" }, orderBy: { openedAt: "desc" }, select: { openedAt: true } }),
  ]);
  return attendance?.clockInAt ?? drawer?.openedAt ?? new Date(Date.now() - 12 * 60 * 60 * 1000);
}

/** One entry for the staff activity log. */
export interface StaffActivityEntry {
  organizationId: string;
  actorId: string | null;
  kind: "staff" | "role" | "permission" | "limit" | "security" | "cash";
  message: string;
  branchId?: string | null;
  targetUserId?: string | null;
  meta?: Record<string, unknown>;
}

/**
 * Records a change in the staff activity log. Never fails the caller.
 *
 * @param entry - What happened.
 */
export async function logStaffActivity(entry: StaffActivityEntry): Promise<void> {
  try {
    const actor = entry.actorId ? await prisma.user.findUnique({ where: { id: entry.actorId }, select: { name: true } }) : null;
    await prisma.staffActivity.create({
      data: {
        organizationId: entry.organizationId,
        branchId: entry.branchId ?? null,
        actorId: entry.actorId,
        actorName: actor?.name ?? "System",
        targetUserId: entry.targetUserId ?? null,
        kind: entry.kind,
        message: entry.message,
        meta: (entry.meta ?? undefined) as never,
      },
    });
  } catch {
    // Logging must not break the action itself.
  }
}
