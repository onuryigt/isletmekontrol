# Derinlik turu: Personel uygulaması · İzin talebi

**Önce:** İzin ekranı yalnız talep formu ve talep listesiydi; kişi bu yıl kaç gün izin kullandığını, sıradaki iznini, seçtiği aralığın kaç gün olduğunu göremiyordu; aynı günlere ikinci talep açabiliyordu.

**Sonra:**
- "İzin özeti": sıradaki onaylı izin (kaç gün sonra) ya da "İzindesiniz", bu yıl onaylanan günler türlere göre, onay bekleyen talep ve gün sayısı.
- Formda seçilen aralığın gün sayısı (sunucuyla aynı: başlangıç ve bitiş dahil takvim günü).
- Seçilen günlerde onaylı ya da bekleyen başka izin varsa uyarı (göndermeyi engellemez).

**Nasıl:** `pages/staff/myLeaveInsights.ts` (rangeDays, myLeaveSummary, overlapping). Mevcut `/leaves/mine` verisi; API değişmedi.

**Testler:** `myLeaveDepth.test.tsx`.
