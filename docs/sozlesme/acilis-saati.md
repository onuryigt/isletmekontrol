# Yazılı saatine uymayan şubeler

Giriş-çıkış sayfasında, son dört haftada çalışma saatinden geç açılan ya da erken kapanan şubeleri söyler. Yalnız okur; sorun yoksa görünmez.

`GET /attendance/opening-times?branchId=` · `ATTENDANCE_VIEW` (yönetici kapsamı; `branchId` boşsa görülen bütün şubeler).

- **Yazılı saat:** şubenin haftalık saati, tatil ve özel gün uygulanmış hâliyle. Girilmemişse ciro hedefindeki saat; o da yoksa şube yazılmaz. Kapalı gün ve bir saatten az kapanan şube bakılmaz.
- **Açılış:** ilk giriş kaydı ile kasanın ilk açılışı ya da ilk fişten hangisi önceyse. **Kapanış:** son çıkış ile kasanın son kapanışı ya da son fişten hangisi sonraysa.
- **Bilinmeyen gün sayılmaz:** giriş kaydı yoksa; kayıttan önce kasa ya da fiş hareketi varsa (içeride kaydı olmayan biri var); kapanışta çıkışı eksik kişi varsa; fark üç saatten uzunsa.
- **Saati değişen gün:** haftanın günü için saat ne zaman değiştiyse yalnız sonrasına bakılır; eski saat kayıtlı değildir. Ciro hedefindeki saat kullanılıyorsa hedefin son değişikliği esastır. Saatler değişmeden kaydedilirse geçmiş silinmez.
- **Kaydı olmayan biri açıyorsa** (giriş yapmayan patron): üç ya da daha çok günde (sekiz haftanın %7'si, dört gün) ilk girişten on dakikadan fazla önce kasa ya da fiş hareketi varsa açılış, son çıkıştan sonra varsa kapanış o şubede hiç söylenmez.
- `targetHours` (`open`, `close`, dakika): haftalık saat yoksa bakılan ciro hedefi saati; ekran bunu söyler. Haftalık saat varsa null.
- On dakikaya kadar fark sayılmaz. Üç günden az olursa söylenmez.
- `weekdays` (Pazartesi 0): en az üç kez olan ve çoğunlukla öyle geçen günler. `always`: en az sekiz günün %80'i; yazılı saat yanlış olabilir.
- `planned` / `uncovered`: o günlerden vardiyası olanlar ve bunlarda açılışı ya da kapanışı kapsayan vardiyası bulunmayanlar.
- `lost`: `SALES_VIEW` varsa. Aynı dakikalarda, sekiz hafta içinde haftanın aynı gününden zamanında açılmış en az iki günün ortalama satışı; kıyası olmayan gün katılmaz. Tahmindir, kuruş.
