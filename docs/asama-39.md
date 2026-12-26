# 39. aşama: personel kartı ve özlük dosyası

Kişi kaydı artık yalnızca "ad, rol, şube" değil; işe girişinden ayrılışına kadar
bir personel dosyası. Kişiler listesi aranır ve süzülür, her kişinin sekmeli bir
kartı vardır, özlük bilgileri ayrı yetkiyle korunur, belge ve sertifikaların
bitiş tarihi izlenir, çalışan kendi dosyasını telefondan görür ve düzeltme
gönderir.

Modül anahtarı yoktur: personel dosyası çekirdek özelliktir, her hesapta açıktır.
Erişimi üç yeni izin belirler.

## Kişiler listesi

`/panel/kisiler`

Liste, "Kişiler derinlik turu" ile gelen canlı durum ve ay özetini korur
(`docs/derinlik-kisiler.md`); bu aşama üstüne personel dosyasını ekler.

- Sekmeler: **Ekip** (çalışanlar ve pasifler), **Ayrılanlar** (arşiv; ayrılan
  varsa), **Bekleyen davetler**, **Onay bekleyenler** (özlük yönetme izni
  olana). Seçili sekme adrestedir (`?sekme=ayrilanlar`).
- Arama (ad, e-posta, telefon; büyük-küçük harf ve Türkçe karakter ayrımı
  yapmaz), şube ve rol süzgeci, "3 / 18 kişi" sayacı, CSV indirme.
- Durum çipleri: Hepsi, Şu an işte, Bugün izinde, Pasif, **Mesai kapalı**,
  **Belge uyarısı** (son ikisi bu aşamada; yalnızca sayısı sıfırdan büyükse).
- Satırda: ad, şu anki durum rozeti, rol ve birimler, **işe giriş ve kıdem**,
  ayın saat özeti, ücret; **"Mesai kapalı", belge uyarısı ve "Düzeltme onay
  bekliyor"** rozetleri. Satıra basınca kart açılır.
- Ayrılanlar sekmesinde ayrılış tarihi ve nedeni görünür.

## Personel kartı

`/panel/kisiler/:id` (sekme adreste: `?sekme=belgeler`)

Künyede fotoğraf, ad, durum (çalışıyor, pasif, ayrıldı, mesai kapalı, şu an
işte), rol, birimler, e-posta, telefon, işe giriş ve kıdem (işe giriş tarihi
girilmemişse ekipte geçen süre). Sekmeleri sunucu belirler
(`GET /personnel/people/:id` yanıtındaki `tabs`); izni olmayan sekme hiç
gelmez, modülü kapalı olan kilitli görünür ve Modüller sayfasına yönlendirir.

| Sekme | İçerik | Gereken |
| --- | --- | --- |
| Genel görünüm | Uyarılar (belge, bekleyen düzeltme), bu haftanın günleri, **ay görünümü** (çalışılan saat, dakiklik, ay takvimi, son 6 ay, son giriş-çıkışlar, yaklaşan vardiyalar, izinler, ücret ve maliyet, satış, görevler; `GET /members/:id/profile`), prim özeti | kişiyi görmek; her bölüm kendi izniyle |
| Vardiyalar | Dönem seçimli vardiya listesi, toplam süre | `SHIFT_VIEW` |
| Giriş-çıkış | Dönem seçimli kayıtlar, çalışılan ve mola toplamı, açık kayıt | `ATTENDANCE_VIEW` |
| İzinler | İzin istekleri ve durumları | `LEAVE_APPROVE` |
| Görevler | Açık, gecikmiş ve tamamlanan görevler | `TASK_VIEW` |
| Prim ve hedef | Kişinin planlardaki hakedişi | `BONUS_MANAGE`, Prim modülü |
| Notlar ve uyarılar | Not, uyarı, kınama, teşekkür kayıtları | `PERSONNEL_VIEW` |
| Belgeler | Kişinin belgeleri, eksik zorunlu belgeler | `PERSONNEL_VIEW` |
| Özlük bilgileri | Kişisel, adres, banka, acil durum bilgileri; bekleyen düzeltme | `PERSONNEL_VIEW` |
| Hesap | Rol ve birimler, işe giriş, mesai anahtarı, ücret, ayrılış, sahiplik devri | `MEMBER_VIEW` |

Sekmeler `apps/web/src/pages/panel/person/tabRegistry.ts` içindeki kayıttan
çizilir ve ekranları ilk açıldıklarında yüklenir. Yeni bir sekme (ör. 46.
aşamanın ödemeleri) kayda bir satır ekleyerek gelir: sunucu `tabs` listesinde
anahtarını döndürür ya da sekme kendi `visible` işlevini verir. Künye ve diğer
sekmeler değişmez.

## İşe giriş, kıdem ve "mesai aktif"

- **İşe giriş tarihi** üyelikte durur (`memberships.hired_on`), ileri tarih
  olamaz. Kıdem bu tarihten türetilir ve saklanmaz (`seniority`: yıl, ay, gün,
  toplam gün, okunur metin). 40. aşamadaki izin hakkı bu tarihe dayanabilir.
- **Mesai aktif** anahtarı (`shift_enabled`) vardiyalı çalışmayan kişiler
  içindir (ortak, muhasebeci). Kapalıyken:
  - kişiye yeni vardiya yazılamaz (`400`, `SHIFT_DISABLED`), şablon kaydına ve
    şablon uygulamasına girmez,
  - açık vardiyaya başvuramaz, vardiya devri alamaz,
  - vardiya seçeneklerinde, alternatif önerilerinde ve puantajın beklenen
    kişileri arasında görünmez,
  - hesaba girebilir; giriş-çıkış kaydı engellenmez (çalıştıysa kaydı kalsın),
  - yazılmış ileri tarihli vardiyaları silinmez; sayısı yanıtta döner ve
    ekranda söylenir.

## Özlük bilgileri

Ayrı tablo (`member_profiles`), her alan isteğe bağlı:

- **Kişisel:** doğum tarihi (yaş türetilir), uyruk, cinsiyet (isteğe bağlı,
  "belirtmek istemiyorum" seçeneğiyle), medeni durum, çocuk sayısı, öğrenim
  durumu ve düzeyi, son okul, **kimlik numarası**, fotoğraf.
- **Adres:** adres, ülke, şehir, ilçe, posta kodu, ev telefonu.
- **Banka:** maaş ödeme günü, banka adı, hesap türü, **IBAN**, **hesap numarası**.
- **Acil durum:** aranacak kişinin adı, telefonu, yakınlığı.

Sağlık verisi (kan grubu, engel durumu, rapor, hastalık) tutulmaz ve bunun için
alan yoktur.

### Hassas alanlar

Kimlik numarası, IBAN ve hesap numarası:

- Veritabanında uygulama düzeyinde şifreli durur: AES-256-GCM, her değer için
  ayrı rastgele IV, şifreli metin hesaba, kişiye ve alana bağlanır (başka satıra
  kopyalanan değer açılmaz). Anahtar `PERSONNEL_DATA_KEY` ortam değişkeninden
  HKDF ile türetilir; verilmemişse `JWT_SECRET` kullanılır.
- Kaydedilirken doğrulanır: T.C. kimlik numarasında denetim haneleri, başka
  uyruklarda 5-20 karakter harf ve rakam; IBAN'da mod 97 denetimi.
- Yanıtlarda yalnızca maskeli gelir (`•••••••••46`, `TR•• •••• … ••13 26`).
  Açık değer için `PERSONNEL_SENSITIVE` izni ve açık bir istek
  (`?reveal=true`) gerekir; her açma işlem kaydına yazılır
  (`personnel.sensitive_viewed`).
- Günlüğe, işlem kaydına, bildirimlere ve hata iletilerine değer yazılmaz;
  işlem kaydında yalnızca değişen alanların adı durur.
- Formda kayıtlı değer hiç doldurulmaz: değiştirmek için yenisi yazılır,
  silmek için ayrı düğme vardır.

## Not, uyarı ve teşekkür kayıtları

Dört tür: not, uyarı, kınama, teşekkür. Her kaydın tarihi (ileri olamaz),
başlığı, açıklaması ve "kişiye açık" seçeneği vardır. Kişiye açık kayıt
eklendiğinde kişiye bildirim gider ve kişi kaydı kendi dosyasında görür;
kapalı kayıtlar yalnızca özlük dosyasını görebilen yöneticilere açıktır.
Türe göre süzme ve tür başına sayı vardır.

## Belge ve sertifika takibi

- **Belge türleri** hesap düzeyinde tanımlanır (`/panel/belgeler?sekme=turler`):
  ad, bitiş tarihi var mı, bitişten kaç gün önce uyarılacağı, her çalışan için
  zorunlu mu. Kullanılan tür silinmez, arşivlenir.
- **Kişinin belgesi:** tür, numara, veriliş ve bitiş tarihi, not, isteğe bağlı
  dosya (PDF ya da görsel; görev fotoğraflarındaki yükleme düzeni, işletme
  başına klasör, içerik türü denetimi). Aynı türden yeni belge eklenince eskisi
  geçmiş olarak kalır.
- **Durum:** geçerli, süresi yaklaşıyor (uyarı günü içinde), süresi doldu,
  eksik (zorunlu tür için belge yok).
- **Belge takibi sayfası** (`/panel/belgeler`): özet kutuları, durum, tür, şube
  ve kişi süzgeci, CSV. Satır kişinin Belgeler sekmesine götürür. Şube
  yöneticisi yalnızca kendi şubelerindeki kişileri görür.
- **Bildirim:** zamanlanmış iş (`PERSONNEL_DOCUMENT_CHECK_INTERVAL_MINUTES`)
  süresi yaklaşan ve dolan belgeler için kişiyi ve o kişinin dosyasını
  görebilen yöneticileri bir kez uyarır (yaklaşırken bir, dolunca bir). Aynı
  türden daha geç biten belgesi olan kişi eski belgesi için uyarılmaz. Bitiş
  tarihi değişirse uyarı yeniden kurulur.

Bu, kişinin kendi belgeleridir (hijyen eğitimi, sertifika, ehliyet).
Çalışanlara okutulup onaylatılan şirket belgeleri 45. aşamanın konusudur.

## İşten ayrılış ve yeniden işe alma

- Ayrılış: tarih, neden (istifa, işten çıkarma, sözleşme bitimi, karşılıklı
  anlaşma, emeklilik, diğer), not. Üyelik devre dışı kalır (kişi hesaba giremez),
  ileri tarihli vardiyaları (istenirse) kaldırılır, bekleyen düzeltme isteği
  kapanır. Geçmiş vardiya, giriş-çıkış, satış ve dosya kayıtları durur.
- Ayrılanlar arşivde listelenir; kart salt okunur açılır.
- **Yeniden işe alma** ayrılışı geri alır; istenirse yeni işe giriş tarihi
  verilir. Eski dosya olduğu gibi durur.
- **Kim kaydeder:** ayrılışı ve yeniden işe almayı, kişinin **bütün açık**
  şubelerini (işletmenin tamamında çalışıyorsa o işletmeyi) `MEMBER_MANAGE` ile
  kapsayan yetkili ya da hesap kapsamlı yetkili (hesap sahibi, insan
  kaynakları) kaydeder. Kapatılmış şubeye bakılmaz; açık birimi kalmayan kişiyi
  yalnız hesap kapsamı kaydeder. Şubelerinden yalnız birini yöneten 403 alır;
  kartta `can.depart` ona `false` gelir ve iki düğme de görünmez. Pasife almada
  da kişinin bütün açık birimleri aranır (aşağıda).
- **Ayrılış denetimi** (`GET …/departure-check`) şubelerden yalnız birini
  yönetene de açıktır. Kapsamadığı şubedeki açık mesai ve açık kasalar için
  şube adı, kasa adı ve açılış saati dönmez: `branchName` "Başka bir şube",
  `terminalName` "Kasa", saat denetimin yapıldığı an, `elsewhere: true` olur.
  Kasaların sayısı da verilmez, hepsi tek satırdır. Kapsadığı satırlarda
  `elsewhere` alanı yoktur. Ekran `elsewhere` satırında saati göstermemelidir.
  - `openTickets` yalnız kapsadığı şubelerdeki açık adisyonları sayar; başka
    şubede de varsa sayı verilmeden `openTicketsElsewhere: true` gelir.
  - `openCourierShifts`: açık kurye vardiyaları (`branchName`, `openedAt`,
    `hasCash`, `packages`). Başka şubelerdekiler tek `elsewhere` satırıdır,
    `hasCash` ve `packages` orada `null` gelir.
  - `hasPin` yalnız kişinin PIN'ini yönetebilene söylenir, diğerlerine `null`.
- Eski "Pasif" anahtarı aynen çalışır: pasif, ayrılış kaydı olmayan devre dışı
  üyeliktir.
  Yalnız pasife alırken de kapatılmış şubeye bakılmaz. Açık birimi kalmayan
  kişiyi, kapatılan şubenin işletmesini yöneten de pasife alabilir (ayrılışını
  yalnız hesap kapsamı kaydeder). Rol, birim ya da ad değişikliği ve yeniden
  etkinleştirme bütün birimleri kapsamayı ister.

### Açık kurye vardiyası

Elinde kurye nakdi ya da teslim edilmemiş paketi olan kişi sessizce çıkarılamaz.
`DELETE /members/:id`, `PATCH /members/:id` ile pasife alma, ayrılış ve satış
yetkisini (`POS_SELL`) o şubede kaldıran her değişiklik (rol, birim, istisna, rol
tanımı, sahiplik devri) 409 `MEMBER_COURIER_SHIFT_OPEN` döner, hiçbir şey
yazılmaz.

- Önce paketler sonuçlandırılır, nakit teslim alınır ve vardiya satış ekranında
  kapatılır (`POST /pos/terminal/delivery/shift/close`). Bunu kuryenin kendisi ya
  da o şubede `POS_MANAGE` taşıyan bir yetkili yapar; kurye pasif olsa da olur.
- Nakdi ve paketi olmayan vardiya işlemle birlikte kendiliğinden kapanır ve işlem
  kaydına yazılır (`pos.courier_shift_closed`). Elle kapatma da boş vardiyada
  yalnız bunu yapar; açık kalsaydı şubenin kurye ayarları kaydedilemezdi.
- Satış ekranı artık açılamayan şubedeki vardiya (şube ya da işletme kapatılmış,
  modül kapalı) kimseyi bağlamaz: orada nakit teslim alınamazdı. Nakdi varsa
  kayıt olduğu gibi durur.
- Karar, teslimatın ve vardiya kapatmanın kullandığı şube paket kilidi altında
  verilir; o anda biten teslimatın nakdi görülür.

### Yetkisi daha geniş olan kişi

Kimse, yetkisi kendisininkinden geniş olan birini değiştiremez, pasife alamaz,
ayıramaz ya da çıkaramaz: 403 `MEMBER_WIDER_RIGHTS`. Hesap sahibine yalnız hesap
sahibi dokunur. Kural iki işte farklıdır (`src/access/person-rights.ts`):

- **Yetki değişikliği** (rol, birim, istisna): kişinin, sıradan satış ekranı
  izinleri ve hazır Personel rolü dışındaki bütün izinleri yetkilide de en az aynı
  genişlikte olmalıdır.
- **İstihdam** (pasife alma, etkinleştirme, ayrılış, yeniden işe alma, çıkarma):
  hazır Vardiya Sorumlusu ve Denetçi rollerinin izinleri de sıradan sayılır. Hesap
  genelindeki insan kaynakları rolü bu kişilerin ayrılışını kaydedebilir.

Aynı yerdeki hazır roller (Y: yetki değişikliği, İ: istihdam):

| Yetkili | Personel | Vardiya Sorumlusu | Denetçi | Şube Müdürü | İşletme Yöneticisi | Hesap Sahibi |
| --- | --- | --- | --- | --- | --- | --- |
| Hesap genelinde yalnız `MEMBER_*` izinli özel rol (İK) | Y, İ | İ | İ | hayır | hayır | hayır |
| Şube Müdürü | Y, İ | Y, İ | İ | Y, İ | hayır | hayır |
| İşletme Yöneticisi | Y, İ | Y, İ | Y, İ | Y, İ | Y, İ | hayır |
| Hesap Sahibi | Y, İ | Y, İ | Y, İ | Y, İ | Y, İ | Y, İ |

Tabloda izinler gösterilir; bütün birimleri kapsama şartı ayrıca aranır. Kişinin
bölge sorumlusu olduğu şubeler de yetkisine sayılır. Ad düzeltmek ve aynı rolü,
birimi yeniden göndermek yetki değişikliği değildir. Kart, yetkiliye uygun
düğmeleri `can.depart` ve `can.changeRole` ile bildirir.

Rolde de aynısı geçerlidir: bugünkü izinlerinin hepsini veremeyen kişi o rolü
düzenleyemez ve silemez (403 `ROLE_WIDER_RIGHTS`).

## Çalışan tarafı

- **Dosyam** (`/m/dosyam`, ana ekranda kart ve panel kullanıcı menüsünde):
  künye (rol, birim, işe giriş, kıdem), fotoğraf, kendi özlük bilgileri
  (hassas alanlar maskeli), belgeleri ve eksik zorunlu belgeler, kendisine açık
  kayıtlar.
- **Düzeltme gönderme:** kişi yalnızca değiştirdiği alanları gönderir; istek
  yöneticinin onayına düşer. Kişi başına tek bekleyen istek vardır (yenisi
  eskisiyle birleşir), kişi isteğini geri çekebilir, sonucu bildirimle öğrenir.
- **Davette bilgi girişi:** davet kabul edilirken isteğe bağlı "Özlük
  bilgilerimi şimdi gireyim" bölümü açılır; girilenler doğrudan karta yazılmaz,
  onay kuyruğuna düşer.
- **Onay:** yönetici kartın Özlük sekmesinde eski ve yeni değeri yan yana
  görür, alan alan seçip onaylar ya da nedenini yazarak reddeder. Hassas veri
  izni olmayan yönetici yalnızca hassas olmayan alanları onaylayabilir; hassas
  alanlar izni olan yöneticiyi bekleyen ayrı bir isteğe taşınır. Kimse kendi
  isteğini onaylayamaz. Karar sonrası istekteki değerler silinir (yalnızca
  hangi alanların istendiği ve uygulandığı kalır).

Mobil uygulamada (Expo) profil ekranı olmadığı için bu aşamada mobil tarafa
ekran eklenmedi; bildirim türleri mobilde tanınır.

## Hesap sahipliğinin devri

Önceden böyle bir akış yoktu. `Hesap` sekmesinde, yalnızca hesap sahibine ve
yalnızca başka bir etkin kişinin kartında görünür.

- `POST /account/ownership-transfer`: yalnızca hesap sahibi, parola yeniden
  girilir (parola onayı hız sınırıyla), hesap satırı kilitlenerek tek işlemde
  yapılır.
- Eski sahip seçtiği sahip olmayan role geçer; yeni sahip sahip rolünü alır.
- Yeni sahibin satış ekranı PIN'ini bir yönetici vermişse PIN kaldırılır
  (yanıtta `pinRemoved: true`); yeni sahip PIN'ini kendisi belirler. Kendi
  belirlediği PIN durur. `PATCH /members/:id` ile Hesap Sahibi rolü verilen
  kişide de aynısı olur; PIN kaldırıldıysa yanıtta `pinRemoved: true` gelir.
  Onay ya da kasa yönetimi yetkisi kazanan herkeste kural aynıdır
  (`docs/pos-1.md`, "Yetki artınca verilen PIN kalkar").
- Hesap kapatma süreci başlamışsa, hedef kişi etkin değilse ya da kişi
  kendisini seçtiyse reddedilir.
- İşlem kaydına yazılır (`account.ownership_transferred`), iki tarafa da
  bildirim gider. Ekranda parola ve açık onay kutusu istenir.

## Yetkiler

| İzin | Ne sağlar | Hazır rollerde |
| --- | --- | --- |
| `PERSONNEL_VIEW` | Özlük bilgilerini (hassas alanlar maskeli), kayıtları, belgeleri ve belge takibini görmek | Hesap Sahibi, İşletme Yöneticisi, Şube Müdürü |
| `PERSONNEL_MANAGE` | Bunları düzenlemek, düzeltme isteklerini sonuçlandırmak; belge türleri için hesap ya da işletme kapsamı gerekir | Hesap Sahibi, İşletme Yöneticisi, Şube Müdürü |
| `PERSONNEL_SENSITIVE` | Kimlik numarası, IBAN ve hesap numarasını açık görmek, girmek, silmek, bu alanlardaki düzeltmeleri onaylamak | yalnızca Hesap Sahibi |

- Kapsam her izinde geçerlidir: şube müdürü yalnızca kendi şubelerindeki
  kişilerin dosyasını görür; başka şubedeki kişi için `404` döner.
- İşe giriş tarihi, mesai anahtarı, ayrılış ve yeniden işe alma mevcut
  `MEMBER_MANAGE` iznine bağlıdır. Ayrılış ve yeniden işe alma ayrıca kişinin
  bütün açık şubelerini kapsamayı ister.
- Davet, rolünü verebilen kişi tarafından yeniden gönderilir: yanıtta yeni davet
  bağlantısı bulunduğu için rol, gönderenin kendi yetkisinden geniş olamaz.
- Hazır rollerin açıklaması ve izin adları (`GET /roles` açıklaması,
  `GET /members/till/options`, `POST /members/till` ve kasa personelini
  güncellerken dönen `blockedPermissions[].label`) istek dilinde gelir. Metinler
  `src/i18n/locales/<dil>/izinler.ts` içindedir. `GET /permissions` ve istisna
  satırlarında `label` ile `group` istek dilindedir; `groupKey` grubun değişmeyen
  (Türkçe) anahtarıdır, ekran gruplamayı ve karşılaştırmayı onunla yapar. İşletmenin yazdığı rol
  açıklaması çevrilmez; hazır rolün çevrilmiş açıklaması formdan değişmeden geri
  gönderilirse Türkçe aslı saklanır.
- Roller sayfası `PERSONNEL_SENSITIVE` iznini taşıyan özel rolleri "Dikkat"
  satırında "kimlik numarası ve IBAN görür" diye işaretler.
- Mevcut hesaplarda hazır roller göçle güncellenir; özel rollere izin
  kendiliğinden eklenmez.

## Kişisel veri (KVKK)

- Kişinin kendi veri dışa aktarımı: özlük bilgileri açık halde (veri kişinin
  kendisine aittir), belgeleri, kendisine açık kayıtlar, düzeltme isteklerinin
  özeti.
- Hesap dışa aktarımı: yeni tabloların tümü; hassas alanlar yalnızca maskeli,
  dosya yolları ve bekleyen düzeltmelerdeki değerler çıkarılır.
- Kişi hesabını silince ya da hesap kapanınca özlük satırları, belgeler,
  kayıtlar, düzeltme istekleri ve diskteki dosyalar silinir.
- Yeni tabloların beşinde de satır düzeyi yalıtım (RLS) zorunludur.

## API

| Yöntem ve yol | Açıklama |
| --- | --- |
| `GET /personnel/people?state=` | Zenginleştirilmiş kişi listesi ve sayılar |
| `GET /personnel/people/:id` | Kart: kişi, haklar, sekmeler |
| `GET /personnel/people/:id/overview` | Haftalık özet |
| `PATCH /personnel/people/:id/employment` | İşe giriş tarihi, mesai anahtarı |
| `POST /personnel/people/:id/departure`, `POST …/rehire` | Ayrılış, yeniden işe alma |
| `GET`, `PUT /personnel/people/:id/profile` | Özlük bilgileri (`?reveal=true` hassas alanları açar) |
| `GET`, `POST`, `DELETE /personnel/people/:id/photo` | Fotoğraf (yönetici ya da kişinin kendisi) |
| `GET`, `POST /personnel/people/:id/records`; `PATCH`, `DELETE /personnel/records/:id` | Not ve uyarı kayıtları |
| `GET`, `POST /personnel/document-types`; `PATCH`, `DELETE …/:id` | Belge türleri |
| `GET /personnel/documents/tracking` | Belge takibi (durum, şube, tür, arama) |
| `GET`, `POST /personnel/people/:id/documents`; `PATCH`, `DELETE /personnel/documents/:id` | Kişinin belgeleri |
| `GET`, `POST`, `DELETE /personnel/documents/:id/file` | Belge dosyası |
| `GET /personnel/change-requests`, `GET …/:id`, `POST …/:id/approve`, `POST …/:id/reject` | Düzeltme istekleri |
| `GET /personnel/my-file`, `POST`, `DELETE /personnel/my-file/changes` | Çalışanın kendi dosyası ve düzeltme isteği |
| `GET /account/ownership-transfer/options`, `POST /account/ownership-transfer` | Sahiplik devri |

`POST /invitations/accept` isteğe bağlı `profile` alanı alır. `GET /members`
yanıtına `hiredOn`, `shiftEnabled`, `leftOn`, `leaveReason` eklendi.

### Kişi sürümü: eski form yeni değişikliği ezmez

Form açıkken başka bir yönetici kişinin ayrılışını kaydederse, pasife alırsa,
rolünü ya da şubesini değiştirirse, eski formdan yapılan kayıt bunu geri
almamalıdır (ayrılış tarihi ve nedeni silinir, pasif kişinin PIN'i yeniden
çalışırdı).

- `version` alanı `GET /members`, `GET /personnel/people` ve
  `GET /personnel/people/:id` (`person`) yanıtlarındaki her kişide,
  `POST /members/till` yanıtının `member` alanında ve `PATCH /members/:id`,
  `departure`, `rehire`, `employment` yanıtlarında gelir. Anlamı yoktur; olduğu
  gibi saklanır ve geri gönderilir.
- `PATCH /members/:id`, `POST …/departure`, `POST …/rehire` ve
  `PATCH …/employment` isteğe bağlı `expectedVersion` alır (formun **açıldığı**
  andaki `version`). Kişi o andan beri değiştiyse 409 `MEMBER_CHANGED` döner ve
  hiçbir şey yazılmaz. Denetim, üyelik satırı kilitlendikten sonra yapılır.
- Alan gönderilmezse denetim yapılmaz; eski istemciler önceki gibi çalışır. Tek
  istisna aşağıdaki yeniden işe almadır.
- Yanıtı kaybolan ama kaydedilmiş bir istek aynı sürümle yeniden gönderilirse
  de 409 döner: istemci kişiyi yeniden okur.
- Sürüm bir sayaç değil, kişinin verisinin özetidir: ad, rol, durum, birimler,
  işe giriş, mesai anahtarı, ayrılış bilgisi ve giriş biçimi. Hiçbir yazan yer
  onu ilerletmeyi unutamaz. PIN, rolün adı ve izinleri, kişinin panel dili,
  e-postası, telefonu ve fotoğrafı girmez; PIN yenilemek açık formu düşürmez.
  Kişi aynı hale dönerse sürüm de eskisi olur.

Sahiplik devri `expectedVersion` almaz; iki kişiyi de kilitledikten sonra okur.
O sırada ayrılışı ya da pasifliği kaydedilen kişiye sahiplik geçmez (400), hesap
sahipsiz kalmaz.

**Yeniden işe alma:** işten ayrılmış kişiye `PATCH /members/:id` ile
`expectedVersion` olmadan `status: "ACTIVE"` gönderilirse 409 `MEMBER_DEPARTED`
döner ve hiçbir şey yazılmaz: sunucu, kişiyi hâlâ çalışıyor sanan eski formu
ayrılışı bilen yöneticiden ayıramaz. İleti kişi kartından yeniden işe almaya
yönlendirir (`POST …/rehire`). Güncel `expectedVersion` gönderen form ayrılışı
görmüştür; onun etkinleştirmesi yeniden işe almadır ve ayrılış bilgisini siler.
Ayrılmamış (etkin ya da pasif) kişide sürümsüz `status: "ACTIVE"` önceki gibi
çalışır. Durum göndermeyen kayıt ayrılmış kişide de geçer.

### Yetkilinin seçemediği şubeler

Kişinin `units` satırlarında `businessId` ve `branchId` yanında iki işaret
vardır. Şubenin adı verilmez.

| `archived` | `locked` | Anlamı |
| --- | --- | --- |
| `true` | `false` | Şube kapatılmış. Kişi oradan çıkarılabilir. |
| `false` | `true` | Yetkilinin o şubede PIN yönetme yetkisi yok (ya da satış ekranı modülü kapalı). Kasa personeli oradan çıkarılamaz. |
| `false` | `false` | Engel yok. Şube `GET /members/till/options` içinde yine de yoksa satış ekranı yalnız o şubede kapatılmıştır. |

Kasa personelinin şubesini değiştirmek, kaldığı ve çıkarıldığı bütün açık
şubelerde `POS_MANAGE` ister; eksikse 403 `TILL_BRANCH_FORBIDDEN` döner. Yani
`locked` birimi olan kişinin şubeleri hiç değiştirilemez; `units`
gönderilmezse (ya da aynı şubelerle gönderilirse) ad, rol ve pasife alma
kaydedilir. `locked` yalnız kasa personelinde `true` olur.

## Ayarlar

| Değişken | Açıklama |
| --- | --- |
| `PERSONNEL_DATA_KEY` | Hassas alanların şifreleme anahtarı (en az 32 karakter). Boşsa `JWT_SECRET`'tan türetilir. Sonradan değişirse kayıtlı hassas alanlar okunamaz; canlıda ayrı verin ve yedekleyin. |
| `PERSONNEL_DOCUMENT_CHECK_INTERVAL_MINUTES` | Belge bitiş bildirimi döngüsü (dakika). Boş ya da 0: kapalı. Canlı kurulumda varsayılan 60. |
| `PERSONNEL_FILE_MAX_MB` | Belge dosyası ve fotoğraf sınırı (1-25, varsayılan 8). |

Göç: `20270115000000_personnel_file`.

## Kararlar ve varsayımlar

- **Hassas alan kapsamı:** görevde kimlik numarası ve IBAN istendi; hesap
  numarası da aynı sınıfta sayıldı ve şifrelendi.
- **Anahtar:** ayrı anahtar verilmezse `JWT_SECRET`'tan türetilir (kasa
  anahtarları ve iki adımlı doğrulamadaki düzenle aynı). Canlıda
  `PERSONNEL_DATA_KEY` verilmesi önerilir.
- **Hassas veri izni yalnızca sahipte:** hazır rollerden yalnızca Hesap Sahibi
  açık kimlik numarası ve IBAN görür. İşletme isterse özel role ekler.
- **Kişi kendi kimlik numarasını ve IBAN'ını da maskeli görür.** Telefon başka
  birinin elindeyken açık görünmesin; yanlışsa yenisini yazıp düzeltme gönderir.
- **Kimse kendi dosyasını yönetici olarak düzenleyemez,** kendi ayrılışını
  kaydedemez, kendi düzeltmesini onaylayamaz. Hesap sahibinin ayrılışı
  kaydedilemez; önce sahiplik devredilir.
- **Fotoğraf** yönetici tarafından ya da kişinin kendisi tarafından onaysız
  değiştirilebilir (düşük riskli, kişinin kendi görseli).
- **Mesai kapalıyken giriş-çıkış engellenmez.** Engellemek, yanlışlıkla kapalı
  bırakılan birinin çalıştığı günü kayıtsız bırakırdı. Yazılmış ileri tarihli
  vardiyalar da silinmez; sayısı söylenir, karar yöneticidedir.
- **Ayrılışta ileri tarihli vardiyalar** varsayılan olarak kaldırılır; yönetici
  işareti kaldırırsa durur.
- **Toplam mola hakkı** kişi düzeyinde eklenmedi: uygulamada mola hakkı kavramı
  henüz yok. Mola kuralları 41. aşamaya bırakıldı.
- **Kasa PIN'i** kapsam dışı. **Maaş tutarı** özlükte tutulmaz; ücret mevcut
  ücret kaydında durur. **Ödemeler** sekmesi 46. aşamanın işidir.
- **Sağlık verisi yok.** Belge türleri serbest metin olduğu için işletme sağlık
  raporu gibi bir tür tanımlayabilir; uygulama bunu önermez, örnek veride de
  yoktur.
- **Cinsiyet** isteğe bağlı bir alandır; hiçbir yerde adından tahmin edilmez.
- **Belge türleri hesap düzeyindedir** (işletme başına ayrı liste yok); tür
  yönetimi hesap ya da işletme kapsamı ister. Sınırlar: hesap başına 100 tür,
  kişi başına 200 belge.
- **Düzeltme istekleri:** kişi başına tek bekleyen istek; karar sonrası değerler
  silinir (veri en aza indirme); reddetmek için neden zorunlu.
- **Davette girilen bilgiler** doğrudan karta yazılmaz, onay kuyruğuna düşer.
- **Sahiplik devri:** eski sahip hesapta kalır ve seçtiği role geçer; hesap
  kapatma sürecinde devir yapılmaz.
- **Kişiler listesi** temel listeyi `GET /members`'tan almaya devam eder;
  `/members/overview` (canlı durum, ay özeti) ve `/personnel/people` (kıdem,
  belge özeti, bekleyen düzeltme) ile zenginleşir. Biri gelmezse liste o bilgi
  olmadan çalışır.
- **Ana dalla birleşme:** bu aşama geliştirilirken ana dala "Kişiler derinlik
  turu" girdi (liste süzgeçleri ve tek sayfalık personel kartı). İki iş
  birleştirildi: listenin düzeni ve canlı durumu ana daldaki gibidir, üstüne
  arşiv, onay kuyruğu ve dosya rozetleri geldi; ana daldaki kartın içeriği
  sekmeli kartın "Genel görünüm" sekmesine taşındı. O kartın başlığındaki
  "Düzenle" düğmesi Hesap sekmesindeki "Rol ve birimleri düzenle" ile aynı işi
  yaptığı için ayrıca çizilmez; "Puantaj" ve "Ücret" düğmeleri ay görünümünün
  üst satırındadır. Pasif kişiler ayrı sekme yerine "Pasif" çipiyle süzülür.
- **Mobil uygulama:** profil ekranı olmadığı için ekran eklenmedi.
- **Demo verisi:** `apps/api/src/demo/demo-personnel.ts` kurulumun sonunda işe
  giriş tarihleri, üç belge türü, belgeler (biri dolmuş, biri dolmak üzere),
  iki kayıt ve onay bekleyen bir düzeltme ekler. Kimlik numarası ve IBAN demo
  verisinde bilerek yoktur.

## Testler

- `apps/api/test/personnel.e2e-spec.ts`: hesaplar arası yalıtım, şube kapsamı
  reddi, hassas alanların şifreli saklanması ve maskelenmesi, açma kaydı,
  mesai anahtarının vardiya uçlarına etkisi, ayrılış ve yeniden işe alma,
  kayıtlar, belge durumu ve bildirimleri, düzeltme akışı (kısmi onay, hassas
  alanın taşınması, ret, geri çekme), davette bilgi girişi, sahiplik devri,
  dışa aktarım ve silme.
- `apps/api/src/personnel/personnel.spec.ts`: şifreleme, maske, doğrulayıcılar,
  kıdem ve belge durumu hesapları.
- Web: `pages/panel/personnel.test.tsx` (liste ve yardımcılar),
  `pages/panel/people.test.tsx` (canlı durum ve ay görünümü; kart kabuğunun
  örnek verisi eklendi),
  `pages/panel/person/personCard.test.tsx` (kart sekmeleri),
  `pages/panel/personnelDocuments.test.tsx`, `pages/staff/myFile.test.tsx`,
  `pages/auth/inviteProfile.test.tsx`.

## Açık kalanlar

- Mobil uygulamada "Dosyam" ekranı.
- Kişi düzeyinde mola hakkı (41. aşama), izin hakkının kıdemden hesaplanması
  (40. aşama), ödemeler sekmesi (46. aşama).
- Belge dosyalarının toplu indirilmesi ve belge takibinin yazdırılabilir dökümü.
- Şifreleme anahtarının döndürülmesi (eski anahtarla açıp yenisiyle yazan betik).
