-- Alış faturasının satırları birden çok siparişin satırına bağlanır; teslim satırı faturayla girmiş miktarı taşır. Yalnız ekler.
-- Kilitler kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, ledger_invoices, ledger_invoice_lines, purchase_orders, purchase_order_lines IN SHARE ROW EXCLUSIVE MODE;
      LOCK TABLE purchase_receipt_lines IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Fatura bağları için gereken tablolar kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

-- Bu teslimde stoğa yazılmayan miktar (mal onaylı faturayla girmişti), sipariş satırının birimiyle.
ALTER TABLE purchase_receipt_lines ADD COLUMN stock_skipped numeric(18,6) NOT NULL DEFAULT 0;

CREATE TABLE purchase_invoice_line_links (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  invoice_id uuid NOT NULL,
  invoice_line_id uuid NOT NULL,
  order_id uuid NOT NULL,
  order_line_id uuid NOT NULL,
  -- Fatura satırının birimiyle.
  quantity numeric(18,4) NOT NULL,
  -- Stok kartının birimiyle.
  base_quantity numeric(18,6) NOT NULL,
  -- Bağlı miktarın bu faturanın onayıyla stoğa giren kısmı (stok kartının birimiyle).
  stocked_quantity numeric(18,6) NOT NULL DEFAULT 0,
  -- Fatura fiyatının sipariş fiyatına göre bindeki farkı.
  price_diff_permille integer,
  note text,
  linked_by_id uuid,
  linked_by_name text NOT NULL,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT purchase_invoice_line_links_quantity_check CHECK (quantity > 0 AND base_quantity > 0 AND stocked_quantity >= 0),
  CONSTRAINT purchase_invoice_line_links_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT purchase_invoice_line_links_invoice_fkey FOREIGN KEY (account_id, invoice_id) REFERENCES ledger_invoices(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT purchase_invoice_line_links_invoice_line_fkey FOREIGN KEY (invoice_line_id) REFERENCES ledger_invoice_lines(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT purchase_invoice_line_links_order_fkey FOREIGN KEY (account_id, order_id) REFERENCES purchase_orders(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT purchase_invoice_line_links_order_line_fkey FOREIGN KEY (account_id, order_line_id) REFERENCES purchase_order_lines(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX purchase_invoice_line_links_account_id_id_key ON purchase_invoice_line_links(account_id, id);
CREATE INDEX purchase_invoice_line_links_account_id_idx ON purchase_invoice_line_links(account_id);
CREATE UNIQUE INDEX purchase_invoice_line_links_pair_key ON purchase_invoice_line_links(invoice_line_id, order_line_id);
CREATE INDEX purchase_invoice_line_links_invoice_id_idx ON purchase_invoice_line_links(invoice_id);
CREATE INDEX purchase_invoice_line_links_order_id_idx ON purchase_invoice_line_links(order_id);
CREATE INDEX purchase_invoice_line_links_order_line_id_idx ON purchase_invoice_line_links(order_line_id);
ALTER TABLE purchase_invoice_line_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_invoice_line_links FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON purchase_invoice_line_links
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
