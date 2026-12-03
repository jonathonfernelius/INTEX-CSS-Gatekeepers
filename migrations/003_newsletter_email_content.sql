-- Application module for 003 newsletter email content; its exports are called by the server or related workflow.
BEGIN;

ALTER TABLE "Document"
    ADD COLUMN "NewsletterEmailBody" TEXT,
    ALTER COLUMN "StorageKey" DROP NOT NULL,
    ALTER COLUMN "OriginalFilename" DROP NOT NULL,
    ADD CONSTRAINT "CK_Document_Content"
        CHECK (("StorageKey" IS NOT NULL AND "OriginalFilename" IS NOT NULL)
            OR ("Category" = 'newsletters' AND "StorageKey" IS NULL
                AND "OriginalFilename" IS NULL AND NULLIF(btrim("NewsletterEmailBody"), '') IS NOT NULL)),
    ADD CONSTRAINT "CK_Document_NewsletterEmailBody"
        CHECK ("NewsletterEmailBody" IS NULL
            OR ("Category" = 'newsletters' AND char_length("NewsletterEmailBody") <= 8000));

CREATE TABLE "NewsletterTestRecipient" (
    "UserEmail" VARCHAR(254) PRIMARY KEY,
    "NewsletterUnsubscribeToken" UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    "Newsletter" BOOLEAN NOT NULL DEFAULT TRUE
);

COMMIT;
