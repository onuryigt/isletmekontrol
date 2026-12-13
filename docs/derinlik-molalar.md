# Derinlik turu: Molalar

**Önce:** Giriş-çıkış ekranındaki Molalar bölümü kişi bazında toplam tablosu ve uzun mola listesinden ibaretti.

**Sonra:**
- Dört özet kart: Mola sayısı (kaç kişi), Ortalama mola, Sınırı aşan (oran ve uzun mola sayısı), Çalışmadan düşen (ücretsiz mola toplamı).
- "Mola türlerine göre" tablosu: adet, ortalama, sınır, uzun mola; ortalaması sınırı aşan tür vurgulanır.
- "Molalar hangi saatte" dağılımı ve en yoğun saat cümlesi.
- Kişi tablosunda ortalama mola sütunu ve kişi kartına bağlantı (Kişileri görme izni varsa).
- Uzun molalarda sınırın kaç dakika aşıldığı ("+15 dk").

**Nasıl:** `pages/panel/breakInsights.ts` (breakStats, byType, byHour, hourRange, overLimit). Mevcut `/attendance/breaks` verisi; API değişmedi.

**Testler:** `breaksDepth.test.tsx`.
