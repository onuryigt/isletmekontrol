-- Şikâyet ekleri: yanıt şablonları, şube şikâyet ayarları, fotoğraf/PDF ekleri ve süre aşımında devir.

-- Süre aşımında genel merkeze (tek işletmede sahibe) devir.
ALTER TABLE pos_complaints ADD COLUMN escalated_at TIMESTAMP(3);
ALTER TABLE pos_complaints ADD COLUMN escalated_to TEXT CHECK (escalated_to IS NULL OR escalated_to IN ('HQ','OWNER','MEMBER'));
CREATE INDEX pos_complaints_account_id_status_due_at_idx ON pos_complaints(account_id, status, due_at) WHERE escalated_at IS NULL;
CREATE INDEX pos_complaints_account_id_escalated_at_idx ON pos_complaints(account_id, escalated_at) WHERE escalated_at IS NOT NULL;

ALTER TABLE pos_complaint_events DROP CONSTRAINT pos_complaint_events_kind_check;
ALTER TABLE pos_complaint_events ADD CONSTRAINT pos_complaint_events_kind_check
  CHECK (kind IN ('OPENED','CLASSIFIED','EXPLAINED','ASSIGNED','REPLIED','CLOSED','REOPENED','NOTE','UPDATED','ESCALATED','ATTACHED','ATTACHMENT_REMOVED'));

-- Şube başına şikâyet ayarları. Satır yoksa varsayılanlar geçerlidir.
CREATE TABLE pos_complaint_settings (
  id UUID PRIMARY KEY,
  account_id UUID NOT NULL,
  branch_id UUID NOT NULL,
  response_hours INTEGER NOT NULL DEFAULT 24 CHECK (response_hours BETWEEN 1 AND 168),
  critical_hours INTEGER DEFAULT 4 CHECK (critical_hours IS NULL OR critical_hours BETWEEN 1 AND 168),
  auto_escalate BOOLEAN NOT NULL DEFAULT true,
  escalate_to TEXT NOT NULL DEFAULT 'HQ' CHECK (escalate_to IN ('HQ','MEMBER')),
  escalate_member_id UUID,
  default_assignees JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by UUID,
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  UNIQUE (account_id, branch_id),
  CHECK (escalate_to <> 'MEMBER' OR escalate_member_id IS NOT NULL)
);
ALTER TABLE pos_complaint_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_complaint_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_complaint_settings
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Yanıt şablonları: şubeye özel (branch_id dolu) ya da işletmenin bütün şubelerinde (branch_id boş).
CREATE TABLE pos_complaint_templates (
  id UUID PRIMARY KEY,
  account_id UUID NOT NULL,
  business_id UUID NOT NULL,
  branch_id UUID,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  usage TEXT NOT NULL DEFAULT 'ANY' CHECK (usage IN ('ANY','EXPLAIN','REPLY')),
  category TEXT CHECK (category IS NULL OR category IN ('FOOD_SAFETY','PRODUCT','SERVICE','WAITING','BILLING','HYGIENE','OTHER')),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  used_count INTEGER NOT NULL DEFAULT 0,
  archived_at TIMESTAMP(3),
  created_by UUID,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (account_id, business_id) REFERENCES businesses(account_id, id) ON DELETE CASCADE,
  FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX pos_complaint_templates_account_id_business_id_branch_id_idx ON pos_complaint_templates(account_id, business_id, branch_id);
ALTER TABLE pos_complaint_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_complaint_templates FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_complaint_templates
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Şikâyet ekleri (fotoğraf ya da PDF). Dosya diskte, yol yalnız UUID'lerden kurulur.
CREATE TABLE pos_complaint_attachments (
  id UUID PRIMARY KEY,
  account_id UUID NOT NULL,
  complaint_id UUID NOT NULL REFERENCES pos_complaints(id) ON DELETE CASCADE,
  storage_key TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/jpeg','image/png','image/webp','application/pdf')),
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
  uploaded_by UUID,
  uploaded_by_name TEXT,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX pos_complaint_attachments_account_id_complaint_id_idx ON pos_complaint_attachments(account_id, complaint_id);
ALTER TABLE pos_complaint_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_complaint_attachments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_complaint_attachments
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Zamanlayıcı: süresi dolmuş, devredilmemiş şikâyeti olan hesaplar (satır güvenliğini aşmadan yalnız hesap kimliği döner).
CREATE FUNCTION pos_complaint_due_accounts() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT DISTINCT c.account_id FROM pos_complaints c
  WHERE c.status = 'NEW' AND c.escalated_at IS NULL AND c.due_at < now() AT TIME ZONE 'UTC'
    AND NOT EXISTS (SELECT 1 FROM pos_complaint_settings s
      WHERE s.account_id = c.account_id AND s.branch_id = c.branch_id AND NOT s.auto_escalate)
$$;
REVOKE ALL ON FUNCTION pos_complaint_due_accounts() FROM PUBLIC;
