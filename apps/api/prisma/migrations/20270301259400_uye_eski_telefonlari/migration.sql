-- Üyenin telefonu değişince eski numaranın özeti ve değişim anı saklanır: üye silinirken o güne dek eski numarayla
-- yazılmış adisyon, satış ve rezervasyonlar da bulunur. Numaranın kendisi yazılmaz; üye silinince kayıt da silinir.
-- Misafir notunun ve rezervasyondaki kartın yazıldığı an da saklanır: numara el değiştirdiyse kimin olduğu bununla bilinir.
-- Kilit kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, loyalty_members IN SHARE ROW EXCLUSIVE MODE;
      LOCK TABLE pos_customers, pos_reservations IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Üye, müşteri ya da rezervasyon tablosu kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE pos_customers ADD COLUMN guest_note_at timestamp(3);
ALTER TABLE pos_reservations ADD COLUMN customer_set_at timestamp(3);

CREATE TABLE loyalty_member_phones (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  business_id uuid NOT NULL,
  member_id uuid NOT NULL,
  phone_hash text NOT NULL,
  until timestamp(3) NOT NULL,
  CONSTRAINT loyalty_member_phones_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT loyalty_member_phones_member_fkey FOREIGN KEY (account_id, member_id) REFERENCES loyalty_members(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX loyalty_member_phones_account_id_idx ON loyalty_member_phones(account_id);
CREATE INDEX loyalty_member_phones_member_id_idx ON loyalty_member_phones(member_id);
CREATE INDEX loyalty_member_phones_business_id_phone_hash_idx ON loyalty_member_phones(business_id, phone_hash);
ALTER TABLE loyalty_member_phones ENABLE ROW LEVEL SECURITY;
ALTER TABLE loyalty_member_phones FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON loyalty_member_phones
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
