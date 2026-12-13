# 55. aşama: e-Belge, fatura eşleşmeleri, belgeden okuma, sadakat

Bu aşama gelen e-Faturaları uygulamaya alır, fatura satırlarını stok
kartlarına kalıcı olarak eşler, faturayı belgeden doldurmayı sağlar ve
müşterinin geri gelmesi için yeni bir **Sadakat** (`LOYALTY`) modülü ekler.

- **e-Belge** ve **fatura satırı eşleşmeleri**, **Gider ve kasa** (`FINANCE`)
  modülünün içindedir; yeni modül ya da ayrı fiyat yoktur. Satır
  eşleşmeleri ayrıca **Stok** (`STOCK`) modülünü ister.
- **Sadakat** yeni, ücretli bir modüldür: varsayılan kapalıdır, denemede
  denenebilir, abonelikte satın alınmadıysa kilitlidir
  (`docs/ucretli-moduller.md`). Kapalıyken bütün sadakat uçları
  `403 MODULE_DISABLED` döner, menüde görünmez; hesabı yöneten kişi menüde
  kilitli modülü görür.

İlişki kuralları korunur: gelen e-Fatura **taslak** alış faturasına dönüşür;
taslak stoğa, maliyete ve hiçbir bakiyeye dokunmaz, etkisi onayda oluşur.
Gelen e-Fatura silinmez, "yok say" ile kenara alınır ve geri alınır.

## Ne yapıldı

### e-Belge (`/panel/finans/e-belge`)

- **Entegratör ayarları** (işletme başına): entegratör seçimi, kullanıcı adı,
  parola ya da API anahtarı. Parola `EINVOICE_SECRET_KEY` (yoksa
  `JWT_SECRET`) ile AES-256-GCM şifrelenip saklanır; hiçbir yanıtta, kayıtta
  ya da dışa aktarımda görünmez, yalnızca son iki karakterin ipucu döner.
  "Bağlantıyı dene" sonucu ve nedeni ekranda ve ayarda kalır.
- **Ödeme şekli eşlemesi:** faturadaki ödeme şekli (UBL `PaymentMeansCode`
  ya da serbest metin) bir ödeme türüne eşlenir; aktarırken istenirse
  ödemesi de **taslak** ödeme belgesi olarak eklenir.
- **Gelen e-Faturalar:** "Yenile" entegratörden yeni belgeleri çeker (aynı
  ETTN ikinci kez yazılmaz; başka VKN'ye kesilmiş belge alınmaz) ve yeni
  belge gelince fatura yetkililerine bildirim gider. Entegratör yoksa
  **UBL-TR XML dosyası yüklenerek** alınır; bu yol sağlayıcısız, gerçekten
  çalışır. Liste durum sekmeleri (aktarılmamış, aktarılmış, yok sayılan,
  tümü) ve sayıları, gönderen, VKN, tedarikçi ve tarih süzgeçleriyle gelir;
  süzgeçler adreste durur. XML indirilir.
- **Aktarma:** satırdan taslak alış faturası açılır. Tedarikçi VKN ile
  bulunur; yoksa VKN ile yeni kart açmak ya da başka tedarikçi seçmek
  önerilir. Stok açıksa şubenin ilk deposu önerilir; eşleşmeler uygulanır,
  tek adaylı öneriler işaretlenerek kabul edilir. Fatura toplamıyla belge
  toplamı arasındaki kuruş farkı yuvarlamaya yazılır.

### Fatura satırı eşleşmeleri (`/panel/finans/fatura-eslesmeleri`)

- Kalıcı kural: tedarikçi VKN (boş: bütün tedarikçiler) + satır metni,
  barkod ya da tedarikçinin stok kodu → stok kartı, birim ve **çarpan**
  (ör. "Un 25 kg" çuvalı = 25 kg). Öncelik barkod, sonra stok kodu, sonra
  satır metnidir; tedarikçiye özel kural genel kuraldan önce gelir.
- "Yalnızca eşlenmemiş" görünümü gelen e-Faturalardaki ve alış
  faturalarındaki eşlenmemiş satırları sayısıyla listeler; tek aday varsa
  öneri gösterir, "Öneriyle eşle" formu doldurur.
- Eşleşme gelen e-Faturada ve fatura formunda kendiliğinden uygulanır
  ("Eşleşmeleri uygula" düğmesi ve depo seçilince). Çarpan miktarı çarpar,
  birim fiyatı böler; tutar değişmez.
- Alış faturası onaylanınca, formda elle seçilen stok kartları satır
  metniyle **öğrenilir** (kaynak "öğrenildi").
- Kurallar arşivlenir ve geri alınır; silinmez.

### Tam sayfa fatura formu ve belgeden okuma

- `/panel/finans/faturalar/yeni?tur=alis|satis` ve
  `/panel/finans/faturalar/:id/duzenle`: mevcut fatura penceresi sayfa
  kipinde açılır; kaydedince belge açılır. Faturalar sayfasında
  "Tam sayfa alış faturası" bağlantısı vardır.
- Sayfa kipinde yazılanlar tarayıcıda taslak olarak tutulur; sayfa yeniden
  açılınca "Geri yükle" önerilir, çıkarken uyarılır.
- Yeni alış faturasında **"XML'den aktar"**: dosya e-Belge'ye yüklenir, form
  doldurulur, kayıttan sonra fatura o e-Fatura kaydına bağlanır. Daha önce
  aktarılmış bir e-Fatura ise uyarılır.
- **"Belgeden oku"**: görsel ya da PDF `InvoiceReader` arayüzüyle okunur,
  form doldurulur, belge faturaya ek olarak eklenir. Kullanıcı kaydetmeden
  hiçbir kalem yazılmaz. Okuyucu bağlı değilse düğme kapalıdır ve
  "Belge okuyucu bağlı değil" yazar. XML her zaman yerel okuyucuyla okunur.
- Fatura ayrıntısında, e-Faturadan gelen belgenin "e-Fatura" satırı kayda
  bağlantı verir.

### Sadakat (`LOYALTY` modülü)

- **Program** (işletme başına bir): damga kartı (n uygun alışverişte bir
  ödül), para puan (harcamanın yüzdesi, kuruş olarak) ya da yüzde indirim
  (en çok tutar ve günlük, haftalık, aylık ya da sınırsız kullanım). En az
  harcama, süre dolumu (son hareketten gün), kart kodu biçimi (QR ya da
  barkod) ve kart başlığı. Program kapalıyken puan verilmez.
- **Üyeler:** ad, isteğe bağlı cep telefonu, **zorunlu açık rıza** (tarih
  saklanır), kart kodu, isteğe bağlı müşteri cari kartı ve not. Telefon
  işletmede tekildir. Arşivlenir, geri alınır; **silinince anonimleşir**
  (ad, telefon ve not silinir, hareketler kalır).
- **Hareketler:** kazanım, kullanım, düzeltme (gerekçeyle) ve süre dolumu.
  Fiş iptal edilince o fişten gelen puan geri alınır.
- **Kazanım iki yoldan:** satış alımında isteğe bağlı müşteri alanı
  (`customer`: telefon ya da üye kodu) ve personel ekranında
  (`/m/sadakat`) "Puan ver".
- **Ödül kullanımı** müşteriye giden tek kullanımlık **SMS kodu** ya da
  **üye kart kodu** ile doğrulanır. SMS yalnızca işlem bilgisi (kod) içindir;
  pazarlama SMS'i yoktur. SMS kapalıyken yalnızca kart kodu kullanılır.
- **Panel:** üyeler, program, hareketler ve rapor (toplam, yeni ve aktif
  üye, ziyaret, geri gelme oranı, kazanılan, kullanılan ve süresi dolan
  puan, verilen indirim, üyelerin harcaması, bekleyen bakiye, günlük
  ziyaret ve en çok gelen üyeler).
- **Müşteri cari kartında** (Gider ve kasa açıksa) "Sadakat" sekmesi: bağlı
  üyeler ve son hareketler.
- Personel ana ekranında sadakat izni olana "Sadakat" kartı çıkar.

## Kararlar ve varsayımlar

- **e-Belge ayarını** işletmenin tamamını kapsayan `FINANCE_MANAGE` sahibi
  değiştirir; şube düzeyindeki yetki ayarı yalnızca görür.
- **Satır eşleşmeleri** Stok modülünü ister (kapalıyken uçlar
  `403 MODULE_DISABLED` döner, menüde görünmez). Eşleşme yazmak için
  `INVOICE_CREATE` ile stok kartlarını görme yetkisi gerekir.
- **Çarpan** satırın miktarına ve birim fiyatına katlanır (miktar × çarpan,
  birim fiyat ÷ çarpan; fiyat kuruşun iki ondalığına yuvarlanır). Satır
  toplamı değişmez.
- **Öğrenme** yalnızca alış faturası onaylanınca ve yalnızca satır metniyle
  olur; çarpanlı kuralı olan stok kartları öğrenilmez (çarpan formdan
  çıkarılamaz, yanlış kural yazılmasın).
- **Ödeme eşlemesi** ödemeyi yalnızca taslak olarak ekler; ödeme de onayda
  bakiyeye işler.
- **XML** dosyası fatura belgesi yükleme sınırıyla alınır, DOCTYPE ya da
  varlık tanımı içeren dosya reddedilir; 2 MB'tan büyük XML okunur ama
  saklanmaz (indirilemez). XML hesap dışa aktarımına girmez (dışa aktarımda kaydın kendisi ve satırları vardır),
  entegratör parolası hiçbir yere çıkmaz.
- **Entegratörden alma elle** ("Yenile") ve bildirimle çalışır; zamanlanmış
  bir alma işi bu aşamada yoktur.
- Formdaki XML aktarımı **yükle + bağla** yoludur: bağlama kayıttan sonra
  yapılır, bağlanamazsa fatura yine kaydedilmiş olur (hata kullanıcıyı
  durdurmaz, e-Belge ekranından elle aktarma açık kalır).
- **Belgeden okuma** görseli ya da PDF'i faturanın belgesi olarak da ekler.
  Gerçek okuyucu bu aşamada yoktur; yapay zekâ sürücüsü 56. aşamada
  `InvoiceReader`'a bağlanır (`docs/e-belge-entegrator.md`).
- **Tam sayfa formun taslağı** yalnızca bu tarayıcıda (`localStorage`)
  hesap ve fatura türü başına tutulur; kaydedince ya da "Sil" ile silinir.
- **Sadakat programı işletme başınadır**; bütün şubelerde aynı kurallar
  geçer. Program kayıtlı değilken varsayılan "damga kartı, kapalı, eşik 10,
  ödül 'Ücretsiz ürün'" gösterilir.
- **Kademeli üyelik (tier)** yoktur.
- **Damga** her uygun alışverişte bir tanedir (tutardan bağımsız).
- **Süre dolumu** son hareketten sayılır ve üye okunurken ya da işlem
  yapılırken uygulanır (zamanlanmış iş yok).
- **Rapor günleri** İstanbul saatine göredir.
- **Satıştaki müşteri alanı** ham telefon olarak saklanmaz:
  `sales.customer_ref` ya `p:` + normalleştirilmiş telefonun HMAC özeti ya da
  `c:` + üye kodu tutar. Anahtar `LOYALTY_HASH_KEY`, yoksa `JWT_SECRET`.
- **SMS kodu**, ödül kullanımı başka bir nedenle başarısız olsa da
  kullanılmış sayılır (yeniden kod istenir); yanlış kod denemeleri sayılır.
- **İndirim sıklığı** yalnızca indirim kullanımlarını sayar.
- Kasa personeli (yalnız `LOYALTY_OPERATE`) üyeleri **en az üç harfle arar**,
  en çok on sonuç görür ve telefonu gizli (son iki hane) görür.
- **Modül kategorisi** verilmedi: kategori alanı 57. aşamayla gelecek;
  geldiğinde `LOYALTY` "Satış ve müşteri" kategorisine konmalıdır.
- Seçiciler için `GET /loyalty/scope` eklendi (kullanıcının sadakat
  işlemi yapabildiği şubeler, işletmelerin program durumu, SMS açık mı).
- Personel sadakat ekranı (`/m/sadakat`) izin denetimini sayfanın içinde
  yapar; izni yoksa ya da modül kapalıysa nedenini söyler.
- Varsayılan fiyat **öneridir**: şube başına aylık ₺290 (KDV hariç).

## Yetkiler

| Yetki | Ne yapar |
| --- | --- |
| `FINANCE_MANAGE` (var) | e-Belge entegratör ayarını ve ödeme eşlemesini değiştirir, bağlantıyı dener (işletme düzeyinde). |
| `INVOICE_CREATE` (var) | Gelen e-Faturaları görür, "Yenile", XML yükler, aktarır, yok sayar; belgeden okur; satır eşleşmelerini görür ve yazar (Stok açıksa). |
| `INVOICE_APPROVE` (var) | Gelen e-Faturaları görür. |
| `LOYALTY_MANAGE` (yeni) | Programı yazar (işletmenin tamamını kapsayan yetkiyle), üyeleri tam görür, düzenler, arşivler, siler, bakiye düzeltir; hareketleri ve raporu görür. |
| `LOYALTY_OPERATE` (yeni) | Kapsadığı şubede üye arar, üye kaydeder, puan verir, ödül kullandırır, SMS kodu gönderir. |

Hazır rollerde: hesap sahibi ve İşletme Yöneticisi ile Şube Müdürü ikisini de
alır; Vardiya Sorumlusu ve Personel `LOYALTY_OPERATE` (şube) alır.

## Uçlar

e-Belge ve eşleşmeler (`FINANCE` modülü; eşleşmeler ayrıca `STOCK`):

| Uç | Açıklama |
| --- | --- |
| `GET/PUT /finance/e-belge/settings` | Entegratör ayarı (parola hiç dönmez). |
| `POST /finance/e-belge/test` | Bağlantıyı dener, sonucu saklar. |
| `POST /finance/e-belge/sync` | Entegratörden yeni belgeleri alır. |
| `POST /finance/e-belge/upload?businessId=` | UBL-TR XML yükler (çift kayıt yazmaz). |
| `GET /finance/e-belge/incoming` | Liste, sayaçlar, süzgeçler. |
| `GET /finance/e-belge/incoming/:id` | Ayrıntı, satırlar, eşleşme ve öneri. |
| `GET /finance/e-belge/incoming/:id/xml` | XML'i indirir. |
| `POST /finance/e-belge/incoming/:id/convert` | Taslak alış faturasına aktarır. |
| `POST /finance/e-belge/incoming/:id/ignore` ve `/restore` | Yok sayar, geri alır. |
| `POST /finance/e-belge/incoming/:id/link` | Formdan kaydedilen faturayı kayda bağlar. |
| `GET /finance/e-belge/by-invoice/:invoiceId` | Faturanın geldiği e-Fatura. |
| `GET /finance/invoice-reader` | Okuyucu bağlı mı. |
| `POST /finance/invoice-reader/read?businessId=` | Görsel, PDF ya da XML'den taslak (kaydetmez). |
| `GET /finance/line-matches` | Kurallar (arama, VKN, arşiv). |
| `GET /finance/line-matches/unmatched` | Eşlenmemiş satırlar ve öneri. |
| `POST /finance/line-matches/resolve` | Satırlar için eşleşme ve öneri. |
| `POST /finance/line-matches`, `PUT /finance/line-matches/:id` | Kural yazar. |
| `POST /finance/line-matches/:id/archive` ve `/restore` | Arşivler, geri alır. |

Sadakat (`LOYALTY` modülü):

| Uç | Açıklama |
| --- | --- |
| `GET /loyalty/scope` | Şubeler, işletmelerin program durumu, SMS açık mı. |
| `GET/PUT /loyalty/program` | Program. |
| `GET/POST /loyalty/members` | Üye listesi ve araması, yeni üye (rıza zorunlu). |
| `GET/PATCH/DELETE /loyalty/members/:id` | Ayrıntı, düzenleme, silme (anonimleştirme). |
| `POST /loyalty/members/:id/archive` ve `/restore` | Arşivler, geri alır. |
| `POST /loyalty/members/:id/earn` | Puan ya da damga verir. |
| `POST /loyalty/members/:id/send-code` | SMS kodu gönderir. |
| `POST /loyalty/members/:id/redeem` | Ödülü ya da indirimi kullandırır (SMS ya da kart kodu). |
| `POST /loyalty/members/:id/adjust` | Bakiyeyi gerekçeyle düzeltir. |
| `GET /loyalty/transactions` | Hareketler. |
| `GET /loyalty/report` | Rapor. |
| `GET /loyalty/parties/:partyId` | Cari kartın sadakat sekmesi. |

Satış alımı (`POST /ingest/...` ve elle satış) isteğe bağlı `customer`
alanını kabul eder: telefon ya da üye kodu. Sadakat açıksa ve program
etkinse puan kendiliğinden yazılır.

## Veri ve güvenlik

Yeni tablolar: `einvoice_settings`, `incoming_einvoices`,
`incoming_einvoice_lines`, `invoice_line_matches`, `loyalty_programs`,
`loyalty_members`, `loyalty_transactions`, `loyalty_redeem_codes`; ayrıca
`sales.customer_ref`. Göç: `20270127000400_ebelge_sadakat`. Hepsinde
`account_id`, `ENABLE` ve `FORCE` RLS ve `tenant_isolation` politikası var;
`TENANT_MODELS`'e kayıtlıdır. Hesap dışa aktarımına `einvoice` ve `loyalty`
anahtarlarıyla girer (entegratör parolası, ham XML, telefon özeti ve SMS kodunun özeti hariç).
Bütün yazma işlemleri denetim kaydına yazılır (`einvoice.*`, `line_match.*`,
`loyalty.*`).

Ortam değişkenleri (`.env.example`): `EINVOICE_DRIVER=none|fake`,
`EINVOICE_SECRET_KEY`, `INVOICE_READER_DRIVER=none|fake`, `LOYALTY_HASH_KEY`.
SMS mevcut `SMS_DRIVER` ile çalışır.

## Testler

- API e2e `test/ebelge-sadakat.e2e-spec.ts` (22 test): modül kilidi, ayar ve
  parolanın şifreli saklanması, yenileme ve çift kayıt, XML yükleme ve
  reddedilen dosyalar, süzgeçler, yok sayma, aktarma (taslak stoğa ve
  bakiyeye dokunmaz, ödeme taslağı), formdan bağlama, belgeden okuma,
  eşleşme yazma, çözümleme ve çarpan, arşiv, ikinci hesabın göremediği ve
  değiştiremediği kayıtlar, sadakat izinleri ve kapsamı, rıza, telefon
  tekilliği, puan ve ödül, SMS kodu, satıştan kazanım ve fiş iptali, indirim
  sıklığı, süre dolumu, rapor, cari bağlantı, silmede anonimleştirme, dışa
  aktarım.
- API birim: `src/finance/e-belge/ebelge.spec.ts` (UBL okuyucu, VKN, şifre,
  çarpan), `src/loyalty/loyalty.spec.ts` (kurallar, telefon, müşteri alanı);
  modül, fiyat ve ücretli modül testleri güncellendi.
- Web: `pages/panel/finance/ebelge.test.tsx` (yardımcılar, bildirim hedefi,
  menü, e-Belge listesi, XML yükleme, aktarma gövdesi, modül kapalı,
  eşleşmeler, tam sayfa formda XML aktarma, eşleşme ve bağlama),
  `pages/panel/loyalty/loyalty.test.tsx` (yardımcılar, menü ve personel
  kartı, üye kaydında rıza, puan verme ve kart koduyla ödül, program kaydı,
  kasada arama ve puan, izin ve modül kapalı).
