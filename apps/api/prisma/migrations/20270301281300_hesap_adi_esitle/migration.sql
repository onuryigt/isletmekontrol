-- Hesap adı kayıtta işletme adından kopyalanır, işletme adı sonradan değişince eskide kalıyordu.
-- Yalnız kesin olan düzeltilir: hesap, kişinin kaydolurken açtığı ilk hesap (o formda ayrıca hesap
-- adı sorulmaz), ilk işletmenin adı sonradan değiştirilmiş ve hesap adı hiçbir işletmenin adı değil.
-- Elle ad verilen ikinci hesaplara dokunulmaz.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, businesses, audit_logs IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Hesap ve işletme tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE accounts NO FORCE ROW LEVEL SECURITY;
ALTER TABLE businesses NO FORCE ROW LEVEL SECURITY;
ALTER TABLE audit_logs NO FORCE ROW LEVEL SECURITY;

UPDATE accounts a SET name = ilk.name
FROM (SELECT DISTINCT ON (account_id) id, account_id, name FROM businesses ORDER BY account_id, created_at, id) ilk
WHERE ilk.account_id = a.id
  AND NOT EXISTS (SELECT 1 FROM businesses b WHERE b.account_id = a.id AND b.name = a.name)
  AND EXISTS (
    SELECT 1 FROM audit_logs k JOIN users u ON u.id = k.actor_user_id
    WHERE k.account_id = a.id AND k.action = 'account.created' AND abs(extract(epoch FROM u.created_at - a.created_at)) < 60
      AND NOT EXISTS (
        SELECT 1 FROM audit_logs once
        WHERE once.actor_user_id = u.id AND once.action = 'account.created' AND once.created_at < k.created_at))
  AND EXISTS (
    SELECT 1 FROM audit_logs k
    WHERE k.account_id = a.id AND k.action = 'business.updated' AND k.entity_id = ilk.id::text AND k.meta -> 'fields' ? 'name');

ALTER TABLE accounts FORCE ROW LEVEL SECURITY;
ALTER TABLE businesses FORCE ROW LEVEL SECURITY;
ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY;
