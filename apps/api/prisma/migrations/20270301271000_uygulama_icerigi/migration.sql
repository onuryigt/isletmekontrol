-- Müşteri uygulaması: dosya olarak görsel, hikâye kapağı, yazı ve giriş tanıtımı, ileri tarihli ve seçilen üyeye bildirim,
-- şubenin uygulama bilgileri, hoş geldin bildirimi, üyenin önerisi ve ayrı izinler.
-- Kilit kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, businesses, loyalty_members IN SHARE ROW EXCLUSIVE MODE;
      LOCK TABLE mobile_contents, mobile_push_campaigns, mobile_push_deliveries, mobile_branch_infos, mobile_auto_rules, pos_complaints,
        role_permissions, member_permission_overrides IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Uygulama tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

-- Yüklenen görsel diskte durur; burada yalnız anahtarı vardır.
CREATE TABLE mobile_files (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  business_id uuid NOT NULL,
  file_key text NOT NULL,
  mime text NOT NULL,
  size integer NOT NULL,
  created_by_name text,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT mobile_files_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT mobile_files_business_fkey FOREIGN KEY (account_id, business_id) REFERENCES businesses(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX mobile_files_account_id_idx ON mobile_files(account_id);
CREATE INDEX mobile_files_business_id_created_at_idx ON mobile_files(business_id, created_at);
ALTER TABLE mobile_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE mobile_files FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON mobile_files
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

ALTER TABLE mobile_contents
  ADD COLUMN cover_url text,
  ADD COLUMN summary text,
  DROP CONSTRAINT mobile_contents_kind_check,
  ADD CONSTRAINT mobile_contents_kind_check CHECK (kind IN ('STORY', 'SLIDER', 'POPUP', 'ARTICLE', 'INTRO'));

-- Eski sürüme dönülebilir: yeni durum ve kitle eski sürümün bildiği değerlerle saklanır. İleri tarihli kampanya, zamanı yazılı
-- taslaktır. Seçilen üyelere giden kampanyanın kitlesi kimsenin ulaşamayacağı bakiyedir: eski sürüm onu kimseye göndermez.
ALTER TABLE mobile_push_campaigns
  ADD COLUMN scheduled_at timestamp(3),
  ADD COLUMN image_url text,
  ADD COLUMN member_ids uuid[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT mobile_push_campaigns_members_check CHECK (member_ids = '{}' OR (audience = 'MIN_BALANCE' AND coalesce(audience_value, 0) = 2147483647));

-- Gönderim kaydı ağa çıkmadan önce yazılır; sonucu gelene kadar açık kalır (eski sürüm onu "başarısız" görür).
ALTER TABLE mobile_push_deliveries ADD COLUMN pending boolean NOT NULL DEFAULT false;

ALTER TABLE mobile_branch_infos
  ADD COLUMN app_name text,
  ADD COLUMN app_address text,
  ADD COLUMN image_url text,
  ADD COLUMN review_url text;

-- Hoş geldin kuralı yalnız açıldığı andan (active_since) sonra üye olana gider.
ALTER TABLE mobile_auto_rules
  ADD COLUMN active_since timestamp(3),
  DROP CONSTRAINT mobile_auto_rules_values_check,
  ADD CONSTRAINT mobile_auto_rules_values_check CHECK (kind IN ('BIRTHDAY', 'INACTIVE', 'EXPIRING', 'WELCOME') AND days BETWEEN 1 AND 365 AND bonus_points >= 0 AND send_hour BETWEEN 8 AND 21);

-- Uygulamadan gelen öneri şikâyet akışına düşer (türü eski sürümün bildiği OTHER); yanıt bu üyeye gider.
ALTER TABLE pos_complaints
  ADD COLUMN member_id uuid,
  ADD CONSTRAINT pos_complaints_member_id_fkey FOREIGN KEY (member_id) REFERENCES loyalty_members(id) ON DELETE SET NULL ON UPDATE CASCADE,
  ADD COLUMN from_app boolean NOT NULL DEFAULT false;
CREATE INDEX pos_complaints_member_id_created_at_idx ON pos_complaints(member_id, created_at) WHERE member_id IS NOT NULL;

-- Saatin işleyeceği hesaplar: ek olarak zamanı gelmiş bildirim.
CREATE OR REPLACE FUNCTION mobile_due_accounts() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT account_id FROM mobile_push_campaigns WHERE status IN ('QUEUED', 'SENDING') OR (status = 'DRAFT' AND scheduled_at <= now() AT TIME ZONE 'UTC')
  UNION
  SELECT account_id FROM mobile_auto_rules WHERE active
  UNION
  SELECT account_id FROM mobile_gift_redemptions WHERE status = 'ISSUED' AND expires_at < now() AT TIME ZONE 'UTC'
  UNION
  SELECT account_id FROM mobile_orders WHERE kind = 'PICKUP' AND ready_notified_at IS NULL AND created_at > (now() AT TIME ZONE 'UTC') - interval '2 days'
  UNION
  SELECT account_id FROM mobile_payments WHERE status = 'PAID' AND ticket_id IS NOT NULL AND posted_at IS NULL AND created_at > (now() AT TIME ZONE 'UTC') - interval '2 days'
  UNION
  SELECT account_id FROM mobile_payments WHERE status = 'PENDING' OR (status = 'PAID' AND request_id IS NOT NULL AND ticket_id IS NULL)
  UNION
  SELECT account_id FROM mobile_payment_refunds WHERE status = 'PENDING'
$$;
REVOKE ALL ON FUNCTION mobile_due_accounts() FROM PUBLIC;

-- İçerik, bildirim ve ödeme ayrı izindir. Bugün üçünü de yapabilen (LOYALTY_MANAGE, işletme ya da hesap kapsamı) her role
-- ve kişiye özel istisnaya aynı kapsamla yazılır; şube kapsamı bu ekranı bugün de açamaz.
ALTER TABLE role_permissions NO FORCE ROW LEVEL SECURITY;
INSERT INTO role_permissions (id, account_id, role_id, permission, scope)
SELECT gen_random_uuid(), account_id, role_id, p, scope
FROM role_permissions, unnest(ARRAY['MOBILE_CONTENT', 'MOBILE_NOTIFY', 'MOBILE_PAYMENT']) p
WHERE permission = 'LOYALTY_MANAGE' AND scope IN ('ACCOUNT', 'BUSINESS')
ON CONFLICT (role_id, permission) DO NOTHING;
ALTER TABLE role_permissions FORCE ROW LEVEL SECURITY;

ALTER TABLE member_permission_overrides NO FORCE ROW LEVEL SECURITY;
INSERT INTO member_permission_overrides (id, account_id, membership_id, permission, effect, scope, expires_at, note, created_by_id, created_by_name, created_at, updated_at)
SELECT gen_random_uuid(), account_id, membership_id, p, effect, scope, expires_at, note, created_by_id, created_by_name, now(), now()
FROM member_permission_overrides, unnest(ARRAY['MOBILE_CONTENT', 'MOBILE_NOTIFY', 'MOBILE_PAYMENT']) p
WHERE permission = 'LOYALTY_MANAGE' AND (scope IS NULL OR scope IN ('ACCOUNT', 'BUSINESS'))
ON CONFLICT (membership_id, permission) DO NOTHING;
ALTER TABLE member_permission_overrides FORCE ROW LEVEL SECURITY;
