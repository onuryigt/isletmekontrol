# 44. aşama: operasyon denetimi

İşletme sahibi ve bölge sorumlusu şubeleri artık düzenli olarak denetler:
soru bankasındaki ağırlıklı sorulardan bir form kurulur, form bir şubede
belirli bir günde denetim olarak açılır, denetçi soruları telefonda ya da
panelde yanıtlar, puan anında hesaplanır. Kritik bir madde uygunsuzsa puan
ne olursa olsun denetim kalır. Uygunsuz maddeler için şubeye düzeltici görev
(43. aşamanın görevleri) açılır. Rapor şubeleri sıralar, zaman içindeki
gidişatı ve en çok uygunsuz bulunan soruları gösterir.

Özellik çekirdektir; satın alınan bir modül değildir. Menüde
**Operasyon denetimi** grubu olarak, personel ekranında **Denetimlerim**
kartı olarak görünür.

## Yetkiler

| Yetki | Ne yapar |
| --- | --- |
| `INSPECTION_MANAGE` | Kapsamındaki şubelerde denetim planlar, erteler, iptal eder, düzeltici görev açar. İşletme ya da hesap kapsamındaysa soru bankasını ve formları da yönetir, tamamlanan denetimi yeniden açar ve arşivler. |
| `INSPECTION_PERFORM` | Denetim başlatır ve yanıtlar. Şube ya da üstü kapsamda şubedeki her açık denetimi, kendi kapsamında (OWN) yalnızca kendisine atananı yapar. |
| `INSPECTION_VIEW` | Kapsamındaki denetimleri, sonuçları ve raporu görür; tamamlanan ve kalan denetim bildirimlerini alır. |

Hazır rollerde: hesap sahibi hepsi (hesap); işletme müdürü hepsi (işletme);
şube müdürü hepsi (şube); vardiya sorumlusu yalnızca kendisine atanan
denetimi yapar. Yeni hazır rol **Denetçi**: işletme kapsamında denetim yapar
ve görür, işletmeleri ve şubeleri görür, kendi giriş-çıkışını yapar ve izin
ister. Göç, var olan hesaplara da Denetçi rolünü ekler. Yetkiler rol
düzenleme ekranında "Operasyon denetimi" grubunda görünür.

İzin adı `AUDIT_*` değil `INSPECTION_*`: ürünün denetim kaydı (`audit()`)
ile karışmasın diye.

## Soru bankası (P45, `/panel/denetimler/sorular`)

- **Bölümler**: Mutfak, Servis, Kasa gibi başlıklar. Sırası okla değişir.
  İçinde etkin soru olan bölüm arşivlenemez (409 `SECTION_IN_USE`); arşivdeki
  bölüm geri alınır, arşivdeki soru geri alınınca bölümü de geri gelir.
- **Soru**: metin (3–300), denetçiye açıklama, bölüm, yanıt tipi, ağırlık
  (1–100), kritik, fotoğraf kuralı (istenmez / her zaman / uygunsuzsa),
  uygunsuzsa not zorunlu, "uygulanmaz" seçilebilir mi.
- **Yanıt tipleri**:
  - Evet / Hayır: evet tam puan, hayır sıfır.
  - 1–5 puan: puan doğrusal (1 → 0, 5 → tam); 3 ve üstü uygun sayılır.
  - Ölçüm: alt ve üst sınır, birim (ör. 0–4 °C). Aralık verilirse değer
    aralıktaysa uygun ve tam puan; aralık yoksa yalnız kayıt tutulur.
  - Metin: puansız, yalnız kayıt.
  - Uygulanmaz: puana katılmaz.
- Sorular sırayla dizilir, aranır, tipe ve özelliğe (kritik, fotoğraflı,
  hiçbir formda yok) göre süzülür; sütunlara göre sıralanır. Her sorunun kaç
  formda kullanıldığı ve uygunsuzluk oranı görünür.
- **Toplu ekle**: her satır bir soru; baştaki madde işaretleri atılır,
  bankada olan satır atlanır.
- **Arşiv**: silme yoktur. Arşivdeki soru yeni denetimlere girmez; eski
  denetimlerin puanı değişmez (soru denetime kopyalanmıştır). Bankada en çok
  2.000 etkin soru olur.
- Bankayı yalnız işletme ya da hesap kapsamında denetim yöneten kişi
  değiştirir; şube müdürü kendisini puanlayan soruları değiştiremez, görür.

## Formlar (`/panel/denetimler/formlar`)

- Form, bankadan seçilen soruların **sıralı** listesidir (en çok 200 soru).
  Bölüm topluca eklenir, sıra okla değişir. Formun toplam ağırlığı ve kritik
  soru sayısı düzenlerken görünür.
- **Geçme eşiği** (varsayılan %80), **işletmeler** (boşsa hepsi; ürünün şube
  türü olmadığından "şube türüne bağlama" işletme seçimiyle karşılanır),
  **otomatik düzeltici görev** (varsayılan açık) ve **görev süresi** (gün,
  varsayılan 3).
- Kopyala ("… (kopya)"), arşivle (formun planları da durur; açık denetimler
  ve geçmiş sonuçlar kalır), geri al. Tamamlanan denetim sayısı, ortalama
  puan ve son denetim listede görünür.

## Denetim (R5, `/panel/denetimler`, `/panel/denetimler/<kimlik>`)

- **Açma**: şube ve form seçilir; "Şimdi başlat" bugünün denetimini açar ve
  başlatır, "İleri güne planla" gün, bitiş saati ve denetçi ister (şubede
  denetim yönetimi gerekir). Denetim açılırken formun etkin soruları o anki
  halleriyle **kopyalanır**; sonradan soru ya da form değişse bu denetim
  değişmez.
- **Doldurma** (panelde ve telefonda aynı ekran): bölüm bölüm sorular, her
  soruda yanıt düğmeleri, ölçüm alanı, not, kameradan fotoğraf (yanıt başına
  4, denetim başına 120; telefonda küçültülerek yüklenir), yanıtı temizleme.
  İlk yanıt planlı denetimi kendiliğinden başlatır. Üstte **anlık puan**,
  yanıtlanan soru sayısı, uygunsuz ve kritik uygunsuz madde sayısı ve "şu an
  geçiyor / eşiğin altında" durumu görünür.
- **Tamamlama**: onay penceresi ve isteğe bağlı genel not. Yanıtsız soru,
  eksik zorunlu fotoğraf ya da eksik zorunlu not varsa denetim tamamlanmaz
  (400 `INSPECTION_INCOMPLETE`); ekran eksikleri listeler, tıklanan eksik
  soruya kayar.
- **Puan**: kazanılan / olası ağırlık. Geçmek için puanın eşiğe ulaşması
  **ve** hiçbir kritik maddenin uygunsuz olmaması gerekir.
- **Sonuç görünümü**: puan ve önceki denetime göre fark, kazanılan puan,
  uygunsuz ve kritik madde, düzeltici görevler; bölüm puanları; bölüm bölüm
  yanıtlar, notlar, fotoğraflar, "tekrarlayan" uygunsuzluk işareti (önceki
  denetimde de uygunsuzdu) ve her maddenin görev durumu.
- **Düzeltici görev**:
  - Form ayarı açıksa tamamlanınca uygunsuz maddeler için şube ekibine
    **tek görev** açılır; her uygunsuz madde bir kontrol listesi maddesidir
    (kritik olanlar "KRİTİK:" önekiyle, fotoğraf kuralı maddeye taşınır,
    denetçi notu görev açıklamasına yazılır). Kritik uygunsuzluk varsa görev
    acildir. Son gün: denetim gününden görev süresi kadar sonra, şube
    saatiyle 23.59.
  - Elle: sonuç görünümünde uygunsuz maddeden "Görev aç": başlık, kişi (şubede
    çalışanlar) ya da şube ekibi, son gün, acil, tamamlarken fotoğraf. Maddede
    açık görev varken ikincisi açılmaz (409 `TASK_EXISTS`).
- **Planı değiştir** (gün, denetçi), **iptal** (gerekçe ister; silinmez),
  **yeniden aç** (yalnız işletme ya da hesap kapsamındaki yönetici; gerekçe
  ister; açılmış görevler kalır), **arşivle / geri al** (onay ister).
- **Liste**: Tümü / Açık / Geciken / Tamamlanan / İptal edilen / Arşiv
  sekmeleri; şube, form, sonuç (geçti, kaldı, kritik) ve arama süzgeçleri,
  tarih aralığı ve hazır aralıklar adreste tutulur. Toplamlar süzgece göre:
  tamamlanan, ortalama puan, geçme oranı, kritik uygunsuzluk, açık ve geciken
  denetim, açık düzeltici görev. Sütunlara göre sıralanır, satır ayrıntıya
  gider, CSV ve Excel olarak indirilir.
- **Yazdır / PDF** (`/denetim-raporu/<kimlik>`): tek denetimin açık zeminde,
  panel dışında yazdırılabilir dökümü; tarayıcının yazdır penceresiyle PDF'e
  alınır.

## Plan (`/panel/denetimler/plan`)

- Şube + form + sıklık: haftanın günleri ya da ayın günleri (ayda o gün
  yoksa ayın son günü), tamamlanma saati (varsayılan 18.00), denetçi.
- Zamanlayıcı her çalışmada bugünün denetimini açar; ikinci çalışma yeni
  kayıt açmaz (plan + gün tekildir). Plan bugüne düşüyorsa kaydedilir
  kaydedilmez bugünün denetimi açılır.
- Saati geçen açık denetim **gecikti** sayılır; atanmış denetçiye ve şubeyi
  kapsayan denetim yöneticilerine **bir kez** bildirilir. Denetçisi olmayan
  planlı denetim açıldığında şubede çalışan ve denetim yapabilen kişilere
  bildirilir.
- Listede sıradaki gün, açılan, tamamlanan, kaçan denetim sayısı ve son puan
  görünür; plan durdurulur ve yeniden başlatılır (formu arşivdeyse
  başlatılamaz).
- Zamanlayıcı ortam değişkeniyle açılır:
  `INSPECTION_SCHEDULE_INTERVAL_MINUTES` (önerilen 15; boş ya da 0 kapalı;
  yalnızca bir sunucuda açın). `deploy/` örneklerinde 15'tir.

## Rapor (R5, `/panel/denetimler/rapor`)

- Süzgeçler: işletme, şube, form, tarih aralığı (varsayılan son 90 gün, en
  çok 2 yıl). Karşılaştırma bir önceki eşit uzunluktaki dönemledir.
- Özet: ortalama puan ve fark, geçme oranı ve fark, tamamlanan denetim,
  kritik uygunsuzluk ve fark, plana uyum (kaçan, açık, iptal), düzeltici
  görevler (açık, gecikmiş); en iyi ve en düşük şube.
- **Şube karşılaştırması**: sıra, denetim sayısı, ortalama, en düşük / en
  yüksek, geçme oranı, önceki döneme göre fark, kritik, açık görev, son
  denetim (ayrıntıya bağlantı).
- **Eğilim**: 92 güne kadar haftalık, daha uzunsa aylık; dönem başına
  ortalama, geçme oranı, kritik ve şube şube puan.
- **Bölümler ve şubeler**: her bölümün genel ve şube başına puanı.
- **En çok uygunsuz bulunan sorular**: uygunsuz / yanıtlanan, oran, kaç
  şubede uygunsuz, son uygunsuz gün.
- Her tablo CSV ve Excel olarak indirilir (`/inspections/report/export?table=`).

## Telefonda denetim (`/m/denetimler`)

- Personel ana ekranında `INSPECTION_PERFORM` olana **Denetimlerim** kartı.
- Açık denetimler (atanmış ya da şubede açık), son tamamlananlar, "Denetim
  başlat" (şube ve form). Denetim ekranı paneldekiyle aynı doldurma
  bileşenidir; fotoğraf doğrudan kamerayla çekilir.
- Bildirimler: atanan denetim, gecikme, tamamlanan ve kalan denetim
  bildirimleri panelde denetim ayrıntısına, personel ekranında telefondaki
  denetime götürür. Bildirim tercihlerinde "Operasyon denetimleri" kategorisi.

## Uçlar

| Uç | Açıklama |
| --- | --- |
| `GET /inspections/meta` | Yanıt tipleri, fotoğraf kuralları, kişinin yapabildikleri, şubeler ve işletmeler. |
| `GET /inspections/auditors?branchId=` | Şubede denetim yapabilecek kişiler. |
| `GET/POST /inspections/sections`, `PATCH /inspections/sections/:id`, `POST …/archive`, `…/restore`, `POST /inspections/sections/reorder` | Bölümler. |
| `GET/POST /inspections/questions`, `POST /inspections/questions/bulk`, `PATCH /inspections/questions/:id`, `POST …/archive`, `…/restore`, `POST /inspections/questions/reorder` | Soru bankası. |
| `GET/POST /inspections/forms`, `GET/PATCH /inspections/forms/:id`, `POST …/duplicate`, `…/archive`, `…/restore` | Formlar. |
| `GET/POST /inspections/schedules`, `PATCH /inspections/schedules/:id`, `POST …/archive`, `…/restore` | Plan. |
| `GET /inspections`, `GET /inspections/export?format=csv\|xlsx` | Liste ve toplamlar, dışa aktarma. |
| `GET /inspections/my` | Telefon: açık ve son denetimler, başlatılabilecek şube ve formlar. |
| `POST /inspections` | Denetim aç (`start: true` ile hemen başlat). |
| `GET/PATCH /inspections/:id`, `POST /inspections/:id/start` | Ayrıntı (anlık puan, bölümler, önceki denetim, yanıtlar), plan değişikliği, başlatma. |
| `PATCH /inspections/:id/answers/:answerId` | Yanıt, not, uygulanmaz ya da temizleme. |
| `POST /inspections/:id/answers/:answerId/photos`, `GET/DELETE /inspections/:id/photos/:photoId` | Fotoğraf. |
| `GET /inspections/:id/people` | Düzeltici görev verilebilecek şube çalışanları. |
| `POST /inspections/:id/answers/:answerId/task` | Elle düzeltici görev. |
| `POST /inspections/:id/complete`, `…/reopen`, `…/cancel`, `…/archive`, `…/restore` | Tamamlama, yeniden açma, iptal, arşiv. |
| `GET /inspections/report`, `GET /inspections/report/export?table=&format=` | Rapor ve tablolarının dışa aktarımı. |

## Veri

Yeni tablolar: `inspection_sections`, `inspection_questions`,
`inspection_forms`, `inspection_schedules`, `inspections`,
`inspection_answers`, `inspection_photos` (göç
`20270120000000_inspections`). Hepsinde `account_id`, satır düzeyi güvenlik
açık ve zorunlu (`tenant_isolation`), hepsi Prisma hesap filtresinde
(`TENANT_MODELS`) ve kişisel veri dökümünde (`inspections` anahtarı;
fotoğrafların dosya yolu dökülmez). Zamanlayıcı hesapları
`inspection_schedule_account_ids()` (SECURITY DEFINER) ile bulur.
Yanıtta sorunun metni, tipi, ağırlığı ve kuralları kopya olarak durur;
düzeltici görev bağlantısı görev silinirse boşalır. Fotoğraflar görev
fotoğraflarıyla aynı yükleme kökünde,
`<hesap>/inspections/<denetim>/` altında durur.

## Kardo ile karşılaştırma

`site-semasi-eslesme.md` satırları 149–151 bu aşamada **var** olur:

| Kardo | Bizde |
| --- | --- |
| Anket Soruları (`/staff/restaurant-questionnaires`) | Soru bankası `/panel/denetimler/sorular`: bölüm, dört yanıt tipi, ağırlık, kritik, fotoğraf ve not kuralı, toplu ekleme, süzgeç ve sıralama, kullanım ve uygunsuzluk oranı, arşiv. |
| Operasyon Anketleri (`/staff/questionnaires`) | Denetimler `/panel/denetimler`: şube ve form seçerek açma ya da ileri güne planlama, sekmeler, süzgeçler, toplamlar, CSV / Excel; ayrıca plan, formlar ve şube karşılaştırmalı rapor. |
| Anket Detayı (`/staff/questionnaires/<kimlik>`) | Denetim ayrıntısı `/panel/denetimler/<kimlik>` ve telefonda `/m/denetimler/<kimlik>`: anlık puan, bölümler, not ve fotoğraf, kritik madde, düzeltici görev, önceki denetimle fark, yazdırılabilir döküm. |

Kardo'da yeni anket tek tıkla, şube ve form seçmeden açılıyor; soruların
oturuma ne zaman kopyalandığı belirsiz. Bizde denetim şubeye ve forma
bağlıdır ve sorular açılırken kopyalanır. Kardo'da soru yanıtlama akışı
görülemedi: doldurma ekranı, eksik kontrolü, anlık puan ve tamamlama akışı
"Kardo'da görülemedi" kapsamında kendi tasarımımızdır. Kardo'daki sürükle
bırak sıralama bizde ok düğmeleriyle yapılır (klavye ve telefonda da çalışır).

## Kararlar ve varsayımlar

- **Adlandırma:** model ve izinler `Inspection*` / `INSPECTION_*`; API yolu
  `/inspections`, web yolları `/panel/denetimler` ve `/m/denetimler`.
- **Kütüphane hesap düzeyinde:** bölüm, soru ve form hesabındır; yönetimi
  işletme ya da hesap kapsamında `INSPECTION_MANAGE` ister. Şube müdürü
  kendisini puanlayan soruları değiştiremez.
- **Şube türü yok:** Kardo'daki "şube türüne bağlama" ürünümüzde şube türü
  olmadığından formun işletme seçimiyle karşılandı.
- **Puanlama:** 1–5 doğrusal, eşik 3; ölçüm yalnız aralık verilirse puanlanır;
  metin ve uygulanmaz puana katılmaz; kritik uygunsuzluk denetimi her
  durumda kaldırır; varsayılan eşik %80.
- **Kopya:** soru alanları denetim açılırken yanıta kopyalanır; arşiv ve
  düzenleme geçmişi bozmaz.
- **İlk yanıt başlatır:** planlı denetimde ayrıca "Başlat" gerekmez.
- **Otomatik görev:** uygunsuz maddeler için madde başına ayrı görev yerine
  tek ekip görevi ve kontrol listesi (şubeye tek iş, madde madde takip).
  Elle görev maddeye bağlıdır; açık görev varken ikincisi açılmaz.
- **Yeniden açma ve arşiv** tamamlanmış sonucu değiştirdiği için yalnız
  işletme ya da hesap kapsamındaki yöneticiye açıktır; iptal ve plan
  değişikliği şube kapsamında yapılabilir.
- **Vardiya sorumlusu** (`INSPECTION_PERFORM` OWN) yalnızca kendisine atanmış
  denetimi yapar; atamasız planlı denetim şube ve üstü kapsamdakilere açıktır.
- **Zamanlayıcı** varsayılan kapalıdır (testler için); `deploy/` örneklerinde
  15 dakika. Gecikme bildirimi denetim başına bir kez gider.
- **Rapor dönemi** 92 güne kadar haftalık, üstü aylık; karşılaştırma önceki
  eşit uzunluktaki dönem. Rapor rozetlerinde renk sınırları %80 ve %60'tır
  (formların eşiği farklı olabileceğinden yalnız görsel ipucu).
- **PDF:** sunucuda PDF üretilmez; yazdırılabilir sayfa tarayıcıda PDF'e
  alınır (belge onay kaydı ve vardiya listesiyle aynı yol). Excel ve CSV
  mevcut yardımcılarla.
- **Menü:** "Operasyon denetimi" grubu; Denetimler, rapor (görme ya da
  yönetme), plan, formlar ve soru bankası (yönetme). Formlar ve soru bankası
  sekmelerden herkes için okunur.
- **Mobil (Expo):** ekran eklenmedi; uygulamanın bağımlılıkları bu ortamda
  kurulu olmadığından derlenip denenemezdi. Telefonda denetim personel
  web uygulamasında (`/m/denetimler`) eksiksiz çalışır.
- **Demo verisi:** `apps/api/src/demo/` başka bir çalışmanın alanında
  olduğundan dokunulmadı. Öneri: demo hesaba "Mutfak hijyeni", "Servis" ve
  "Kasa" bölümlerinde 12 soru, "Haftalık şube denetimi" formu, iki şubeye
  haftalık plan ve son 8 haftaya yayılmış tamamlanmış denetimler (biri kritik
  uygunsuzlukla kalmış, bir düzeltici görev açık).

## Testler

- API birim: `src/inspections/inspection.spec.ts` (puanlama, özet, geçme
  kuralı, plan kuralları, rapor yardımcıları).
- API uçtan uca: `test/inspections.e2e-spec.ts` (hazır roller ve yetkiler,
  soru bankası ve formlar, denetim akışı, eksik kontrolü, fotoğraf ve not,
  otomatik ve elle düzeltici görev, görev verilebilecek kişiler, yeniden
  açma, iptal ve arşiv, liste toplamları, CSV ve Excel, rapor sıralaması ve
  kapsamı, arşivin geçmişe etkisi, plan üretiminin tekrar güvenliği ve tek
  gecikme bildirimi, hesaplar arası yalıtım, kişisel veri dökümü).
  `test/api.e2e-spec.ts` hazır rol listesini Denetçi ile doğrular.
- Web: `src/pages/panel/inspections/inspections.test.tsx` (liste süzgeçleri
  ve adres, yeni denetim, yanıt kaydı ve eksik listesi, düzeltici görev,
  gerekçeli yeniden açma, soru formu doğrulaması, arşiv onayları, haftalık
  plan, rapor, telefonda denetim ve atanmamış denetim).
