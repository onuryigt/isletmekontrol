# Deneme kayıtları günlüğü — ilişkiler ajanı

| sayfa | kayıt adı | saat (TR, UTC+3) | not |
|---|---|---|---|
| Stok Durumu (/stock/stock-statuses) › Düzenleme Modu | DENEME - SİL Hammadde, depo DENEME - SİL Depo: miktar 1 kg → 2 kg | 03:50 | satır içi alan + ✓; toast 'Stok güncellendi'; yalnız bu depo/ürün |
| Stok Girişi (/stock/stock-inputs) › Stok Girişi Ekle | DENEME - SİL Hammadde 1 kg → Ana Depo (tedarikçi/marka/fatura no boş) | 03:51 | toast 'Stok girişi oluşturuldu'; amaç Ana Depo'daki -1 kg'ı 0'a çekmek |
| Stok Kartları › 13 Ara DENEME - SİL Depo kartı › Hızlı Sayım | DENEME - SİL Hammadde sayımı 1 kg | 03:53 | stok kodu barkod alanına yazılıp Enter → Miktar+Birim alanı → Kaydet; toast '<ürün> kaydedildi'; eşitleme YAPILMADI |
