-- Müşteri kartı: tanımlı tür, bağlı cari ve üye, şifreli fatura bilgisi. Alanlar boş açılır; eski sürüm onları görmeden çalışır.
-- Kilitler kısa beklenir; alınamazsa eldekiler bırakılıp yeniden denenir, açık satış uzun süre beklemez.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE ledger_parties, loyalty_members IN SHARE ROW EXCLUSIVE MODE;
      LOCK TABLE pos_customers IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Müşteri tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE pos_customers
  ADD COLUMN type_id uuid,
  ADD COLUMN party_id uuid,
  ADD COLUMN member_id uuid,
  -- Unvan, vergi ya da T.C. kimlik numarası ve fatura adresi; yalnız şifreli durur.
  ADD COLUMN tax_cipher text,
  ADD CONSTRAINT pos_customers_account_id_type_id_fkey FOREIGN KEY (account_id, type_id) REFERENCES pos_customer_types(account_id, id) ON DELETE SET NULL (type_id) ON UPDATE CASCADE,
  ADD CONSTRAINT pos_customers_account_id_party_id_fkey FOREIGN KEY (account_id, party_id) REFERENCES ledger_parties(account_id, id) ON DELETE SET NULL (party_id) ON UPDATE CASCADE,
  ADD CONSTRAINT pos_customers_account_id_member_id_fkey FOREIGN KEY (account_id, member_id) REFERENCES loyalty_members(account_id, id) ON DELETE SET NULL (member_id) ON UPDATE CASCADE;
CREATE INDEX pos_customers_type_id_idx ON pos_customers(type_id) WHERE type_id IS NOT NULL;
CREATE INDEX pos_customers_party_id_idx ON pos_customers(party_id) WHERE party_id IS NOT NULL;
CREATE INDEX pos_customers_member_id_idx ON pos_customers(member_id) WHERE member_id IS NOT NULL;
