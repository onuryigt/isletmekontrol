-- Günlük ankette tekrar eden soru için açılan görev: hangi anket, soru ve şube. Eski sürüm okumaz ve yazmaz.
CREATE TABLE "inspection_survey_tasks" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "form_id" UUID NOT NULL,
    "question_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inspection_survey_tasks_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "inspection_survey_tasks_account_id_task_id_key" ON "inspection_survey_tasks"("account_id", "task_id");
CREATE INDEX "inspection_survey_tasks_account_id_branch_id_question_id_idx" ON "inspection_survey_tasks"("account_id", "branch_id", "question_id");

ALTER TABLE "inspection_survey_tasks" ADD CONSTRAINT "inspection_survey_tasks_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "inspection_survey_tasks" ADD CONSTRAINT "inspection_survey_tasks_account_id_task_id_fkey" FOREIGN KEY ("account_id", "task_id") REFERENCES "tasks"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "inspection_survey_tasks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "inspection_survey_tasks" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "inspection_survey_tasks" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
