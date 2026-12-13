# Derinlik: Personel uygulaması — Gün sonu sayım

Kör sayım kuralı korunur: personel beklenen değeri ve farkı yine hiç görmez.

**Önce:** Uzun sayım listesinde kişi kaç kalemi girdiğini yalnız gönder düğmesindeki sayıdan anlayabiliyordu; hangi kalemlerin boş kaldığı ancak gönderince çıkan hatayla görünüyordu. Kasadan çıkan paraların toplamı yoktu, önceki günlerde kimin saydığı görünmüyordu.

**Sonra:**
- Gönder düğmesinin üstünde ilerleme çubuğu ve "3 kalemden 1 tanesi girildi. Boş kalan: Kasa, Simit." (en fazla üç ad, gerisi "ve N kalem daha").
- Kasa kaleminde, çıkan para satırları eklendikçe "Kasadan çıkan toplam: 45,00 TL".
- Sayfanın altında "Son sayımlar": bu listede son 7 sayımın günü, sayan kişi ("Siz" ya da adı) ve saati. Sonuç gösterilmez.

**Nasıl:** `pages/staff/myCountInsights.ts` (countProgress, missingText, cashOutTotal, recentCounts); `MyCountPage.tsx`. API değişmedi.

**Testler:** `myCountDepth.test.tsx`; mevcut sayım testleri değişmeden geçiyor.
