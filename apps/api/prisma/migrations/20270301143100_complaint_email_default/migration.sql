-- Müşteri şikâyetleri bildirim kategorisi (COMPLAINTS): e-postası varsayılan açık.
-- Var olan tercih kayıtlarına eklenir; kayıt yoksa sunucu varsayılanı açık sayar.
-- Kişi bildirim ayarlarından kapatabilir. Yeni tablo yok.
UPDATE "notification_preferences"
SET "email_on" = array_append("email_on", 'COMPLAINTS')
WHERE NOT ('COMPLAINTS' = ANY("email_on"))
  AND NOT ('COMPLAINTS' = ANY("muted_in_app"));
