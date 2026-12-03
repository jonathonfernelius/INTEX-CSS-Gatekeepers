-- Application module for privacy policy; its exports are called by the server or related workflow.
ALTER TABLE "Inquiry"
    ADD COLUMN IF NOT EXISTS "PrivacyPolicyVersion" VARCHAR(20);

--Update the main SQL file to add the line in the middle
    "SourcePage"    VARCHAR(500),
    "PrivacyPolicyVersion" VARCHAR(20),
    "Date"          TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,