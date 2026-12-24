-- Satış kalemi ve ödemesi hep satıştan (sale_id) okunur. Yalnız hesaba bakan dizin varken, satışları istatistiğe
-- daha girmemiş hesapta (yeni açılan ya da satışlarını yeni aktaran işletme) PostgreSQL hesabı tek satır sanıp her
-- fiş için hesabın bütün kalemlerini okuyordu: 9.000 fişte prim sonucu 49 saniye, sonuç 503. (account_id, sale_id)
-- dizini yetmedi, yalnız ilk sütunuyla kullanıldı. Bu iki tabloya account_id ile başlayan dizin eklenmemeli.
--
-- Kilit iki adımda alınır. Önce altı tablonun bakım kilidi: okuma ve yazmayı durdurmaz, bu yüzden uzun beklenebilir;
-- 1 saniyeyi aşan bekleme çalışan otomatik bakımı da kestirir. Okumayı durduran kilit en son ve kısa beklenerek alınır:
-- o eldeyken başka tablonun kilidi beklenirse süren bir VACUUM satış ekranlarını bitene kadar durdurur.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
  ready boolean := false;
BEGIN
  PERFORM set_config('lock_timeout','2s',true);
  FOR attempt IN 1..60 LOOP
    BEGIN
      LOCK TABLE sales, sale_items, sale_payments, pos_tickets, pos_ticket_lines, pos_ticket_payments IN SHARE UPDATE EXCLUSIVE MODE;
      ready := true;
      EXIT;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  IF ready THEN
    PERFORM set_config('lock_timeout','150ms',true);
    FOR attempt IN 1..300 LOOP
      BEGIN
        LOCK TABLE sale_items, sale_payments IN ACCESS EXCLUSIVE MODE;
        PERFORM set_config('lock_timeout',before,true);
        RETURN;
      EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
        PERFORM pg_sleep(0.1 + random() * 0.2);
      END;
    END LOOP;
  END IF;
  RAISE EXCEPTION 'Satış tabloları kilitlenemedi: uzun süren bir işlem, bakım ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

DROP INDEX sale_items_account_id_idx;
DROP INDEX sale_payments_account_id_idx;

-- Varsayılan eşik tablonun %10'u: büyük tabloda yeni işletme uzun süre istatistiğe girmez. Sabit eşik kullanılır.
ALTER TABLE sales SET (autovacuum_analyze_scale_factor = 0, autovacuum_analyze_threshold = 5000);
ALTER TABLE sale_items SET (autovacuum_analyze_scale_factor = 0, autovacuum_analyze_threshold = 5000);
ALTER TABLE sale_payments SET (autovacuum_analyze_scale_factor = 0, autovacuum_analyze_threshold = 5000);
ALTER TABLE pos_tickets SET (autovacuum_analyze_scale_factor = 0, autovacuum_analyze_threshold = 5000);
ALTER TABLE pos_ticket_lines SET (autovacuum_analyze_scale_factor = 0, autovacuum_analyze_threshold = 5000);
ALTER TABLE pos_ticket_payments SET (autovacuum_analyze_scale_factor = 0, autovacuum_analyze_threshold = 5000);
