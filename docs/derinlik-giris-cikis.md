# Derinlik turu: Giriş-çıkış

**Önce:** Giriş-çıkış ekranı kayıtları düz bir tablo olarak gösteriyordu. Kaydın hangi vardiyaya ait olduğu, kişinin geç gelip gelmediği, erken çıkıp çıkmadığı ve vardiyası olduğu hâlde hiç gelmeyenler görünmüyordu; bunları görmek için Raporlar'a gitmek gerekiyordu.

**Sonra:**
- **Hazır aralıklar:** Bugün, Dün, Son 7 gün, Bu hafta, Geçen hafta, Bu ay.
- **Vardiyası başladı, giriş yok:** vardiyası süren ama giriş yapmamış kişiler sayfanın üstünde uyarı olarak (saat ve şubeyle).
- **Kutucuklar:** Şu an içeride, Şu an molada, Çıkış yapmamış, Net çalışma, Geç giriş (toplam gecikme, zamanında oranı, erken çıkış sayısı), Gelmedi (vardiya sayısı ve kimler).
- **Kayıt tablosu:** güne göre gruplu (gün başlığında kişi sayısı ve net süre); her kayıtta vardiya saati ya da "Vardiyasız", girişte "12 dk geç", çıkışta "30 dk erken" rozeti. Kişi adına basınca kişi kartı açılır.
- **Süzgeç:** kişi/şube araması ve tür: Hepsi, Geç giriş, Erken çıkış, Vardiyasız, Elle / düzeltilen, Çıkış yok.
- **Gelmeyen vardiyalar** tablosu: vardiyası olup hiç giriş yapmayanlar (onaylı izindekiler sayılmaz).
- **Kişi toplamları:** gün, geç giriş (kez ve dakika), erken çıkış, gelmediği vardiya, net süre.

**Nasıl:**
- API `GET /attendance` artık her kayda `plan` ekler: eşleştiği vardiyanın saatleri, geç giriş ve erken çıkış dakikası (vardiyasız kayıtta `null`). Kural geç kalma raporu ve "Günün ekibi" ile aynı: kayıt, vardiya başlangıcından en çok 3 saat önce ile bitişi arasında açıldıysa o vardiyanındır; 5 dakikaya kadar sapma sayılmaz; bölünmüş vardiyada geç giriş ilk, erken çıkış son kayda yazılır. Vardiya yalnızca görme yetkisi olan şubelerden eşlenir.
- Yeni `GET /attendance/missed` (ATTENDANCE_VIEW): aralıkta başlamış, girişi yapılmamış vardiyalar; bitmişse `ABSENT`, sürüyorsa `NOT_ARRIVED`. Başka şubede yapılan giriş gelmiş sayılır, onaylı izindeki kişi dönmez.
- Saf mantık: `apps/api/src/workforce/attendance-plan.ts`; web hesapları `apps/web/src/pages/panel/attendanceInsights.ts`.

**Testler:** API `attendance-plan.spec.ts` (5), `test/attendance-plan.e2e-spec.ts` (5: plan, gelmeyen, henüz gelmeyen, şube müdürü kapsamı, hesaplar arası ayrım). Web `pages/panel/attendance.test.tsx` (8). Mevcut giriş-çıkış ve mola testleri değişmeden geçiyor.
