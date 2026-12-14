ALTER TABLE pos_addresses ADD COLUMN label TEXT NOT NULL DEFAULT '', ADD COLUMN contact_cipher TEXT;
ALTER TABLE pos_order_boards ADD COLUMN key_cipher TEXT;
ALTER TABLE pos_qr_requests ADD COLUMN kiosk BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN line_ids UUID[] NOT NULL DEFAULT ARRAY[]::uuid[];

CREATE TABLE pos_qr_feedback (
  id UUID PRIMARY KEY,
  account_id UUID NOT NULL,
  branch_id UUID NOT NULL,
  session_hash TEXT NOT NULL,
  stars INTEGER CHECK (stars BETWEEN 1 AND 5),
  mood TEXT CHECK (mood IN ('GOOD','OK','BAD')),
  recommend BOOLEAN,
  comment TEXT,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  UNIQUE (account_id, branch_id, session_hash)
);
CREATE INDEX pos_qr_feedback_account_id_branch_id_created_at_idx ON pos_qr_feedback(account_id, branch_id, created_at);
ALTER TABLE pos_qr_feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_qr_feedback FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_qr_feedback
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
