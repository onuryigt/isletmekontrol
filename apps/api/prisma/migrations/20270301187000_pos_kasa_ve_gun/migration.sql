-- Kasa ve gün ayrıldı (docs/pos-8.md "Kasa ve gün").
-- Kasa kapanışı bir açılışı sayar, iş gününün kapandığını pos_drawer_days tutar.
-- Alınan para, iade, cari tahsilat ve kasa gideri kasanın açılışına bağlanır.
--
-- Canlı işlemler bu tabloları farklı sıralarla okur; hiçbir kilit sırası hepsine uymaz.
-- Bu yüzden kilitlerin hepsi baştan alınır ve her biri kısa beklenir. Alınamazsa eldekiler
-- bırakılıp yeniden denenir: karşılıklı bekleme bir saniyeden önce çözülür, satış hata almaz.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE pos_ticket_payments, pos_refunds, pos_account_entries, expenses, cash_closings, pos_drawer_sessions IN ACCESS EXCLUSIVE MODE;
      -- Yeni tablonun yabancı anahtarı şube tablosunu bu düzeyde kilitler.
      LOCK TABLE branches IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Kasa tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; docs/pos-8.md "Yayın" adımıyla yeniden deneyin.';
END $$;

ALTER TABLE pos_drawer_sessions
  ADD COLUMN part integer NOT NULL DEFAULT 1 CONSTRAINT pos_drawer_sessions_part_check CHECK (part >= 1),
  DROP CONSTRAINT pos_drawer_sessions_branch_id_business_date_key;
CREATE INDEX pos_drawer_sessions_branch_id_business_date_idx ON pos_drawer_sessions(branch_id, business_date);
DROP INDEX pos_drawer_active;
CREATE UNIQUE INDEX pos_drawer_active ON pos_drawer_sessions(drawer_id) WHERE closed_at IS NULL;

ALTER TABLE pos_ticket_payments ADD COLUMN terminal_id uuid, ADD COLUMN drawer_id uuid, ADD COLUMN drawer_session_id uuid;
ALTER TABLE pos_refunds ADD COLUMN drawer_id uuid, ADD COLUMN drawer_session_id uuid;
ALTER TABLE pos_account_entries ADD COLUMN drawer_id uuid, ADD COLUMN drawer_session_id uuid;
ALTER TABLE expenses ADD COLUMN drawer_session_id uuid;

-- Açılış silinince yalnız bu sütun boşalır; account_id yerinde kalır.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pos_ticket_payments','pos_refunds','pos_account_entries','expenses'] LOOP
    EXECUTE format('CREATE INDEX %I ON %I (drawer_session_id) WHERE drawer_session_id IS NOT NULL', t || '_drawer_session_id_idx', t);
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (account_id, drawer_session_id) REFERENCES pos_drawer_sessions(account_id, id) ON DELETE SET NULL (drawer_session_id) NOT VALID',
      t, t || '_drawer_session_fkey');
    EXECUTE format('ALTER TABLE %I VALIDATE CONSTRAINT %I', t, t || '_drawer_session_fkey');
  END LOOP;
END $$;

-- Günün parası işletmenin bütün geçmişi okunmadan bulunur (sayım, gün sonu, rapor).
-- COALESCE değil CASE: satır güvenliği altında COALESCE koşulu dizinde aranmaz. Kod da aynı ifadeyi kullanır (PAID_AT).
CREATE INDEX pos_ticket_payments_account_id_time_idx ON pos_ticket_payments (account_id, (CASE WHEN settled_at IS NULL THEN created_at ELSE settled_at END));

CREATE TABLE pos_drawer_days (
  id uuid PRIMARY KEY, account_id uuid NOT NULL, branch_id uuid NOT NULL, business_date date NOT NULL,
  part integer NOT NULL DEFAULT 1 CHECK (part >= 1),
  closed_at timestamp(3) NOT NULL, closed_by text NOT NULL, closed_by_id uuid,
  day_close_id uuid, cash_closing_id uuid, snapshot jsonb,
  reopened_at timestamp(3), reopened_by text, reopened_by_id uuid, reopen_reason text,
  UNIQUE(account_id,id), UNIQUE(branch_id,business_date,part),
  FOREIGN KEY(account_id,branch_id) REFERENCES branches(account_id,id) ON DELETE CASCADE
);

-- Eski kapanışta kasa ile gün birlikte kapanırdı: her kapalı açılış kapanmış bir gündür.
ALTER TABLE pos_drawer_sessions NO FORCE ROW LEVEL SECURITY;
ALTER TABLE cash_closings NO FORCE ROW LEVEL SECURITY;
INSERT INTO pos_drawer_days(id,account_id,branch_id,business_date,closed_at,closed_by,day_close_id,cash_closing_id)
SELECT gen_random_uuid(),s.account_id,s.branch_id,s.business_date,s.closed_at,coalesce(s.closed_by,s.cashier),
  CASE WHEN s.snapshot->>'dayCloseId' ~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$' THEN (s.snapshot->>'dayCloseId')::uuid END, c.id
FROM pos_drawer_sessions s
LEFT JOIN cash_closings c ON c.account_id=s.account_id AND c.branch_id=s.branch_id AND c.business_date=s.business_date
WHERE s.closed_at IS NOT NULL
ON CONFLICT DO NOTHING;
ALTER TABLE cash_closings FORCE ROW LEVEL SECURITY;
ALTER TABLE pos_drawer_sessions FORCE ROW LEVEL SECURITY;

ALTER TABLE pos_drawer_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_drawer_days FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_drawer_days
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Uygulama rolünün yetkileri geçişten sonra ayrı bir adımda verilir. Satış kuralı yeni
-- tabloyu hemen okur: açılış tablosunu kullanan roller burada da aynı yetkiyi alır.
DO $$
DECLARE g record;
BEGIN
  FOR g IN SELECT a.grantee::regrole::text AS role, string_agg(DISTINCT a.privilege_type, ',') AS privileges
    FROM pg_class c, aclexplode(c.relacl) a
    WHERE c.oid = 'pos_drawer_sessions'::regclass AND a.grantee <> 0 AND a.grantee <> c.relowner
      AND a.privilege_type IN ('SELECT','INSERT','UPDATE','DELETE')
    GROUP BY a.grantee
  LOOP
    EXECUTE format('GRANT %s ON pos_drawer_days TO %s', g.privileges, g.role);
  END LOOP;
END $$;

-- İş günü kapandı mı. Yayın aralığında çalışan önceki sürüm gün satırı yazmaz;
-- gün sonu kaydı taşıyan kapalı açılış, gün satırı yoksa da kapanmış gündür.
CREATE FUNCTION pos_day_closed(account uuid, branch uuid, day date) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT FROM pos_drawer_days x
      WHERE x.account_id=account AND x.branch_id=branch AND x.business_date=day AND x.reopened_at IS NULL)
    OR (EXISTS (SELECT FROM pos_drawer_sessions s
        WHERE s.account_id=account AND s.branch_id=branch AND s.business_date=day
          AND s.closed_at IS NOT NULL AND s.snapshot->>'dayCloseId' IS NOT NULL)
      AND NOT EXISTS (SELECT FROM pos_drawer_days x
        WHERE x.account_id=account AND x.branch_id=branch AND x.business_date=day))
$$;

-- Yayın aralığında kapanan günlerin satırlarını tamamlar. Her açılışta çalışır, yinelenmesi zararsızdır.
CREATE FUNCTION pos_drawer_days_backfill() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer;
BEGIN
  -- Tabloların sahibi satır güvenliğine takılıyorsa hiçbir satır görünmez; "tamam" denmez, hata verilir.
  IF row_security_active('pos_drawer_sessions') OR row_security_active('pos_drawer_days') OR row_security_active('cash_closings') THEN
    RAISE EXCEPTION 'POS8_BACKFILL_ROLE: % rolü bütün hesapların kasa kayıtlarını göremiyor.', current_user;
  END IF;
  WITH added AS (
    INSERT INTO pos_drawer_days(id,account_id,branch_id,business_date,closed_at,closed_by,day_close_id,cash_closing_id)
    SELECT gen_random_uuid(),s.account_id,s.branch_id,s.business_date,s.closed_at,coalesce(s.closed_by,s.cashier),
      CASE WHEN s.snapshot->>'dayCloseId' ~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$' THEN (s.snapshot->>'dayCloseId')::uuid END, c.id
    FROM pos_drawer_sessions s
    LEFT JOIN cash_closings c ON c.account_id=s.account_id AND c.branch_id=s.branch_id AND c.business_date=s.business_date
    WHERE s.closed_at IS NOT NULL AND s.snapshot->>'dayCloseId' IS NOT NULL
      AND NOT EXISTS (SELECT FROM pos_drawer_days x WHERE x.branch_id=s.branch_id AND x.business_date=s.business_date)
    ORDER BY s.closed_at DESC
    ON CONFLICT DO NOTHING RETURNING 1)
  SELECT count(*)::int INTO n FROM added;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION pos_drawer_days_backfill() FROM PUBLIC;

-- Kasaya girmeyen para: cihazsız (panel, müşteri uygulaması) alınan nakit dışı ödeme
-- ve sağlayıcının tahsil ettiği çevrimiçi paket. Önceki sürüm cihazı yazmaz;
-- onun ödemeleri kaynağından tanınır ve kasaya sayılır.
CREATE FUNCTION pos_payment_no_till(kind text, source text, terminal uuid) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT terminal IS NULL AND kind <> 'CASH' AND (source = 'PANEL' OR (source = 'DELIVERY' AND kind = 'ONLINE'))
$$;

-- İadenin tek parçası: kasaya hiç girmemiş ödemenin iadesi kasadan çıkmaz.
CREATE FUNCTION pos_refund_part_no_till(account uuid, part jsonb) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT part->>'kind' IS DISTINCT FROM 'CASH' AND EXISTS (SELECT FROM pos_ticket_payments y
    WHERE y.account_id=account AND y.id=(part->>'paymentId')::uuid AND pos_payment_no_till(y.kind::text,y.source,y.terminal_id))
$$;
-- İadenin bütünü: nakit yoksa ve cihazsız yapıldıysa ya da her parçası kasaya girmemiş ödemeye aitse.
CREATE FUNCTION pos_refund_no_till(account uuid, parts jsonb, terminal uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT NOT parts @> '[{"kind":"CASH"}]'::jsonb AND (terminal IS NULL
    OR NOT EXISTS (SELECT FROM jsonb_array_elements(parts) q WHERE NOT pos_refund_part_no_till(account,q)))
$$;

-- Şube kilidi kapanış ile tahsilatı sıralar. Eski satışın iadesi işlem gününe aittir.
CREATE OR REPLACE FUNCTION pos_check_drawer() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  bid uuid;
  cash boolean := false;     -- çekmeceye giren ya da çıkan nakit
  final boolean := false;    -- para kesinleşti, açılışa yazılabilir
  no_till boolean := false;  -- hiçbir kasaya girmeyen para
  refunded boolean := false; -- bankanın sonradan onayladığı iade
  old_session uuid;            -- değişen ödemenin yazıldığı açılış
  sid uuid;
  did uuid;
  d date;
  original date;
BEGIN
  IF TG_TABLE_NAME = 'pos_ticket_payments' THEN
    SELECT branch_id, business_date INTO bid,original FROM pos_tickets
      WHERE account_id=NEW.account_id AND id=NEW.ticket_id;
    final := NEW.status='SUCCESS';
    cash := NEW.kind='CASH' AND final;
    no_till := pos_payment_no_till(NEW.kind::text,NEW.source,NEW.terminal_id);
    IF TG_OP='UPDATE' THEN
      IF NEW.kind <> OLD.kind OR NEW.status <> OLD.status OR NEW.amount <> OLD.amount THEN
        old_session := OLD.drawer_session_id;
      END IF;
    END IF;
  ELSIF TG_TABLE_NAME = 'pos_account_entries' THEN
    IF NEW.kind <> 'COLLECTION' THEN RETURN NEW; END IF;
    bid := NEW.branch_id;
    cash := coalesce(NEW.method='CASH',false);
    final := true;
    no_till := NEW.terminal_id IS NULL AND NOT cash;
  ELSIF TG_TABLE_NAME = 'pos_refunds' THEN
    bid := NEW.branch_id;
    cash := NEW.payments @> '[{"kind":"CASH"}]'::jsonb;
    final := NOT EXISTS (SELECT FROM jsonb_array_elements(NEW.payments) p WHERE p->>'status' IS DISTINCT FROM 'SUCCESS');
    no_till := pos_refund_no_till(NEW.account_id,NEW.payments,NEW.terminal_id);
    IF TG_OP='UPDATE' THEN
      -- Yalnız cihaz iadesinin tamamlanması ilgilendirir. Banka parayı geri verdi, gün kapalı olsa da kayıt durmaz.
      IF NOT final OR NEW.drawer_session_id IS NOT NULL
        OR NOT EXISTS (SELECT FROM jsonb_array_elements(OLD.payments) p WHERE p->>'status' IS DISTINCT FROM 'SUCCESS') THEN
        RETURN NEW;
      END IF;
      refunded := true;
    END IF;
  ELSE
    bid := NEW.branch_id;
    IF TG_OP='UPDATE' THEN
      IF NEW.status = OLD.status AND NEW.total = OLD.total AND NEW.refunded_total > OLD.refunded_total THEN
        -- Kapalı günde yeni iadeyi pos_refunds kuralı durdurur; burada yalnız tamamlanan iadenin toplamı yazılır.
        RETURN NEW;
      END IF;
      original := OLD.business_date;
    END IF;
  END IF;
  IF bid IS NULL THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock_shared(hashtextextended('pos-kasa:' || bid,0));
  SELECT ((now() AT TIME ZONE coalesce(b.timezone,biz.timezone)) -
    make_interval(hours => coalesce(b.day_cutoff_hour,CASE WHEN t.close_hour<t.open_hour THEN t.close_hour END,0)))::date
    INTO d FROM branches b JOIN businesses biz ON biz.id=b.business_id AND biz.account_id=b.account_id
    LEFT JOIN branch_sales_targets t ON t.branch_id=b.id AND t.account_id=b.account_id
    WHERE b.account_id=NEW.account_id AND b.id=bid;
  IF NOT refunded AND (pos_day_closed(NEW.account_id,bid,d)
    OR (original IS NOT NULL AND original <> d AND pos_day_closed(NEW.account_id,bid,original))) THEN
    RAISE EXCEPTION 'POS8_DAY_CLOSED';
  END IF;
  IF TG_TABLE_NAME = 'pos_tickets' THEN RETURN NEW; END IF;

  IF old_session IS NOT NULL AND EXISTS (SELECT FROM pos_drawer_sessions
    WHERE account_id=NEW.account_id AND id=old_session AND closed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'POS8_TILL_CLOSED';
  END IF;
  SELECT id,drawer_id INTO sid,did FROM pos_drawer_sessions
    WHERE account_id=NEW.account_id AND branch_id=bid AND business_date=d AND closed_at IS NULL;
  IF cash AND sid IS NULL AND NOT refunded THEN
    RAISE EXCEPTION 'POS8_DRAWER_REQUIRED';
  END IF;
  IF no_till THEN
    -- Panelden alınan nakit karta çevrilince o kasada aranmaz.
    NEW.drawer_id := NULL;
    NEW.drawer_session_id := NULL;
    RETURN NEW;
  END IF;
  IF NEW.drawer_id IS NULL THEN
    NEW.drawer_id := coalesce(did,(SELECT id FROM pos_drawers WHERE account_id=NEW.account_id AND branch_id=bid));
  END IF;
  IF final AND NEW.drawer_session_id IS NULL THEN NEW.drawer_session_id := sid; END IF;
  RETURN NEW;
END $$;

-- Var olan tetikleyiciler adlarıyla kalır. Cihaz iadesi kayıt eklenirken değil sonradan kesinleşir.
CREATE TRIGGER pos_refund_done_gate BEFORE UPDATE OF payments ON pos_refunds FOR EACH ROW EXECUTE FUNCTION pos_check_drawer();

-- Sayılmış kasanın gideri gün sonuna dek değişmez, silinmez: kasa farkı onunla hesaplandı.
-- Kural burada durur; gideri değiştiren her yol (panel, sabit maliyet, banka, fatura) buradan geçer.
CREATE FUNCTION pos_check_expense_till() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.drawer_session_id IS NOT NULL THEN
    -- Sayım aynı kilidi tek başına alır. Sayım, açılışa yazılmış gideri güncellemez; ikisi birbirini beklemez.
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('pos-kasa:' || OLD.branch_id,0));
    IF EXISTS (SELECT FROM pos_drawer_sessions s WHERE s.account_id=OLD.account_id AND s.id=OLD.drawer_session_id
      AND s.closed_at IS NOT NULL AND NOT pos_day_closed(s.account_id,s.branch_id,s.business_date)) THEN
      RAISE EXCEPTION 'POS8_EXPENSE_TILL_CLOSED';
    END IF;
  END IF;
  -- Günü, şubesi ya da ödeme biçimi değişen gider eski kasasında kalmaz.
  IF (NEW.branch_id,NEW.business_date,NEW.payment_method) IS DISTINCT FROM (OLD.branch_id,OLD.business_date,OLD.payment_method) THEN
    NEW.drawer_session_id := NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pos_expense_till_gate BEFORE UPDATE ON expenses FOR EACH ROW
  WHEN ((OLD.amount,OLD.branch_id,OLD.business_date,OLD.payment_method,OLD.deleted_at,OLD.drawer_session_id)
    IS DISTINCT FROM (NEW.amount,NEW.branch_id,NEW.business_date,NEW.payment_method,NEW.deleted_at,NEW.drawer_session_id))
  EXECUTE FUNCTION pos_check_expense_till();

-- Tamamlanmış iade değişmez kalır; yalnız sayıldığı açılış sonradan yazılır ya da açılış silinince boşalır.
DROP TRIGGER pos_refunds_immutable ON pos_refunds;
CREATE TRIGGER pos_refunds_immutable BEFORE UPDATE ON pos_refunds FOR EACH ROW
  WHEN (OLD.sale_id IS NOT NULL AND (
    (to_jsonb(NEW) - '{drawer_id,drawer_session_id}'::text[]) IS DISTINCT FROM (to_jsonb(OLD) - '{drawer_id,drawer_session_id}'::text[])
    OR (OLD.drawer_session_id IS NOT NULL AND NEW.drawer_session_id IS NOT NULL
      AND (NEW.drawer_session_id <> OLD.drawer_session_id OR NEW.drawer_id IS DISTINCT FROM OLD.drawer_id))))
  EXECUTE FUNCTION pos_immutable_row();
