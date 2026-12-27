-- Bir şubede birden çok kasa (docs/sozlesme/cok-kasa.md). Şubenin var olan kasası "Ana kasa" olur; kasa eklenmedikçe hiçbir kural değişmez.
-- Kilitler kısa beklenir; alınamazsa eldekiler bırakılıp yeniden denenir, satış uzun süre beklemez.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE pos_drawers, pos_terminals IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Kasa tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

-- Ad boşsa ekranda "Ana kasa" yazılır. Kasa silinmez, arşivlenir.
ALTER TABLE pos_drawers
  ADD COLUMN name text CONSTRAINT pos_drawers_name_check CHECK (char_length(name) BETWEEN 1 AND 40),
  ADD COLUMN is_main boolean NOT NULL DEFAULT true,
  ADD COLUMN sort_order integer NOT NULL DEFAULT 0,
  ADD COLUMN archived_at timestamp(3),
  ADD CONSTRAINT pos_drawers_extra_check CHECK (CASE WHEN is_main THEN archived_at IS NULL ELSE name IS NOT NULL END),
  DROP CONSTRAINT pos_drawers_branch_id_key;
CREATE UNIQUE INDEX pos_drawers_main_key ON pos_drawers(branch_id) WHERE is_main;
CREATE INDEX pos_drawers_branch_id_idx ON pos_drawers(branch_id);

-- Boşsa cihaz Ana kasaya bağlıdır.
ALTER TABLE pos_terminals ADD COLUMN drawer_id uuid;
ALTER TABLE pos_terminals ADD CONSTRAINT pos_terminals_drawer_fkey FOREIGN KEY (account_id,drawer_id)
  REFERENCES pos_drawers(account_id,id) ON DELETE SET NULL (drawer_id);
CREATE INDEX pos_terminals_drawer_id_idx ON pos_terminals(drawer_id) WHERE drawer_id IS NOT NULL;

-- Cihazın kasası: kendi kasası, seçilmediyse ya da kaldırıldıysa ve cihazsız işlemde Ana kasa.
CREATE FUNCTION pos_terminal_drawer(account uuid, branch uuid, terminal uuid) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT d.id FROM pos_drawers d
  WHERE d.account_id=account AND d.branch_id=branch AND d.archived_at IS NULL
    AND (d.is_main OR d.id=(SELECT t.drawer_id FROM pos_terminals t WHERE t.account_id=account AND t.branch_id=branch AND t.id=terminal))
  ORDER BY d.is_main LIMIT 1
$$;

-- Satış kapısı 20270301193000 göçündekiyle aynıdır; tek fark, nakdin şubenin herhangi bir kasasını değil cihazın kendi kasasını istemesidir.
-- Gün şubenindir: açık kasaların hepsi aynı iş gününü sürdürür.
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
  d date;                -- takvime göre bugün
  till date;             -- şubede para alabilen açık kasaların günü
  original date;         -- kapanmış adisyonun günü
  moment timestamp;      -- paranın raporlarda sayıldığı an
  closed_day date;
BEGIN
  IF TG_TABLE_NAME = 'pos_ticket_payments' THEN
    -- Açık adisyon hiçbir günün satışı değildir; süresi dolan günden sonrakine geçebilir.
    SELECT branch_id, CASE WHEN status <> 'OPEN' THEN business_date END INTO bid,original FROM pos_tickets
      WHERE account_id=NEW.account_id AND id=NEW.ticket_id;
    final := NEW.status='SUCCESS';
    cash := NEW.kind='CASH' AND final;
    no_till := pos_payment_no_till(NEW.kind::text,NEW.source,NEW.terminal_id);
    IF final THEN moment := coalesce(NEW.settled_at,NEW.created_at); END IF;
    IF TG_OP='UPDATE' THEN
      -- Sayılmış bir günün ödemesi sonradan silinmez ve değişmez.
      IF OLD.status='SUCCESS' THEN moment := coalesce(OLD.settled_at,OLD.created_at); END IF;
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
    moment := NEW.created_at;
  ELSIF TG_TABLE_NAME = 'pos_refunds' THEN
    bid := NEW.branch_id;
    cash := NEW.payments @> '[{"kind":"CASH"}]'::jsonb;
    final := NOT EXISTS (SELECT FROM jsonb_array_elements(NEW.payments) p WHERE p->>'status' IS DISTINCT FROM 'SUCCESS');
    no_till := pos_refund_no_till(NEW.account_id,NEW.payments,NEW.terminal_id);
    moment := NEW.created_at;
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
      IF OLD.status <> 'OPEN' THEN
        original := OLD.business_date;
      ELSIF NEW.status = 'PAID' THEN
        moment := NEW.closed_at;
      END IF;
    END IF;
  END IF;
  IF bid IS NULL THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock_shared(hashtextextended('pos-kasa:' || bid,0));
  d := pos_calendar_day(NEW.account_id,bid,now());
  SELECT max(business_date) INTO till FROM pos_drawer_sessions
    WHERE account_id=NEW.account_id AND branch_id=bid AND closed_at IS NULL AND business_date BETWEEN d-1 AND d;
  IF NOT refunded THEN
    SELECT min(x.day) INTO closed_day
      FROM unnest(ARRAY[coalesce(till,d),original,pos_business_day(NEW.account_id,bid,moment AT TIME ZONE 'UTC')]) AS x(day)
      WHERE x.day IS NOT NULL AND pos_day_closed(NEW.account_id,bid,x.day);
    IF closed_day IS NOT NULL THEN
      RAISE EXCEPTION 'POS8_DAY_CLOSED:%', closed_day;
    END IF;
  END IF;
  IF TG_TABLE_NAME = 'pos_tickets' THEN RETURN NEW; END IF;

  IF old_session IS NOT NULL AND EXISTS (SELECT FROM pos_drawer_sessions
    WHERE account_id=NEW.account_id AND id=old_session AND closed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'POS8_TILL_CLOSED';
  END IF;
  -- Para, işlemi yapan cihazın kasasına yazılır. Kaydın kasası baştan belliyse (bekleyen kart) o kasada kalır.
  did := coalesce((SELECT id FROM pos_drawers WHERE account_id=NEW.account_id AND id=NEW.drawer_id AND archived_at IS NULL),
    pos_terminal_drawer(NEW.account_id,bid,NEW.terminal_id));
  SELECT id INTO sid FROM pos_drawer_sessions
    WHERE account_id=NEW.account_id AND drawer_id=did AND closed_at IS NULL AND business_date BETWEEN d-1 AND d
    ORDER BY business_date DESC LIMIT 1;
  IF cash AND sid IS NULL AND NOT refunded THEN
    SELECT business_date INTO till FROM pos_drawer_sessions WHERE account_id=NEW.account_id AND drawer_id=did AND closed_at IS NULL
      ORDER BY business_date LIMIT 1;
    IF till IS NOT NULL THEN
      RAISE EXCEPTION 'POS8_DRAWER_REQUIRED:EXPIRED:%', till;
    END IF;
    RAISE EXCEPTION 'POS8_DRAWER_REQUIRED:NOT_OPENED';
  END IF;
  IF no_till THEN
    -- Panelden alınan nakit karta çevrilince o kasada aranmaz.
    NEW.drawer_id := NULL;
    NEW.drawer_session_id := NULL;
    RETURN NEW;
  END IF;
  IF NEW.drawer_session_id IS NULL THEN NEW.drawer_id := did; END IF;
  -- Önceki günün kasasız alınmış kartı ya da mobili düzeltilince kendi gününde kalır; bugünkü kasada karşılığı yoktur.
  IF TG_OP='UPDATE' AND TG_TABLE_NAME='pos_ticket_payments' AND NOT cash AND pos_business_day(NEW.account_id,bid,moment AT TIME ZONE 'UTC') < till THEN
    RETURN NEW;
  END IF;
  IF final AND NEW.drawer_session_id IS NULL THEN NEW.drawer_session_id := sid; END IF;
  RETURN NEW;
END $$;
