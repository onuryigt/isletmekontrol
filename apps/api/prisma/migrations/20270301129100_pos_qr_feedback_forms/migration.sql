-- qr2: şubeye özel QR geri bildirim formları, sıralı sorular ve soru bazlı yanıtlar.
-- Form olmayan şubede misafir menüsü eski sabit formu (yıldız, ruh hali, tavsiye, yorum) gösterir.
CREATE TABLE pos_qr_feedback_forms (
  id UUID PRIMARY KEY,
  account_id UUID NOT NULL,
  branch_id UUID NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  welcome TEXT CHECK (welcome IS NULL OR length(welcome) <= 500),
  i18n JSONB,
  active BOOLEAN NOT NULL DEFAULT false,
  archived_at TIMESTAMP(3),
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CHECK (NOT (active AND archived_at IS NOT NULL))
);
CREATE INDEX pos_qr_feedback_forms_account_id_branch_id_idx ON pos_qr_feedback_forms(account_id, branch_id);
-- Şube başına en çok bir etkin form: misafire hangisinin gösterileceği belirsiz kalmaz.
CREATE UNIQUE INDEX pos_qr_feedback_forms_one_active ON pos_qr_feedback_forms(account_id, branch_id) WHERE active;
ALTER TABLE pos_qr_feedback_forms ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_qr_feedback_forms FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_qr_feedback_forms
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

CREATE TABLE pos_qr_feedback_questions (
  id UUID PRIMARY KEY,
  account_id UUID NOT NULL,
  form_id UUID NOT NULL REFERENCES pos_qr_feedback_forms(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('STARS','YES_NO','CHOICE','TEXT')),
  label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 200),
  i18n JSONB,
  options JSONB,
  required BOOLEAN NOT NULL DEFAULT false,
  sort_order INTEGER NOT NULL DEFAULT 0,
  archived_at TIMESTAMP(3),
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX pos_qr_feedback_questions_account_id_form_id_sort_order_idx ON pos_qr_feedback_questions(account_id, form_id, sort_order);
ALTER TABLE pos_qr_feedback_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_qr_feedback_questions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_qr_feedback_questions
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

ALTER TABLE pos_qr_feedback ADD COLUMN form_id UUID REFERENCES pos_qr_feedback_forms(id) ON DELETE SET NULL;

CREATE TABLE pos_qr_feedback_answers (
  id UUID PRIMARY KEY,
  account_id UUID NOT NULL,
  feedback_id UUID NOT NULL REFERENCES pos_qr_feedback(id) ON DELETE CASCADE,
  question_id UUID NOT NULL REFERENCES pos_qr_feedback_questions(id) ON DELETE CASCADE,
  number_value INTEGER CHECK (number_value IS NULL OR number_value BETWEEN 1 AND 5),
  bool_value BOOLEAN,
  option_id TEXT,
  text_value TEXT CHECK (text_value IS NULL OR length(text_value) <= 500),
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (feedback_id, question_id)
);
CREATE INDEX pos_qr_feedback_answers_account_id_question_id_idx ON pos_qr_feedback_answers(account_id, question_id);
ALTER TABLE pos_qr_feedback_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_qr_feedback_answers FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_qr_feedback_answers
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
