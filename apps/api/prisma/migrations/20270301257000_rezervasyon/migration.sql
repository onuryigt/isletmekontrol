-- Rezervasyon, bekleme listesi ve misafir kartı. Misafir ayrı bir defter değildir: şubenin müşteri kartıdır (pos_customers).
-- Kilit kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, branches, pos_tables, pos_tickets IN SHARE ROW EXCLUSIVE MODE;
      LOCK TABLE pos_customers IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Masa ve müşteri tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

-- Engel notu şifreli durur; engelin olup olmadığını yalnız ayrı izni olan görür.
ALTER TABLE pos_customers
  ADD COLUMN guest_note text,
  ADD COLUMN block_cipher text,
  ADD COLUMN blocked_at timestamp(3),
  ADD COLUMN blocked_by_name text;

CREATE TABLE pos_reservations (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  request_id uuid NOT NULL,
  last_request_id uuid,
  status text NOT NULL,
  customer_id uuid,
  name text NOT NULL,
  party_size integer NOT NULL,
  starts_at timestamp(3) NOT NULL,
  ends_at timestamp(3) NOT NULL,
  note text,
  ticket_id uuid,
  seated_at timestamp(3),
  closed_at timestamp(3),
  closed_by_name text,
  close_reason text,
  created_by_name text NOT NULL,
  updated_by_name text,
  version integer NOT NULL DEFAULT 1,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamp(3) NOT NULL,
  CONSTRAINT pos_reservations_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_reservations_branch_fkey FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_reservations_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES pos_customers(id) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT pos_reservations_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES pos_tickets(id) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT pos_reservations_status_check CHECK (status IN ('PENDING', 'WAITING', 'CONFIRMED', 'SEATED', 'CANCELLED', 'REJECTED', 'NO_SHOW')),
  -- Erken oturan misafirin süresi oturduğu andan başlar.
  CONSTRAINT pos_reservations_range_check CHECK (ends_at > least(starts_at, coalesce(seated_at, starts_at)) AND party_size > 0)
);
-- Aynı istek iki kez gelirse ikinci kayıt açılmaz.
CREATE UNIQUE INDEX pos_reservations_account_id_request_id_key ON pos_reservations(account_id, request_id);
CREATE INDEX pos_reservations_branch_id_starts_at_idx ON pos_reservations(branch_id, starts_at);
CREATE INDEX pos_reservations_customer_id_idx ON pos_reservations(customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX pos_reservations_ticket_id_idx ON pos_reservations(ticket_id) WHERE ticket_id IS NOT NULL;
ALTER TABLE pos_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_reservations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_reservations
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Onay bekleyen istekler gününe bakılmadan listelenir.
CREATE INDEX pos_reservations_branch_id_ends_at_idx ON pos_reservations(branch_id, ends_at) WHERE status = 'PENDING';

-- Rezervasyonun açtığı ya da bağlandığı bütün adisyonlar. Rezervasyondaki bağ iptal ve yeniden oturtmada değişir;
-- misafir silinince adı eski adisyonlarda da bulunsun diye bu iz kalır.
CREATE TABLE pos_reservation_tickets (
  reservation_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  account_id uuid NOT NULL,
  CONSTRAINT pos_reservation_tickets_pkey PRIMARY KEY (reservation_id, ticket_id),
  CONSTRAINT pos_reservation_tickets_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_reservation_tickets_reservation_id_fkey FOREIGN KEY (reservation_id) REFERENCES pos_reservations(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_reservation_tickets_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES pos_tickets(id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX pos_reservation_tickets_account_id_idx ON pos_reservation_tickets(account_id);
CREATE INDEX pos_reservation_tickets_ticket_id_idx ON pos_reservation_tickets(ticket_id);
ALTER TABLE pos_reservation_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_reservation_tickets FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_reservation_tickets
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

CREATE TABLE pos_reservation_tables (
  reservation_id uuid NOT NULL,
  table_id uuid NOT NULL,
  account_id uuid NOT NULL,
  -- İlk masa (0): oturtulunca adisyon bu masada açılır.
  sort_order integer NOT NULL DEFAULT 0,
  CONSTRAINT pos_reservation_tables_pkey PRIMARY KEY (reservation_id, table_id),
  CONSTRAINT pos_reservation_tables_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_reservation_tables_reservation_id_fkey FOREIGN KEY (reservation_id) REFERENCES pos_reservations(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_reservation_tables_table_id_fkey FOREIGN KEY (table_id) REFERENCES pos_tables(id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX pos_reservation_tables_account_id_idx ON pos_reservation_tables(account_id);
CREATE INDEX pos_reservation_tables_table_id_idx ON pos_reservation_tables(table_id);
ALTER TABLE pos_reservation_tables ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_reservation_tables FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_reservation_tables
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
