-- Zamanı gelen ileri tarihli fiyatı zamanlayıcı da uygular; bekleyenler küçük bir kısmi dizinden bulunur.
-- Dizin kurulurken yalnız ileri tarihli fiyat yazımı bekler, satış etkilenmez.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE pos_menu_price_schedules IN SHARE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'İleri tarihli fiyat tablosu kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE INDEX pos_menu_price_schedules_pending_idx ON pos_menu_price_schedules(effective_from) WHERE applied_at IS NULL AND cancelled_at IS NULL;

CREATE FUNCTION pos_due_price_businesses(at_time timestamp, max_rows integer)
  RETURNS TABLE (account_id uuid, business_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT s.account_id, s.business_id FROM pos_menu_price_schedules s
    WHERE s.applied_at IS NULL AND s.cancelled_at IS NULL AND s.effective_from <= at_time
    GROUP BY s.account_id, s.business_id
    LIMIT max_rows
  $$;
REVOKE ALL ON FUNCTION pos_due_price_businesses(timestamp, integer) FROM PUBLIC;
