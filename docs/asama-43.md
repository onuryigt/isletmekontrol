# 43. aşama: görev planlama, şablonlar ve değerlendirme

Görevler artık yalnızca "başlık, kişi, son zaman" değil. Bir görev ayın belirli
günlerinde ya da günde birkaç kez tekrarlanabilir; ekibe, kişilere ya da bir
role verilebilir; açıklama ve fotoğraf isteyebilir, acil olarak hemen
bildirilebilir. Kontrol listeleri şablon kitaplığından ve madde havuzundan
kurulur, maddeye ayrı fotoğraf ve not eklenir. Tamamlanan görevi yönetici
puanlar; görev raporu kimin neyi ne kadar zamanında yaptığını gösterir.

Modül anahtarı yoktur: görevler çekirdek özelliktir. Yeni izin eklenmedi;
mevcut `TASK_VIEW` (görevini gören ve tamamlayan) ve `TASK_MANAGE` (görev
veren, değerlendiren, rapor alan) izinleri ve şube kapsamı geçerlidir.

Hedef listesindeki karşılığı: P39, P40, P41, P42, P43, P44 ve R4 ilişkisi.

## Planlama türleri (P39)

`/panel/gorevler` → "Tekrarlı" sekmesi → "Tekrarlı görev ekle"

Tek seferlik, her gün, seçilen günler ve haftada bir türlerine iki tür eklendi:

- **Ayın günleri:** 1–31 arasından bir ya da birden çok gün. Hızlı seçimler:
  ay başı, 1 ve 15, ay sonu. Ay o kadar uzun değilse (ör. şubatta 31) görev
  ayın son gününde açılır.
- **Günde birkaç kez:** günde 1–24 kez, her birinin kendi saati. Sayı
  değişince saatler ilk ve son saat arasına eşit dağıtılır; her saat ayrıca
  değiştirilir. İstenirse yalnızca seçilen günlerde çalışır (hafta içi, hafta
  sonu kısayolları).

Görevler şubenin yerel gününe göre açılır. Bir günün bütün saatleri gün
başında birlikte açılır ki personel günün planını baştan görsün. Üretim
yinelenebilir: her açılan görev `(kural, gün, saat, kişi)` anahtarıyla
tekildir; aynı gün iki kez üretilse ikinci görev oluşmaz.

## Atama (P40)

Görev formundaki "Hedef" üç seçenek sunar:

- **Ekip görevi:** şubede çalışan herkes görür, ilk tamamlayan kapatır.
- **Bireysel:** bir ya da birden çok kişi. Birden çok kişi seçilirse her
  kişiye kendi görevi açılır; raporda tek görev olarak gruplanır. Her kişinin
  yanındaki zil düğmesi o kişiye bildirim gidip gitmeyeceğini belirler.
- **Rol tabanlı:** bir ya da birden çok rol. Görev tek ve ortaktır; o an o
  rolde olup şubede çalışan herkes görür ve tamamlayabilir. Rol sahipleri
  görev açıldığı anda çözülür: kural kurulduktan sonra role giren kişi sonraki
  görevleri görür, rolden çıkan görmez. Rol başına da bildirim seçimi vardır.

## Görev bayrakları ve acil görev (P41)

- **Tamamlarken fotoğraf iste:** önceden vardı; doğrulandı. En az bir fotoğraf
  olmadan görev tamamlanmaz.
- **Tamamlarken açıklama iste:** açıklama yazılmadan görev tamamlanmaz.
  Açıklama görev kartında, değerlendirme penceresinde ve raporda görünür.
- **Acil:** hedefteki herkese "Acil görev" bildirimi hemen gider (ekip
  görevinde şubede çalışan herkese). Kişi başına "bildirim gitmesin" seçimi
  acil görevde geçerli değildir. Acil görev personelin listesinde en üstte,
  kırmızı işaretle durur.
- **"Yeni acil görev" kısayolu:** Görevler sayfasının başlığında. Tek adımda
  kaydeder ve bildirir; son zaman verilmezse görev "şimdi" içindir.

Bildirimler mevcut "Görevler" kategorisine düşer; kategori listesi değişmedi.
Kişinin bildirim tercihleri ve sessiz saatleri aynen geçerlidir.

## Şablon kitaplığı ve madde havuzu (P43)

`/panel/gorevler/sablonlar`

- **Şablonlar:** ad, açıklama, maddeler (her madde için "fotoğraf ister"),
  "fotoğraf iste" ve "açıklama iste" bayrakları. Listede madde sayısı,
  fotoğraf isteyen madde sayısı, kaç görevde ve kaç tekrarlı görevde
  kullanıldığı, son değişiklik. Arama, "Kullanımda" ve "Arşiv" görünümü.
  "Görev aç" görev formunu şablonla dolu açar; görev ve tekrarlı görev
  formlarındaki "Şablondan doldur" aynı işi form içinden yapar.
- **Madde havuzu:** tek tek yeniden kullanılan maddeler. Toplu ekleme (her
  satır bir madde; boş satırlar ve havuzda zaten olanlar atlanır), kategori,
  "fotoğraf ister" işareti, kategori süzgeci, arama. Görev ve şablon
  formlarındaki "Havuzdan ekle" penceresi havuzdan seçtirir.
- Şablon ve madde silinmez; onayla **arşive alınır** ve geri alınır. Arşivdeki
  şablon formlarda önerilmez ve onunla görev açılamaz. Şablonu değiştirmek
  daha önce açılmış görevleri etkilemez.
- **Madde düzeyinde fotoğraf ve not:** personel her maddeye ayrı not yazar ve
  ayrı fotoğraf ekler. "Fotoğraf ister" işaretli madde fotoğrafı eklenmeden
  işaretlenemez ve görev tamamlanamaz. Sınırlar: görev düzeyinde 5, madde
  başına 3, görevde toplam 40 fotoğraf; madde notu 500, tamamlama açıklaması
  1000 karakter.

Tekrarlı görev tanımları da artık arşive alınır ve geri alınır ("Tekrarlı"
sekmesinde "Kullanımda" ve "Arşiv"). Kalıcı silme yalnızca arşivden, onayla
yapılır. Tek seferlik görevin silinmesi eskisi gibi onay ister.

## Yönetici değerlendirmesi (P44)

- Tamamlanan görev 1–5 puan ve isteğe bağlı yorumla değerlendirilir. Puan
  düzenlenebilir ve onayla geri alınabilir. Kişi kendi tamamladığı görevi
  değerlendiremez.
- Değerlendirilen kişiye "Göreviniz değerlendirildi" bildirimi gider; puan,
  yorum ve değerlendiren kişi personelin görev kartında görünür.
- **"Değerlendirme bekleyen" sekmesi** (Görevler sayfası): son 30 günde
  tamamlanıp puanlanmamış görevler, en çok bekleyen üstte. Özet kutucukları:
  bekleyen, 48 saati aşan (geciken değerlendirme), son 7 günde
  değerlendirilen, son 30 günün ortalama puanı. Satırda kanıt özeti (madde,
  fotoğraf, açıklama) ve "Değerlendir".
- Görev yeniden açılırsa değerlendirme silinir. Değerlendirilmiş görevi
  yalnızca yönetici yeniden açar.
- **Gecikme hatırlatması:** süresi geçmiş açık görevde "Hatırlat" düğmesi
  hedefteki kişilere "Görev gecikti" bildirimi gönderir. Aynı görev için 60
  dakikada bir kez gönderilebilir. `GET /tasks/overdue` geciken görevleri ve
  geciken değerlendirme sayısını verir. Zamanlanmış (kendiliğinden giden)
  hatırlatma 42. aşamanın işidir; bu aşama veriyi ve uç noktayı hazırlar.
- **Performans raporu:** görev raporundaki kişi tablosu (ortalama puan,
  değerlendirilen sayısı) ve "Değerlendirenler" tablosu (kim kaç değerlendirme
  yaptı, ortalaması, puan dağılımı). En az beş değerlendirmenin tamamına aynı
  puanı veren kişi "hep aynı puan" olarak işaretlenir.

## Raporlar ve günün görevleri (P42)

### Görev raporu

`/panel/gorevler/rapor`

- Hazır aralıklar (bu hafta, geçen hafta, bu ay, geçen ay, son 30 gün, bu
  yıl), başlangıç ve bitiş tarihi, şube. Süzgeçler adreste tutulur.
- Özet: görev sayısı, tamamlanma oranı, zamanında oranı, geciken açık görev,
  ortalama puan. Tamamlanma ve zamanında oranı aynı uzunluktaki önceki
  dönemle karşılaştırılır.
- Dört tablo, hepsi sıralanabilir:
  - **Kişiler:** atanan, tamamladığı, başarı oranı (kişiye atananlardan
    tamamlanan), zamanında oranı, geç, payı, ortalama puan, fotoğraf; toplam
    satırı ve arama.
  - **Görevler:** her görev (tekrarlı kural, kişi grubu ya da tek görev) için
    toplam, yapıldı, yapılmadı, tamamlanma, zamanında, ortalama puan, son
    tamamlanma. En düşük tamamlanma üstte. Satır tek görev raporunu açar.
  - **Şubeler** ve **Değerlendirenler.**
- Seçili tablo Excel ve CSV olarak iner; indirme denetim kaydına yazılır.

### Tek görev raporu

`/panel/gorevler/rapor/gorev?key=…`

Bir görevin gün gün geçmişi: kim, ne zaman tamamladı, zamanında mı, açıklama,
madde notları, fotoğraflar (tıklayınca büyür), puan ve yorum. Üstte toplam,
yapıldı, yapılmadı, zamanında oranı ve ortalama puan; kişi bazında dağılım;
gün gün "yapılan / toplam" şeridi. Durum süzgeci (yapılan, yapılmayan,
geciken), tarih aralığı ve "tüm geçmiş"; Excel ve CSV. Görev kartlarındaki
"Geçmiş" bağlantısı da buraya açılır.

### Günün görevleri

`/panel/gorevler/bugun`

Seçilen günün bütün görevleri: gün (önceki, sonraki, tarih, "bugüne dön"),
şube, tür (ekip, bireysel, rol tabanlı) ve rol süzgeci; hepsi adreste. Özet:
toplam ve türlere dağılım, tamamlanan ve oran, açık ve geciken, acil, önceki
günden devreden, değerlendirme bekleyen. Tabloda hedef, son zaman, durum,
tamamlayan, açıklama, puan; satırdan "Değerlendir" ve "Geçmiş". Genel
bakıştaki "Günün görevleri" kartı bu sayfaya açılır.

## Personel tarafı

- **PWA (`/m/gorevler`):** acil görev en üstte ve işaretli; özet satırında
  "N acil". Madde satırında not ekleme ve düzenleme, maddeye fotoğraf,
  "Fotoğraf gerekli" işareti. Açıklama zorunluysa açıklama alanı ve neyin
  eksik olduğunu söyleyen satır ("Tamamlamak için açıklama yazın."). Tamamlanan
  görevde yöneticinin puanı, yorumu ve kimin değerlendirdiği; puan bekleyen
  görevde "Yönetici değerlendirmesi bekleniyor."
- **Mobil uygulama (`apps/mobile`, Görevlerim):** aynı yetenekler: acil
  işareti ve sıralama, madde notu, maddeye fotoğraf, zorunlu açıklama,
  değerlendirme gösterimi; yeni bildirim türleri Görevlerim ekranını açar.

## API

Hepsi hesap ve şube kapsamıyla sınırlıdır. Personel yönetici uç noktalarında
403 alır; başka şubenin yöneticisi başka şubenin görevini ve kuralını görmez
(404).

| Uç nokta | İzin | Ne yapar |
| --- | --- | --- |
| `GET /tasks/day` | TASK_VIEW | Günün görevleri (`day`, `branchId`, `targetKind`, `roleId`) |
| `GET /tasks/roles` | TASK_MANAGE | Rol tabanlı atama için rol listesi |
| `GET /tasks/review-queue` | TASK_MANAGE | Değerlendirme bekleyenler ve özet |
| `GET /tasks/overdue` | TASK_MANAGE | Geciken açık görevler, geciken değerlendirme sayısı |
| `POST /tasks/urgent` | TASK_MANAGE | Acil görevi kaydeder ve bildirir |
| `GET /tasks/:id` | TASK_VIEW | Tek görev |
| `POST /tasks/:id/review`, `DELETE /tasks/:id/review` | TASK_MANAGE | Değerlendirir, değerlendirmeyi geri alır |
| `POST /tasks/:id/remind` | TASK_MANAGE | Gecikme hatırlatması (60 dakikada bir) |
| `POST /tasks/:id/checklist/:index` | TASK_VIEW | Maddeyi işaretler (`done`) ya da notunu yazar (`note`) |
| `POST /tasks/:id/photos?itemId=` | TASK_VIEW | Göreve ya da maddeye fotoğraf |
| `POST /tasks/:id/complete` | TASK_VIEW | `note` ile tamamlar |
| `POST /task-recurrences/:id/archive`, `/restore` | TASK_MANAGE | Tekrarlı görevi arşivler, geri alır |
| `/task-templates` (GET, POST, PATCH, archive, restore) | TASK_MANAGE | Şablon kitaplığı |
| `/task-pool-items` (GET, POST, PATCH, archive, restore) | TASK_MANAGE | Madde havuzu |
| `GET /task-reports/general`, `/general/export` | TASK_MANAGE | Genel rapor; `table` ve `format` ile dışa aktarma |
| `GET /task-reports/single`, `/single/export` | TASK_MANAGE | Tek görev raporu |

`POST /tasks` ve `/task-recurrences` yeni alanları kabul eder: `targetKind`,
`assignees`, `roles`, `noteRequired`, `urgent`, `templateId`; tekrarlı görevde
ayrıca `monthDays` ve `times`. Eski istemcilerin gönderdiği biçim aynen
çalışır.

Hata kodları: `PHOTO_REQUIRED`, `ITEM_PHOTO_REQUIRED`, `NOTE_REQUIRED`,
`REMIND_TOO_SOON`.

## Veri

Göç: `20270119000000_task_depth`. Görev ve tekrarlı görev tablolarına hedef,
bayrak, değerlendirme ve anahtar sütunları; fotoğrafa madde bağlantısı; iki
yeni tablo: `task_templates` ve `task_pool_items` (hesap kimliği, satır
düzeyi güvenlik ve `tenant_isolation` kuralı ile). Hesap veri dökümüne
tekrarlı görevler, şablonlar ve havuz; kişisel veri dökümüne tamamlama
açıklaması ve değerlendirme eklendi. Denetim kaydı: değerlendirme (verildi,
değişti, geri alındı), tekrarlı görev ve şablon arşivi (arşivlendi, geri
alındı).

## Rakibe göre

Kardo'da görülen yetenekler (planlama türleri, üç hedef türü, yanıt ve
fotoğraf zorunluluğu, acil görev kısayolu, tek görev raporu, genel görev
raporu, görev arşivi) ile diğer incelenen üründe görülenler (şablon kitaplığı,
madde havuzu, madde düzeyinde fotoğraf ve not, yönetici değerlendirmesi)
yetenek düzeyinde karşılandı; metin, görsel ve düzen kendi tasarımımızdır.
Üstüne eklenenler:

- Genel raporda önceki dönemle karşılaştırma, geç tamamlananın ayrı sayılması,
  görev, şube ve değerlendiren kırılımları, sıralama, arama, toplam satırı.
- Tek görev raporunda satır satır fotoğraf, açıklama, madde notu ve yönetici
  puanı birlikte; durum süzgeci ve gün gün şerit.
- Değerlendirme sırası, geciken değerlendirme sayacı ve "hep aynı puan" uyarısı.
- Kişi ve rol başına bildirim seçimi; rol sahiplerinin görev açıldığı anda
  çözülmesi.
- Adreste tutulan süzgeçler, her tabloda Excel ve CSV, arşivden geri alma,
  şablon kullanım sayıları, şablonla tek tıkla görev açma.

Kardo'da personelin görevi tamamlama akışı (personel uygulaması) görülemedi
(Kardo'da görülemedi); personel tarafı kendi tasarımımızdır.

## Kararlar ve varsayımlar

- **İzin eklenmedi.** Şablon kitaplığı, madde havuzu ve rol listesi hesap
  genelindedir ve `TASK_MANAGE` sahibi herkese açıktır; görev, kural ve
  raporlar şube kapsamına uyar. `GET /tasks/day` rol listesini yalnızca
  `TASK_MANAGE` sahibine verir.
- **Birden çok kişiye bireysel görev** kişi başına ayrı görev açar (ortak
  grup kimliğiyle). Böylece herkes kendi görevini tamamlar ve ayrı
  değerlendirilir.
- **Rol tabanlı görev** tek ve ortaktır; görünürlük ve tamamlama o anki role
  ve şubede çalışmaya göre canlı çözülür. Bildirim alıcıları görev açıldığı
  anda çözülür.
- **Ekip görevi** acil değilse bildirim göndermez (her açılışta bütün şubeye
  bildirim gürültü olurdu). Acil görev kişi ve rol başına "bildirim gitmesin"
  seçimini geçersiz kılar.
- Tek seferlik görevde "bildirim gitmesin" seçimi yalnızca oluşturma anında
  uygulanır; tekrarlı görevde kuralda saklanır. Eski, kişiye atanmış kurallar
  bildirim gönderen olarak taşındı.
- **Tekrarlı görevde** bir günün bütün saatleri gün başında açılır; kişi başına
  kural başına günde tek bildirim gider.
- **Ayın günleri:** aydan uzun gün ayın son gününe düşer. **Günde birkaç
  kez:** 1–24 benzersiz saat, sıralı saklanır; ayrı "son saat" alanı yoktur.
- **Görev düzeyindeki "fotoğraf iste"** herhangi bir fotoğrafla (maddeye bağlı
  olanla da) karşılanır. Fotoğraf isteyen, işaretli bir maddenin son fotoğrafı
  kaldırılırsa maddenin işareti de kalkar.
- **Tamamlama açıklaması** görev yeniden açılınca silinmez; yeniden
  tamamlarken düzenlenir.
- **Değerlendirme:** 1–5 tam puan; yalnızca tamamlanmış görev; kişi kendi
  tamamladığını değerlendiremez (403); yeniden açma değerlendirmeyi siler;
  personel değerlendirilmiş görevi yeniden açamaz. Sıra son 30 günü kapsar,
  yöneticinin kendi tamamladıkları sırada görünmez, 48 saatten sonra "geciken"
  sayılır.
- **Gecikme hatırlatması** elle gönderilir, 60 dakika bekleme süresi vardır
  (`409 REMIND_TOO_SOON`). Kendiliğinden giden hatırlatma 42. aşamaya
  bırakıldı.
- **Silme yerine arşiv:** tekrarlı görev tanımı, şablon ve havuz maddesi
  arşive alınır. Tekrarlı görevin kalıcı silinmesi yalnızca arşivden ve
  onayla yapılır; arşivdeki kural düzenlenemez, arşivdeki şablon
  kullanılamaz. Tek seferlik görev onayla silinir (tanım değil, kayıttır).
- **Havuza toplu ekleme:** boş satırlar atılır; büyük-küçük harf ayrımı
  yapmadan yinelenenler atlanır, ilk yazım korunur.
- **Başarı oranı** kişiye atanmış görevlerden tamamlananın oranıdır; ekip ve
  rol görevleri kişinin "tamamladığı" sayısına girer ama başarı oranının
  paydasına girmez (kimin yapması gerektiği belli değildir).
- **Günün görevleri** ayrı sayfa olarak yapıldı; genel bakıştaki mevcut "Günün
  görevleri" kartı bu sayfaya bağlandı. Kartın kendisi yeniden tasarlanmadı.
- **Sayfa adresleri** `/panel/gorevler/…` altındadır ve menüde tek "Görevler"
  girişi kalır; sayfalar arası geçiş sayfa başındaki düğmelerle yapılır.
- **Mobil uygulama** kodu güncellendi ama çalışma ağacında mobil bağımlılıklar
  kurulu olmadığı için tür denetimi ve testleri çalıştırılamadı; yalnızca
  sözdizimi denetlendi. Mobil test eklenmedi.
- **Demo verisi:** `apps/api/src/demo/demo-tasks.ts` ana kurulumun sonunda bir
  kez çağrılır (tek satırlık kanca): havuz, iki şablon, şube başına günde dört
  kez ve ayın 1'i ile 15'inde role verilen görevler, şablondan açılmış görev,
  açıklamalı ve puanlanmış görevler, bir acil görev.

## Testler

- API: `test/task-depth.e2e-spec.ts` (40 test): planlama türleri ve
  yinelenebilir üretim, üç hedef türü ve bildirim seçimi, bayraklar ve acil
  görev, şablon ve havuz (arşiv ve geri alma dahil), madde fotoğrafı ve notu,
  değerlendirme ve sıra, hatırlatma, raporlar ve dışa aktarma, günün
  görevleri; her yeni uç nokta için hesap yalıtımı, şube kapsamı ve
  personel-yönetici izinleri. Birim testleri: `task-recurrence.spec.ts`,
  `task-model.spec.ts`. `demo-seed.e2e-spec.ts` demo kancasını doğrular.
- Web: `pages/panel/taskDepth.test.tsx` (20 test): günün görevleri, görev
  raporu, tek görev raporu, şablonlar ve havuz, acil görev kısayolu, şablonla
  görev açma, değerlendirme sırası, hatırlatma, ayın günleri ve günde birkaç
  kez. `pages/staff/myTasksDepth43.test.tsx` (7 test): acil görev, zorunlu
  açıklama, madde fotoğrafı ve notu, değerlendirme gösterimi.

## Açık kalanlar

- Kendiliğinden giden gecikme ve değerlendirme hatırlatmaları (42. aşama).
- Ağırlıklı soru bankalı operasyon denetimleri (44. aşama).
- Mobil uygulamada yönetici ekranlarına (ekip görevleri, yeni görev) hedef
  türü, bayraklar ve değerlendirme eklenmedi; yönetici bu işleri panelden
  yapar.
- Mobil değişikliklerin tür denetimi ve testleri bağımlılıklar kurulu bir
  ortamda çalıştırılmalıdır.
- "Seçilen günler" türünde her güne ayrı saat verilemez; kuralın tek son saati
  vardır. Günlere farklı saat gerekiyorsa ayrı kural kurulur.
- Raporlar sayfasındaki (`/panel/raporlar`) eski görev özeti yerinde duruyor;
  ayrıntılı döküm yeni görev raporundadır.
