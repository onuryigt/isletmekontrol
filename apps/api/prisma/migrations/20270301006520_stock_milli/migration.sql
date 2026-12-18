-- Keep existing integers and manual sold-out markers intact. Do not replay historical deductions.
ALTER TABLE pos_stock_outs ADD COLUMN remaining_milli INTEGER NOT NULL DEFAULT 0,
  ADD CONSTRAINT pos_stock_outs_fraction CHECK (
    remaining_milli BETWEEN 0 AND 999 AND
    (remaining_milli = 0 OR (remaining IS NOT NULL AND menu_item_id IS NOT NULL))
  );
