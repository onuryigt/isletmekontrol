# Vardiya planı derinliği

Vardiya planı artık yalnız kim, hangi gün, kaç saat sorusunu değil, "bu plan
doğru mu, bize kaça mal oluyor, yoğun saatlerde yeterince kişi var mı"
sorularını da tek ekranda cevaplıyor. Kardo'nun Mesai Yönetimi'nde haftalık
tablo, toplu giriş ve liste indirme var; planı ciroyla, izinle ve haftalık
çalışma sınırıyla birlikte gösteren bir görünüm yok.

## Ekranda neler var

- **Haftanın rakamları:** planlı saat, planlanan personel maliyeti, beklenen
  ciro (son 4 haftanın aynı günleri), maliyet / ciro oranı, haftalık sınırı
  (varsayılan 45 saat, Puantaj ayarlarından) aşan kişi sayısı.
- **Uyarılar:** sınırı aşanlar adıyla ve saatiyle; ücreti girilmediği için
  maliyete katılmayanlar ("Ücret gir" Kişiler'e götürür).
- **Tabloda:** onaylı izin "İzinli", onay bekleyen "İzin talebi" rozetiyle
  hücrede; kişinin haftalık saati, başka şubelerde de çalışıyorsa tüm
  şubelerin toplamıyla; sınırı aşan kırmızı.
- **Alt satırlar:** günlük kişi/saat, planlanan maliyet, beklenen ciro ve o
  günün maliyet oranı.
- **Saat saat kapsama:** seçilen günün her saati için plandaki kişi sayısı,
  beklenen ciro ve kişi başı ciro. Satış beklenen ama kimsenin olmadığı saat
  "Kimse yok", kişi başı ciro günün ortalamasının 1,5 katını geçen saat
  "Yoğun, kişi az", satış beklenmeyen ama kişi olan saat "Satış beklenmiyor".
- **Geçen haftayı kopyala:** şablon kaydetmeden önceki haftanın vardiyalarını
  bu haftaya yazar. Şablon uygulamayla aynı önizleme ve kurallar: üzerine
  ekle ya da temizleyip yeniden kur, korunacak vardiyalar, izin ve çakışmada
  açık vardiya, müsaitlik uyarısında onay, kişilere bildirim.
- **Listeyi indir / Yazdır:** haftanın vardiyaları ve izinler CSV olarak
  (Excel'de açılır); yazdırırken düğmeler gizlenir.

## Sunucu

- `GET /shifts/week-summary?branchId&weekStart` (SHIFT_MANAGE): kişiler
  (şube ve tüm şubeler dakikası, sınır), izinler (haftaya düşen günler),
  günler (planlı dakika, kişi, saat saat kapsama, maliyet, beklenen ciro,
  ortalamaya giren gün sayısı, oran), ücreti eksikler, toplamlar.
  Maliyet yalnız PAYROLL_VIEW, ciro yalnız SALES_VIEW ile döner; yoksa null.
  Beklenen ciro yalnız satış olan günlerin ortalamasıdır (kapalı gün
  ortalamayı düşürmez).
- `POST /shift-templates/copy-week/preview` ve `/copy-week/apply`
  (SHIFT_MANAGE): `{ branchId, fromWeek, weekStart, mode, keepShiftIds?,
  allowUnavailable? }`. Şablon uygulamanın plan kurma ve yazma kodu ortak
  (`planFrom`, `writePlan`); kopyalama `shift_week.copied` denetim kaydı yazar.

## Testler

- `apps/api/test/shift-week.e2e-spec.ts`: haftalık sınır, izinler, kapsama,
  maliyet ve beklenen ciro hesabı, müdürün maliyeti görmemesi, yetkisiz ve
  başka hesap; kopyalama önizleme/uygulama, ikinci kez atlanma, kendi üzerine,
  boş haftadan ve geçmişe kopyalanmama.
- `apps/web/src/pages/panel/shiftWeek.test.tsx`: rakamlar, uyarılar, izin
  rozeti, kapsama işaretleri, maliyet yetkisi yokken gizlenme, özet gelmezse
  planın yine görünmesi, kopyalama akışı, CSV ve kapsama yardımcıları.
