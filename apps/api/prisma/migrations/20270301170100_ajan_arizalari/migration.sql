-- u-merkez F12: yerel kasa ajanı "koptu" olunca kendiliğinden açılan arıza kaydı.
-- Ajan yeniden sinyal gönderince kapanır; kapanış süresi (kesinti) ölçülür.
CREATE TABLE "pos_agent_faults" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    -- Ajan listeden kaldırılırsa kayıt kalır (ad saklanır).
    "agent_id" UUID,
    "agent_name" TEXT NOT NULL,
    "hostname" TEXT,
    -- Kesintinin başı: son sinyal. Fark edilme: koptu eşiği aşıldığında.
    "down_since" TIMESTAMP(3) NOT NULL,
    "detected_at" TIMESTAMP(3) NOT NULL,
    "closed_at" TIMESTAMP(3),
    -- RECOVERED: ajan yeniden sinyal gönderdi; REMOVED: ajan listeden kaldırıldı; KEY_REVOKED: anahtar iptal.
    "close_reason" TEXT,
    "last_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_agent_faults_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "pos_agent_faults_close_check" CHECK (
      ("closed_at" IS NULL AND "close_reason" IS NULL) OR
      ("closed_at" IS NOT NULL AND "close_reason" IN ('RECOVERED', 'REMOVED', 'KEY_REVOKED') AND "closed_at" >= "down_since")
    )
);
CREATE INDEX "pos_agent_faults_account_id_branch_id_down_since_idx" ON "pos_agent_faults"("account_id", "branch_id", "down_since");
CREATE INDEX "pos_agent_faults_agent_id_idx" ON "pos_agent_faults"("agent_id");
-- Bir ajanın aynı anda tek açık arızası olur.
CREATE UNIQUE INDEX "pos_agent_faults_open_key" ON "pos_agent_faults"("agent_id") WHERE "closed_at" IS NULL;
ALTER TABLE "pos_agent_faults" ADD CONSTRAINT "pos_agent_faults_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pos_agent_faults" ADD CONSTRAINT "pos_agent_faults_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pos_agent_faults" ADD CONSTRAINT "pos_agent_faults_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "pos_agents"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "pos_agent_faults" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pos_agent_faults" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "pos_agent_faults" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
