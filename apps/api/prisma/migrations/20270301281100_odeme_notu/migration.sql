-- Ödeme yönteminde onay ve not (docs/sozlesme/odeme-dugmesi.md): notun kuralı ve hazır metinleri. Notun kendisi pos_ticket_payments.note alanına yazılır.
-- Kilitler kısa beklenir; alınamazsa bırakılıp yeniden denenir, satış uzun süre beklemez.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE pos_payment_methods IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Ödeme yöntemleri tablosu kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE pos_payment_methods
  ADD COLUMN ask_confirm boolean NOT NULL DEFAULT false,
  ADD COLUMN note_mode text NOT NULL DEFAULT 'NONE' CONSTRAINT pos_payment_methods_note_mode_check CHECK (note_mode IN ('NONE','OPTIONAL','REQUIRED')),
  ADD COLUMN note_presets text[] NOT NULL DEFAULT '{}';
