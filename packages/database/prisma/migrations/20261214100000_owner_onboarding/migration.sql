-- Owner sign-up with WhatsApp code / Google, setup wizard progress and plans.

ALTER TABLE "User" ADD COLUMN "phone" TEXT, ADD COLUMN "googleId" TEXT;
CREATE UNIQUE INDEX "User_phone_key" ON "User"("phone");
CREATE UNIQUE INDEX "User_googleId_key" ON "User"("googleId");

ALTER TABLE "Organization" ALTER COLUMN "gstin" DROP NOT NULL, ALTER COLUMN "email" DROP NOT NULL;

ALTER TABLE "Branch" ADD COLUMN "area" TEXT;

CREATE TABLE "LoginCode" (
    "id" TEXT NOT NULL,
    "phone" TEXT,
    "email" TEXT,
    "googleId" TEXT,
    "googleName" TEXT,
    "codeHash" TEXT,
    "channel" TEXT NOT NULL DEFAULT 'whatsapp',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "verifiedAt" TIMESTAMP(3),
    "signupTokenHash" TEXT,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LoginCode_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "LoginCode_signupTokenHash_key" ON "LoginCode"("signupTokenHash");
CREATE INDEX "LoginCode_phone_createdAt_idx" ON "LoginCode"("phone", "createdAt");

CREATE TABLE "Subscription" (
    "organizationId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'trialing',
    "trialStartsAt" TIMESTAMP(3) NOT NULL,
    "trialEndsAt" TIMESTAMP(3) NOT NULL,
    "outletsHint" TEXT,
    "plan" TEXT,
    "cycle" TEXT,
    "payMethod" TEXT,
    "amountPaise" INTEGER,
    "gstPaise" INTEGER,
    "outlets" INTEGER NOT NULL DEFAULT 1,
    "planStartsAt" TIMESTAMP(3),
    "currentPeriodEnd" TIMESTAMP(3),
    "razorpayPlanId" TEXT,
    "razorpaySubscriptionId" TEXT,
    "razorpayPaymentId" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Subscription_pkey" PRIMARY KEY ("organizationId")
);
CREATE UNIQUE INDEX "Subscription_razorpaySubscriptionId_key" ON "Subscription"("razorpaySubscriptionId");
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "Onboarding" (
    "organizationId" TEXT NOT NULL,
    "branchId" TEXT,
    "step" INTEGER NOT NULL DEFAULT 1,
    "completedSteps" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "skippedSteps" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "menuMethod" TEXT,
    "menuFiles" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "menuLink" TEXT,
    "menuStatus" TEXT,
    "tablesCount" INTEGER,
    "areas" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "takeaway" BOOLEAN NOT NULL DEFAULT true,
    "teamInvited" INTEGER NOT NULL DEFAULT 0,
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Onboarding_pkey" PRIMARY KEY ("organizationId")
);
ALTER TABLE "Onboarding" ADD CONSTRAINT "Onboarding_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
