-- QR menü ve kiosk, yemek platformları ve rezervasyon satış ekranından ayrılıp
-- ek modül oldu; satış ve kasa ile satış ekranı her aboneliğe dahil oldu.
-- Satış ekranını kullanan hesap bugün kullandığını kaybetmesin: üç modül açık
-- yazılır ve satış ekranını satın almış abonelikte satın alınmış sayılır.
INSERT INTO "account_modules" ("id", "account_id", "module", "enabled", "updated_at")
SELECT gen_random_uuid(), m."account_id", k."key", m."enabled", CURRENT_TIMESTAMP
FROM "account_modules" m CROSS JOIN (VALUES ('QR'), ('CHANNELS'), ('RESERVATION')) AS k("key")
WHERE m."module" = 'POS'
ON CONFLICT ("account_id", "module") DO NOTHING;

UPDATE "subscriptions" SET "modules" = "modules" || ARRAY['QR', 'CHANNELS', 'RESERVATION']
WHERE 'POS' = ANY("modules") AND NOT 'QR' = ANY("modules");

UPDATE "subscriptions" SET "next_modules" = "next_modules" || ARRAY['QR', 'CHANNELS', 'RESERVATION']
WHERE "next_modules_set" AND 'POS' = ANY("next_modules") AND NOT 'QR' = ANY("next_modules");

-- Ödemesi süren satın alma tamamlanınca abonelik modülleri ödemeden yazılır.
UPDATE "payments" SET "modules" = "modules" || ARRAY['QR', 'CHANNELS', 'RESERVATION']
WHERE "status" = 'PENDING' AND 'POS' = ANY("modules") AND NOT 'QR' = ANY("modules");

-- Yemek platformu bağlantıları canlıda doğrulanmadı, rezervasyonun da ekranı yok:
-- ikisi satışa kapalı başlar. Platform sahibi hazır olunca HQ › Market'ten açar.
UPDATE "platform_market_tariff" SET "closed" = "closed" || ARRAY['CHANNELS', 'RESERVATION']
WHERE NOT "closed" && ARRAY['CHANNELS', 'RESERVATION'];
