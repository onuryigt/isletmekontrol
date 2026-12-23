-- Unutulan kasa uyarısı (docs/pos-8.md "Ara sayım ve açık kalan kasa").

--
-- Satış kapısı iki tabloyu da her nakit ödemede okur; kilit uzun beklenirse arkasındaki satışlar
-- da bekler. Bu yüzden ikisi baştan, kısa beklenerek alınır. Alınamazsa eldekiler bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE pos_drawers, pos_drawer_sessions IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Kasa tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; docs/pos-8.md "Yayın" adımıyla yeniden deneyin.';
END $$;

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
