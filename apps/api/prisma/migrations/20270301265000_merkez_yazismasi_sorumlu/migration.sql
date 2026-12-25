-- Merkez yazışması: her yanın sorumlusu, çözüm hedefi, ilk yanıt anı, şubeler arası yazışma ve mesaja birden çok dosya.
-- Kilit kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, branches IN SHARE ROW EXCLUSIVE MODE;
      LOCK TABLE hq_conversations, hq_messages IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Yazışma tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE hq_conversations
  ADD COLUMN peer_branch_id uuid,
  ADD COLUMN last_message_by_id uuid,
  ADD COLUMN hq_assignee_id uuid,
  ADD COLUMN hq_assignee_name text,
  ADD COLUMN branch_assignee_id uuid,
  ADD COLUMN branch_assignee_name text,
  ADD COLUMN resolve_due_at timestamp(3),
  ADD COLUMN first_reply_at timestamp(3);

-- İlk yanıt: açan yanın karşısından gelen ilk mesaj; sistemin yazdığı satırlar yanıt sayılmaz.
ALTER TABLE hq_conversations NO FORCE ROW LEVEL SECURITY;
ALTER TABLE hq_messages NO FORCE ROW LEVEL SECURITY;
UPDATE hq_conversations c SET first_reply_at = m.at
FROM (
  SELECT x.conversation_id, min(x.created_at) AS at
  FROM hq_messages x JOIN hq_conversations y ON y.id = x.conversation_id
  WHERE x.side <> y.started_by
    AND x.body NOT IN ('Yazışma kapatıldı.', 'Yazışma yeniden açıldı.')
    AND x.body NOT LIKE 'Yazışmadan şubeye görev açıldı: %'
    AND x.body NOT LIKE 'Yazışma destek ekibine talep olarak iletildi (#%'
  GROUP BY 1
) m
WHERE m.conversation_id = c.id;
ALTER TABLE hq_conversations FORCE ROW LEVEL SECURITY;
ALTER TABLE hq_messages FORCE ROW LEVEL SECURITY;

-- Şubeler arası yazışmada `branch_id` açan, `peer_branch_id` karşı şubedir; "HQ" yanının alanları karşı şubenindir.
ALTER TABLE hq_conversations
  ADD CONSTRAINT hq_conversations_peer_branch_fkey FOREIGN KEY (account_id, peer_branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT hq_conversations_peer_branch_check CHECK (peer_branch_id IS NULL OR peer_branch_id <> branch_id);
CREATE INDEX hq_conversations_account_id_peer_branch_id_last_message_at_idx ON hq_conversations(account_id, peer_branch_id, last_message_at);

-- Mesajın ilk dosyası `hq_messages` satırında durur (eski ekran onu gösterir); ötekiler burada.
CREATE TABLE hq_message_files (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  message_id uuid NOT NULL,
  file_key text NOT NULL,
  file_name text NOT NULL,
  file_mime text NOT NULL,
  file_size integer NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT hq_message_files_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT hq_message_files_message_id_fkey FOREIGN KEY (message_id) REFERENCES hq_messages(id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX hq_message_files_account_id_idx ON hq_message_files(account_id);
CREATE INDEX hq_message_files_message_id_idx ON hq_message_files(message_id);
ALTER TABLE hq_message_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE hq_message_files FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON hq_message_files
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
