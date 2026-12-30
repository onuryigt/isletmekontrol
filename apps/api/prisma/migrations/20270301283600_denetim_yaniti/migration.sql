-- Şubenin denetim maddesine notu ve fotoğrafı, denetim sonucunun imzası (isletme-89). Var olan satırlar değişmez;
-- eski fotoğraflar denetçinin fotoğrafı sayılır, eski sürüm yeni alanı görmeden çalışır.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, inspections, inspection_answers IN SHARE ROW EXCLUSIVE MODE;
      LOCK TABLE inspection_photos IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Denetim tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE inspection_photos
  ADD COLUMN source text NOT NULL DEFAULT 'AUDIT' CONSTRAINT inspection_photos_source_check CHECK (source IN ('AUDIT','BRANCH'));

CREATE TABLE inspection_responses (
  id uuid NOT NULL,
  account_id uuid NOT NULL,
  inspection_id uuid NOT NULL,
  answer_id uuid NOT NULL,
  note text NOT NULL,
  created_by_id uuid NOT NULL,
  created_by_name text NOT NULL,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamp(3) NOT NULL,
  CONSTRAINT inspection_responses_pkey PRIMARY KEY (id),
  CONSTRAINT inspection_responses_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT inspection_responses_inspection_fkey FOREIGN KEY (account_id, inspection_id) REFERENCES inspections(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT inspection_responses_answer_fkey FOREIGN KEY (account_id, answer_id) REFERENCES inspection_answers(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX inspection_responses_answer_id_key ON inspection_responses(answer_id);
CREATE INDEX inspection_responses_account_id_inspection_id_idx ON inspection_responses(account_id, inspection_id);

CREATE TABLE inspection_signatures (
  id uuid NOT NULL,
  account_id uuid NOT NULL,
  inspection_id uuid NOT NULL,
  role text NOT NULL CONSTRAINT inspection_signatures_role_check CHECK (role IN ('AUDITOR','BRANCH')),
  -- Çizgiler: [[x, y, x, y, …], …]; boşsa kişi çizmeden adıyla onayladı.
  strokes jsonb NOT NULL DEFAULT '[]',
  -- İmza anındaki sonuç.
  score_pct double precision,
  passed boolean,
  signed_by_id uuid NOT NULL,
  signed_by_name text NOT NULL,
  signed_at timestamp(3) NOT NULL,
  CONSTRAINT inspection_signatures_pkey PRIMARY KEY (id),
  CONSTRAINT inspection_signatures_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT inspection_signatures_inspection_fkey FOREIGN KEY (account_id, inspection_id) REFERENCES inspections(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX inspection_signatures_account_id_inspection_id_idx ON inspection_signatures(account_id, inspection_id);

ALTER TABLE inspection_responses ENABLE ROW LEVEL SECURITY;
ALTER TABLE inspection_responses FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON inspection_responses
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE inspection_signatures ENABLE ROW LEVEL SECURITY;
ALTER TABLE inspection_signatures FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON inspection_signatures
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
