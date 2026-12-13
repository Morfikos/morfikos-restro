-- Menu Master: egg marker, photo gallery, combos, several categories per
-- dish and a delivery-app price. Additive only.

-- AlterTable
ALTER TABLE "MenuItem" ADD COLUMN "isEgg" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "imageUrls" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "isCombo" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "BranchMenuItem" ADD COLUMN "deliveryPrice" DECIMAL(10,2);

-- CreateTable
CREATE TABLE "MenuItemCategory" (
    "menuItemId" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MenuItemCategory_pkey" PRIMARY KEY ("menuItemId","categoryId")
);

-- CreateTable
CREATE TABLE "MenuComboItem" (
    "id" TEXT NOT NULL,
    "comboId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MenuComboItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MenuItemCategory_categoryId_idx" ON "MenuItemCategory"("categoryId");

-- CreateIndex
CREATE UNIQUE INDEX "MenuComboItem_comboId_itemId_key" ON "MenuComboItem"("comboId", "itemId");

-- CreateIndex
CREATE INDEX "MenuComboItem_itemId_idx" ON "MenuComboItem"("itemId");

-- AddForeignKey
ALTER TABLE "MenuItemCategory" ADD CONSTRAINT "MenuItemCategory_menuItemId_fkey" FOREIGN KEY ("menuItemId") REFERENCES "MenuItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MenuItemCategory" ADD CONSTRAINT "MenuItemCategory_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "MenuCategory"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MenuComboItem" ADD CONSTRAINT "MenuComboItem_comboId_fkey" FOREIGN KEY ("comboId") REFERENCES "MenuItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MenuComboItem" ADD CONSTRAINT "MenuComboItem_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "MenuItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill: every dish shows under its current category, and its current
-- photo becomes the first photo in the gallery.
INSERT INTO "MenuItemCategory" ("menuItemId", "categoryId")
SELECT "id", "categoryId" FROM "MenuItem"
ON CONFLICT DO NOTHING;

UPDATE "MenuItem" SET "imageUrls" = ARRAY["imageUrl"]
WHERE "imageUrl" IS NOT NULL;
