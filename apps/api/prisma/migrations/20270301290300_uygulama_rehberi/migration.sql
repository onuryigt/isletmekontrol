-- Müşteri uygulamasına "Nasıl kullanılır" rehberleri (docs/sozlesme/uygulama-icerigi.md): yeni içerik türü.
-- Eski sürüm bu türü hiçbir listede göstermez.
ALTER TABLE mobile_contents
  DROP CONSTRAINT mobile_contents_kind_check,
  ADD CONSTRAINT mobile_contents_kind_check CHECK (kind IN ('STORY', 'SLIDER', 'POPUP', 'ARTICLE', 'INTRO', 'GUIDE'));
