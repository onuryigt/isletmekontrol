-- k4-sadakat (5): platform yapay zekâ anahtarında tek kaynak.
-- Asistan ve belge okuma sürücüsü, panelde mühürlü anahtarı okuyabilsin.
-- Dönen değer mühürlüdür (sunucunun şifreleme anahtarı olmadan açılmaz);
-- kurulum asistanının aç/kapa anahtarından bağımsızdır. Tablo yine yalnız
-- platform yöneticisine açıktır; bu fonksiyon yalnız uygulama rolüne verilir.
CREATE FUNCTION platform_ai_key_sealed() RETURNS TABLE(managed boolean,sealed text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT s.managed, s.sealed FROM platform_ai_settings s WHERE s.id=1
$$;
REVOKE ALL ON FUNCTION platform_ai_key_sealed() FROM PUBLIC;
