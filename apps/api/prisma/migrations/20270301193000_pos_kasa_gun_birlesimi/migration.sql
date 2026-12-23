-- Satış kapısını iki geçiş de baştan yazar: 20270301187000 (kasa ve gün) ile 20270301192000 (gece yarısı).
-- Sıra veritabanına göre değişir: boş kurulumda 192000, onu daha önce almış sunucuda 187000 sonda çalışır.
-- Birleşik kural burada, ikisinden de sonra yazılır (docs/pos-8.md "Satış kapısı").
--
-- Açık kasa takvim gününe göre değil dün ile bugün arasında aranır; kapanmış gün, kasanın değil
-- iş gününün kapanışıdır (pos_day_closed). Para kesinleşince açık olan açılışa yazılır.
-- Şube kilidi sayım ve gün sonu ile tahsilatı sıralar. Hata metnindeki gün ve neden ekrana taşınır.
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
  till date;             -- nakit alabilen açık kasanın günü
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
  SELECT id,drawer_id,business_date INTO sid,did,till FROM pos_drawer_sessions
    WHERE account_id=NEW.account_id AND branch_id=bid AND closed_at IS NULL AND business_date BETWEEN d-1 AND d
    ORDER BY business_date DESC LIMIT 1;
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
  IF cash AND till IS NULL AND NOT refunded THEN
    SELECT business_date INTO till FROM pos_drawer_sessions WHERE account_id=NEW.account_id AND branch_id=bid AND closed_at IS NULL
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
  IF NEW.drawer_id IS NULL THEN
    NEW.drawer_id := coalesce(did,(SELECT id FROM pos_drawers WHERE account_id=NEW.account_id AND branch_id=bid));
  END IF;
  -- Önceki günün kasasız alınmış kartı ya da mobili düzeltilince kendi gününde kalır; bugünkü kasada karşılığı yoktur.
  IF TG_OP='UPDATE' AND TG_TABLE_NAME='pos_ticket_payments' AND NOT cash AND pos_business_day(NEW.account_id,bid,moment AT TIME ZONE 'UTC') < till THEN
    RETURN NEW;
  END IF;
  IF final AND NEW.drawer_session_id IS NULL THEN NEW.drawer_session_id := sid; END IF;
  RETURN NEW;
END $$;
