-- Şubenin tamamlanan denetime itirazı ve bağımsız karar (isletme-89). Var olan satırlar değişmez.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, inspections IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Denetim tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE TABLE inspection_appeals (
  id uuid NOT NULL,
  account_id uuid NOT NULL,
  inspection_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CONSTRAINT inspection_appeals_status_check CHECK (status IN ('PENDING','ACCEPTED','REJECTED','WITHDRAWN')),
  reason text NOT NULL,
  items jsonb NOT NULL DEFAULT '[]',
  created_by_id uuid NOT NULL,
  created_by_name text NOT NULL,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  decided_by_id uuid,
  decided_by_name text,
  decision_note text,
  decided_at timestamp(3),
  -- Kararın puana etkisi: eski değerler burada kalır.
  score_before double precision,
  score_after double precision,
  passed_before boolean,
  passed_after boolean,
  changes jsonb NOT NULL DEFAULT '[]',
  CONSTRAINT inspection_appeals_pkey PRIMARY KEY (id),
  CONSTRAINT inspection_appeals_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT inspection_appeals_inspection_fkey FOREIGN KEY (account_id, inspection_id) REFERENCES inspections(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT inspection_appeals_decision_check CHECK ((status IN ('ACCEPTED','REJECTED')) = (decided_by_id IS NOT NULL AND decided_at IS NOT NULL AND decision_note IS NOT NULL)),
  CONSTRAINT inspection_appeals_independent_check CHECK (decided_by_id IS DISTINCT FROM created_by_id)
);
CREATE INDEX inspection_appeals_account_id_inspection_id_idx ON inspection_appeals(account_id, inspection_id);
-- Bir denetimin aynı anda en çok bir bekleyen itirazı olur.
CREATE UNIQUE INDEX inspection_appeals_pending_key ON inspection_appeals(inspection_id) WHERE status = 'PENDING';
ALTER TABLE inspection_appeals ENABLE ROW LEVEL SECURITY;
ALTER TABLE inspection_appeals FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON inspection_appeals
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
