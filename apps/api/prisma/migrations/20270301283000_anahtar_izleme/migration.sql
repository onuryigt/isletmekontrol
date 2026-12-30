-- Dış program anahtarı bu ana kadar yalnız izlenir: kapalı okuma grubu ve dolan günlük tavan engellenmez, kayda düşer.
-- Boş: her şey engellenir. Eski sürüm sütunu okumaz ve hepsini engeller; geri dönüş yetki açmaz.
-- Her dış istek bu tabloyu okur: kilit kısa beklenir, alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE api_keys IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Dış anahtar tablosu kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE api_keys ADD COLUMN monitor_until timestamp(3);
