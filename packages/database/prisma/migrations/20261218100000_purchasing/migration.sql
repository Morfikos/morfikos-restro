-- Purchasing & suppliers: supplier terms, PO payments/bill/source, line issues, standing orders.

ALTER TABLE "Supplier" ADD COLUMN "itemsNote" TEXT, ADD COLUMN "paymentTerms" TEXT, ADD COLUMN "deliveryNote" TEXT;

ALTER TABLE "Purchase" ADD COLUMN "purchaseOrderId" TEXT;
CREATE INDEX "Purchase_purchaseOrderId_idx" ON "Purchase"("purchaseOrderId");

ALTER TABLE "PurchaseOrder"
  ADD COLUMN "gstPercent" DECIMAL(5,2) NOT NULL DEFAULT 5,
  ADD COLUMN "source" TEXT NOT NULL DEFAULT 'manual',
  ADD COLUMN "payDueAt" TIMESTAMP(3),
  ADD COLUMN "paidAt" TIMESTAMP(3),
  ADD COLUMN "paidMethod" TEXT,
  ADD COLUMN "paidRef" TEXT,
  ADD COLUMN "billUrl" TEXT;

ALTER TABLE "PurchaseOrderLine" ADD COLUMN "billedUnitCost" DECIMAL(14,4), ADD COLUMN "issue" TEXT;

CREATE TABLE "StandingOrder" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "inventoryItemId" TEXT NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "repeat" TEXT NOT NULL DEFAULT 'daily',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "lastRunFor" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "StandingOrder_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "StandingOrder_branchId_active_idx" ON "StandingOrder"("branchId", "active");
ALTER TABLE "StandingOrder" ADD CONSTRAINT "StandingOrder_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StandingOrder" ADD CONSTRAINT "StandingOrder_inventoryItemId_fkey" FOREIGN KEY ("inventoryItemId") REFERENCES "InventoryItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;
