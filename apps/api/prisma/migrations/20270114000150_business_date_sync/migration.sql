-- 38. aşama: iş günü kuralı değişince şubenin fişlerinin iş günü yeniden hesaplanır.
-- Kural üç yerden değişebilir: şubenin kesim saati (branches.day_cutoff_hour),
-- şubenin saat dilimi ve ciro hedefindeki çalışma saatleri (gece yarısını
-- geçiyorsa kapanış saati kesim sayılır). Her birinde aynı işlev çalışır:
-- fişin satış anına dokunmadan satırı yeniden yazar, böylece
-- sale_set_business_date tetikleyicisi günü baştan hesaplar. Kasanın kendi
-- gönderdiği iş günü (given_business_date) değişmez.
CREATE FUNCTION sales_recompute_business_dates() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  bid uuid;
BEGIN
  IF TG_TABLE_NAME = 'branches' THEN
    bid := NEW.id;
  ELSIF TG_OP = 'DELETE' THEN
    bid := OLD.branch_id;
  ELSE
    bid := NEW.branch_id;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM branches WHERE id = bid) THEN
    RETURN NULL;
  END IF;
  UPDATE sales SET sold_at = sold_at WHERE branch_id = bid AND given_business_date IS NULL;
  RETURN NULL;
END $$;

CREATE TRIGGER branches_day_rule
  AFTER UPDATE OF day_cutoff_hour, timezone ON "branches"
  FOR EACH ROW
  WHEN (OLD.day_cutoff_hour IS DISTINCT FROM NEW.day_cutoff_hour OR OLD.timezone IS DISTINCT FROM NEW.timezone)
  EXECUTE FUNCTION sales_recompute_business_dates();

CREATE TRIGGER branch_sales_targets_day_rule_upd
  AFTER UPDATE OF open_hour, close_hour ON "branch_sales_targets"
  FOR EACH ROW
  WHEN (OLD.open_hour IS DISTINCT FROM NEW.open_hour OR OLD.close_hour IS DISTINCT FROM NEW.close_hour)
  EXECUTE FUNCTION sales_recompute_business_dates();

CREATE TRIGGER branch_sales_targets_day_rule_ins
  AFTER INSERT ON "branch_sales_targets"
  FOR EACH ROW
  WHEN (NEW.close_hour < NEW.open_hour)
  EXECUTE FUNCTION sales_recompute_business_dates();

CREATE TRIGGER branch_sales_targets_day_rule_del
  AFTER DELETE ON "branch_sales_targets"
  FOR EACH ROW
  WHEN (OLD.close_hour < OLD.open_hour)
  EXECUTE FUNCTION sales_recompute_business_dates();
