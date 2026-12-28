-- İşletmenin kendi satış kanalı (docs/sozlesme/kendi-kanal.md): fiyat listesi sipariş türüne bağlanır; kasa, hangi ayrı fiyatları gösterebildiğini bildirir.
-- Kilitler kısa beklenir; alınamazsa eldekiler bırakılıp yeniden denenir, satış uzun süre beklemez.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE pos_price_lists, pos_terminals IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Fiyat listesi tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE pos_price_lists ADD COLUMN order_types text[] NOT NULL DEFAULT '{}';
ALTER TABLE pos_terminals ADD COLUMN price_scopes text[] NOT NULL DEFAULT '{}';
