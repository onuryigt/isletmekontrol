-- Uygulama ödemesinin içindeki bahşiş (kuruş). `amount` karttan çekilen tutardır, bahşişi de içerir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE mobile_payments IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Uygulama ödemeleri tablosu kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE mobile_payments ADD COLUMN tip INTEGER NOT NULL DEFAULT 0;
ALTER TABLE mobile_payments ADD CONSTRAINT mobile_payments_tip_check CHECK (tip >= 0 AND tip <= amount);
