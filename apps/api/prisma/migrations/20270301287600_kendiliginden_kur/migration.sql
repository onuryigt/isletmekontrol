-- Döviz kuruna Merkez Bankası payı: doluysa kur kendiliğinden güncellenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE pos_currency_rates IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Kur tablosu kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE pos_currency_rates ADD COLUMN margin_bp INTEGER CHECK (margin_bp BETWEEN -2000 AND 2000);

CREATE FUNCTION pos_auto_rate_account_ids()
  RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$ SELECT DISTINCT account_id FROM pos_currency_rates WHERE active AND margin_bp IS NOT NULL $$;
REVOKE ALL ON FUNCTION pos_auto_rate_account_ids() FROM PUBLIC;
