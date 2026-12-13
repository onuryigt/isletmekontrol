# 42. aşama: zamanlanmış bildirimler ve yönetici duyuruları

Çekirdek özellik; ayrı satılan bir modül değildir. Hedef listesindeki P17
(vardiya hatırlatmaları), P28 (geç kalma, giriş yapmama ve çıkışı unutma
bildirimleri, "bugün geç kalanlar" ekranı) ve P38 (yönetici duyurusu) bu
aşamada yapıldı. 43. aşamanın açık bıraktığı kendiliğinden giden görev
gecikme ve değerlendirme hatırlatmaları da buraya eklendi.

## Neler yapıldı

### Kendiliğinden giden hatırlatmalar (P17, P28, görevler)

Sunucudaki zamanlayıcı (`NoticesScheduler`) birkaç dakikada bir çalışır,
zamanı gelen hatırlatmaları bulur ve gönderir. Her hatırlatma önce
`scheduled_notice_logs` tablosuna tekil bir anahtarla yazılır; yalnızca yazma
başarılıysa bildirim gider. Sunucu yeniden başlasa ya da iki sunucu aynı anda
çalışsa da aynı hatırlatma iki kez gitmez. Saatler her zaman şubenin saat
dilimine göre yorumlanır.

| Hatırlatma | Kime | Ne zaman (öntanımlı) |
|---|---|---|
| Yarınki vardiya | Çalışana | Akşam 20:00'de, ertesi günün vardiyaları için kişi başına bir bildirim |
| Vardiya yaklaşıyor | Çalışana | Başlangıçtan 60 dakika önce |
| Vardiya başladı, giriş yok | Çalışana ve şubeyi gören giriş-çıkış yöneticilerine | Başlangıçtan 15 dakika sonra |
| Geç giriş | Şubeyi gören giriş-çıkış yöneticilerine | Kişi 15 dakika ya da daha geç giriş yapınca |
| Çıkış unutuldu | Çalışana | Vardiya bitiminden 30 dakika sonra kayıt hâlâ açıksa |
| Çıkış unutuldu (yöneticiye) | Giriş-çıkış yöneticilerine | Vardiya bitiminden 120 dakika sonra kayıt hâlâ açıksa |
| Görevin son zamanı yaklaşıyor | Göreve atananlara | Son zamandan 30 dakika önce |
| Görevin süresi geçti | Göreve atananlara (acil görevde görev yöneticilerine de) | Son zaman geçince bir kez |
| Akşam görev özeti | Görev yöneticilerine | 19:00'da, geciken ya da değerlendirme bekleyen görev varsa |

- **"Onaylanmamış vardiyalar için de hatırlat"** ayarı: çalışan vardiyasını
  web (`/m/vardiya`) ya da telefon uygulamasından "Vardiyayı onayla" ile
  onaylayabilir. Ayar kapatılırsa yalnızca onaylanmış vardiyalar hatırlatılır.
  Vardiyanın saati, şubesi ya da kişisi değişirse onay kendiliğinden kalkar
  (veritabanı tetikleyicisi).
- **Sessiz saatler:** her bildirim kişinin sessiz saatlerine uyar. Zamana
  bağlı hatırlatmalarda (vardiya başlangıcı, görev son zamanı gibi) sessiz
  saat ilgili andan sonra bitiyorsa telefon ve e-posta bildirimi hiç
  gönderilmez; uygulama içi bildirim yine oluşur. Bunun için
  `NotificationsService.notify` yeni bir `staleAt` alanı alır.
- **Ayarlar** işletme başına tutulur (`/panel/hatirlatmalar`, "Otomatik
  hatırlatmalar"). Her hatırlatma ayrı açılıp kapatılır, süreler ve saatler
  değiştirilir. Kayıtlı ayar yoksa öntanımlı değerler geçerlidir.
- **Günlük:** gönderilen her otomatik bildirim "Duyurular > Otomatik
  bildirimler" sekmesinde tür, ayrıntı, şube ve alıcı sayısıyla görünür; tür
  ve tarihe göre süzülür, CSV indirilir.

### Bugün geç kalanlar (P28)

`/panel/gec-kalanlar`: o günün vardiyalarını şube saatine göre listeler ve
her kişiyi "Henüz gelmedi", "Geç geldi", "Gelmedi", "Zamanında",
"Vardiyası başlamadı" ya da "İzinli" olarak gösterir. Ekran dakikada bir
kendiliğinden tazelenir.

- Özet kutuları: henüz gelmeyen, geç gelen (ortalama gecikme), zamanında gelme
  oranı, vardiyası olan.
- Süzgeçler adreste tutulur: gün (bugün, dün ya da tarih), şube, durum
  ("Dikkat isteyenler" öntanımlı, "Tümü", "Zamanında", "Başlamadı").
- Sıralanabilir sütunlar, CSV indirme, birden çok şube varsa şube özeti
  tablosu, kişinin vardiyasını onaylamadığı bilgisi, son hatırlatmanın saati
  (otomatik ya da elle).
- Giriş yapmamış kişiye **elle hatırlatma** onay penceresiyle gönderilir;
  aynı vardiya için 15 dakikada bir.

### Yönetici duyuruları (P38)

`/panel/duyurular` (menüde "Duyurular"):

- **Üç hedef kitle:** Herkes, Seçili kişiler, O gün vardiyası olanlar. Şube
  seçimiyle daraltılır. Seçim yaparken "Şu an N kişiye gider" diye canlı
  sayı ve ilk adlar görünür.
- **Başlık, metin, görsel** (JPG, PNG ya da WebP, en çok 5 MB).
- **Gönderim:** hemen ("Şimdi gönder" iki adımda onaylanır), ileri bir
  zamana (en çok 60 gün) ya da taslak olarak kaydet. Zamanlanmış duyuru
  gönderilene kadar düzenlenebilir ya da taslağa geri alınabilir.
- **Okundu bilgisi:** gönderilen duyuruda kimin okuduğu, kimin okumadığı ve
  okuma zamanı; okumayanlar süzgeci; okunma oranı çubuğu; CSV indirme.
- **Okumayanlara hatırlat:** onay penceresiyle; aynı duyuru için 6 saatte bir.
- **Şablonlar:** duyuruyu "Şablon olarak kaydet" ya da Şablonlar sekmesinde
  yeni şablon yaz; şablondan duyuru hazırla, kullanım sayısı ve son kullanım,
  arşivle ve geri al.
- **Liste:** Gönderilenler, Zamanlanmış, Taslaklar, Şablonlar, Otomatik
  bildirimler, Arşiv sekmeleri; arama, şube süzgeci, tarih aralığı (son 7,
  30, 90 gün, tümü), sıralanabilir sütunlar, CSV, boş durumlar; satır sağdan
  açılan ayrıntıyı açar (adreste `?duyuru=`). Kopyala, arşivle ve geri al,
  taslağı sil (onaylı).

Personel duyuruyu üç yerde görür:

- **Web personel ekranı** `/m/duyurular` ve `/m/duyurular/:id`; ana ekranda
  okunmamış sayısıyla "Duyurular" kartı.
- **Telefon uygulaması** (Expo): "Duyurular" listesi, tek duyuru ekranı
  (görsel dahil), ana ekran kartı.
- **Bildirim** (zil, telefon bildirimi, e-posta tercihlerine göre).

Açılan duyuru okundu sayılır; ilgili zil bildirimi de okundu olur.

### Bildirim yönlendirmesi

Web zilinde (`NotificationBell.tsx`) ve telefon uygulamasında
(`src/lib/push.ts`) yeni bildirim türleri ilgili ekranı açar: duyurular
duyuruya, vardiya hatırlatmaları Vardiyam'a, giriş ve çıkış hatırlatmaları
giriş-çıkış ekranına, görev hatırlatmaları görevlere; yöneticiye giden
giriş yapmama ve geç giriş bildirimleri "Bugün geç kalanlar"a, çıkış
bildirimi giriş-çıkış paneline, görev özeti görev paneline gider.
Bildirim tercihlerinde iki yeni grup var: "Hatırlatmalar" ve "Duyurular".

### Rakip sayfasıyla eşleşme

| Rakip sayfa / pencere | Bizde | Durum |
|---|---|---|
| Personel Bildirimleri (`/staff/notifications`) | `/panel/duyurular` | var |
| Yeni Personel Bildirimi (Genel / Kişisel / Shifti Olan, Personeller, Başlık, İçerik, Görsel) | Duyuru penceresi (Herkes / Seçili kişiler / O gün vardiyası olanlar, Kişiler, Başlık, Metin, Görsel) | var |
| Eski panelde "Mobil Bildirim Ekle (şablon olarak kaydet)" ve "Kaydet & Gönder" | "Şablon olarak kaydet", Şablonlar sekmesi, "Şimdi gönder" | var |

Rakipte gönderilen bildirim listesinin sütunları, gönderim sonrası durum ve
bildirimin geri alınması ya da silinmesi görülemedi (Kardo'da görülemedi);
bunlar kendi tasarımımızla yapıldı (okundu bilgisi, hatırlatma, arşiv, taslak
silme). Vardiya hatırlatmalarının ve geç kalanlar ekranının rakipteki
karşılığı ayrı bir sayfa olarak görülemedi (Kardo'da görülemedi).

## İzinler

- Yeni izin **`ANNOUNCEMENT_MANAGE`** ("Duyuru" grubu): duyuru, şablon ve
  otomatik bildirim günlüğü. Hesap sahibi rolünde hesap kapsamında, işletme
  müdüründe işletme, şube müdüründe şube kapsamında verildi (göç dosyası ve
  rol şablonları).
- Hatırlatma ayarlarını görmek için hesap kapsamı dışındaki bir kapsamla
  işletme düzenleme, giriş-çıkış görme, vardiya, görev ya da duyuru
  yönetimi izinlerinden biri; değiştirmek için `BUSINESS_UPDATE`.
- Bugün geç kalanlar: `ATTENDANCE_VIEW` (yalnızca kendi kaydını gören kişi
  açamaz); elle hatırlatma: `ATTENDANCE_MANAGE`.
- Vardiya onayı: yalnızca kişinin kendi vardiyası.
- Personelin kendi duyuruları izin istemez.

## API

| Yöntem ve yol | Ne yapar |
|---|---|
| `GET /reminder-settings` | İşletme başına hatırlatma ayarları ve öntanımlılar |
| `PUT /reminder-settings/:businessId` | Ayarları kaydeder (`BUSINESS_UPDATE`) |
| `POST /shifts/:id/confirm` | Kişi kendi vardiyasını onaylar |
| `GET /attendance/late?day=&branchId=` | Günün geç kalanlar listesi |
| `POST /attendance/late/:shiftId/remind` | Giriş yapmayana elle hatırlatma |
| `GET /notice-log?from=&to=&kind=&branchId=&q=` | Otomatik bildirim günlüğü (en çok 95 gün) |
| `GET /notice-log/members/:membershipId` | Bir kişiye giden otomatik bildirimler |
| `GET /announcements/options` | Duyuru penceresi için şubeler, kişiler, sınırlar |
| `POST /announcements/audience-preview` | Hedef kitlenin şu anki kişi sayısı |
| `GET /announcements?status=&q=&branchId=&from=&to=` | Liste, sekme sayıları ve özet |
| `POST /announcements`, `GET/PUT/DELETE /announcements/:id` | Taslak yaz, oku, değiştir, taslağı sil |
| `POST/DELETE/GET /announcements/:id/image` | Görsel |
| `POST /announcements/:id/send` | Hemen ya da `sendAt` ile zamanlı gönder |
| `POST /announcements/:id/unschedule` | Zamanlamayı kaldır (taslağa döner) |
| `POST /announcements/:id/remind` | Okumayanlara hatırlat |
| `POST /announcements/:id/archive`, `/restore`, `/duplicate`, `/save-template` | Arşiv, kopya, şablon |
| `GET /announcements/:id/receipts.csv` | Okundu bilgisi CSV |
| `GET/POST /announcements/templates`, `PUT /announcements/templates/:id`, `/archive`, `/restore`, `/image` | Şablonlar |
| `GET /announcements/my`, `GET /announcements/my/:id`, `POST /announcements/my/:id/read`, `GET /announcements/my/:id/image` | Personelin duyuruları |

Zamanlayıcı ortam değişkeni: `SCHEDULED_NOTICES_INTERVAL_MINUTES` (0 kapalı;
`.env.example` içinde). Zamanlanmış duyurular da aynı zamanlayıcıyla gider.

## Veri modeli

Göç dosyası: `apps/api/prisma/migrations/20270118000000_scheduled_notices`.

- `reminder_policies`: işletme başına ayarlar (sayısal alanlarda CHECK).
- `scheduled_notice_logs`: gönderilen otomatik bildirimler; `(account_id,
  dedupe_key)` tekil.
- `announcements`, `announcement_recipients` (okuma zamanıyla),
  `announcement_templates`.
- `shifts.confirmed_at` ve onayı sıfırlayan tetikleyici.
- `scheduled_notice_account_ids(timestamp)`: zamanlayıcının bakacağı
  hesapları döndüren işlev (yalnızca deneme ve etkin hesaplar, yakın
  vardiyası, açık kaydı, son zamanı yakın görevi ya da zamanı gelmiş
  duyurusu olanlar).

Tüm yeni tablolar `account_id` taşır, RLS açık ve zorunludur
(`tenant_isolation`), kiracı süzgecine ve kişisel veri dışa aktarımına
eklendi (görsel dosya anahtarları dışa aktarılmaz).

## Kararlar ve varsayımlar

- Öntanımlı değerler: akşam hatırlatması 20:00, başlangıçtan önce 60 dakika,
  geç sayılma eşiği 5 dakika, giriş yapmama bildirimi 15 dakika, yöneticiye
  geç giriş bildirimi 15 dakika (yalnızca girişten sonraki iki saat içinde),
  çıkış hatırlatması 30 dakika, yöneticiye çıkış bildirimi 120 dakika, görev
  hatırlatması 30 dakika önce, gecikme bildirimi açık, görev özeti 19:00.
  Hepsi işletme başına değiştirilebilir.
- "Onaylanmamış vardiyalar için de hatırlat" öntanımlı olarak açıktır;
  böylece onay alışkanlığı olmayan ekiplerde hiçbir hatırlatma kaybolmaz.
- Akşam hatırlatması ayarlanan saatten gün sonuna kadar gidebilir
  (zamanlayıcı geç çalışırsa kaçmaz); kişi başına günde bir bildirim.
- "Vardiya yaklaşıyor" hatırlatması, hatırlatma penceresi açıldıktan sonra
  yazılan vardiyaya gönderilmez (kişi zaten yeni vardiya bildirimini alır).
- Vardiyasız açık giriş kaydı, girişten 10 saat sonra bitmiş sayılır.
- Görev gecikme bildirimi bir kez gider; acil görevde görev yöneticilerine de
  gider. Akşam özeti yalnızca geciken ya da değerlendirme bekleyen görev
  varsa gönderilir.
- Elle giriş hatırlatması 15 dakikada, duyuru hatırlatması 6 saatte bir.
- Sessiz saatlerde zamanı geçecek hatırlatma telefona ve e-postaya hiç
  gitmez, uygulama içinde görünür; zamanı geçmeyecekse sessiz saat bitince
  gider.
- "Herkes" hedef kitlesine hesap sahipleri girmez; duyuruyu gönderen kişi
  hiçbir hedef kitlede alıcı olmaz.
- "O gün vardiyası olanlar" gönderim anında, şubenin saatine göre o günün
  vardiyalarından belirlenir (zamanlanmış duyuruda gönderim günü).
- Hesap kapsamı olmayan yönetici duyuru yazarken öntanımlı olarak kendi
  şubelerini seçer; listede kendi yazdıklarını ve bütün şubelerini kapsadığı
  duyuruları görür.
- Gönderilen duyuru değiştirilemez; zamanlanmış duyuru arşivlenemez (önce
  zamanlama kaldırılır); yalnızca taslak silinir, diğerleri arşivlenir.
- Görsel en çok 5 MB; JPG, PNG ve WebP kabul edilir. Zamanlama en çok 60 gün
  ileriye yapılır.
- Bildirim tercihlerinde iki yeni grup açıldı: "Hatırlatmalar" ve
  "Duyurular".
- Bu bir çekirdek özelliktir; yeni izin `ANNOUNCEMENT_MANAGE` hiçbir modüle
  bağlı değildir.
- Demo verisine dokunulmadı (tasarım iş parçacığına öneri aşağıda).

## Nasıl denendi

- API birim testleri: `apps/api/src/notices/reminders.spec.ts` (17 test:
  saat dilimi, akşam hedefi, eşikler, özet).
- API uçtan uca: `apps/api/test/scheduled-notices.e2e-spec.ts` (24 test):
  ayarlar ve doğrulama, vardiya onayı ve tetikleyici, akşam, yaklaşan,
  giriş yapmama, geç giriş, çıkış unutma, görev hatırlatmaları ve özet,
  tekrar çalıştırmada ikinci bildirim gitmemesi, sessiz saatler, zamanlayıcı
  hesap işlevi, geç kalanlar listesi ve elle hatırlatma, günlük, duyurular
  (üç hedef kitle, görsel, gönderim, okundu bilgisi, hatırlatma, CSV,
  zamanlama, şablon, kopya, arşiv), ikinci hesabın birinci hesabın
  kayıtlarını okuyamaması ve değiştirememesi, denetim kayıtları.
  `rls-coverage` ve `privacy` testleri yeni tablolarla geçer.
- Web: `apps/web/src/pages/panel/notices.test.tsx` (27 test): menü ve yetki,
  duyuru listesi ve ayrıntı, okundu süzgeci, hatırlatma ve CSV, taslak silme,
  yeni duyuru (canlı kişi sayısı, seçili kişiler, iki adımlı gönderim),
  şablonlar, otomatik bildirim günlüğü, geç kalanlar (süzgeç, elle
  hatırlatma, geçmiş gün), hatırlatma ayarları (doğrulama, kaydetme, salt
  okunur), personel duyuruları (ana ekran kartı, okundu işaretleme), vardiya
  onayı, bildirim yönlendirmesi, CSV yardımcısı.
- Telefon: `apps/mobile/__tests__/announcements.test.tsx` ve
  `__tests__/lib.test.ts` içine yönlendirme testleri yazıldı. **Bu testler ve
  telefon uygulamasının tür denetimi çalıştırılmadı:** çalışma ağacında
  telefon uygulamasının paketleri kurulu değil. Yalnızca sözdizimi
  denetlendi. Yayından önce `apps/mobile` içinde `npm ci`, `npm run
  typecheck` ve `npm test` çalıştırılmalı.

## Açık kalanlar

- Demo verisine örnek duyuru, şablon ve hatırlatma günlüğü eklenmedi (tasarım
  iş parçacığının alanı). Öneri: iki gönderilmiş duyuru (biri görselli,
  okunma oranı yarı yarıya), bir zamanlanmış, bir taslak, iki şablon ve son
  yedi güne yayılmış birkaç otomatik bildirim günlüğü satırı.
- Telefon uygulamasında yönetici için duyuru yazma ve geç kalanlar ekranı
  yok; yönetici bunları web panelinden yapar.
- Telefon bildirimine görsel eklenmez; görsel duyuru açılınca görünür.
