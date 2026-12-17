CREATE TABLE billing_coupons (
 id uuid PRIMARY KEY,
 account_id uuid REFERENCES accounts(id) ON DELETE CASCADE,
 branch_id uuid,
 module text,
 code text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9_-]{4,40}$'),
 percent int NOT NULL CHECK (percent BETWEEN 1 AND 99),
 expires_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 disabled_at timestamptz,
 FOREIGN KEY(account_id,branch_id) REFERENCES branches(account_id,id) ON DELETE CASCADE ON UPDATE CASCADE,
 CHECK (branch_id IS NULL OR (account_id IS NOT NULL AND module IS NOT NULL)),
 CHECK (expires_at > created_at)
);
CREATE INDEX billing_coupons_account ON billing_coupons(account_id,created_at DESC);
ALTER TABLE billing_coupons ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_coupons FORCE ROW LEVEL SECURITY;
CREATE POLICY platform_coupons ON billing_coupons USING (EXISTS (
 SELECT 1 FROM platform_admins a WHERE a.user_id=app_current_user_id()
   AND a.disabled_at IS NULL AND a.role='ADMIN' AND a.totp_enabled_at IS NOT NULL
));

-- A tenant may resolve a known active coupon only for the current account.
-- Never expose codes, other accounts or the platform catalogue.
CREATE FUNCTION billing_coupon_lookup(input_code text)
 RETURNS TABLE(percent int,module text,branch_id uuid)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT c.percent,c.module,c.branch_id FROM public.billing_coupons c
 WHERE public.app_current_account_id() IS NOT NULL AND c.code=input_code
 AND (c.account_id IS NULL OR c.account_id=public.app_current_account_id())
 AND c.disabled_at IS NULL AND c.expires_at>statement_timestamp()
 AND (c.branch_id IS NULL OR EXISTS (
   SELECT 1 FROM public.branches b JOIN public.businesses x ON x.id=b.business_id AND x.account_id=b.account_id
   WHERE b.account_id=c.account_id AND b.id=c.branch_id AND b.archived_at IS NULL AND x.archived_at IS NULL
 ))
$$;
REVOKE ALL ON FUNCTION billing_coupon_lookup(text) FROM PUBLIC;
