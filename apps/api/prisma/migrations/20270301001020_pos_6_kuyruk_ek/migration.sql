-- POS-6 ek: yazdırma kuyruğu zamanlayıcısı (docs/pos-6.md §3) hangi hesaplarda
-- bekleyen, gönderilmiş ya da yeniden denenecek iş olduğunu bilsin. Yalnızca
-- hesap kimliklerini döner; işler her hesabın kendi bağlamında okunur.
CREATE FUNCTION pos_print_queue_account_ids() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT j.account_id FROM pos_print_jobs j
  WHERE j.status IN ('PENDING', 'DISPATCHED')
     OR (j.status = 'FAILED' AND j.next_attempt_at IS NOT NULL)
$$;
-- Not: diğer *_account_ids işlevlerinden farklı olarak PUBLIC'ten geri
-- alınmadı; uygulama rolüne yetki scripts/apply-app-role.js'e eklenince
-- `REVOKE ALL ON FUNCTION pos_print_queue_account_ids() FROM PUBLIC;` yapılabilir.
