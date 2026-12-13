# Derinlik turu: Personel uygulaması · Giriş-çıkış

**Önce:** "Son 14 gün" yalnız kayıt listesiydi; kişi toplamda ne kadar çalıştığını, bu haftayı geçen haftayla, eksik çıkışlarını göremiyordu.

**Sonra:** Listenin üstünde "Son 14 gün özeti": çalışılan gün ve günlük ortalama, net çalışma ve toplam mola, bu hafta ile geçen haftanın karşılaştırması; çıkışı yapılmamış ve yöneticinin düzelttiği kayıt sayısı.

**Nasıl:** `pages/staff/myAttendanceInsights.ts` (myAttendanceStats). Mevcut `/attendance/me` verisi; API değişmedi.

**Testler:** `myAttendanceDepth.test.tsx`.
