-- Açık adisyonda sayılmış kasanın ödemesi geri verilir (docs/pos-8.md "Açık adisyonda ödeme iadesi").
-- Ödeme `RETURNED` olur ve sayıldığı kasada, gününde kalır; geri verilen para pos_refunds kaydıyla
-- o an açık kasadan çıkar. Kapalı gün ve açık kasa kuralını o kayıt denetler (pos_refund_gate).
-- Bu yüzden satış kapısı, durumu yalnız `RETURNED` olan ödemeye bakmaz.
--
-- Kilit kısa beklenir, alınamazsa yeniden denenir: satış beklemez.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE pos_ticket_payments IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Ödeme tablosu kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; docs/pos-8.md "Yayın" adımıyla yeniden deneyin.';
END $$;

DROP TRIGGER pos_cash_gate ON pos_ticket_payments;
CREATE TRIGGER pos_cash_gate BEFORE INSERT OR UPDATE OF kind,status,amount ON pos_ticket_payments
  FOR EACH ROW WHEN (NEW.status <> 'RETURNED') EXECUTE FUNCTION pos_check_drawer();
