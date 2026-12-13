# Derinlik turu: Vardiya şablonları

**Önce:** Şablon kartı yalnız satır çiplerinden ve "X vardiya · Y sa" satırından oluşuyordu. Hangi gün yoğun, kim haftada kaç saat çalışıyor, yasal sınır aşılıyor mu görünmüyordu.

**Sonra:**
- Üstte dört kart: Şablon (kaçı hiç uygulanmadı), Son uygulanan (hangi haftaya), Uyarısı olan, En yüksek kişi saati.
- Her şablonda Pazartesi–Pazar gün gün yük şeridi (kişi, kişi-saat, açık kişi) ve en yoğun gün cümlesi.
- Kişi başı saat tablosu: gün sayısı, haftalık saat, durum rozeti (Uygun / Sınıra yakın / 45 sa üstü / Günlük 11 sa üstü / Ayrıldı).
- Uyarılar: haftalık 45 saati ya da günlük 11 saati aşan kişi (4857 sayılı İş Kanunu), boş kalan günler.
- Şablon düzenleme penceresinde canlı özet: haftalık kişi-saat, satır ve açık vardiya sayısı; sınır aşımı anında uyarı (kaydı engellemez).

**Nasıl:** `pages/panel/templateInsights.ts` (slotHours, weekLoad, personLoads, templateWarnings, busiestDay). Hepsi mevcut `/shift-templates` verisinden hesaplanır; API değişmedi.

**Testler:** `templateDepth.test.tsx` (yardımcılar, ekran, canlı özet).
