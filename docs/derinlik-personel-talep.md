# Derinlik: Personel uygulaması — Değişiklik iste (saat, takas, devir)

**Önce:** Personel yeni saat yazdığında vardiyasının kaç saate düşeceğini ya da uzayacağını kendisi hesaplamak zorundaydı; takasta karşı vardiyanın kendi vardiyasından uzun mu kısa mı olduğu görünmüyordu.

**Sonra:**
- Vardiya kartında süre: "Kadıköy · 8 sa".
- Saat değişikliğinde, saat değiştirilince hemen: "Vardiyanız 6 sa olur (şimdi 8 sa, 2 sa kısalır)." Geçersiz saatte bu satır çıkmaz; hata yine gönderirken gösterilir.
- Takas seçeneklerinin her birinde karşı vardiyanın süresi ve farkı: "… · 9 sa, +1 sa".

**Nasıl:** `pages/staff/shiftRequestInsights.ts` (changeEffect, swapNote, diffText); `ShiftRequestPage.tsx`. Saat denetimi mevcut `changeTimes` ile aynı. API değişmedi.

**Testler:** `shiftRequestDepth.test.tsx`; mevcut vardiya talebi testleri değişmeden geçiyor.
