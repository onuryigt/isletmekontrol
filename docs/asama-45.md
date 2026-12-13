# 45. aşama: belge ve sözleşme onayı

Yönetici bir sözleşme ekini, personel yönetmeliğini ya da hijyen talimatını
uygulamada yayınlar; personel belgeyi telefonundan ya da tarayıcıdan okur ve
okuduğunu onaylar. Kimin, hangi sürümü, ne zaman, hangi cihazdan onayladığı
kayıt altına alınır. Önceden bunun için kâğıt çıktı imzalatılıyor ya da
mesajla "okudum" yazdırılıyordu; kimin okumadığı görünmüyordu.

## Bu kayıt hukuken nedir, ne değildir

Bu özellik bir **okundu onayı** kaydıdır. Kişi oturumu açıkken belgeyi
açmış, sonuna kadar görmüş, açık bir beyanı işaretlemiş ve hesap parolasını
yeniden girmiştir; sistem bunu zamanı, IP adresi, cihaz bilgisi ve belgenin
içerik özetiyle saklar.

- 5070 sayılı Elektronik İmza Kanunu kapsamında **güvenli elektronik imza
  değildir** ve ıslak imzanın yerini tutmaz. Ürünün hiçbir ekranında "e-imza"
  ya da "imza" denmez; "onay" ve "okundu onayı" denir.
- Yasanın yazılı şekil ya da imza aradığı işlemler (ör. iş sözleşmesinin
  kendisi, fesih bildirimi, ibraname) için kâğıt imza ya da nitelikli
  elektronik imza gerekir. Bu özellik o belgelerin *okunduğunu ve tebliğ
  edildiğini* göstermeye yardım eder; onların yerine geçmez.
- Kaydın bir uyuşmazlıkta ne kadar ağırlık taşıyacağını mahkeme takdir eder.
  Bu yüzden kayıt, sonradan değiştirilemeyecek biçimde ve içeriğin
  değişmediğini gösterecek özetle tutulur (aşağıda).

Aynı açıklama personelin belge ekranında, yöneticinin liste ve ayar
ekranında ve yazdırılan onay kaydının altında yazar.

## Yönetici ne yapar

Panelde **Personel > Belge onayları**:

- **Belge hazırlama:** başlık, tür, metin ve/veya ek dosya, hedef kitle,
  onay ayarları. Belge önce taslaktır; **Yayınla** ile personele açılır.
- **Tür:** dört hazır tür (Sözleşme, Yönetmelik, Talimat, Bilgilendirme) ve
  hesabın kendi eklediği türler (en çok 30).
- **Metin:** düz yazıdır. `# ` ile başlayan satır başlık, `- ` ile başlayan
  satırlar madde, boş satır paragraf olur. HTML yorumlanmaz; metin ekrana
  her zaman yazı olarak basılır.
- **Ek dosya:** PDF, JPEG, PNG ya da WebP, en çok 10 MB. Tür dosyanın
  içeriğinden (ilk baytlarından) belirlenir, adına ya da tarayıcının
  söylediğine güvenilmez.
- **Hedef kitle:** herkes (hesap sahipleri hariç), seçilen işletmeler ve
  şubeler, seçilen roller, adıyla seçilen kişiler. İşletme/şube ve rol
  birlikte seçilirse ikisine de uyanlar hedeftir ("Kadıköy şubesindeki
  garsonlar"). Adıyla seçilen kişi her zaman dahildir. Seçim yapılırken kaç
  kişiye denk geldiği yazılır.
- **Onay ayarları:** onay istenip istenmediği (istenmezse belge yalnızca
  bilgilendirmedir), son onay günü, sonradan işe girene tanınan gün sayısı,
  yeni sürümde herkesten yeniden onay istenip istenmeyeceği.
- **Sürümler:** yayındaki belgenin başlığı, metni ya da eki değişince bu
  değişiklik "yeni sürüm taslağı" olur; personel yayınlanana kadar eski
  sürümü görür. Yayınlarken "daha önce onaylayanlardan yeniden onay iste"
  seçeneği sorulur: yazım düzeltmesinde kapatılır, önceki onaylar geçerli
  kalır. Her onay bir sürüme aittir; eski sürümlerin onayları geçmişte durur.
- **İlerleme:** listede ve ayrıntıda onaylayan / bekleyen / süresi geçen /
  itiraz eden sayıları ve yüzde.
- **Kişi kişi durum:** ad, şube, durum, son gün, belgeyi ilk açtığı an, onay
  zamanı ve sürümü, kayıt numarası. Durum, şube, rol ve ada göre süzülür;
  **CSV indir** süzülmüş listeyi verir.
- **Hatırlat:** onayı bekleyen ve süresi geçen kişilere bildirim gönderir;
  aynı belge için 6 saatte bir kez.
- **Yazdırılabilir onay kaydı:** kişi başına tek sayfa; tarayıcıdan
  yazdırılır ya da PDF olarak kaydedilir. Kişi, belge, sürüm, kayıt no,
  onay zamanı, ilk açılış, IP, cihaz, beyan metni, içerik özeti ve onaylanan
  metnin kendisi yer alır.
- **Sorular ve itirazlar:** personelin yazdıkları ayrı sekmede; yönetici
  yanıtlar.
- **Arşiv:** arşivlenen belge onaya kapanır; verilmiş onaylar saklanır.
  Yayınlanmış belge silinemez, yalnızca arşivlenir. Hiç yayınlanmamış taslak
  silinebilir.

## Personel ne yapar

Web'de `/m/belgelerim`, telefon uygulamasında **Belgelerim** (kişiye sunulmuş
en az bir belge varsa ana ekranda görünür, bekleyen sayısıyla):

- Onay bekleyenler üstte, onaylananlar ve bilgilendirmeler altta.
- Belge açılınca sunucuya "açıldı" bilgisi gider. Metin **sonuna kadar
  kaydırılmadan** ve ek dosya **açılmadan** onay alanı açılmaz.
- Onay için kişi beyanı işaretler ("Bu belgeyi baştan sona okudum, anladım
  ve içeriği hakkında bilgilendirildiğimi onaylıyorum.") ve **hesap
  parolasını yeniden girer**.
- Onaydan sonra kayıt numarası ve zamanı görünür; önceki sürümlere verdiği
  onaylar "Onay geçmişiniz" altında durur.
- **Soru sor / İtiraz et:** yöneticiye not yazar. İtiraz eden kişi
  "itiraz etti" görünür; dilerse sonradan onaylayabilir. Aynı anda bir tane
  yanıt bekleyen yazı olabilir.
- Telefon uygulaması metin ve resim ekli belgeleri açar. **PDF ekli
  belgeler telefondaki uygulamada açılamaz** (ek paket gerektirir); ekran
  kişiyi web uygulamasındaki Belgelerim'e yönlendirir ve onay orada verilir.

## Onay kaydında ne saklanır

Her onay `ack_document_confirmations` tablosunda bir satırdır:

| Alan | Açıklama |
| --- | --- |
| kişi | üyelik, kullanıcı ve onay anındaki ad soyad |
| sürüm | belge sürümünün kimliği ve numarası |
| beyan | kişinin işaretlediği cümlenin o andaki metni |
| içerik özeti | başlık + metin + ek dosyanın SHA-256 özeti |
| zaman | ilk açılış ve onay anı |
| iz | IP adresi, tarayıcı/cihaz bilgisi (en çok 300 karakter) |
| yöntem | `PASSWORD` (parola yeniden girildi) |

- Tablo **yalnızca eklenir**: uygulamanın veritabanı kullanıcısından
  `UPDATE`, `DELETE` ve `TRUNCATE` yetkisi alınmıştır
  (`scripts/apply-app-role.js`). Uygulamadaki bir hata ya da kötü niyetli
  bir istek onay kaydını değiştiremez.
- Yayınlanan sürüm değiştirilemez; değişiklik yeni sürümdür. Yazdırılan
  kayıtta saklanan sürümün özeti yeniden hesaplanır ve onay anındaki özetle
  karşılaştırılır ("içerik değişmedi" ya da uyarı).
- Kayıt numarası onay kimliğinin ilk 8 karakteridir (ör. `66C4C681`).

## Kimden onay beklenir (hedef kitle ve yeni giren)

"Bekleyen" bilgisi **saklanmaz**; her okumada hedef kitle ve onaylardan
hesaplanır. Bu yüzden:

- Belge yayınlandıktan sonra işe giren ve hedef kitleye uyan kişi belgeyi
  kendiliğinden görür; zamanlanmış iş ona "yeni belge" bildirimi gönderir.
- Rolü ya da şubesi değişen kişi için hedef kitle kendiliğinden güncellenir.
- Pasife alınan üye sayılmaz.
- Son onay günü hesabın saat diliminde gün sonuna kadardır. Belge
  yayınlandıktan sonra katılan kişiye, katıldığı günden başlayarak
  "sonradan katılana tanınan gün" (varsayılan 7) kadar süre verilir.

## Bildirimler

Yeni kategori: **Belge onayları** (`DOC_ACKS`). Kişi uygulama içi, telefon
ve e-posta kanallarını Bildirim ayarları'ndan açıp kapatır; sessiz saatlere
uyar.

| Tür | Kime | Ne zaman |
| --- | --- | --- |
| `DOCACK_NEW` | hedef kitledeki kişi | belge/sürüm yayınlanınca, kişi sonradan hedef kitleye girince |
| `DOCACK_INFO` | hedef kitledeki kişi | onay istenmeyen belge yayınlanınca |
| `DOCACK_REMINDER` | bekleyenler | yönetici Hatırlat deyince |
| `DOCACK_OVERDUE` | süresi geçen kişi | son gün geçince, kişi ve sürüm başına bir kez |
| `DOCACK_OVERDUE_SUMMARY` | belgeyi yönetebilenler | bir belgede ilk kez gecikme oluşunca |
| `DOCACK_QUESTION`, `DOCACK_REJECTED` | o kişiyi kapsayan yöneticiler | personel soru/itiraz yazınca |
| `DOCACK_ANSWERED` | soruyu yazan kişi | yönetici yanıtlayınca |

Gecikme ve yeni giren bildirimleri zamanlanmış işle gider
(`AckDocumentsScheduler`). `ACK_DOCUMENT_INTERVAL_MINUTES` ortam değişkeni
aralığı belirler (kurulumda varsayılan 30; tanımlı değilse iş çalışmaz).
Aynı bildirim iki kez gitmesin diye `ack_document_marks` tablosunda işaret
tutulur.

## İzinler

| İzin | Anlamı | Kapsam |
| --- | --- | --- |
| `DOC_ACK_MANAGE` | Belge hazırla, yayınla, hatırlat, soruları yanıtla | hesap / işletme / şube |
| `DOC_ACK_VIEW` | Onay kayıtlarını gör ve indir | hesap / işletme / şube |

- Hazır rollerde: Hesap Sahibi (tümü), İşletme Yöneticisi (işletme), Şube
  Müdürü (şube). Var olan hesapların bu rollerine geçişle eklendi.
- Kapsam kuralları:
  - Hesap kapsamındaki kişi her belgeyi yönetir.
  - İşletme/şube kapsamındaki kişi, hedef kitlesi **tamamen** kendi
    kapsamında olan belgeyi yönetir. "Herkes" ya da yalnızca role göre
    seçilmiş belge hesap kapsamı ister.
  - Hedef kitlesi daha geniş bir belgede kişi yalnızca kendi kapsamındaki
    kişilerin durumunu görür, belgeyi değiştiremez; kendi kapsamındaki
    bekleyenlere hatırlatma gönderebilir ve onların sorularını yanıtlayabilir.
  - İlerleme sayıları da yalnızca kapsamdaki kişiler üzerinden hesaplanır.
- Personel izin gerektirmeden yalnızca **kendisine sunulan** belgeleri ve
  yalnızca kendi onaylarını görür.
- Özellik çekirdek üründe gelir; ayrı bir ücretli modül değildir.

## API

Yönetim (`/ack-documents`, liste ve ayrıntı için `DOC_ACK_MANAGE` ya da
`DOC_ACK_VIEW`):

| Uç | İzin | Açıklama |
| --- | --- | --- |
| `GET /ack-documents/options` | biri | türler, işletme/şube/rol/kişi seçenekleri, beyan ve hukuki not |
| `POST /ack-documents/types`, `DELETE /ack-documents/types/:id` | MANAGE | hesaba özel tür (kaldırma hesap kapsamı ister) |
| `GET /ack-documents?status=&type=&q=` | biri | liste, özet sayılar |
| `POST /ack-documents` | MANAGE | taslak oluştur |
| `GET /ack-documents/:id` | biri | ayrıntı, sürümler, sorular |
| `PUT /ack-documents/:id` | MANAGE | ayarlar; içerik değişirse sürüm taslağı |
| `DELETE /ack-documents/:id` | MANAGE | yayınlanmamış taslağı sil |
| `POST/DELETE /ack-documents/:id/file` | MANAGE | ek dosya yükle / kaldır |
| `POST /ack-documents/:id/publish` | MANAGE | yayınla; `requireReconfirm` ile yeniden onay seçimi |
| `POST /ack-documents/:id/discard-draft` | MANAGE | sürüm taslağını sil |
| `POST /ack-documents/:id/archive`, `/restore` | MANAGE | arşivle / geri al |
| `POST /ack-documents/:id/remind` | MANAGE | hatırlat (6 saatte bir; erken istenirse 429 `REMINDER_TOO_SOON`) |
| `POST /ack-documents/:id/responses/:responseId/answer` | MANAGE | soruyu/itirazı yanıtla |
| `GET /ack-documents/:id/versions/:versionId` (`/file`) | biri | sürüm içeriği, ek dosya |
| `GET /ack-documents/:id/records?status=&branchId=&roleId=&q=` | VIEW | kişi kişi durum |
| `GET /ack-documents/:id/records/export` | VIEW | CSV |
| `GET /ack-documents/:id/records/:membershipId` | VIEW | yazdırılabilir kayıt verisi |

Personel (`/ack-documents/my`, izin gerekmez; yalnızca kişinin kendisi):

| Uç | Açıklama |
| --- | --- |
| `GET /ack-documents/my` | kişiye sunulan belgeler, bekleyen ve geciken sayısı |
| `GET /ack-documents/my/:id` | belge, sürüm metni, onay geçmişi, soruları |
| `GET /ack-documents/my/:id/file` | ek dosya |
| `POST /ack-documents/my/:id/open` | belgenin açıldığını bildirir |
| `POST /ack-documents/my/:id/confirm` | `{versionId, password, accepted: true}`; 10 dakikada 10 deneme |
| `POST /ack-documents/my/:id/respond` | `{versionId, kind: QUESTION/REJECTION, note}` |

Onay şu durumlarda geri çevrilir: belge yayında değil ya da onay istemiyor,
kişi hedef kitlede değil, `versionId` güncel sürüm değil (409
`VERSION_CHANGED`: ekran yeni sürümü yükler), belge hiç açılmamış (409
`NOT_OPENED`), beyan işaretlenmemiş, parola yanlış (400 `WRONG_PASSWORD`).

## Veri modeli

Yeni tablolar (hepsi `account_id` taşır, satır düzeyi güvenlik açık ve
zorunlu, `tenant_isolation` kuralıyla): `ack_document_types`,
`ack_documents`, `ack_document_audiences`, `ack_document_versions`,
`ack_document_confirmations`, `ack_document_responses`,
`ack_document_marks`. Geçiş: `20270121000000_ack_documents`.

- Bir belgede aynı anda en çok bir yayınlanmamış sürüm olur (kısmi tekil
  dizin).
- Ek dosyalar `<UPLOAD_DIR>/<hesap>/documents/<belge>/` altında durur;
  hesap silinince klasörle birlikte silinir. Dosya, hiçbir sürüm ona
  bakmıyorsa diskten kaldırılır. Dosya `nosniff`, `Content-Security-Policy:
  default-src 'none'; sandbox` ve `Cache-Control: private, no-store`
  başlıklarıyla sunulur.
- Denetim kaydı: `ack_document.created / updated / published /
  version_published / archived / restored / deleted / confirmed / responded
  / answered / reminded / records_exported`, `ack_document_type.created /
  archived`.
- Veri dökümü: hesap dökümünde (`GET /account/export`) türler, belgeler,
  sürümler, onaylar, sorular ve işaretler; kişisel dökümde (`GET
  /me/export`) kişinin onayları ve yazdıkları yer alır. Ek dosyaların
  kendisi döküme girmez; sunucudaki dosya yolu dökümde gösterilmez.

Ortam değişkenleri: `ACK_DOCUMENT_INTERVAL_MINUTES` (zamanlanmış iş aralığı;
kurulumda 30), `ACK_FILE_MAX_MB` (ek dosya sınırı, 1 ile 25 arası;
varsayılan 10).

## Kararlar ve varsayımlar

- **Ad çakışması:** 39. aşamadaki özlük dosyası (kişinin kendi belgeleri ve
  sertifikaları) ayrı bir şeydir. Karışmasın diye bu özelliğin adları
  `AckDocument…`, `ack_document…`, `DOC_ACK_…`, `DOCACK_…` ve
  `/ack-documents` ile başlar.
- **"Mobil sözleşme imzası" denmedi:** ürün sahibinin kullandığı ad yerine
  ekranlarda "belge onayı" ve "okundu onayı" yazıyor; gerekçe yukarıdaki
  hukuki çerçeve.
- **Kimlik doğrulama parola ile:** onay anında hesap parolası yeniden
  istenir. SMS koduyla ikinci doğrulama eklenmedi (SMS gönderimi her
  kurulumda açık değil); kayıtta yöntem alanı var, ileride eklenebilir.
- **Hesap sahipleri "herkes"e girmez:** belgeyi yayınlayan işveren tarafı
  kendi belgesini onaylamak zorunda kalmasın diye. Adıyla seçilirse girer.
- **Hiçbir şey seçilmemiş hedef kitle kimseyi kapsamaz;** yanlışlıkla
  herkese yayın olmasın.
- **Şubesi tanımlı olmayan üye her yerde çalışıyor sayılır** (ürünün geri
  kalanındaki kuralla aynı).
- **Aynı içerik yeniden yayınlanamaz** (409); boş sürüm oluşmasın.
- **Yeni sürümde yeniden onay:** belgedeki ayar varsayılandır, yayın anında
  değiştirilebilir. "Geçerli taban sürüm", yeniden onay istenen en yeni
  sürümdür; ondan eski sürüme verilen onay sayılmaz.
- **İtiraz onayı engellemez:** kişi itiraz ettikten sonra da onaylayabilir;
  onaylayan kişi artık itiraz edemez, soru sorabilir.
- **Arşiv:** onaylamış kişi arşivlenen belgede kendi kaydını görmeye devam
  eder; onaylamamış kişinin listesinden belge kalkar.
- **Okuma koşulu:** metin için sona kadar kaydırma, ek dosya için dosyanın
  açılması aranır. Dosyanın içinde ne kadar gezildiği ölçülemez; kayıtta
  "ilk açılış" ve "onay" zamanları ayrı ayrı durur.
- **Onay kaydı kişi ayrılınca da kalır:** kayıt, kişinin o günkü adını, IP
  adresini ve cihaz bilgisini kendi satırında taşır ve tablo yalnızca
  eklenir. Kişi kendi kullanıcı hesabını silerse üyeliği pasife alınır ve
  kullanıcı adı "Silinmiş kullanıcı" olur; onay satırındaki ad ve iz bilgisi
  değişmez. Yönetici kişiyi hesaptan tamamen çıkarırsa (üyelik satırı
  silinir) onayları ve yazdığı soru ya da itirazlar yine silinmez. Bunun
  için bu iki tablodaki `membership_id` bilerek yabancı anahtar yapılmadı;
  hedef kitle satırları ve "açtı / gördü" işaretleri ise üyelikle birlikte
  silinir. Ayrılmış kişinin kaydını yalnızca hesabın tamamını gören
  yöneticiler görür; satırda rol yerine "Hesaptan ayrıldı" yazar ve kişi
  ilerleme sayılarına girmez.
- **Saklama süresi ve hukuki dayanak ürün sahibine bırakıldı:** bu kayıtların
  kişi ayrıldıktan sonra tutulması bir uyuşmazlıkta delil olabilmeleri
  içindir. Bunun KVKK açısından hangi gerekçeye dayandığı ve kaydın kaç yıl
  saklanacağı hukuki bir değerlendirme ister; bu aşamada otomatik silme ya
  da süre sınırı eklenmedi. Hesap kapatılınca bütün kayıtlar hesapla
  birlikte silinir.
- **Hatırlatma sınırı belge başına 6 saat;** aynı kişiye üst üste bildirim
  gitmesin.
- **Belge sayısı** hesap başına 500, metin 50.000 karakter, hedef kitle
  satırı 300 ile sınırlı.
- **Telefon uygulamasında PDF:** PDF göstermek yeni bir yerel paket
  gerektirdiği için eklenmedi; PDF ekli belge web'e yönlendirilir.
- **Demo verisi:** `apps/api/src/demo/` başka bir çalışmanın alanı olduğu
  için dokunulmadı. Demo hesabında özellik boş görünür. Eklenmeye değer
  veri: yayında bir "Personel yönetmeliği" (herkes, yarısı onaylamış), bir
  "Hijyen talimatı" (mutfak rolü, son günü geçmiş bir kişi), iki sürümlü bir
  "İş sözleşmesi eki" ve yanıt bekleyen bir soru.

## Nasıl denendi

- **API (uçtan uca):** `apps/api/test/ack-documents.e2e-spec.ts`: türler,
  taslak ve yayın, okuma ve onay kuralları (açmadan, işaretsiz, yanlış
  parolayla, eski sürümle onay verilemez), onay tablosunun veritabanı
  düzeyinde değiştirilememesi, kişi listesi süzgeçleri, CSV ve yazdırma
  verisi, şube müdürünün kapsamı, ikinci hesabın birinci hesabın belgesine
  hiçbir yoldan ulaşamaması, hatırlatma bekleme süresi, sonradan işe giren
  kişi ve zamanlanmış iş, sürümler ve yeniden onay, soru ve itiraz, son gün
  ve gecikme, bilgilendirme belgesi, dosya yükleme ve sunma, arşiv, pasif
  üye, üyeliği tamamen silinen kişinin kaydının durması, bildirim
  kategorisi, hesap ve kişi dökümü.
- **API (birim):** `apps/api/src/ack-documents/ack.spec.ts`: metin
  düzenleme, içerik özeti, hedef kitle eşleşmesi, taban sürüm, kişi durumu,
  özet sayılar, hatırlatma bekleme süresi.
- **Web:** `pages/panel/ackDocuments.test.tsx` (menü ve yetki, liste, yeni
  belge, kişi tablosu ve süzgeçler, hatırlatma, yeni sürüm, yanıt, kapsamı
  yetmeyen kişi, yazdırılabilir kayıt), `pages/staff/myDocuments.test.tsx`
  (ana ekran kartı, liste, sona kaydırmadan onayın açılmaması, parola ile
  onay, HTML'in çalışmaması, soru sorma, bildirim yönlendirmesi),
  `lib/ackDocuments.test.ts`.
- **Telefon:** `apps/mobile/__tests__/documents.test.tsx` (liste, okuma
  koşulu, onay, PDF yönlendirmesi, resim eki, soru). **Bu testler ve
  telefon uygulamasının tür denetimi henüz hiç çalıştırılmadı:** uygulamanın
  paketleri geliştirme makinesinde kurulu değildi, çekme isteğindeki
  otomatik denetim (`mobile` işi) de GitHub hesabındaki ödeme ya da harcama
  sınırı nedeniyle başlamadı. Telefon ekranları yayına alınmadan önce
  `apps/mobile` içinde `npm ci`, `npm run typecheck` ve `npm test`
  çalıştırılmalı.
- `rls-coverage` ve `privacy` testleri yeni tablolarla birlikte geçer.
