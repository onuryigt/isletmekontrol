-- Adreste mahalle; pakette siparişin bölgesi ve o anki ücreti. Yalnız ekler: önceki sürüm açıkken sipariş yazılmaya devam eder.
-- Kilitler kısa beklenir; alınamazsa bırakılıp yeniden denenir. Denetimler var olan satırları okumaz (NOT VALID).
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE pos_addresses, pos_deliveries IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Paket tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE pos_addresses ADD COLUMN neighborhood text NOT NULL DEFAULT '';

-- Bölge silinse de siparişin bölgesi okunur: ad ve tutarlar siparişe yazılır, yabancı anahtar yoktur.
ALTER TABLE pos_deliveries
  ADD COLUMN zone_id uuid,
  ADD COLUMN zone_name text,
  ADD COLUMN delivery_fee integer NOT NULL DEFAULT 0,
  ADD COLUMN delivery_fee_tax integer NOT NULL DEFAULT 0;
ALTER TABLE pos_deliveries ADD CONSTRAINT pos_deliveries_delivery_fee_check
  CHECK (delivery_fee >= 0 AND delivery_fee_tax >= 0 AND delivery_fee_tax <= delivery_fee) NOT VALID;
