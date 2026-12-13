# 46. aşama: personel ödemeleri, tahmini maaş ve PDF çıktıları

Bu aşamayla işletme, personeline ne borçlu olduğunu ve ne ödediğini kişi kişi
tutar; ayın maaşını puantajdan tahmin eder; puantaj cetvelini, maaş özetini ve
İK raporunu PDF olarak alır. Zincir artık baştan sona kapalıdır (R1):

> personel kartı → rol → vardiya → QR ile giriş-çıkış → puantaj → tahmini
> maaş → hak ediş → ödeme → kişi kartındaki "Ödemeler" sekmesi

Özellik çekirdektedir (modül değildir) ve var olan ücret izinlerine bağlıdır:
ücreti göremeyen kişi bu ekranları, menü girişlerini ve kişi kartındaki
sekmeyi hiç görmez.

## Yetkiler

| Yetki | Ne yapar |
| --- | --- |
| `PAYROLL_VIEW` | Personel ödemelerini, kişi bakiyelerini, tahmini maaşı ve maaş PDF'lerini görür; kişi kartında "Ödemeler" sekmesi açılır. Kapsam hesap, işletme ya da şube olabilir: şube kapsamlı kişi yalnızca o şubede çalışanların kayıtlarını görür. |
| `PAYROLL_MANAGE` | Hak ediş ve ödeme ekler, düzeltir, siler, geri alır; belge ekler ve kaldırır; tahmini maaşı hak ediş olarak yazar. Kapsamı hesap ya da işletmedir (var olan kural: ücret yönetimi şubeye verilemez). |
| `REPORT_VIEW` | İK raporunu (JSON ve PDF) alır. Ücret bölümü yalnızca `PAYROLL_VIEW` de varsa eklenir. |

Etiketler güncellendi: `PAYROLL_VIEW` "Personel ücretlerini, maliyetini,
ödemelerini ve tahmini maaşı gör"; `PAYROLL_MANAGE` "Personel ücretlerini,
hak ediş ve ödemelerini gir ve değiştir". Hazır rollerde yalnızca hesap sahibi
bu izinlere sahiptir (değişmedi).

## Personel ödemeleri (P33)

Sayfa: **Personel › Personel ödemeleri** (`/panel/personel-odemeleri`).

- **Tek defter:** her satır ya **hak ediş** (işletmenin kişiye borcu) ya da
  **ödeme**dir. Kalem: maaş, prim, BES, fazla mesai, avans, yol, diğer.
  **Kalan = hak ediş − ödeme**; eksiye düşerse "fazla ödendi" yazılır.
- **Kayıt alanları:** kişi, tür, kalem, tutar, tarih, isteğe bağlı dönem
  (başı ve sonu birlikte), ödemede ödeme şekli (nakit, havale / EFT, kart,
  diğer) ve banka, açıklama, en çok 3 belge (dekont, makbuz, bordro; JPG,
  PNG, WEBP, PDF). Belge hak edişe de eklenebilir.
- **Banka önerisi:** yeni ödemede banka adı kişinin özlük kartındaki
  bankadan (39. aşama) gelir, değiştirilebilir; yaygın bankalar öneri
  listesindedir.
- **Liste:** tarih aralığı ve hazır aralıklar (bu hafta, geçen hafta, bu ay,
  geçen ay, son 30 gün, bu yıl, bütün kayıtlar), işletme, kişi, tür, kalem,
  ödeme şekli ve arama (kişi, açıklama, banka). Süzgeçler adreste durur
  (`?kisi=…&kalem=…&from=…`), "Süzgeçleri temizle" hepsini kaldırır. Tarih,
  kişi, kalem ve tutara göre sıralanır. Üstte toplam hak ediş, toplam ödeme
  ve kalan; altında kaleme göre döküm. CSV ve Excel indirilir. Liste en çok
  2000 satır gösterir, fazlası için dışa aktarma önerilir.
- **Kişi bakiyeleri** görünümü: kişi başına hak ediş, ödeme, kalan, son
  ödeme günü ve toplam satırı; "bu güne kadar" tarihi ve "ayrılanları da
  göster" seçeneği. Satırdaki "Kayıtlar" o kişinin süzülmüş listesini açar.
- **Silinenler** sekmesi: silme yumuşaktır, silinen kayıt silen kişi ve
  zamanla burada durur ve "Geri al" ile döner. Silme her zaman onay ister.
- **Düzeltme ve silme** denetim kaydına yazılır (`staff_payment.*`);
  tutarlar denetim kaydına yazılmaz.
- **Kendi kaydı:** hesap sahibi dışında kimse kendi adına hak ediş ya da
  ödeme giremez, düzeltemez, silemez.
- **Kişi kartı:** "Ödemeler" sekmesi (`?sekme=odemeler`) kalan bakiyeyi,
  son ödemeyi, bankayı ve maaş gününü gösterir; altında aynı liste kişiye
  süzülü durur (ekleme, düzeltme, belge, silme dahil). "Personel
  ödemelerinde aç" tam sayfayı `?kisi=` ile açar.

### Prim hak edişleri (35. aşamaya bağlantı)

Prim sonucunda "ödendi" işaretlenen her kişi için deftere kendiliğinden
**Prim** kalemli bir hak ediş yazılır (dönem ve plan adıyla, kaynak "Prim").
İşaret kaldırılırsa hak ediş de silinir; yeniden işaretlenirse aynı kayıt geri
gelir (çift kayıt oluşmaz). Geçişte, daha önce ödendi işaretlenmiş primler
için de hak ediş kayıtları bir kez oluşturulur.

## Tahmini maaş (P34)

Sayfa: **Personel › Tahmini maaş** (`/panel/tahmini-maas`).

**Tahmindir, resmi bordro değildir.** Vergi, SGK primi ve yasal kesintiler
hesaplanmaz; tutar, ücret kaydına (8. aşama) girilen tutar üzerinden çıkar.
Ücret kaydı işverene toplam maliyet olarak girildiyse sonuç da öyledir.

Girdi puantajdır (30. aşama): her günün durumu (çalıştı, izinli, devamsız,
resmi tatil, hafta tatili), net ve olağan çalışma, sınırı aşan süre, tatilde
çalışma; planlı vardiya süresi ve 41. aşamanın onaylı fazla mesaisi.

- **Aylık ücret:** her gün aylık ücretin o ayın gün sayısına bölünen payı
  kadar taban yazılır (ay içinde ücret değişirse o gün geçerli olan).
  Devamsız gün ve ücretsiz izin günü bu pay kadar kesilir. Hafta tatili,
  resmi tatil ve ücretli izin maaşa dahildir.
- **Saatlik ücret:** olağan süre × saat ücreti. Ücretli izin günü ile o hafta
  en az bir gün çalışılmışsa hafta tatili ve çalışılmayan resmi tatil, günlük
  olağan süre kadar ödenir.
- **Fazla mesai:** süre × saat ücreti × fazla mesai katsayısı (aylıkta saat
  ücreti = aylık / aylık saat). Kaynak seçilir: **onaylı fazla mesai**
  (varsayılan), **puantajda sınırı aşan süre** ya da **hariç**.
- **Tatilde çalışma:** hafta tatilinde ve resmi tatilde çalışılan süre,
  puantaj ayarındaki katsayıyla eklenir (aylık ücrette maaşın üstüne).
- O gün geçerli ücret kaydı olmayan gün, işe girişten önceki ve ayrılıştan
  sonraki günler tutara girmez; uyarı olarak görünür.
- **Ekran:** ay (önceki / sonraki), işletme, şube, fazla mesai kaynağı (hepsi
  adreste); toplam, taban, fazla mesai ve ekler, kesintiler; kişi satırında
  ücret, çalışma, kesinti, ekler, tahmini toplam, dönemde ödenen ve avans,
  uyarılar ("Ücret kaydı yok", "Dönem içinde ücret değişti", "çıkışı
  yapılmamış kayıt", "Onay bekleyen fazla mesai var"). "Nasıl hesaplanıyor?"
  açıklaması işletmenin katsayılarını da yazar.
- **Kişi dökümü** yan panelde: kalem kalem tutar, gün gün döküm (durum, net
  süre, fazla mesai, günün tutarı, kısa not), dönemdeki hak ediş ve ödemeler,
  "Döküm PDF".
- **Hak ediş olarak ekle** (onaylı): her kişinin tahmini, **Maaş** ve
  **Fazla mesai** kalemlerinde hak ediş olarak deftere yazılır (kaynak
  "Tahmini maaş", dönem ayın kendisi). Aynı ay için daha önce eklenmiş kayıt
  atlanır, silinmiş olan güncel tutarla geri gelir. Ücret kaydı olmayan,
  tutarı sıfır olan, yetki alanı dışındaki ve kendisi olan kişi gerekçesiyle
  atlanır ve sonuçta listelenir.
- CSV, Excel ve PDF indirilir.

## PDF çıktıları (P35)

| Çıktı | Nereden | İzin |
| --- | --- | --- |
| **Puantaj cetveli** | Puantaj sayfası, "Puantaj cetveli PDF" (`GET /timesheet?format=pdf`) | `REPORT_VIEW` |
| **Tahmini maaş özeti** | Tahmini maaş sayfası, "PDF" (`GET /pay-estimates?format=pdf`) | `PAYROLL_VIEW` |
| **Kişi maaş dökümü** | Tahmini maaş, kişi dökümü (`GET /pay-estimates/:id?format=pdf`) | `PAYROLL_VIEW` |
| **İK raporu** | Raporlar sayfası, "İK raporu (PDF)" (`GET /reports/hr?format=pdf`) | `REPORT_VIEW` (ücret bölümü `PAYROLL_VIEW` ile) |

- Puantaj cetveli yatay A4'tür: 31 günlük bloklar halinde kişi × gün ızgarası,
  işaret açıklaması, kişi özeti (çalışılan gün, net, fazla mesai, izin,
  devamsızlık), puantaj ayarları, dönemdeki resmi tatiller ve imza alanları.
- Maaş özeti ve kişi dökümünün her sayfasında "Tahmindir, resmi bordro
  değildir" yazar; dökümde "Nasıl hesaplandı?" bölümü vardır.
- İK raporu: kişi başına çalışma, devam (geç kalma 5 dakika toleransla),
  izin, devamsızlık; dönemde işe girenler ve ayrılanlar; ücret izni varsa
  tahmini maaş ve dönem ödemeleri. Ayrılış nedeni rapora konmaz. Aralık en
  çok 62 gündür (puantaj sınırı).
- Bütün PDF'ler Türkçe karakterli yazı tipiyle (Inter, OFL lisanslı, depoda)
  üretilir; sayfa altında "Sayfa i / n" ve oluşturulma zamanı bulunur.
  Dosya adları Türkçe karakter içermez (`puantaj-cetveli_…`, `tahmini-maas_…`,
  `maas-dokumu_<kişi>_…`, `ik-raporu_…`).
- Her indirme denetim kaydına `report.exported` olarak yazılır.

## Kararlar ve varsayımlar

- **Tek defter, iki tür:** hak ediş ve ödeme aynı tabloda (`staff_ledger_entries`);
  bakiye her zaman hesaplanır, saklanmaz. Yuvarlama ve senkron sorunu yok.
- **Tutarlar kuruş** (tam sayı). API kuruş alır ve verir; ekran TL yazar.
  Tek kayıt en çok 10.000.000 TL.
- **Gider olarak yazılmaz:** personel ödemesi Gider ve kasa modülüne (47.
  aşama) gider kaydı açmaz. Gerekçe: 47. aşamanın tahmini kâr raporu personel
  maliyetini zaten puantaj ve ücretten düşüyor; ödeme gider olarak da yazılsa
  maliyet iki kez sayılırdı. Ayrıca ödemeler modül kapalıyken de tutulabilmeli.
  Sınırlama: kasadan elden verilen avans kasa kapanışında kendiliğinden
  görünmez; gerekirse kasa kapanışında ayrıca kasadan gider olarak girilir.
- **Kaynaklı kayıtlar:** prim ve tahmini maaştan gelen kayıtlar `sourceKey`
  ile tekildir (`bonus:<ödeme>`, `estimate:<kişi>:<başı>:<sonu>:salary|overtime`).
  Elle düzeltilebilirler; düzeltme kaynağı değiştirmez.
- **Tahmin işletme başınadır** (puantaj gibi); kişi birden çok işletmede
  çalışıyorsa her işletmenin ekranında o işletmenin günleriyle görünür.
- **Fazla mesai varsayılanı onaylı kayıtlardır**: onaylanmamış süre ücrete
  girmez, "Onay bekleyen fazla mesai var" uyarısı çıkar.
- **Ücretli izin türleri varsayılanı:** yıllık, mazeret ve diğer ücretli;
  ücretsiz izin ve rapor (SGK ödediği için) aylık ücretten kesilir.
- **Günlük olağan süre:** puantajın günlük sınırı, yoksa haftalık sınırın
  altıda biri (45 saat → 7,5 saat), o da yoksa 7,5 saat.
- **40. aşamaya takılma noktası:** çalışma koşulları (günlük olağan süre,
  hangi izin ücretli, tatil ücreti) tek işlevden okunur:
  `ConditionsFor` (`apps/api/src/staff-payments/pay-estimate.ts`) ve
  `PayEstimatesService.conditionsFor`. 40. aşamanın kişiye özel çalışma
  koşulları ve izin türlerinin ücretli/ücretsiz ayarı geldiğinde yalnızca
  bu işlev değiştirilir; hesap ve ekran aynı kalır. Bu aşama 40. aşamaya
  bağımlı değildir.
- **Kendi kaydı engeli:** sahip dışında kimse kendine hak ediş ya da ödeme
  yazamaz (tahmini maaşı eklerken de kendisi atlanır).
- **Denetimde tutar yok:** denetim kaydı kim, ne zaman, hangi kayıt bilgisini
  tutar; tutarlar ücret izni olmayan denetim okuyucularına sızmasın diye
  yazılmaz.
- **Personelin kendi görünümü ve bildirim yok:** çalışan kendi ödemelerini bu
  aşamada görmez, ödeme yapılınca bildirim gitmez (ileride ayrı iş).
- **İK raporu** `REPORT_VIEW` ile alınır (puantaj ve raporlarla aynı kapsam);
  ücret bölümü yalnızca `PAYROLL_VIEW` de varsa eklenir. Ayrılış nedeni
  hassas olduğu için rapora konmaz.
- **PDF kütüphanesi:** depoda PDF kütüphanesi yoktu; `pdfkit` **0.20.2** (tam
  sürüm) eklendi, türleri için `@types/pdfkit` 0.17.7. 0.21 sürümü ESM-only
  `fontkit` 3'e bağlı olduğu için Jest'te yüklenemiyor; 0.20.2 aynı API'yi
  CommonJS ile sağlıyor. Türkçe karakter için Inter yazı tipi (OFL)
  `apps/api/assets/fonts` altına kondu ve API imajına kopyalanıyor
  (`deploy/api.Dockerfile`). `PDF_FONT_DIR` ile başka klasör verilebilir.
- **Kişi ve tür süzgeci tek seçimlidir** (adreste sade kalsın diye); birden
  çok kişi için kişi bakiyeleri görünümü ya da dışa aktarma kullanılır.
- **Kardo'da görülemedi:** rakipte kayıt olmadığı için liste sütunları,
  doğrulama iletileri ve kişi bakiye görünümü görülemedi; bunlar kendi
  tasarımımızla yapıldı. Rakipte belge yalnızca ödemeye eklenebiliyor ve
  yalnızca nakit ile havale var; bizde belge her iki türe de eklenir, kart ve
  diğer de vardır, silme onaylıdır ve geri alınabilir.
- **Site şeması eşleşmesi:** "Personel Ödemeleri" (`/accounting/shop-accountings`)
  → `/panel/personel-odemeleri`, **var**; "↳ filtreli görünüm" → aynı sayfa
  `?kisi=…` ve kişi kartındaki "Ödemeler" sekmesi, **var**; "Yeni Borç / Yeni
  Ödeme (personel)" penceresi → "Hak ediş ekle" / "Ödeme ekle" penceresi,
  **var**.
- **Örnek veri:** demo verisi başka bir işte yürütüldüğü için dokunulmadı.
  Öneri: örnek hesapta son iki ay için ödendi işaretli prim (hak edişi
  kendiliğinden gelir), her çalışana ayın son günü "Maaş" hak edişi, ayın
  5'inde havale ile maaş ödemesi ve bir iki "Avans" ödemesi; tahmini maaşın
  "Hak ediş olarak ekle" düğmesi de aynı tutarları üretebilir.

## Uçlar

| Uç | Ne yapar | İzin |
| --- | --- | --- |
| `GET /staff-payments` | Liste, toplamlar, kaleme göre döküm, kişi seçenekleri (`format=csv|xlsx`) | `PAYROLL_VIEW` |
| `GET /staff-payments/balances` | Kişi bakiyeleri (`to`, `businessId`, `branchId`, `includeLeft`) | `PAYROLL_VIEW` |
| `GET /staff-payments/people/:membershipId` | Kişi kartı özeti: bakiye, son ödeme, banka, maaş günü | `PAYROLL_VIEW` |
| `POST /staff-payments` | Hak ediş ya da ödeme ekler | `PAYROLL_MANAGE` |
| `PATCH /staff-payments/:id` | Düzeltir | `PAYROLL_MANAGE` |
| `DELETE /staff-payments/:id`, `POST /staff-payments/:id/restore` | Siler (yumuşak), geri alır | `PAYROLL_MANAGE` |
| `POST /staff-payments/:id/documents` | Belge ekler (`file`, en çok 3) | `PAYROLL_MANAGE` |
| `GET /staff-payments/documents/:id`, `DELETE /staff-payments/documents/:id` | Belgeyi indirir, kaldırır | `PAYROLL_VIEW`, `PAYROLL_MANAGE` |
| `GET /pay-estimates` | Tahmini maaş özeti (`month` ya da `from`/`to`, `businessId`, `branchId`, `overtimeMode`, `format=csv|xlsx|pdf`) | `PAYROLL_VIEW` |
| `GET /pay-estimates/:membershipId` | Kişi dökümü ve dönem kayıtları (`format=pdf`) | `PAYROLL_VIEW` |
| `POST /pay-estimates/accrue` | Tahmini hak ediş olarak yazar (`membershipIds`, `entryDate` isteğe bağlı) | `PAYROLL_MANAGE` |
| `GET /reports/hr` | İK raporu (`format=pdf`) | `REPORT_VIEW` |
| `GET /timesheet?format=pdf` | Puantaj cetveli | `REPORT_VIEW` |

## Veri

- `staff_ledger_entries`, `staff_ledger_documents`: `account_id`, ENABLE +
  FORCE RLS ve `tenant_isolation` ilkesi; `TENANT_MODELS` kaydında; hesap
  verisi dökümüne (KVKK) eklendi (belgenin depolama anahtarı hariç).
- Geçiş `20270122000000_staff_payments`: tablolar, kısıtlar, RLS ve ödendi
  işaretli primlerden hak ediş kayıtları.

## Testler

- Birim: `pay-estimate.spec.ts` (aylık ve saatlik hesap, kesinti, ücret
  değişimi, onaylı ve bekleyen fazla mesai, ücretli izin ve tatil, çalışma
  koşulları işlevi), `pdf.spec.ts` (biçimler, gömülü yazı tipi ve her
  sayfada başlık, 31 günden uzun puantajın bloklara bölünmesi).
- API uçtan uca: `test/staff-payments.e2e-spec.ts` (defter, süzgeçler,
  doğrulama, bakiyeler, düzeltme / silme / geri alma, belgeler, dışa aktarma,
  prim bağlantısı, tahmin hesabı, kişi dökümü, hak ediş olarak ekleme ve
  tekrarında atlama, fazla mesai kaynağı, PDF'ler, İK raporu ücret bölümü,
  izinler, şube kapsamlı görme, kendi kaydı engeli, kişi kartı sekmesi, ikinci
  hesabın kayıtları okuyamaması ve değiştirememesi, veri dökümü).
  `personnel` testi yeni "Ödemeler" sekmesini bekler; `rls-coverage` ve
  `privacy` yeni tabloları kapsar.
- Web: `pages/panel/staffPayments/staffPayments.test.tsx` (adresteki
  süzgeçler, sıralama, süzgeç temizleme, ödeme ekleme ve kuruş, banka önerisi,
  dönem doğrulaması, silme onayı ve geri alma, kişi bakiyeleri, izinsiz
  yönlendirme, tahmini maaş ve hak ediş ekleme, kişi dökümü ve PDF, kişi
  kartı sekmesi).
