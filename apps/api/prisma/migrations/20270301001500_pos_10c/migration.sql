CREATE TABLE "pos_approval_requests" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "terminal_id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "client_op_id" UUID NOT NULL,
    "requester_id" UUID NOT NULL,
    "requester_name" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "summary" TEXT NOT NULL,
    "command" JSONB NOT NULL,
    "snapshot" JSONB NOT NULL,
    "recipients" TEXT[],
    "decision" TEXT NOT NULL DEFAULT 'PENDING',
    "decided_by" UUID,
    "decided_name" TEXT,
    "decided_via" TEXT,
    "decision_note" TEXT,
    "decided_at" TIMESTAMP(3),
    "result" TEXT,
    "failure_code" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sms_at" TIMESTAMP(3) NOT NULL,
    "sms_sent_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_approval_requests_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "pos_remote_policies" (
    "branch_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "settings" JSONB NOT NULL,

    CONSTRAINT "pos_remote_policies_pkey" PRIMARY KEY ("branch_id")
);

CREATE TABLE "pos_access_grants" (
    "digest" TEXT NOT NULL,
    "account_id" UUID NOT NULL,
    "terminal_id" UUID NOT NULL,
    "membership_id" UUID,
    "kind" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_access_grants_pkey" PRIMARY KEY ("digest")
);

CREATE INDEX "pos_approval_requests_account_id_branch_id_created_at_idx" ON "pos_approval_requests"("account_id", "branch_id", "created_at");

CREATE INDEX "pos_approval_requests_decision_expires_at_idx" ON "pos_approval_requests"("decision", "expires_at");

CREATE UNIQUE INDEX "pos_approval_requests_account_id_client_op_id_key" ON "pos_approval_requests"("account_id", "client_op_id");

CREATE INDEX "pos_remote_policies_account_id_idx" ON "pos_remote_policies"("account_id");

CREATE INDEX "pos_access_grants_account_id_terminal_id_expires_at_idx" ON "pos_access_grants"("account_id", "terminal_id", "expires_at");

ALTER TABLE "pos_approval_requests" ADD CONSTRAINT "pos_approval_requests_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_remote_policies" ADD CONSTRAINT "pos_remote_policies_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_access_grants" ADD CONSTRAINT "pos_access_grants_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Zamanlayıcı yalnız işlem bekleyen hesapların kimliklerini görür.
CREATE FUNCTION pos_approval_due_accounts(due_before timestamp)
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT account_id FROM pos_approval_requests
  WHERE (decision = 'PENDING' AND (expires_at <= due_before OR (sms_sent_at IS NULL AND sms_at <= due_before)))
     OR (decision = 'APPROVED' AND result IS NULL)
$$;
REVOKE ALL ON FUNCTION pos_approval_due_accounts(timestamp) FROM PUBLIC;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pos_approval_requests', 'pos_remote_policies', 'pos_access_grants']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id())', t);
  END LOOP;
END $$;
