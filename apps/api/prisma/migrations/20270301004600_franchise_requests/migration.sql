CREATE TABLE franchise_module_requests (
 id uuid PRIMARY KEY,
 account_id uuid NOT NULL,
 branch_id uuid NOT NULL,
 module text NOT NULL CHECK(module ~ '^[A-Z][A-Z_]{1,39}$'),
 payer text NOT NULL CHECK(payer IN ('MASTER','BRANCH')),
 requested_by uuid NOT NULL,
 reason text NOT NULL CHECK(char_length(trim(reason)) BETWEEN 4 AND 400),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 status text NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','APPROVED','REJECTED')),
 decision_note text CHECK(char_length(trim(decision_note)) BETWEEN 4 AND 400),
 decided_by uuid,
 decided_at timestamptz,
 CHECK ((status='PENDING' AND num_nonnulls(decision_note,decided_by,decided_at)=0)
      OR (status IN ('APPROVED','REJECTED') AND num_nonnulls(decision_note,decided_by,decided_at)=3 AND decided_by<>requested_by)),
 FOREIGN KEY(account_id,branch_id) REFERENCES branches(account_id,id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX franchise_pending_uq ON franchise_module_requests(account_id,branch_id,module) WHERE status='PENDING';
CREATE INDEX franchise_history ON franchise_module_requests(account_id,created_at DESC);
ALTER TABLE franchise_module_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE franchise_module_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY read_request ON franchise_module_requests FOR SELECT USING (account_id=app_current_account_id());
CREATE POLICY create_request ON franchise_module_requests FOR INSERT
 WITH CHECK (account_id=app_current_account_id() AND requested_by=app_current_user_id() AND status='PENDING');
CREATE POLICY decide_request ON franchise_module_requests FOR UPDATE
 USING (account_id=app_current_account_id() AND status='PENDING' AND requested_by<>app_current_user_id())
 WITH CHECK (account_id=app_current_account_id() AND decided_by=app_current_user_id() AND status<>'PENDING');
