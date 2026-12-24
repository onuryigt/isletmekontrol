-- Vergi numarası olmayan tedarikçinin satır eşleşmesi cari kimliğiyle tutulur.
-- Dolu supplier_party_id: kural yalnız o cariye uygulanır (supplier_tax_id boş olsa da genel kural değildir).
-- Kilitler kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE ledger_parties IN SHARE ROW EXCLUSIVE MODE;
      LOCK TABLE invoice_line_matches IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Satır eşleşmesi için gereken tablolar kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE invoice_line_matches ADD COLUMN supplier_party_id uuid;
ALTER TABLE invoice_line_matches ADD CONSTRAINT invoice_line_matches_party_fkey FOREIGN KEY (account_id, supplier_party_id) REFERENCES ledger_parties(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX invoice_line_matches_supplier_party_id_idx ON invoice_line_matches(supplier_party_id);
-- Tekillik cariyi de sayar: aynı satır adı iki ayrı caride iki ayrı karta gidebilir.
CREATE UNIQUE INDEX invoice_line_matches_active_supplier_text_key ON invoice_line_matches (business_id, COALESCE(supplier_tax_id, ''), COALESCE(supplier_party_id::text, ''), text_key) WHERE archived_at IS NULL AND text_key IS NOT NULL;
DROP INDEX invoice_line_matches_active_text_key;
