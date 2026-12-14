-- Staff, roles & limits: job roles with limits, per-person features,
-- schedules, salary, invites, attendance and the staff activity log.

-- Role
ALTER TABLE "Role" ADD COLUMN "key" TEXT;
ALTER TABLE "Role" ADD COLUMN "baseRole" "UserRole";
ALTER TABLE "Role" ADD COLUMN "description" TEXT;
ALTER TABLE "Role" ADD COLUMN "sortOrder" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Role" ADD COLUMN "discountLimitPaise" INTEGER;
ALTER TABLE "Role" ADD COLUMN "refundLimitPaise" INTEGER;
ALTER TABLE "Role" ADD COLUMN "voidsPerShift" INTEGER;
ALTER TABLE "Role" ADD COLUMN "drawerOpensPerShift" INTEGER;
CREATE UNIQUE INDEX "Role_organizationId_key_key" ON "Role"("organizationId", "key");

-- Membership
ALTER TABLE "Membership" ADD COLUMN "staffRoleId" TEXT;
ALTER TABLE "Membership" ADD COLUMN "features" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Membership" ADD COLUMN "featuresCustom" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Membership" ADD COLUMN "shiftPreset" TEXT;
ALTER TABLE "Membership" ADD COLUMN "shiftStart" TEXT;
ALTER TABLE "Membership" ADD COLUMN "shiftEnd" TEXT;
ALTER TABLE "Membership" ADD COLUMN "expectedHours" DOUBLE PRECISION;
ALTER TABLE "Membership" ADD COLUMN "workDays" INTEGER[] DEFAULT ARRAY[]::INTEGER[];
ALTER TABLE "Membership" ADD COLUMN "salaryType" TEXT;
ALTER TABLE "Membership" ADD COLUMN "salaryPaise" INTEGER;
ALTER TABLE "Membership" ADD COLUMN "overtimeRule" TEXT;
ALTER TABLE "Membership" ADD COLUMN "payMethod" TEXT;
ALTER TABLE "Membership" ADD COLUMN "inviteTokenHash" TEXT;
ALTER TABLE "Membership" ADD COLUMN "inviteExpiresAt" TIMESTAMP(3);
ALTER TABLE "Membership" ADD COLUMN "invitedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "Membership_inviteTokenHash_key" ON "Membership"("inviteTokenHash");
CREATE INDEX "Membership_staffRoleId_idx" ON "Membership"("staffRoleId");
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_staffRoleId_fkey" FOREIGN KEY ("staffRoleId") REFERENCES "Role"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Kitchen ticket: who bumped it
ALTER TABLE "KitchenTicket" ADD COLUMN "bumpedById" TEXT;

-- Attendance
CREATE TABLE "StaffAttendance" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "businessDate" TEXT NOT NULL,
    "clockInAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "clockOutAt" TIMESTAMP(3),
    "breakMinutes" INTEGER NOT NULL DEFAULT 0,
    "breakStartedAt" TIMESTAMP(3),
    "breaks" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "StaffAttendance_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "StaffAttendance_branchId_businessDate_idx" ON "StaffAttendance"("branchId", "businessDate");
CREATE INDEX "StaffAttendance_userId_clockInAt_idx" ON "StaffAttendance"("userId", "clockInAt");
CREATE INDEX "StaffAttendance_organizationId_businessDate_idx" ON "StaffAttendance"("organizationId", "businessDate");
ALTER TABLE "StaffAttendance" ADD CONSTRAINT "StaffAttendance_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StaffAttendance" ADD CONSTRAINT "StaffAttendance_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Activity log
CREATE TABLE "StaffActivity" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "branchId" TEXT,
    "actorId" TEXT,
    "actorName" TEXT NOT NULL,
    "targetUserId" TEXT,
    "kind" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "meta" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StaffActivity_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "StaffActivity_organizationId_createdAt_idx" ON "StaffActivity"("organizationId", "createdAt");
CREATE INDEX "StaffActivity_targetUserId_createdAt_idx" ON "StaffActivity"("targetUserId", "createdAt");
CREATE INDEX "StaffActivity_actorId_createdAt_idx" ON "StaffActivity"("actorId", "createdAt");
CREATE INDEX "StaffActivity_organizationId_kind_createdAt_idx" ON "StaffActivity"("organizationId", "kind", "createdAt");

-- Permission codes used by staff roles
INSERT INTO "Permission" ("id", "code", "description") VALUES
  (gen_random_uuid()::text, 'staff.orders.take', 'Take orders'),
  (gen_random_uuid()::text, 'staff.orders.void_after_kot', 'Void items after KOT'),
  (gen_random_uuid()::text, 'staff.tables.move_merge', 'Move or merge tables'),
  (gen_random_uuid()::text, 'staff.money.discount', 'Give discounts'),
  (gen_random_uuid()::text, 'staff.money.refund', 'Issue refunds'),
  (gen_random_uuid()::text, 'staff.cash.drawer_open', 'Open cash drawer without a sale'),
  (gen_random_uuid()::text, 'staff.shift.close', 'Close the shift or day'),
  (gen_random_uuid()::text, 'staff.menu.edit', 'Edit menu and prices'),
  (gen_random_uuid()::text, 'staff.menu.sold_out', 'Mark items sold out'),
  (gen_random_uuid()::text, 'staff.reports.view', 'See sales reports'),
  (gen_random_uuid()::text, 'staff.data.export', 'Export data')
ON CONFLICT ("code") DO NOTHING;
