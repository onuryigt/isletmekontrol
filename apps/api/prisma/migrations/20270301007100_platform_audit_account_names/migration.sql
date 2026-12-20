-- Firma panelindeki işlem kaydında her satırın işletme adını göstermek için
-- verilen hesap kimliklerinin adlarını tek sorguda döndürür. Hesaplar
-- tablosu kiracı yalıtımlıdır; yalnız etkin platform yöneticisi çağırabilir.
CREATE FUNCTION platform_account_names(ids uuid[]) RETURNS TABLE (account_id uuid, account_name text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.platform_require_admin();
  RETURN QUERY SELECT a.id, a.name::text FROM public.accounts a WHERE a.id = ANY(ids);
END
$$;

REVOKE ALL ON FUNCTION platform_account_names(uuid[]) FROM PUBLIC;
