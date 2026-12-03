-- Apply as the database owner before starting the automatic admin overview worker.
-- Grant SELECT, INSERT, and UPDATE on public."AdminOverviewSnapshot" to the application database role.
BEGIN;

CREATE TABLE IF NOT EXISTS public."AdminOverviewSnapshot" (
    "Kind"         VARCHAR(20) PRIMARY KEY CHECK ("Kind" IN ('entries', 'inquiries')),
    "Fingerprint" CHAR(64),
    "Snapshot"     JSONB,
    "GeneratedAt"  TIMESTAMPTZ,
    "FailedAt"     TIMESTAMPTZ
);

COMMIT;
