-- Nakit sınırı (docs/pos-8.md "Nakit sınırı").
--
-- Hiç satır yoksa bugünkü davranış sürer. Yalnız yeni tablolar eklenir; satışın kullandığı
-- tablolara sütun eklenmez. Yabancı anahtarlar işletme, şube ve kasa oturumu tablolarını kısa
-- süre kilitler: beklemek yerine yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE businesses, branches, pos_drawer_sessions IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Şube tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

-- Şube boşsa işletmenin sınırıdır. Şube satırında boş alan işletmenin değerini kullanır.
CREATE TABLE pos_cash_limits (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  business_id uuid NOT NULL,
  branch_id uuid,
  -- OFF: kapalı, WARN: uyar, BLOCK: engelle.
  single_mode text CONSTRAINT pos_cash_limits_mode_check CHECK (single_mode IN ('OFF','WARN','BLOCK')),
  single_limit integer CONSTRAINT pos_cash_limits_single_check CHECK (single_limit > 0),
  -- 0: kapalı.
  till_limit integer CONSTRAINT pos_cash_limits_till_check CHECK (till_limit >= 0),
  updated_by_name text NOT NULL,
  updated_at timestamp(3) NOT NULL DEFAULT now(),
  CONSTRAINT pos_cash_limits_amount_check CHECK (single_mode IS NULL OR single_mode = 'OFF' OR single_limit IS NOT NULL),
  FOREIGN KEY (account_id, business_id) REFERENCES businesses(account_id, id) ON DELETE CASCADE,
  FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX pos_cash_limits_business_key ON pos_cash_limits(business_id) WHERE branch_id IS NULL;
CREATE UNIQUE INDEX pos_cash_limits_branch_key ON pos_cash_limits(branch_id) WHERE branch_id IS NOT NULL;

-- Sınırı aşarak alınan nakit. Para kasadadır; kayıt yalnız işaretler.
CREATE TABLE pos_cash_limit_breaches (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  business_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  -- TICKET: adisyon ödemesi, COLLECTION: cari tahsilat.
  source text NOT NULL CONSTRAINT pos_cash_limit_breaches_source_check CHECK (source IN ('TICKET','COLLECTION')),
  -- Ödemenin ya da cari hareketin kimliği.
  record_id uuid NOT NULL,
  -- Adisyonun ya da carinin kimliği.
  owner_id uuid NOT NULL,
  mode text NOT NULL,
  limit_amount integer NOT NULL,
  -- Bu kayıtla birlikte alınan toplam nakit.
  cash_total integer NOT NULL,
  amount integer NOT NULL,
  offline boolean NOT NULL DEFAULT false,
  by_name text NOT NULL,
  created_at timestamp(3) NOT NULL DEFAULT now(),
  FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX pos_cash_limit_breaches_record_id_key ON pos_cash_limit_breaches(record_id);
CREATE INDEX pos_cash_limit_breaches_branch_id_created_at_idx ON pos_cash_limit_breaches(branch_id, created_at);

-- Kasadaki paranın sınırı aştığı dönem. Para çıkınca kapanır, yeniden aşılırsa yeni satır açılır.
CREATE TABLE pos_till_cash_alerts (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  session_id uuid NOT NULL,
  limit_amount integer NOT NULL,
  created_at timestamp(3) NOT NULL DEFAULT now(),
  cleared_at timestamp(3),
  FOREIGN KEY (account_id, session_id) REFERENCES pos_drawer_sessions(account_id, id) ON DELETE CASCADE
);
-- Aynı kasada aynı anda tek açık dönem: iki sunucu birlikte çalışsa da bildirim bir kez gider.
CREATE UNIQUE INDEX pos_till_cash_alerts_open_key ON pos_till_cash_alerts(session_id) WHERE cleared_at IS NULL;
CREATE INDEX pos_till_cash_alerts_session_id_idx ON pos_till_cash_alerts(session_id);

DO $$
DECLARE
  t text;
  g record;
BEGIN
  FOREACH t IN ARRAY ARRAY['pos_cash_limits','pos_cash_limit_breaches','pos_till_cash_alerts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id())', t);
    -- Uygulama rolünün yetkileri ayrı adımda verilir; ödeme sınır tablosunu hemen okur.
    FOR g IN SELECT a.grantee::regrole::text AS role, string_agg(DISTINCT a.privilege_type, ',') AS privileges
      FROM pg_class c, aclexplode(c.relacl) a
      WHERE c.oid = 'pos_drawer_sessions'::regclass AND a.grantee <> 0 AND a.grantee <> c.relowner
        AND a.privilege_type IN ('SELECT','INSERT','UPDATE','DELETE')
      GROUP BY a.grantee
    LOOP
      EXECUTE format('GRANT %s ON %I TO %s', g.privileges, t, g.role);
    END LOOP;
  END LOOP;
END $$;

-- Zamanlayıcı hesap bağlamı olmadan çalışır; yalnız kasa sınırı olan ve açık kasası bulunan
-- hesaplar ile açık uyarısı olan hesapların kimliklerini alır.
CREATE FUNCTION pos_till_cash_account_ids() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT s.account_id FROM pos_drawer_sessions s
  WHERE s.closed_at IS NULL AND (
    EXISTS (SELECT FROM pos_cash_limits l WHERE l.account_id = s.account_id AND l.till_limit > 0)
    OR EXISTS (SELECT FROM pos_till_cash_alerts a WHERE a.session_id = s.id AND a.cleared_at IS NULL))
$$;
REVOKE ALL ON FUNCTION pos_till_cash_account_ids() FROM PUBLIC;
