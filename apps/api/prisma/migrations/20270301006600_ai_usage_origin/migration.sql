-- Preserve the service and branch at reservation time, even when a connection is
-- deleted or reused. A null origin means no historical evidence was available.
ALTER TABLE ai_setup_holds
  ADD COLUMN branch_name text,
  ADD COLUMN provider varchar(32),
  ADD COLUMN provider_name varchar(48),
  ADD COLUMN provider_revision integer CHECK (provider_revision > 0),
  ADD CONSTRAINT ai_setup_origin CHECK (
    (provider IS NULL AND provider_name IS NULL AND provider_revision IS NULL)
    OR (provider IS NOT NULL AND provider_name IS NOT NULL AND length(provider_name) > 0)
  );
