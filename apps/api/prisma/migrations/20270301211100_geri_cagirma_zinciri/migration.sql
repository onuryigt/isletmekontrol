-- Geri çağırma: geri çağrılan malzemeden üretilen partiler, imha ve iade arasında bölünen sonuç,
-- bildirim günleri ve yapılacaklar. Yalnız ekler.
-- Kilitler kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE stock_recalls IN ACCESS EXCLUSIVE MODE;
      LOCK TABLE stock_lots, accounts IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Geri çağırma tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

-- SPLIT: kalan miktar imha ve iade arasında bölündü.
ALTER TABLE stock_recalls DROP CONSTRAINT stock_recalls_values_check;
ALTER TABLE stock_recalls ADD CONSTRAINT stock_recalls_values_check
  CHECK (source IN ('SUPPLIER', 'INTERNAL', 'OFFICIAL')
    AND status IN ('OPEN', 'CLOSED', 'CANCELLED')
    AND (disposition IS NULL OR disposition IN ('WASTED', 'RETURNED', 'RELEASED', 'SPLIT'))
    AND (status = 'OPEN' OR closed_at IS NOT NULL));

ALTER TABLE stock_recalls
  ADD COLUMN photo_required boolean NOT NULL DEFAULT false,
  ADD COLUMN report_no text,
  ADD COLUMN authority_notified_on date,
  ADD COLUMN customers_notified_on date;

CREATE TABLE stock_recall_lots (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  recall_id uuid NOT NULL,
  lot_id uuid NOT NULL,
  produced boolean NOT NULL DEFAULT false,
  wasted_quantity numeric(18,4),
  returned_quantity numeric(18,4),
  added_by_name text NOT NULL,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT stock_recall_lots_quantity_check CHECK (wasted_quantity >= 0 AND returned_quantity >= 0),
  CONSTRAINT stock_recall_lots_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT stock_recall_lots_account_id_recall_id_fkey FOREIGN KEY (account_id, recall_id) REFERENCES stock_recalls(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT stock_recall_lots_account_id_lot_id_fkey FOREIGN KEY (account_id, lot_id) REFERENCES stock_lots(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX stock_recall_lots_recall_id_lot_id_key ON stock_recall_lots(recall_id, lot_id);
CREATE INDEX stock_recall_lots_account_id_idx ON stock_recall_lots(account_id);
CREATE INDEX stock_recall_lots_lot_id_idx ON stock_recall_lots(lot_id);
ALTER TABLE stock_recall_lots ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_recall_lots FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON stock_recall_lots
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

CREATE TABLE stock_recall_tasks (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  recall_id uuid NOT NULL,
  title text NOT NULL,
  due_on date,
  done_at timestamp(3),
  done_by_name text,
  created_by_name text NOT NULL,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT stock_recall_tasks_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT stock_recall_tasks_account_id_recall_id_fkey FOREIGN KEY (account_id, recall_id) REFERENCES stock_recalls(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX stock_recall_tasks_account_id_idx ON stock_recall_tasks(account_id);
CREATE INDEX stock_recall_tasks_recall_id_idx ON stock_recall_tasks(recall_id);
ALTER TABLE stock_recall_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_recall_tasks FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON stock_recall_tasks
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
