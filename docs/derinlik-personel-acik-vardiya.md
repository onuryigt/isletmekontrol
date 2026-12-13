# Derinlik: Personel uygulaması — Açık vardiyalar

**Önce:** Kartlar yalnız günü, saati ve şubeyi gösteriyordu; vardiyanın kaç saat sürdüğü, ne kadar sonra başladığı ve kişinin başvurularının genel durumu görünmüyordu.

**Sonra:**
- Sayfanın başında özet: kaç vardiyaya başvurabileceği, kaç başvurusunun sonuç beklediği, son 30 günde başvurularının kaçının kendisine verildiği.
- Her kartta süre ve başlangıca kalan zaman ("5,5 sa · 2 gün 8 sa sonra"); geçmiş vardiyada yalnız süre.

**Nasıl:** `pages/staff/openShiftInsights.ts` (openShiftSummary, summaryText, whenText); `OpenShiftsPage.tsx`. API değişmedi.

**Testler:** `openShiftsDepth.test.tsx`; mevcut açık vardiya testleri değişmeden geçiyor.
