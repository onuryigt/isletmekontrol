-- Asistan sorusunun arka planda yürüyen işi. Soru konuşmaya hemen yazılır; iş
-- durumu ve harcanan krediyi taşır. Eklenen belgenin metni saklanmaz.
-- Yalnız yeni tablo ve bir işlev eklenir; kilit yalnız yabancı anahtar için kısa süre alınır.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, ai_conversations IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Asistan tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE TABLE ai_runs (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  membership_id uuid NOT NULL,
  user_id uuid NOT NULL,
  conversation_id uuid NOT NULL,
  -- Konuşmadaki soru iletisi; yeniden denemede aynı soru kullanılır.
  question_id uuid NOT NULL,
  answer_id uuid,
  -- Ekranın ürettiği kimlik: kopan istek yinelenince aynı iş döner.
  request_id uuid NOT NULL,
  request_hash char(64) NOT NULL,
  status text NOT NULL DEFAULT 'PENDING',
  step text,
  -- İstekte verilen hazır soru; `reading` o an okunan rapordur.
  tool varchar(40),
  reading varchar(40),
  model varchar(60),
  effort varchar(8),
  hold_id uuid,
  error_code text,
  error text,
  credits integer NOT NULL DEFAULT 0,
  attempts integer NOT NULL DEFAULT 0,
  -- İşi taşıyan sunucu yaşadıkça tazeler; eskiyen iş yarıda kalmıştır.
  heartbeat_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  started_at timestamp(3),
  finished_at timestamp(3),
  CONSTRAINT ai_runs_status_check CHECK (status IN ('PENDING','RUNNING','READY','FAILED')),
  CONSTRAINT ai_runs_step_check CHECK (step IS NULL OR (status = 'RUNNING' AND step IN ('READING','THINKING'))),
  CONSTRAINT ai_runs_finished_check CHECK ((status IN ('READY','FAILED')) = (finished_at IS NOT NULL)),
  CONSTRAINT ai_runs_answer_check CHECK ((status = 'READY') = (answer_id IS NOT NULL)),
  CONSTRAINT ai_runs_credits_check CHECK (credits >= 0),
  CONSTRAINT ai_runs_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT ai_runs_account_id_conversation_id_fkey FOREIGN KEY (account_id, conversation_id) REFERENCES ai_conversations(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX ai_runs_account_id_membership_id_request_id_key ON ai_runs(account_id, membership_id, request_id);
CREATE INDEX ai_runs_account_id_conversation_id_idx ON ai_runs(account_id, conversation_id);
-- Bir sohbette aynı anda tek yanıt hazırlanır.
CREATE UNIQUE INDEX ai_runs_open_conversation ON ai_runs(conversation_id) WHERE status IN ('PENDING','RUNNING');
ALTER TABLE ai_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ai_runs
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Zamanlayıcının dolaştığı hesaplar; yalnız kimlik döner.
CREATE FUNCTION ai_run_account_ids()
  RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$ SELECT DISTINCT account_id FROM ai_runs WHERE status IN ('PENDING','RUNNING') $$;
REVOKE ALL ON FUNCTION ai_run_account_ids() FROM PUBLIC;
