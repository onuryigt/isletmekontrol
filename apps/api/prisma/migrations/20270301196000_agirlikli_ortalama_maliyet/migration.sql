-- Ağırlıklı ortalama ve şubeye göre maliyet (docs/sozlesme/urun-maliyeti.md).
-- Yalnız ekler: önceki sürüm açıkken stok hareketi ve satış yazılmaya devam eder.
--
-- Kilitler baştan alınır ve her biri kısa beklenir; alınamazsa eldekiler bırakılıp yeniden denenir.
-- Tablo doldurulurken yeni stok hareketi bekler, hata almaz.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE stock_movements, stock_transfers, stock_settings IN ACCESS EXCLUSIVE MODE;
      -- Yeni tablonun yabancı anahtarları bu tabloları bu düzeyde kilitler.
      LOCK TABLE branches, stock_products IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Stok tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE stock_settings
  ADD COLUMN cost_method text NOT NULL DEFAULT 'LAST' CONSTRAINT stock_settings_cost_method_check CHECK (cost_method IN ('LAST','AVERAGE')),
  ADD COLUMN cost_by_branch boolean NOT NULL DEFAULT false;

-- Hareketin fiyatı belgesinden mi geldi. Boş: önceki sürüm yazdı.
ALTER TABLE stock_movements ADD COLUMN cost_given boolean;

CREATE TABLE stock_daily_totals (
  account_id uuid NOT NULL, business_id uuid NOT NULL, branch_id uuid NOT NULL, product_id uuid NOT NULL,
  day date NOT NULL,
  net_quantity numeric(18,4) NOT NULL DEFAULT 0,
  priced_quantity numeric(18,4) NOT NULL DEFAULT 0,
  priced_value numeric(24,6) NOT NULL DEFAULT 0,
  PRIMARY KEY (branch_id, product_id, day),
  CONSTRAINT stock_daily_totals_branch_fkey FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE,
  CONSTRAINT stock_daily_totals_product_fkey FOREIGN KEY (account_id, product_id) REFERENCES stock_products(account_id, id) ON DELETE CASCADE
);
CREATE INDEX stock_daily_totals_account_id_idx ON stock_daily_totals(account_id);
CREATE INDEX stock_daily_totals_business_id_product_id_day_idx ON stock_daily_totals(business_id, product_id, day);

ALTER TABLE stock_daily_totals ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_daily_totals FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON stock_daily_totals
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Uygulama rolünün yetkileri geçişten sonra ayrı bir adımda verilir. Önceki sürümün yazdığı
-- hareket yeni tabloya hemen işlenir: bakiye tablosunu kullanan roller burada da aynı yetkiyi alır.
DO $$
DECLARE g record;
BEGIN
  FOR g IN SELECT a.grantee::regrole::text AS role, string_agg(DISTINCT a.privilege_type, ',') AS privileges
    FROM pg_class c, aclexplode(c.relacl) a
    WHERE c.oid = 'stock_levels'::regclass AND a.grantee <> 0 AND a.grantee <> c.relowner
      AND a.privilege_type IN ('SELECT','INSERT','UPDATE','DELETE')
    GROUP BY a.grantee
  LOOP
    EXECUTE format('GRANT %s ON stock_daily_totals TO %s', g.privileges, g.role);
  END LOOP;
END $$;

-- Hareket ortalamayı değiştirir mi: fiyatlı alış, açılış, üretim ve başka işletmeden gelen transfer; bunların iptali.
-- Önceki sürümün hareketinde fiyatın belgeden gelip gelmediği bilinmez; tür ve kaynağa bakılır.
CREATE FUNCTION stock_movement_priced(m stock_movements) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT m.unit_cost > 0 AND CASE
    WHEN m.cost_given THEN m.type::text IN ('PURCHASE','PURCHASE_REVERSAL','OPENING','PRODUCTION_OUTPUT','TRANSFER_IN','TRANSFER_REVERSAL')
    WHEN m.cost_given IS NOT NULL THEN false
    WHEN m.type::text IN ('OPENING','PRODUCTION_OUTPUT') THEN true
    WHEN m.type::text IN ('PURCHASE','PURCHASE_REVERSAL') THEN m.source_type = 'STOCK_ENTRY'
    WHEN m.type::text IN ('TRANSFER_IN','TRANSFER_REVERSAL') THEN m.source_type = 'STOCK_TRANSFER' AND EXISTS (
      SELECT FROM stock_transfers t WHERE t.account_id = m.account_id AND t.id = m.source_id
        AND t.source_business_id <> t.target_business_id AND t.target_warehouse_id = m.warehouse_id AND t.status <> 'CANCELLED')
    ELSE false END
$$;

CREATE FUNCTION stock_movement_daily_total() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE priced boolean := coalesce(stock_movement_priced(NEW), false);
BEGIN
  INSERT INTO stock_daily_totals AS d (account_id, business_id, branch_id, product_id, day, net_quantity, priced_quantity, priced_value)
  VALUES (NEW.account_id, NEW.business_id, NEW.branch_id, NEW.product_id, NEW.business_date, NEW.quantity,
    CASE WHEN priced THEN NEW.quantity ELSE 0 END, CASE WHEN priced THEN NEW.quantity * NEW.unit_cost ELSE 0 END)
  ON CONFLICT (branch_id, product_id, day) DO UPDATE SET
    net_quantity = d.net_quantity + EXCLUDED.net_quantity,
    priced_quantity = d.priced_quantity + EXCLUDED.priced_quantity,
    priced_value = d.priced_value + EXCLUDED.priced_value;
  RETURN NULL;
END $$;
CREATE TRIGGER stock_movement_daily_total AFTER INSERT ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION stock_movement_daily_total();

-- Günlük toplamı hareketlerin toplamını tutmayan şube, ürün ve gün sayısı; 0 olmalıdır.
CREATE FUNCTION stock_daily_totals_diff() RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT count(*) FROM (
    SELECT branch_id, product_id, business_date AS day, sum(quantity) AS q FROM stock_movements GROUP BY 1, 2, 3
  ) m FULL JOIN stock_daily_totals d USING (branch_id, product_id, day)
  WHERE m.q IS DISTINCT FROM d.net_quantity
$$;

-- Eski hareketler. Satır güvenliği yalnız bu okuma ve yazma için kalkar.
-- Fiyat denetimi yalnız fiyat taşıyabilen türlerde çağrılır: hareketlerin çoğu satıştır, tablo kısa süre kilitli kalır.
ALTER TABLE stock_movements NO FORCE ROW LEVEL SECURITY;
ALTER TABLE stock_transfers NO FORCE ROW LEVEL SECURITY;
ALTER TABLE stock_daily_totals NO FORCE ROW LEVEL SECURITY;
INSERT INTO stock_daily_totals (account_id, business_id, branch_id, product_id, day, net_quantity, priced_quantity, priced_value)
SELECT m.account_id, m.business_id, m.branch_id, m.product_id, m.business_date, sum(m.quantity),
  coalesce(sum(m.quantity) FILTER (WHERE m.priced), 0),
  coalesce(sum(m.quantity * m.unit_cost) FILTER (WHERE m.priced), 0)
FROM (
  SELECT x.*, CASE WHEN x.type::text IN ('PURCHASE','PURCHASE_REVERSAL','OPENING','PRODUCTION_OUTPUT','TRANSFER_IN','TRANSFER_REVERSAL') THEN stock_movement_priced(x) ELSE false END AS priced
  FROM stock_movements x OFFSET 0
) m
GROUP BY m.account_id, m.business_id, m.branch_id, m.product_id, m.business_date;

DO $$
DECLARE n bigint;
BEGIN
  IF row_security_active('stock_movements') OR row_security_active('stock_daily_totals') THEN
    RAISE EXCEPTION 'Günlük stok toplamları denetlenemedi: % rolü bütün hesapların hareketlerini göremiyor.', current_user;
  END IF;
  n := stock_daily_totals_diff();
  IF n > 0 THEN
    RAISE EXCEPTION 'Günlük stok toplamları hareketlerle tutmuyor (% kayıt). Geçiş durduruldu, hiçbir şey değişmedi.', n;
  END IF;
END $$;
ALTER TABLE stock_daily_totals FORCE ROW LEVEL SECURITY;
ALTER TABLE stock_transfers FORCE ROW LEVEL SECURITY;
ALTER TABLE stock_movements FORCE ROW LEVEL SECURITY;
