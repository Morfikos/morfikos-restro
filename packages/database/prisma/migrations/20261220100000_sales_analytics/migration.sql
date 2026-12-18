-- Sales & Menu performance (boards 13–14): which delivery app an order came from, and tips on payments.
ALTER TABLE "Order" ADD COLUMN "deliveryApp" TEXT;
CREATE INDEX "Order_branchId_deliveryApp_idx" ON "Order"("branchId", "deliveryApp");
ALTER TABLE "BillPayment" ADD COLUMN "tipPaise" INTEGER NOT NULL DEFAULT 0;
CREATE INDEX "Bill_branchId_settledAt_idx" ON "Bill"("branchId", "settledAt");
