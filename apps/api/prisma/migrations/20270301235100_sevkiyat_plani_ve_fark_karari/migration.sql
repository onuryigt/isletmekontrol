-- Sevkiyatın planı (zaman, araç, rota), gönderim anı ve teslim farkında gönderenin kararı. Yalnız ekler.
-- Kilitler kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE stock_transfers IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Depo transferleri kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

-- Var olan satırlar okunmaz: denetim yeni yazılanlara uygulanır, eskilerde bu alanlar zaten boştur.
ALTER TABLE stock_transfers
  ADD COLUMN planned_at timestamp(3),
  ADD COLUMN vehicle text,
  ADD COLUMN route text,
  ADD COLUMN prepared_by_name text,
  ADD COLUMN sent_at timestamp(3),
  ADD COLUMN source_decides boolean NOT NULL DEFAULT false,
  ADD COLUMN shortage_proposal text,
  ADD COLUMN difference_decided_at timestamp(3),
  ADD COLUMN difference_decided_by_name text,
  ADD COLUMN difference_decision_note text,
  ADD CONSTRAINT stock_transfers_shortage_proposal_check CHECK (shortage_proposal IN ('RETURN_TO_SOURCE', 'WRITE_OFF', 'NEXT_SHIPMENT')) NOT VALID,
  ADD CONSTRAINT stock_transfers_decision_check CHECK (difference_decided_at IS NULL OR (source_decides AND has_difference)) NOT VALID;
