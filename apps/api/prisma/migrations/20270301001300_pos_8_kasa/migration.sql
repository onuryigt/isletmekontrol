ALTER TYPE "ExpenseSource" ADD VALUE IF NOT EXISTS 'POS';

CREATE TABLE pos_drawers (
  id uuid PRIMARY KEY, account_id uuid NOT NULL, branch_id uuid NOT NULL UNIQUE,
  no_sale_limit integer NOT NULL DEFAULT 3, treat_points integer NOT NULL DEFAULT 5,
  deviation integer NOT NULL DEFAULT 50, reset_stock boolean NOT NULL DEFAULT false,
  UNIQUE(account_id,id),
  FOREIGN KEY(account_id,branch_id) REFERENCES branches(account_id,id) ON DELETE CASCADE
);
CREATE TABLE pos_drawer_sessions (
  id uuid PRIMARY KEY, account_id uuid NOT NULL, branch_id uuid NOT NULL, drawer_id uuid NOT NULL,
  terminal_id uuid NOT NULL, business_date date NOT NULL, cashier_id uuid NOT NULL, cashier text NOT NULL,
  opened_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, opened_by text NOT NULL,
  opening integer NOT NULL CHECK (opening >= 0), counted integer, carry_over integer,
  closed_at timestamp(3), closed_by text, snapshot jsonb,
  UNIQUE(account_id,id), UNIQUE(branch_id,business_date),
  FOREIGN KEY(account_id,branch_id) REFERENCES branches(account_id,id) ON DELETE CASCADE,
  FOREIGN KEY(account_id,drawer_id) REFERENCES pos_drawers(account_id,id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX pos_drawer_active ON pos_drawer_sessions(branch_id) WHERE closed_at IS NULL;
CREATE TABLE pos_cash_movements (
  id uuid PRIMARY KEY, account_id uuid NOT NULL, branch_id uuid NOT NULL, session_id uuid,
  member_id uuid NOT NULL, actor text NOT NULL, kind text NOT NULL, amount integer NOT NULL DEFAULT 0,
  reason text, reference uuid, detail jsonb, created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(account_id,branch_id) REFERENCES branches(account_id,id) ON DELETE CASCADE,
  FOREIGN KEY(account_id,session_id) REFERENCES pos_drawer_sessions(account_id,id) ON DELETE CASCADE
);
CREATE INDEX pos_cash_movements_account_id_branch_id_created_at_idx ON pos_cash_movements(account_id,branch_id,created_at);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pos_drawers','pos_drawer_sessions','pos_cash_movements'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id())',t);
  END LOOP;
END $$;

-- Şube kilidi gün sonu ile tahsilatı sıralar. Eski satışın iadesi işlem gününe aittir.
CREATE FUNCTION pos_check_drawer() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  bid uuid;
  cash boolean := false;
  d date;
  original date;
BEGIN
  IF TG_TABLE_NAME = 'pos_ticket_payments' THEN
    SELECT branch_id, business_date INTO bid,original FROM pos_tickets
      WHERE account_id=NEW.account_id AND id=NEW.ticket_id;
    cash := NEW.kind='CASH' AND NEW.status='SUCCESS';
  ELSIF TG_TABLE_NAME = 'pos_account_entries' THEN
    IF NEW.kind <> 'COLLECTION' THEN RETURN NEW; END IF;
    bid := NEW.branch_id;
    cash := NEW.method='CASH';
  ELSIF TG_TABLE_NAME = 'pos_refunds' THEN
    bid := NEW.branch_id;
    cash := NEW.payments @> '[{"kind":"CASH"}]'::jsonb;
  ELSE
    bid := NEW.branch_id;
    IF TG_OP='UPDATE' THEN
      IF NEW.refunded_total = OLD.refunded_total OR NEW.status <> OLD.status OR NEW.total <> OLD.total THEN
        original := OLD.business_date;
      END IF;
    END IF;
  END IF;
  IF bid IS NULL THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock_shared(hashtextextended('pos-kasa:' || bid,0));
  SELECT ((now() AT TIME ZONE coalesce(b.timezone,biz.timezone)) -
    make_interval(hours => coalesce(b.day_cutoff_hour,CASE WHEN t.close_hour<t.open_hour THEN t.close_hour END,0)))::date
    INTO d FROM branches b JOIN businesses biz ON biz.id=b.business_id AND biz.account_id=b.account_id
    LEFT JOIN branch_sales_targets t ON t.branch_id=b.id AND t.account_id=b.account_id
    WHERE b.account_id=NEW.account_id AND b.id=bid;
  IF EXISTS (SELECT FROM pos_drawer_sessions WHERE account_id=NEW.account_id AND branch_id=bid
    AND business_date IN (d,original) AND closed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'POS8_DAY_CLOSED';
  END IF;
  IF cash AND NOT EXISTS (SELECT FROM pos_drawer_sessions WHERE account_id=NEW.account_id
    AND branch_id=bid AND business_date=d AND closed_at IS NULL) THEN
    RAISE EXCEPTION 'POS8_DRAWER_REQUIRED';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pos_cash_gate BEFORE INSERT OR UPDATE OF kind,status,amount ON pos_ticket_payments
  FOR EACH ROW EXECUTE FUNCTION pos_check_drawer();
CREATE TRIGGER pos_collection_gate BEFORE INSERT ON pos_account_entries FOR EACH ROW EXECUTE FUNCTION pos_check_drawer();
CREATE TRIGGER pos_refund_gate BEFORE INSERT ON pos_refunds FOR EACH ROW EXECUTE FUNCTION pos_check_drawer();
CREATE TRIGGER pos_day_gate BEFORE INSERT OR UPDATE OF total,status ON pos_tickets FOR EACH ROW EXECUTE FUNCTION pos_check_drawer();

ALTER TABLE roles NO FORCE ROW LEVEL SECURITY;
ALTER TABLE role_permissions NO FORCE ROW LEVEL SECURITY;
INSERT INTO role_permissions(id,account_id,role_id,permission,scope)
SELECT gen_random_uuid(),account_id,role_id,'POS_REPORTS_VIEW',scope FROM role_permissions
WHERE permission='POS_CASH_DRAWER' AND role_id IN
  (SELECT id FROM roles WHERE is_owner OR template_key IN ('BRANCH_MANAGER','BUSINESS_MANAGER','SHIFT_LEAD'))
ON CONFLICT(role_id,permission) DO NOTHING;
ALTER TABLE role_permissions FORCE ROW LEVEL SECURITY;
ALTER TABLE roles FORCE ROW LEVEL SECURITY;
