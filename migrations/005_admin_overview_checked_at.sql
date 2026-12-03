-- Track the reload-triggered cooldown independently of the saved result's age.
ALTER TABLE public."AdminOverviewSnapshot"
    ADD COLUMN IF NOT EXISTS "CheckedAt" TIMESTAMPTZ;
