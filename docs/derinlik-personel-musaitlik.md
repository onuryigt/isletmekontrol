# Derinlik: Personel uygulaması — Müsaitliğim

**Önce:** Yedi gün kartı alt alta duruyordu; haftanın genel resmini (kaç gün bilgi verildi, toplam kaç saat uygun, hangi günler boş) görmek için hepsini tek tek okumak gerekiyordu. Değişiklik yapılıp kaydedilmeden sayfadan çıkılabiliyordu, uyarı yoktu. Tek seferlik kayıtlarda tarihin ne kadar yakın olduğu yazmıyordu.

**Sonra:**
- "Haftalık" başlığının altında tek cümle özet: kaç gün için bilgi verildiği, toplam uygun saat, tamamen uygun olunmayan gün sayısı ve boş kalan günler. Hiç bilgi yoksa yöneticinin tüm günleri uygun sayacağı söylenir.
- Her gün kartında ad altında "8 sa uygun" / "6 sa uygun değil"; düzenledikçe güncellenir.
- Değişiklik yapılıp kaydedilmediyse Kaydet düğmesinin üstünde "Kaydedilmemiş değişiklikleriniz var."
- Tek seferlik kayıtlarda "bugün", "yarın", "5 gün sonra".

**Nasıl:** `pages/staff/myAvailabilityInsights.ts` (dayState, dayLabel, weekText, daysAway); `MyAvailabilityPage.tsx`. API değişmedi.

**Testler:** `myAvailabilityDepth.test.tsx`; mevcut müsaitlik testleri değişmeden geçiyor.
