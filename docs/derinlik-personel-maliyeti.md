# Derinlik turu: Personel maliyeti

Yalnız web tarafı değişti; rapor sunucudan aynı geliyor.

## Eklenenler

- **Dört özet kartı:**
  - Personel maliyeti, geçen haftaya/aya göre yüzde fark. Süren dönem kıyasa girmez; son iki tamamlanmış dönem kıyaslanır.
  - Ciroya oranı, son tam dönemin oranı.
  - Plana göre: gerçekleşen − planlanan maliyet ve süre sapması (%).
  - Saat başı maliyet.
- **Dönem grafiği:** haftalara/aylara göre maliyet sütunları; üzerine gelince süre ve ciroya oranı.
- **Plandan sapanlar kartı:** planından %10'dan fazla (ve en az 30 dk) sapanlar ile plansız 1 saatten fazla çalışanlar, en çok altı kişi.
- **Tablolar:** "Saat başı" ve "Plandan fark" sütunları. Şubeler maliyete göre sıralı ve "Pay" çubuğuyla. 15 dakikanın altındaki fark "plana uygun" sayılır.
- **Kişiler:** "Kişi ara", "Sırala" (maliyet, süre, plandan sapma, ad), toplam içindeki pay, ad kişi kartına bağlantı.

## Yardımcılar

`laborInsights.ts`: `hourlyCost`, `planGap`, `gapText`, `periodCompare`, `planDeviants`, `arrangePeople`, `sharePct`, `signedPct`. `LaborCostPage.tsx`: `periodAxisLabel`.

## Testler

`laborCost.test.tsx`: 5 test. Eski `costTargets.test.tsx` değişmeden geçiyor.
