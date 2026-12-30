-- Dış asistan var olan reçeteyi düzeltmeyi ve seçenek malzemesini önerebilir. Eski satırlar yeni
-- koşulu zaten sağlar; tablo kilit altında okunmasın diye denetim sonraki geçiştedir.
-- Kilit kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE ai_write_actions IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Asistan yazma kaydı kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE ai_write_actions DROP CONSTRAINT ai_write_actions_kind_check;
ALTER TABLE ai_write_actions ADD CONSTRAINT ai_write_actions_kind_check
  CHECK (kind IN ('INVOICE_DRAFT', 'COLLECTION_DRAFT', 'PARTY_CREATE', 'PARTY_UPDATE', 'SHIFT_DRAFT', 'LINE_MATCH', 'STOCK_ITEM', 'STOCK_CATEGORY', 'RECIPE', 'LINE_MATCH_UPDATE', 'LINE_MATCH_REMOVE', 'STOCK_COST', 'RECIPE_UPDATE', 'OPTION_RECIPE')) NOT VALID;
