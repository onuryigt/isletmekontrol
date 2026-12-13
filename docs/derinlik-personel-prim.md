# Derinlik: Personel uygulaması — Primim

**Önce:** Personel o anki değerini, primini ve sonraki kademeye kalanı görüyordu; ama dönemin kaç günü kaldığını, bu hızla nereye varacağını ve hedefe günde ne kadar gerektiğini göremiyordu. Önceki dönemler tek tek listeleniyordu, toplamı yoktu.

**Sonra:**
- Her planda "gidişat" kutusu: dönemin bitmesine kaç gün kaldığı; bu hızla dönem sonunda varılacak değer ve hangi kademe ya da ödül; sonraki kademe/ödül için kalan günlerde günde ortalama ne gerektiği. Dönem bittiyse ya da satış verisi kapalıysa gösterilmez.
- Önceki dönemlerin üstünde tek cümle toplam: kaç dönemde prim kazanıldığı, ne kadarının ödendiği, ne kadarının beklediği (puan planında kazanılan ve verilmeyen ödüller).

**Nasıl:** `pages/staff/myBonusInsights.ts` (periodDays, paceLines, historySummary); `MyBonusPage.tsx`. API değişmedi; dönem günleri API'nin verdiği `periodStart`/`periodEnd` gün tarihlerinden hesaplanır.

**Testler:** `myBonusDepth.test.tsx`; mevcut prim testleri değişmeden geçiyor.
