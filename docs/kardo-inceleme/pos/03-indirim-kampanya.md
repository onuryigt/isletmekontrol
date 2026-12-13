# 03 · İndirim türleri, kampanyalar, happy hour, süreli indirim, personel indirimi

Kaynak: `/pos-settings/discount-types`, `/campaigns/pos-campaigns`, `/discounts/happy-hours`, `/discounts/timed-discounts`, `/staff-discounts`. Yalnız Chrome ile incelendi.

- **İndirim türleri:** ad, tür (yüzde/tutar), miktar. POS'ta personel bu tanımlı tiplerden seçiyor.
- İşletme ayarları "Ödeme" bölümünde **izin verilen indirim oranları** listesi (1–100 arası değerler eklenir) ve **"Sadece tanımlı indirimler uygulanabilir"** anahtarı var. Bu sayede serbest indirim kapatılabiliyor.
- **Kampanyalar:** başlık, açıklama, tarih aralığı, günlük saatler ("Tüm gün"), koşullar.
- **Happy hour:** haftalık programlı yüzde veya tutar indirimi; başlık, tarih aralığı, indirim, günler.
- **Süreli indirimler:** tarih ve saat aralığında otomatik uygulanır, hedef ürün ya da kategori.
- **Personel indirimleri / puanları:** personel günlük puan biriktiriyor ve puanla ürün alıyor. "Personel ücretsiz ekstra ürün alamaz" ayarı ve personel alımı raporu var.
- **Onay ilişkisi (07):** personelin verdiği kalem/adisyon indirimi eşik üstündeyse onaya düşüyor. Happy hour, süreli indirim, kampanya ve sadakat indirimleri onaya düşmüyor.
- **Not zorunluluğu (06):** "İndirim yaparken not zorunlu".
- Raporlar: indirim özeti, fiyat değişiklikleri.

## Zayıf yanlar
- Kampanya, happy hour ve süreli indirim üç ayrı ekran; aynı kavramın (koşul + zaman + etki) üç kopyası.
- Çakışma kuralı (iki indirim birden uygulanır mı, hangisi önce) panelde görünmüyor.

## Biz nasıl daha iyi yaparız
- **Tek promosyon motoru:** koşul (ürün, kategori, sepet tutarı, kanal, müşteri), zaman (tarih, gün, saat), etki (yüzde, tutar, X al Y öde, sabit fiyat), öncelik ve birleştirilebilirlik. Happy hour bunun yalnız bir şablonu olur.
- Sepette "neden bu indirim uygulandı" açıklaması; kampanya önizleme simülatörü.
- Rol başına indirim tavanı (garson %10, müdür %30), tavanı aşınca uzaktan onay.
