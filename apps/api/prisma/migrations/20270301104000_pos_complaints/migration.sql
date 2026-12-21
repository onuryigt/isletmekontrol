-- QR görüşlerinin geldiği masa (şikâyet kaydında gösterilir).
ALTER TABLE pos_qr_feedback ADD COLUMN table_id UUID;

-- Şube şikâyetleri: sınıflandır, açıkla, müşteriye dön, kapat.
CREATE TABLE pos_complaints (
  id UUID PRIMARY KEY,
  account_id UUID NOT NULL,
  branch_id UUID NOT NULL,
  number INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('QR','PHONE','WHATSAPP','EMAIL','GOOGLE','IN_PERSON','OTHER')),
  category TEXT NOT NULL DEFAULT 'UNCLASSIFIED' CHECK (category IN ('UNCLASSIFIED','FOOD_SAFETY','PRODUCT','SERVICE','WAITING','BILLING','HYGIENE','OTHER')),
  critical BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW','IN_PROGRESS','AWAITING_CLOSURE','CLOSED')),
  summary TEXT NOT NULL CHECK (length(summary) BETWEEN 1 AND 1000),
  stars INTEGER CHECK (stars BETWEEN 1 AND 5),
  table_id UUID,
  feedback_id UUID UNIQUE REFERENCES pos_qr_feedback(id) ON DELETE SET NULL,
  contact_cipher TEXT,
  consent TEXT NOT NULL DEFAULT 'NONE' CHECK (consent IN ('NONE','EXPLICIT_CONSENT','CONTRACT','LEGITIMATE_INTEREST')),
  assignee_id UUID,
  explanation TEXT,
  satisfied BOOLEAN,
  due_at TIMESTAMP(3) NOT NULL,
  first_response_at TIMESTAMP(3),
  replied_at TIMESTAMP(3),
  closed_at TIMESTAMP(3),
  created_by UUID,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  UNIQUE (account_id, branch_id, number)
);
CREATE INDEX pos_complaints_account_id_branch_id_status_created_at_idx ON pos_complaints(account_id, branch_id, status, created_at);
ALTER TABLE pos_complaints ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_complaints FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_complaints
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

CREATE TABLE pos_complaint_events (
  id UUID PRIMARY KEY,
  account_id UUID NOT NULL,
  complaint_id UUID NOT NULL REFERENCES pos_complaints(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('OPENED','CLASSIFIED','EXPLAINED','ASSIGNED','REPLIED','CLOSED','REOPENED','NOTE','UPDATED')),
  note TEXT CHECK (note IS NULL OR length(note) <= 2000),
  data JSONB,
  actor_id UUID,
  actor_name TEXT,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX pos_complaint_events_account_id_complaint_id_created_at_idx ON pos_complaint_events(account_id, complaint_id, created_at);
ALTER TABLE pos_complaint_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_complaint_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_complaint_events
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
