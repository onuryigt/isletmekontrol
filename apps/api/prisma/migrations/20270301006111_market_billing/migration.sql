ALTER TABLE invoices ADD COLUMN seller_sealed text;
CREATE TABLE platform_billing_config (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  seller_sealed text,
  checkout_open boolean NOT NULL DEFAULT true,
  updated_at timestamptz
);
INSERT INTO platform_billing_config DEFAULT VALUES;
ALTER TABLE platform_billing_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_billing_config FORCE ROW LEVEL SECURITY;
CREATE POLICY billing_admin ON platform_billing_config USING (
  app_current_account_id() IS NULL AND EXISTS (
    SELECT 1 FROM platform_admins a WHERE a.user_id=app_current_user_id()
      AND a.disabled_at IS NULL AND a.role='ADMIN' AND a.totp_enabled_at IS NOT NULL
  )
);
-- Account jobs may resolve the gate and the encrypted default for invoicing.
-- The application role has no access to the underlying platform row.
CREATE FUNCTION market_billing_defaults()
 RETURNS TABLE(checkout_open boolean, seller_sealed text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT c.checkout_open, c.seller_sealed FROM public.platform_billing_config c
 WHERE public.app_current_account_id() IS NOT NULL
$$;
REVOKE ALL ON FUNCTION market_billing_defaults() FROM PUBLIC;
