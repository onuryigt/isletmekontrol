BEGIN;
-- Görünüm anahtarları içerik izinlerini genişletmez. Önceden görülebilen
-- panoyu ve canlı şeridi özel roller için de koru.
ALTER TABLE roles NO FORCE ROW LEVEL SECURITY;
ALTER TABLE role_permissions NO FORCE ROW LEVEL SECURITY;
INSERT INTO role_permissions (id, account_id, role_id, permission, scope)
SELECT gen_random_uuid(), r.account_id, r.id, k.permission, 'ACCOUNT'
FROM roles r CROSS JOIN (VALUES ('PANO_VIEW'), ('BOSS_VIEW')) k(permission)
WHERE r.is_owner OR r.template_key IN ('BUSINESS_MANAGER','BRANCH_MANAGER')
   OR EXISTS (SELECT 1 FROM role_permissions p WHERE p.account_id=r.account_id AND p.role_id=r.id
     AND p.permission IN ('SALES_VIEW','PAYROLL_VIEW','STOCK_VIEW','FINANCE_VIEW','ATTENDANCE_VIEW') AND p.scope <> 'OWN')
ON CONFLICT (role_id, permission) DO NOTHING;
INSERT INTO role_permissions (id, account_id, role_id, permission, scope)
SELECT gen_random_uuid(), p.account_id, p.role_id, k.permission, p.scope
FROM role_permissions p
JOIN roles r ON r.id=p.role_id AND r.account_id=p.account_id
JOIN (VALUES ('STOCK_VIEW','STOCK_CRITICAL_NOTIFY'), ('STOCK_TRANSFER','STOCK_HANDOVER'),
             ('POS_SELL','POS_ORDER_NOTIFY'), ('POS_SELL','POS_PAYMENT_NOTIFY')) k(source,permission)
  ON p.permission=k.source
WHERE p.permission='STOCK_VIEW' OR r.is_owner OR r.template_key IN ('BUSINESS_MANAGER','BRANCH_MANAGER')
ON CONFLICT (role_id, permission) DO NOTHING;
ALTER TABLE role_permissions FORCE ROW LEVEL SECURITY;
ALTER TABLE roles FORCE ROW LEVEL SECURITY;

ALTER TABLE attendance_policies ADD COLUMN breaks_enabled boolean NOT NULL DEFAULT true;
ALTER TABLE pos_staff_points ADD COLUMN free_item_limit integer NOT NULL DEFAULT 1 CHECK (free_item_limit BETWEEN 0 AND 100),
  ADD COLUMN free_item_used integer NOT NULL DEFAULT 0 CHECK (free_item_used >= 0);
ALTER TABLE pos_staff_point_txs ADD COLUMN free_item_count integer NOT NULL DEFAULT 0;
ALTER TABLE pos_staff_points NO FORCE ROW LEVEL SECURITY;
UPDATE pos_staff_points SET free_item_used=1 WHERE drink_date IS NOT NULL;
ALTER TABLE pos_staff_points FORCE ROW LEVEL SECURITY;
ALTER TABLE pos_staff_point_txs NO FORCE ROW LEVEL SECURITY;
UPDATE pos_staff_point_txs SET free_item_count=1 WHERE drink_item_id IS NOT NULL AND kind='SPEND';
ALTER TABLE pos_staff_point_txs FORCE ROW LEVEL SECURITY;
COMMIT;
