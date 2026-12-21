-- QR menü ekleri: siparişte misafir adı, menü görünümleri ve özel menü adresi.

-- Misafir adı yalnız ad olarak saklanır (KVKK: en az veri; telefon yok).
ALTER TABLE pos_qr_requests ADD COLUMN guest_name TEXT CHECK (guest_name IS NULL OR length(guest_name) BETWEEN 1 AND 40);

CREATE TABLE pos_qr_menu_views (
  id UUID PRIMARY KEY,
  account_id UUID NOT NULL,
  branch_id UUID NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  active BOOLEAN NOT NULL DEFAULT true,
  category_ids UUID[] NOT NULL DEFAULT '{}',
  item_ids UUID[] NOT NULL DEFAULT '{}',
  area_ids UUID[] NOT NULL DEFAULT '{}',
  table_ids UUID[] NOT NULL DEFAULT '{}',
  start_time TEXT CHECK (start_time IS NULL OR start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  end_time TEXT CHECK (end_time IS NULL OR end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  days INT[] NOT NULL DEFAULT '{}' CHECK (days <@ ARRAY[1,2,3,4,5,6,7]),
  sort_order INT NOT NULL DEFAULT 0,
  updated_by_name TEXT,
  archived_at TIMESTAMP(3),
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  UNIQUE (account_id, id)
);
CREATE INDEX pos_qr_menu_views_account_id_branch_id_idx ON pos_qr_menu_views(account_id, branch_id);
ALTER TABLE pos_qr_menu_views ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_qr_menu_views FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_qr_menu_views
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Adres bütün hesaplarda tekildir (eski adresler de ayrılmış kalır; yönlendirme için).
CREATE TABLE pos_qr_menu_slugs (
  id UUID PRIMARY KEY,
  account_id UUID NOT NULL,
  branch_id UUID NOT NULL,
  slug TEXT NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$' AND slug NOT LIKE '%--%'),
  view_id UUID REFERENCES pos_qr_menu_views(id) ON DELETE SET NULL,
  retired_at TIMESTAMP(3),
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX pos_qr_menu_slugs_slug_key ON pos_qr_menu_slugs(slug);
CREATE INDEX pos_qr_menu_slugs_account_id_branch_id_idx ON pos_qr_menu_slugs(account_id, branch_id);
-- Şubenin ana adresi ve her görünümün adresi tektir.
CREATE UNIQUE INDEX pos_qr_menu_slugs_branch_active ON pos_qr_menu_slugs(branch_id) WHERE retired_at IS NULL AND view_id IS NULL;
CREATE UNIQUE INDEX pos_qr_menu_slugs_view_active ON pos_qr_menu_slugs(view_id) WHERE retired_at IS NULL AND view_id IS NOT NULL;
ALTER TABLE pos_qr_menu_slugs ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_qr_menu_slugs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_qr_menu_slugs
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Misafir adresi hesap bilinmeden çözer. Yalnız hedefi ve güncel adı döner.
CREATE FUNCTION pos_qr_slug_resolve(value text)
  RETURNS TABLE (account_id uuid, branch_id uuid, view_id uuid, retired_at timestamp, current_slug text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT s.account_id, s.branch_id, s.view_id, s.retired_at,
      (SELECT c.slug FROM pos_qr_menu_slugs c
        WHERE c.account_id = s.account_id AND c.branch_id = s.branch_id
          AND c.view_id IS NOT DISTINCT FROM s.view_id AND c.retired_at IS NULL LIMIT 1)
    FROM pos_qr_menu_slugs s WHERE s.slug = value
  $$;
REVOKE ALL ON FUNCTION pos_qr_slug_resolve(text) FROM PUBLIC;

-- Başka hesabın kaydını göstermeden yalnız "başka hesapta kullanımda mı" sorusunu yanıtlar.
CREATE FUNCTION pos_qr_slug_foreign(value text)
  RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$ SELECT EXISTS (SELECT 1 FROM pos_qr_menu_slugs WHERE slug = value AND account_id IS DISTINCT FROM app_current_account_id()) $$;
REVOKE ALL ON FUNCTION pos_qr_slug_foreign(text) FROM PUBLIC;
