-- Short dish codes for quick search at the POS counter.
ALTER TABLE "MenuItem" ADD COLUMN "code" VARCHAR(20);

CREATE UNIQUE INDEX "MenuItem_organizationId_code_key" ON "MenuItem"("organizationId", "code");
