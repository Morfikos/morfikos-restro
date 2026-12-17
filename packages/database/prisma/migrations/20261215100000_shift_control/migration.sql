-- Shift control: rush, approval requests, staff messages, handover notes, cash counts, day close.

ALTER TABLE "Order" ADD COLUMN "rushedAt" TIMESTAMP(3), ADD COLUMN "rushedById" TEXT;

CREATE TABLE "ApprovalRequest" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "title" TEXT NOT NULL,
    "reason" TEXT,
    "amountPaise" INTEGER,
    "payload" JSONB NOT NULL,
    "requestedById" TEXT NOT NULL,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ApprovalRequest_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ApprovalRequest_branchId_status_createdAt_idx" ON "ApprovalRequest"("branchId", "status", "createdAt");
CREATE INDEX "ApprovalRequest_requestedById_createdAt_idx" ON "ApprovalRequest"("requestedById", "createdAt");

CREATE TABLE "StaffMessage" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "fromId" TEXT NOT NULL,
    "toUserId" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'message',
    "text" TEXT NOT NULL,
    "orderId" TEXT,
    "tableId" TEXT,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StaffMessage_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "StaffMessage_toUserId_createdAt_idx" ON "StaffMessage"("toUserId", "createdAt");
CREATE INDEX "StaffMessage_branchId_createdAt_idx" ON "StaffMessage"("branchId", "createdAt");

CREATE TABLE "HandoverNote" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),
    "removedById" TEXT,
    CONSTRAINT "HandoverNote_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "HandoverNote_branchId_createdAt_idx" ON "HandoverNote"("branchId", "createdAt");

CREATE TABLE "CashCount" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "shiftId" TEXT,
    "countedPaise" INTEGER NOT NULL,
    "expectedPaise" INTEGER NOT NULL,
    "differencePaise" INTEGER NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CashCount_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CashCount_branchId_createdAt_idx" ON "CashCount"("branchId", "createdAt");

CREATE TABLE "DayClose" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "businessDate" TEXT NOT NULL,
    "stockCountedAt" TIMESTAMP(3),
    "stockCountedById" TEXT,
    "closedAt" TIMESTAMP(3),
    "closedById" TEXT,
    "finalCashPaise" INTEGER,
    "expectedCashPaise" INTEGER,
    "variancePaise" INTEGER,
    "note" TEXT,
    "report" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "DayClose_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DayClose_branchId_businessDate_key" ON "DayClose"("branchId", "businessDate");
CREATE INDEX "DayClose_organizationId_closedAt_idx" ON "DayClose"("organizationId", "closedAt");
