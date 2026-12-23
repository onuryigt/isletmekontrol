-- Kasa açık kaldığı sürece alınan para o kasanın gününe yazılır (docs/pos-8.md "Gece yarısından sonra nakit").
-- Süre: açılış gününden sonraki iş gününün sonu. Sonrasında kasa nakit almaz, önce gün sonu istenir.

-- Satış ve sayım bu tabloları farklı sıralarla okur; kilit uzun beklenirse arkasındaki satışlar da
-- bekler. Bu yüzden hepsi baştan, kısa beklenerek alınır. Alınamazsa eldekiler bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE pos_drawer_sessions, branches, businesses, branch_sales_targets IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Kasa ve şube tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; docs/pos-8.md "Yayın" adımıyla yeniden deneyin.';
END $$;

-- Kasanın gününün bittiği an. Yalnız takvim gününü aşan kapanışta dolar; boşsa takvim günü geçerlidir.
ALTER TABLE pos_drawer_sessions ADD COLUMN covers_until timestamp(3);

-- Şubenin takvime göre iş günü (saat dilimi ve kesim saati).
CREATE FUNCTION pos_calendar_day(account uuid, branch uuid, moment timestamptz) RETURNS date LANGUAGE sql STABLE AS $$
  SELECT ((moment AT TIME ZONE coalesce(b.timezone,biz.timezone)) -
    make_interval(hours => coalesce(b.day_cutoff_hour,CASE WHEN t.close_hour<t.open_hour THEN t.close_hour END,0)))::date
  FROM branches b JOIN businesses biz ON biz.id=b.business_id AND biz.account_id=b.account_id
  LEFT JOIN branch_sales_targets t ON t.branch_id=b.id AND t.account_id=b.account_id
  WHERE b.account_id=account AND b.id=branch
$$;

-- `day` takvim günündeki bir an, önceki günün kasasına mı ait: kasa hâlâ açık ya da o andan sonra kapandı.
CREATE FUNCTION pos_previous_till(account uuid, branch uuid, day date, moment timestamptz) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT FROM pos_drawer_sessions s WHERE s.account_id=account AND s.branch_id=branch AND s.business_date=day-1
    AND coalesce(s.covers_until > (moment AT TIME ZONE 'UTC'), s.closed_at IS NULL))
$$;

-- Bir anın iş günü. Satış kaydı, kasa kuralı ve cari tahsilat aynı işlevi kullanır; drawer/session-day.ts aynı kuralı aralık olarak hesaplar.
CREATE FUNCTION pos_business_day(account uuid, branch uuid, moment timestamptz) RETURNS date LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN pos_previous_till(account,branch,c.d,moment) THEN c.d-1 ELSE c.d END
  FROM (SELECT pos_calendar_day(account,branch,moment) AS d) c
$$;

-- Geçişten önce süresi dolmuş kasaların geçmişi değişmez: günleri takvim gününün sonunda biter.
ALTER TABLE pos_drawer_sessions NO FORCE ROW LEVEL SECURITY;
ALTER TABLE branches NO FORCE ROW LEVEL SECURITY;
ALTER TABLE businesses NO FORCE ROW LEVEL SECURITY;
ALTER TABLE branch_sales_targets NO FORCE ROW LEVEL SECURITY;
UPDATE pos_drawer_sessions s SET covers_until = (((s.business_date+1)::timestamp
    + make_interval(hours => coalesce(b.day_cutoff_hour,CASE WHEN t.close_hour<t.open_hour THEN t.close_hour END,0)))
    AT TIME ZONE coalesce(b.timezone,biz.timezone)) AT TIME ZONE 'UTC'
  FROM branches b JOIN businesses biz ON biz.id=b.business_id AND biz.account_id=b.account_id
  LEFT JOIN branch_sales_targets t ON t.branch_id=b.id AND t.account_id=b.account_id
  WHERE b.id=s.branch_id AND b.account_id=s.account_id AND s.closed_at IS NULL
    AND s.business_date < pos_calendar_day(s.account_id,s.branch_id,now())-1;
ALTER TABLE branch_sales_targets FORCE ROW LEVEL SECURITY;
ALTER TABLE businesses FORCE ROW LEVEL SECURITY;
ALTER TABLE branches FORCE ROW LEVEL SECURITY;
ALTER TABLE pos_drawer_sessions FORCE ROW LEVEL SECURITY;

-- Satışın iş günü: kasanın kendi gönderdiği gün, yoksa takvim günü; önceki günün kasası sürüyorsa o gün.
CREATE OR REPLACE FUNCTION sale_set_business_date() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  tz text;
  cutoff int;
BEGIN
  IF NEW.given_business_date IS NOT NULL THEN
    NEW.business_date := NEW.given_business_date;
    RETURN NEW;
  END IF;
  SELECT COALESCE(br.timezone, b.timezone),
         COALESCE(br.day_cutoff_hour * 60, CASE WHEN t.close_hour < t.open_hour THEN t.close_hour * 60 END, 0)
    INTO tz, cutoff
    FROM branches br
    JOIN businesses b ON b.id = br.business_id
    LEFT JOIN branch_sales_targets t ON t.branch_id = br.id
    WHERE br.id = NEW.branch_id;
  NEW.business_date := (((NEW.sold_at AT TIME ZONE 'UTC') AT TIME ZONE COALESCE(tz, 'Europe/Istanbul')) - make_interval(mins => COALESCE(cutoff, 0)))::date;
  IF pos_previous_till(NEW.account_id, NEW.branch_id, NEW.business_date, NEW.sold_at AT TIME ZONE 'UTC') THEN
    NEW.business_date := NEW.business_date - 1;
  END IF;
  RETURN NEW;
END $$;

-- Şube kilidi gün sonu ile tahsilatı sıralar. Hata metnindeki gün ve neden ekrana taşınır;
-- baştaki kod değişmez, önceki sürüm de tanır.
CREATE OR REPLACE FUNCTION pos_check_drawer() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  bid uuid;
  cash boolean := false;
  d date;                -- takvime göre bugün
  till date;             -- nakit alabilen açık kasanın günü
  original date;         -- kapanmış adisyonun günü
  moment timestamp;      -- paranın raporlarda sayıldığı an
  closed_day date;
BEGIN
  IF TG_TABLE_NAME = 'pos_ticket_payments' THEN
    -- Açık adisyon hiçbir günün satışı değildir; süresi dolan kasadan sonraki güne geçebilir.
    SELECT branch_id, CASE WHEN status <> 'OPEN' THEN business_date END INTO bid,original FROM pos_tickets
      WHERE account_id=NEW.account_id AND id=NEW.ticket_id;
    cash := NEW.kind='CASH' AND NEW.status='SUCCESS';
    IF NEW.status='SUCCESS' THEN moment := coalesce(NEW.settled_at,NEW.created_at); END IF;
    IF TG_OP='UPDATE' THEN
      -- Sayılmış bir günün ödemesi sonradan silinmez ve değişmez.
      IF OLD.status='SUCCESS' THEN moment := coalesce(OLD.settled_at,OLD.created_at); END IF;
    END IF;
  ELSIF TG_TABLE_NAME = 'pos_account_entries' THEN
    IF NEW.kind <> 'COLLECTION' THEN RETURN NEW; END IF;
    bid := NEW.branch_id;
    cash := NEW.method='CASH';
    moment := NEW.created_at;
  ELSIF TG_TABLE_NAME = 'pos_refunds' THEN
    bid := NEW.branch_id;
    cash := NEW.payments @> '[{"kind":"CASH"}]'::jsonb;
    moment := NEW.created_at;
  ELSE
    bid := NEW.branch_id;
    IF TG_OP='UPDATE' THEN
      IF OLD.status <> 'OPEN' THEN
        IF NEW.refunded_total = OLD.refunded_total OR NEW.status <> OLD.status OR NEW.total <> OLD.total THEN
          original := OLD.business_date;
        END IF;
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
  SELECT min(business_date) INTO closed_day FROM pos_drawer_sessions WHERE account_id=NEW.account_id AND branch_id=bid
    AND closed_at IS NOT NULL AND business_date IN (coalesce(till,d),original,pos_business_day(NEW.account_id,bid,moment AT TIME ZONE 'UTC'));
  IF closed_day IS NOT NULL THEN
    RAISE EXCEPTION 'POS8_DAY_CLOSED:%', closed_day;
  END IF;
  IF cash AND till IS NULL THEN
    SELECT business_date INTO till FROM pos_drawer_sessions WHERE account_id=NEW.account_id AND branch_id=bid AND closed_at IS NULL
      ORDER BY business_date LIMIT 1;
    IF till IS NOT NULL THEN
      RAISE EXCEPTION 'POS8_DRAWER_REQUIRED:EXPIRED:%', till;
    END IF;
    RAISE EXCEPTION 'POS8_DRAWER_REQUIRED:NOT_OPENED';
  END IF;
  RETURN NEW;
END $$;

-- Gününü aşan kasa kapanınca, günü kasanın aralığına uymayan satışlar düzelir; adisyon satışını izler.
-- İki durumda satır bulur: (1) yayın aralığında önceki sürüm kasayı takvim gününe göre sayıp covers_until yazmadan
-- kapattı: sonraki günün satışları kendi gününe döner, o para sonraki kasada sayılır; (2) göç anında açık olan
-- kasanın gece yarısından sonraki kartlı satışları önceki kuralla yazılmıştı: kasanın gününe alınır.
-- Uymayan satır yoksa hiçbir satır kilitlenmez.
CREATE FUNCTION pos_till_recount() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE wrong uuid[];
BEGIN
  IF pos_calendar_day(NEW.account_id,NEW.branch_id,NEW.closed_at AT TIME ZONE 'UTC') <= NEW.business_date THEN RETURN NULL; END IF;
  SELECT array_agg(s.id ORDER BY s.id) INTO wrong FROM sales s
    WHERE s.account_id=NEW.account_id AND s.branch_id=NEW.branch_id AND s.given_business_date IS NULL
      AND s.business_date IN (NEW.business_date,NEW.business_date+1)
      AND s.business_date <> pos_business_day(s.account_id,s.branch_id,s.sold_at AT TIME ZONE 'UTC');
  IF wrong IS NULL THEN RETURN NULL; END IF;
  -- Canlı işlem önce adisyonu, sonra satışı kilitler; aynı sıra izlenir.
  PERFORM t.id FROM pos_tickets t WHERE t.account_id=NEW.account_id AND t.branch_id=NEW.branch_id AND t.sale_id=ANY(wrong) ORDER BY t.id FOR UPDATE;
  UPDATE sales SET sold_at=sold_at WHERE account_id=NEW.account_id AND id=ANY(wrong);
  UPDATE pos_tickets t SET business_date=s.business_date FROM sales s
    WHERE s.id=ANY(wrong) AND s.account_id=NEW.account_id AND t.sale_id=s.id AND t.account_id=s.account_id AND t.branch_id=NEW.branch_id;
  RETURN NULL;
END $$;
CREATE TRIGGER pos_till_recount AFTER UPDATE OF closed_at ON pos_drawer_sessions FOR EACH ROW
  WHEN (OLD.closed_at IS NULL AND NEW.closed_at IS NOT NULL)
  EXECUTE FUNCTION pos_till_recount();
