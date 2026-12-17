-- Existing branch and account RLS, no global access or service role.
ALTER TABLE pos_delivery_settings
  ADD COLUMN grant_membership_id uuid,
  ADD COLUMN grant_expires_at timestamp(3),
  ADD CONSTRAINT pos_delivery_grant_pair CHECK ((grant_membership_id IS NULL) = (grant_expires_at IS NULL));
