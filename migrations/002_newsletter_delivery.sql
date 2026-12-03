-- Application module for 002 newsletter delivery; its exports are called by the server or related workflow.
BEGIN;

ALTER TABLE "User"
    ADD COLUMN "NewsletterUnsubscribeToken" UUID NOT NULL DEFAULT gen_random_uuid(),
    ADD CONSTRAINT "UQ_User_NewsletterUnsubscribeToken" UNIQUE ("NewsletterUnsubscribeToken");

CREATE TABLE "NewsletterIssue" (
    "DocumentID" INTEGER PRIMARY KEY REFERENCES "Document" ("DocumentID") ON DELETE CASCADE,
    "QueuedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Keep an existing archived issue from becoming a new mailing when republished.
INSERT INTO "NewsletterIssue" ("DocumentID")
SELECT document."DocumentID"
FROM "Document" AS document
WHERE document."Category" = 'newsletters'
  AND (document."IsPublished" OR EXISTS (
      SELECT 1 FROM "AdminAuditLog" AS audit
      WHERE audit."EntityType" = 'Document'
        AND audit."EntityID" = document."DocumentID"::text
        AND (audit."Action" = 'published'
             OR (audit."Action" = 'uploaded' AND audit."Details"->>'published' = 'true'))
  ));

CREATE TABLE "NewsletterDelivery" (
    "DocumentID" INTEGER NOT NULL REFERENCES "NewsletterIssue" ("DocumentID") ON DELETE CASCADE,
    "RecipientEmail" VARCHAR(254) NOT NULL REFERENCES "User" ("UserEmail") ON UPDATE CASCADE ON DELETE CASCADE,
    "Status" VARCHAR(16) NOT NULL DEFAULT 'pending'
        CHECK ("Status" IN ('pending', 'sending', 'sent', 'skipped', 'failed')),
    "Attempts" INTEGER NOT NULL DEFAULT 0,
    "NextAttemptAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ClaimedAt" TIMESTAMPTZ,
    "MessageID" TEXT,
    "LastError" TEXT,
    PRIMARY KEY ("DocumentID", "RecipientEmail")
);

CREATE INDEX "IX_NewsletterDelivery_Pending"
    ON "NewsletterDelivery" ("NextAttemptAt") WHERE "Status" = 'pending';

COMMIT;
