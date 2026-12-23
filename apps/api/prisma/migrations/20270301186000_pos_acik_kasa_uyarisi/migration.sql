-- Unutulan kasa uyarısı (docs/pos-8.md "Ara sayım ve açık kalan kasa").

-- İsteğe bağlı "en çok açık kalma süresi" (saat). Boşsa süre denetimi kapalıdır.
ALTER TABLE pos_drawers ADD COLUMN max_open_hours integer
  CONSTRAINT pos_drawers_max_open_hours_check CHECK (max_open_hours BETWEEN 1 AND 48);

-- Bildirimin gittiği an. Boş değilse o açılış için ikinci bildirim gitmez.
ALTER TABLE pos_drawer_sessions ADD COLUMN open_warned_at timestamp(3);

-- Zamanlayıcı hesap bağlamı olmadan çalışır; bu işlev yalnız uyarısı gitmemiş
-- açık kasası olan hesapların kimliklerini verir. İş her hesabın kendi bağlamında yapılır.
CREATE FUNCTION pos_open_till_account_ids() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT s.account_id FROM pos_drawer_sessions s
  WHERE s.closed_at IS NULL AND s.open_warned_at IS NULL
$$;
REVOKE ALL ON FUNCTION pos_open_till_account_ids() FROM PUBLIC;
