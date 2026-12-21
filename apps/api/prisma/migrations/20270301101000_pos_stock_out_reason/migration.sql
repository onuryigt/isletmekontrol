-- Tükendi işaretine isteğe bağlı kapatma sebebi. Eski kayıtlar sebepsiz (NULL) kalır.
ALTER TABLE pos_stock_outs ADD COLUMN reason TEXT NULL,
  ADD CONSTRAINT pos_stock_outs_reason_check CHECK (
    reason IS NULL OR reason IN ('NOT_DELIVERED', 'SOLD_OUT', 'MACHINE_FAULT', 'MERGED_MENU', 'CLOSED_PERMANENTLY')
  );
