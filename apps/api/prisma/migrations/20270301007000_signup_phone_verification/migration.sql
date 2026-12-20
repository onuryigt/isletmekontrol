-- "Kayıtta telefon numarasını SMS ile doğrula" anahtarı (firma paneli,
-- İletişim ayarları). Gizli değildir; yalnız SMS satırında anlamlıdır.
-- Varsayılan kapalı: kayıt ve hesap doğrulaması e-postayla tamamlanır.
-- Okuma/yazma mevcut platform_channels politikalarıyla (yalnız 2FA'lı
-- platform yöneticisi yazar; arka plan işi bağlamsız okur) korunur.
ALTER TABLE platform_channels ADD COLUMN phone_verification boolean NOT NULL DEFAULT false;
ALTER TABLE platform_channels ADD CONSTRAINT platform_channels_phone_verification_sms
  CHECK (kind = 'sms' OR NOT phone_verification);
