-- Günü gelen sabit maliyetin taslak faturası. Yalnız boş geçilebilir sütun ve tekil dizin ekler.
-- auto_invoice_from: bu günden sonra günü gelen kalemlere taslak fatura açılır; boşsa açılmaz.
-- invoice_vat_rate: beklenen tutarın içindeki KDV oranı; boşsa KDV yazılmaz.
-- invoice_id: kalem için açılan fatura (kalem başına en çok bir tane).
-- Kilitler kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE ledger_invoices IN SHARE ROW EXCLUSIVE MODE;
      LOCK TABLE recurring_costs, recurring_cost_occurrences IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Sabit maliyet faturası için gereken tablolar kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE recurring_costs ADD COLUMN auto_invoice_from date, ADD COLUMN invoice_vat_rate integer;
ALTER TABLE recurring_cost_occurrences ADD COLUMN invoice_id uuid;
CREATE UNIQUE INDEX recurring_cost_occurrences_invoice_id_key ON recurring_cost_occurrences(invoice_id);
ALTER TABLE recurring_cost_occurrences ADD CONSTRAINT recurring_cost_occurrences_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES ledger_invoices(id) ON DELETE SET NULL ON UPDATE CASCADE;
