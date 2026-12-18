-- Reservations (board 18): richer bookings, the walk-in waitlist and party & catering enquiries.
-- Booking status set grows: pending | booked (confirmed) | arrived | seated | left | cancelled | no_show.

ALTER TABLE "TableReservation"
  ADD COLUMN "source" TEXT NOT NULL DEFAULT 'Phone',
  ADD COLUMN "occasion" TEXT,
  ADD COLUMN "seatingPrefs" TEXT[] DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "highChair" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "allergies" TEXT,
  ADD COLUMN "depositLabel" TEXT,
  ADD COLUMN "depositPaid" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "preOrdered" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "joinedTableIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "messageState" TEXT NOT NULL DEFAULT 'confirmation_sent',
  ADD COLUMN "reminderSentAt" TIMESTAMP(3),
  ADD COLUMN "arrivedAt" TIMESTAMP(3),
  ADD COLUMN "leftAt" TIMESTAMP(3),
  ADD COLUMN "enquiryId" TEXT;
CREATE INDEX "TableReservation_branchId_status_idx" ON "TableReservation"("branchId", "status");

CREATE TABLE "ReservationWaitlist" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "guestName" TEXT NOT NULL,
    "guestPhone" TEXT,
    "guests" INTEGER NOT NULL DEFAULT 2,
    "source" TEXT NOT NULL DEFAULT 'Walk-in',
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'waiting',
    "notifiedAt" TIMESTAMP(3),
    "heldTableId" TEXT,
    "seatedAt" TIMESTAMP(3),
    "reservationId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ReservationWaitlist_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ReservationWaitlist_branchId_status_idx" ON "ReservationWaitlist"("branchId", "status");
ALTER TABLE "ReservationWaitlist" ADD CONSTRAINT "ReservationWaitlist_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "EventEnquiry" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "email" TEXT,
    "eventType" TEXT NOT NULL DEFAULT 'Party',
    "title" TEXT NOT NULL,
    "eventDate" TEXT,
    "guests" INTEGER NOT NULL DEFAULT 10,
    "budget" TEXT,
    "foodPreference" TEXT,
    "notes" TEXT,
    "source" TEXT NOT NULL DEFAULT 'Café page',
    "stage" TEXT NOT NULL DEFAULT 'new',
    "ownerId" TEXT,
    "setMenu" TEXT,
    "perHead" INTEGER,
    "advancePercent" INTEGER NOT NULL DEFAULT 25,
    "quoteStatus" TEXT,
    "quoteSentAt" TIMESTAMP(3),
    "lostReason" TEXT,
    "repliedAt" TIMESTAMP(3),
    "reservationId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "EventEnquiry_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "EventEnquiry_branchId_stage_idx" ON "EventEnquiry"("branchId", "stage");
ALTER TABLE "EventEnquiry" ADD CONSTRAINT "EventEnquiry_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EventEnquiry" ADD CONSTRAINT "EventEnquiry_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "EnquiryMessage" (
    "id" TEXT NOT NULL,
    "enquiryId" TEXT NOT NULL,
    "direction" TEXT NOT NULL DEFAULT 'out',
    "kind" TEXT NOT NULL DEFAULT 'text',
    "body" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EnquiryMessage_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "EnquiryMessage_enquiryId_createdAt_idx" ON "EnquiryMessage"("enquiryId", "createdAt");
ALTER TABLE "EnquiryMessage" ADD CONSTRAINT "EnquiryMessage_enquiryId_fkey" FOREIGN KEY ("enquiryId") REFERENCES "EventEnquiry"("id") ON DELETE CASCADE ON UPDATE CASCADE;
