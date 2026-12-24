-- Caride adisyon seçerek kapatma (docs/pos-5.md "Cari tahsilatın adisyonlarla eşleşmesi").
--
-- Bakiye bugünkü gibi yalnız hareketlerin toplamıdır; eşleştirme hiçbir tutarı değiştirmez.
-- `matching` boş olan eski tahsilat eşleşmemiştir: hangi adisyonu kapattığı sonradan uydurulmaz.
--
-- Kilit kısa beklenir, alınamazsa yeniden denenir: satış beklemez.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE pos_account_entries IN ACCESS EXCLUSIVE MODE;
      LOCK TABLE ledger_parties IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Cari tablosu kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE pos_account_entries
  -- Tahsilatın adisyonlara dağıtım kararı: kip, seçilen adisyonlar ve ilk sonuç.
  ADD COLUMN matching jsonb,
  -- Geri alınan tahsilat: kim, neden; kasası sayılmışsa parayı geri veren satırın kimliği.
  ADD COLUMN reversal jsonb,
  -- Bu satır, kasası sayılmış bir tahsilatı geri verir.
  ADD COLUMN reverses_id uuid;
CREATE UNIQUE INDEX pos_account_entries_account_id_id_key ON pos_account_entries(account_id, id);
CREATE UNIQUE INDEX pos_account_entries_reverses_id_key ON pos_account_entries(reverses_id) WHERE reverses_id IS NOT NULL;

CREATE TABLE pos_account_allocations (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  business_id uuid NOT NULL,
  party_id uuid NOT NULL,
  -- Alacak satırı: tahsilat, indirim ya da avans.
  credit_entry_id uuid NOT NULL,
  -- Adisyonun cariye yazılan harcaması.
  charge_entry_id uuid NOT NULL,
  amount integer NOT NULL CONSTRAINT pos_account_allocations_amount_check CHECK (amount > 0),
  by_name text NOT NULL,
  created_at timestamp(3) NOT NULL DEFAULT now(),
  -- Tahsilat geri alınınca ya da adisyon iade edilince dolar; satır silinmez.
  released_at timestamp(3),
  release_reason text,
  CONSTRAINT pos_account_allocations_party_fkey FOREIGN KEY (account_id, party_id) REFERENCES ledger_parties(account_id, id) ON DELETE CASCADE,
  CONSTRAINT pos_account_allocations_credit_fkey FOREIGN KEY (account_id, credit_entry_id) REFERENCES pos_account_entries(account_id, id) ON DELETE CASCADE,
  CONSTRAINT pos_account_allocations_charge_fkey FOREIGN KEY (account_id, charge_entry_id) REFERENCES pos_account_entries(account_id, id) ON DELETE CASCADE
);
CREATE INDEX pos_account_allocations_party_id_idx ON pos_account_allocations(party_id) WHERE released_at IS NULL;
CREATE INDEX pos_account_allocations_credit_entry_id_idx ON pos_account_allocations(credit_entry_id);
CREATE INDEX pos_account_allocations_charge_entry_id_idx ON pos_account_allocations(charge_entry_id);

ALTER TABLE pos_account_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_account_allocations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_account_allocations
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Uygulama rolünün yetkileri geçişten sonra ayrı bir adımda verilir. Cari özeti yeni
-- tabloyu hemen okur: cari hareketlerini kullanan roller burada da aynı yetkiyi alır.
DO $$
DECLARE g record;
BEGIN
  FOR g IN SELECT a.grantee::regrole::text AS role, string_agg(DISTINCT a.privilege_type, ',') AS privileges
    FROM pg_class c, aclexplode(c.relacl) a
    WHERE c.oid = 'pos_account_entries'::regclass AND a.grantee <> 0 AND a.grantee <> c.relowner
      AND a.privilege_type IN ('SELECT','INSERT','UPDATE','DELETE')
    GROUP BY a.grantee
  LOOP
    EXECUTE format('GRANT %s ON pos_account_allocations TO %s', g.privileges, g.role);
  END LOOP;
END $$;
