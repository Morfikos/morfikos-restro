-- Optional service charge on bills (dine-in), and its amount on the invoice.
ALTER TABLE "Bill" ADD COLUMN "serviceChargeRate" DECIMAL(5,2),
ADD COLUMN "serviceChargePaise" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "Invoice" ADD COLUMN "serviceChargePaise" INTEGER NOT NULL DEFAULT 0;
