-- Kapanmış satışı bulma: önceki adisyonlar kapanış sırasıyla, birleştirilmiş adisyonlar ve iadenin satışı dizinden okunur.
--
-- Dizin kurulurken bu tablolara yazılamaz. Kilitler kısa beklenir; alınamazsa eldekiler bırakılıp
-- yeniden denenir, açık satış uzun süre beklemez (20270301187000 ile aynı kalıp).
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE pos_tickets, pos_refunds IN SHARE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Adisyon tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE INDEX pos_tickets_branch_id_closed_at_number_idx ON pos_tickets (branch_id, closed_at, number);
CREATE INDEX pos_tickets_merged_into_id_idx ON pos_tickets (merged_into_id) WHERE merged_into_id IS NOT NULL;
CREATE INDEX pos_refunds_sale_id_idx ON pos_refunds (sale_id);
