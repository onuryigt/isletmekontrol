# Derinlik turu: Personel uygulaması · Vardiyam

**Önce:** Vardiyam ekranı önümüzdeki iki haftanın vardiyalarını gün gün listeliyordu; sıradaki vardiyanın ne zaman başladığı ve haftada kaç saat çalışılacağı görünmüyordu.

**Sonra:**
- Üstte "Özet" kartı: "Sıradaki vardiyanız 3 sa 20 dk sonra başlıyor." ya da vardiyadaysa "bitişe X var", şube ve vardiya süresi.
- Bu hafta ve gelecek hafta: planlı toplam saat, çalışılan ve boş gün sayısı (bu haftanın geçmiş günleri de sayılır).
- Her vardiya satırında süresi ("7,5 sa").

**Nasıl:** `pages/staff/myShiftInsights.ts` (nextShift, weekTotals, hoursText, untilText). Hafta toplamları için haftanın Pazartesi'sinden başlayan ikinci bir `/shifts` sorgusu; API değişmedi.

**Testler:** `myShiftsDepth.test.tsx`. Ayrıca `businessesDepth.test.tsx` içindeki bir tür hatası düzeltildi (tsc).
