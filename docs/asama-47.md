# 47. aşama: gider, sabit maliyet ve kasa kapanışı

İşletme artık yalnızca satışını değil, parasının nereye gittiğini ve gün
sonunda kasada ne kaldığını da buradan izler: giderler, düzenli (sabit)
maliyetler, diğer ödeme ve tahsilatlar, gün sonu kasa kapanışı, kasası bağlı
olmayan şubeler için elle günlük ciro ve bunların üzerine kurulu raporlar.

Özellik, 27. aşamanın modül sisteminde **Gider ve kasa** (`FINANCE`)
modülüdür ve varsayılan olarak **kapalıdır**. Diğer ücretli modüller gibi
satın alınır ve kilitlenir (`docs/ucretli-moduller.md`). Kapalıyken uçlar
`403 MODULE_DISABLED`, satın alınmamışken açma isteği `402
MODULE_NOT_PURCHASED` döner; menüde kilitli görünür. Başka bir modüle bağlı
değildir: Satış ve kasa modülü kapalıysa kasa verisi okunmaz, yalnızca elle
girilen ciro kullanılır.

## Yetkiler

| Yetki | Ne yapar |
| --- | --- |
| `FINANCE_VIEW` | Gider, sabit maliyet, diğer ödeme, kasa kapanışı ve raporları görür. Kapsadığı şubelerin günlük cirosunu ve kasa tutarlarını da görür (satış görme yetkisi olmasa bile). |
| `FINANCE_MANAGE` | Gider, sabit maliyet, diğer ödeme, elle ciro ve şube ayarlarını girer, düzeltir. Kategori ve ödeme kalemi için işletmenin tamamını kapsaması gerekir. |
| `FINANCE_APPROVE` | Kasa kapanışını onaylar ya da yeniden açar; diğer ödemeleri onaylar ya da reddeder. Kasa tutarlarını görür. |
| `CASH_CLOSE_SUBMIT` | Kasa kapanışını girer ve gönderir (en çok 2 gün geriye). Yalnızca kasadan ödenen gider ekler. **Kasa tutarlarını ve farkı görmez.** |
| `CASH_CLOSE_EDIT` | Gönderilmiş kapanışı düzeltir; eski günlere de girebilir. |
| `CASH_CLOSE_DELETE` | Kapanışı siler (onaylı olan önce yeniden açılır). |

Hazır rollerde: hesap sahibi ve işletme müdürü hepsi; şube müdürü görme,
yönetme, kapanış girme ve düzeltme; vardiya sorumlusu yalnızca kapanış girme.
Kapsam her zamanki gibidir: şube müdürü yalnızca kendi şubelerini görür.

## Giderler (M3)

- **Kategoriler** işletme başınadır. İlk açılışta 12 hazır kategori gelir
  (malzeme, kira, faturalar, personel, bakım, vergi…). Ad değiştirilebilir,
  yenisi eklenebilir; silinmez, **arşivlenir** (eski giderlerde görünmeye
  devam eder, yeni gidere seçilemez).
- **Gider kaydı:** tarih, şube, kategori, açıklama, tutar, ödeme şekli
  (kasadan nakit, nakit, kart, havale, diğer), tedarikçi
  adı (serbest metin) ve en çok 3 belge (fiş ya da fatura; JPG, PNG, WEBP,
  PDF).
- **Liste:** tarih aralığı, şube, kategori, ödeme şekli, kaynak ve arama ile
  süzülür; toplam, kategori dağılımı ve **ciroya oran** görünür. CSV ve Excel
  indirilir.
- Düzeltme ve silme denetim kaydına yazılır. Silinen gider saklanır
  (yumuşak silme), raporlarda sayılmaz.
- Onaylanmış bir kasa kapanışının gününe ait kasadan ödenen giderler
  kilitlidir; değiştirmek için kapanış yeniden açılır.

## Sabit maliyetler (M4)

- **Tanım:** ad, şube, kategori, tedarikçi adı, tutar, sabit/değişken
  tutar, takvim: her gün, ayın belirli günleri (ör. 1 ve 15), yılda bir (ay +
  gün) ya da takvimsiz. Başlangıç ve isteğe bağlı bitiş tarihi.
- Takvime göre **beklenen ödemeler** üretilir (45 gün ileriye). Üretim üç
  yerde çalışır ve hiçbirinde çift kayıt oluşmaz: tanım kaydedilince,
  zamanlayıcıda ve ödeme takvimi açılınca. Ayın 31'i gibi olmayan günler o
  ayın son gününe düşer.
- **Ödeme takvimi:** gecikenler, bugün ve yaklaşanlar. "Ödendi" bir gider
  kaydı oluşturur ve ona bağlanır (tutar değişkense o an girilir); "Atla" o
  ayı ödenmeyecek sayar; "Geri al" bağlı gideri kaldırıp bekleyene döndürür.

## Diğer ödemeler ve tahsilatlar (M5)

Gider sayılmayan para giriş çıkışları (ör. ortak çekişi, borç ödemesi,
depozito iadesi): yön (ödeme / tahsilat), tarih, şube, karşı taraf, tutar,
ödeme şekli, açıklama. Her kayıt **onay bekler**; onaylama, reddetme ve
onayı geri alma `FINANCE_APPROVE` ister. Onaylı kayıt düzeltilemez;
düzeltilen kayıt yeniden onaya düşer. Tahmini kâra yalnızca onaylananlar
girer.

## Gün sonu kasa kapanışı (M1, M2, M9)

Şube ve iş günü başına tek kapanış vardır. İş günü, şubenin saat dilimi ve
vardiya saatine göre hesaplanır (Z mutabakatındaki ile aynı pencere).

Form:

1. **Açılış:** güne başlanan kasa. Önceki kapanışın devreden tutarı önerilir.
2. **Nakit sayımı:** banknot ve madeni para dökümü (200 TL'den 5 kuruşa) ya
   da tek toplam. O gün için kör sayım yapılmışsa sayılan nakit tek tıkla
   alınabilir.
3. **Kasadan ödenen giderler:** günün kasadan ödenen giderleri hazır gelir;
   yenisi buradan eklenir ve gider listesine de düşer.
4. **Ödeme kalemleri:** kredi kartı, yemek kartı, çevrimiçi ödeme, havale
   gibi kalemlerde beyan edilen tutar. Kalemleri işletme tanımlar (hazır
   gelenler: Nakit, Kredi kartı (banka POS), Yemek kartı, Çevrimiçi ödeme,
   Havale / EFT). Nakit kalemi sayımdan hesaplanır:
   `sayılan − açılış + kasadan ödenen gider`.
5. **Devreden kasa:** yarına bırakılan tutar; kalanı teslim edilen tutardır.
6. **Özet:** beyan ile kasadaki satış verisi yan yana, kalem kalem ve
   toplamda **fazla / eksik**. Bu bölümü yalnızca `FINANCE_VIEW` ya da
   `FINANCE_APPROVE` sahibi görür.

Durumlar: **taslak → gönderildi → onaylandı**; onaylı ya da gönderilmiş
kapanış **yeniden açılabilir** (gerekçeyle). Listede kapanış girilmemiş
günler **"Girilmedi (eksik gün)"** olarak görünür.

Sonuç: kalem kalem fark şubenin kabul ettiği farkın (varsayılan 1 TL)
içindeyse **tutuyor**; toplam tutuyor ama kalemler arasında kayma varsa
**kalemler arası kayma**; değilse **fark var**; kasa verisi yoksa
**karşılaştırılamadı**.

### Eski veri koruması

- Gün henüz bitmemişse ya da kasa verisi güncel değilse (kaynak gecikmiş, son
  veri günün sonundan önce) gönderirken uyarı çıkar; "yine de gönder" ile
  geçilir.
- Onayda gün bitmemişse onay verilmez. Veri güncel değilse onay ancak
  gerekçe yazılarak verilir; gerekçe denetim kaydına geçer.
- Kapanış kaydedildikten sonra kasa verisi değişirse kapanışta "kasa verisi
  değişti" işareti görünür.

### Kör sayımla ilişkisi

33. aşamanın kör sayımı yerinde durur ve ikinci bir kavram oluşturulmadı:

- **Kör sayım** personelin hızlı sayımıdır: yalnızca saydığını girer,
  beklenen tutarı görmez, payı aşan farkta yöneticiye bildirim gider.
- **Kasa kapanışı** yöneticinin günü kapatmasıdır: bütün ödeme kalemleri,
  giderler, devreden kasa ve onay.
- Kapanış formu o günün kör sayımını tanır: sayılan nakdi önerir, kör
  sayımda yazılan "kasadan çıkan"ları gider önerisi olarak gösterir ve hangi
  sayımdan alındığını kaydeder. Kör sayım tek başına da kullanılabilir.
- Kapanışı `CASH_CLOSE_SUBMIT` ile giren kişi de kör çalışır: kasadaki
  tutarı ve farkı görmez.

## Elle günlük ciro (S21)

Kasası bağlı olmayan şube, günün cirosunu ödeme kalemlerine göre elle girer.
Kural basittir ve çift sayımı engeller:

- O gün için **kasa verisi varsa** ciro kasadan alınır; elle girilen tutar
  **sayılmaz** ve listede "kasa verisi var, sayılmıyor" olarak işaretlenir.
- Kasa verisi yoksa elle girilen ciro kullanılır.
- İkisi hiçbir zaman toplanmaz.

Kasa kapanışı gönderilirken, o gün için ne kasa verisi ne de elle ciro
varsa, beyan edilen tutarlar günün cirosu olarak kaydedilebilir (kaynağı
"kapanış" olarak görünür; bu durumda karşılaştırma yapılmaz).

Elle ciro yalnızca bu modülün raporlarını besler; Satış ve kasa modülünün
kendi sayfaları kasadan gelen veriyi göstermeye devam eder.

## Raporlar (M6, M7, R10, R11)

- **Günlük özet:** gün gün ciro (kaynağıyla: kasa / elle), gider, diğer
  ödeme ve tahsilat, kasa farkı, kapanış durumu. Bir güne tıklanınca şube
  şube ayrıntı ve o günün giderleri açılır; çok şubede şubeler yan yana
  karşılaştırılır. CSV ve Excel.
- **Gider grafiği:** kategoriye ve zamana göre (gün, hafta, ay) gider
  dağılımı; kaynağa göre ayrım (elle girilen, sabit maliyet, kasa
  kapanışı).
- **Kasa kapanış giderleri:** kapanışlarda kasadan ödenen giderlerin dökümü.
  CSV ve Excel.
- **Tahmini kâr:** ciro − gider − sabit maliyet − personel maliyeti (8. ve 9.
  aşamanın personel maliyeti raporundan; yalnızca `PAYROLL_VIEW` varsa),
  onaylı diğer ödemeler düşülür, tahsilatlar eklenir. Günlük ya da aylık.
  Sabit maliyetler vade gününde sayılır; istenirse aya eşit yayılır. Ekranda
  ve dosyada **"işletme tahminidir, muhasebe kaydı değildir"** notu durur.

**Fire sütunu yoktur.** Fire stok modülüyle (49. aşama) gelecek; günlük özete
o zaman eklenir.

## Eksik gün takibi ve bildirimler (M8)

- Kapanışı zorunlu olan şubede (şube ayarı; ilk kapanıştan sonra takip
  başlar) biten gün için kapanış girilmemişse ertesi gün şubenin hatırlatma
  saatinde (varsayılan 10.00) kapanış girebilenlere bildirim gider. Şube/gün
  başına bir kez.
- Kapanış gönderilince onay yetkisi olanlara, yeniden açılınca kapanışı
  girene bildirim gider. Bildirim ilgili şube ve güne açılır.
- **Gün sonu e-posta özeti:** şube ayarından açılır (**varsayılan kapalı**).
  Kapanış ilk gönderildiğinde, o şubeyi gören ve e-postası doğrulanmış
  `FINANCE_VIEW` sahiplerine ciro, gider ve kasa farkı özeti gider (mevcut
  e-posta kanalıyla).
- Zamanlayıcı: `FINANCE_JOBS_INTERVAL_MINUTES` (önerilen 15; boş ya da 0
  kapalı; yalnızca bir sunucuda açılır). Aynı döngü sabit maliyetlerin
  beklenen ödemelerini de üretir.

## Sayfalar

Panelde yeni **Gider ve kasa** menü grubu (`/panel/finans/…`):

| Sayfa | Adres | Kim görür |
| --- | --- | --- |
| Kasa kapanışı | `kasa-kapanisi` | Görme, onay ya da kapanış yetkilerinden biri |
| Giderler | `giderler` | Görme ya da yönetme |
| Sabit maliyetler | `sabit-maliyetler` | Görme ya da yönetme |
| Diğer ödemeler | `diger-odemeler` | Görme, yönetme ya da onay |
| Elle günlük ciro | `elle-ciro` | Görme ya da yönetme |
| Gider ve kasa raporları | `raporlar` | Görme |
| Gider ve kasa ayarları | `ayarlar` | Görme ya da yönetme |

Modül kapalıysa menüde kilitli görünür, adres doğrudan açılırsa diğer
ücretli modüllerdeki "modül kapalı" ekranı çıkar.

**Dar ekran:** kasa kapanış formu telefonda tam ekran açılır, alanlar alt
alta dizilir. Kapanış girme yetkisi olan personelin telefon ana sayfasında
(`/m`) "Kasa kapanışı" kartı vardır ve bu forma götürür. Ayrı bir `/m`
sayfası ve Expo uygulamasında ekran **yapılmadı**.

## API

Hepsi `/finance` altında:

- `GET meta`
- `GET|POST categories`, `PATCH categories/:id`, `POST categories/:id/archive|restore`
- `GET|POST payment-lines`, `PATCH payment-lines/:id`, `POST payment-lines/:id/archive|restore`
- `GET branch-settings`, `PUT branch-settings/:branchId`
- `GET|POST expenses`, `GET expenses/export`, `PATCH|DELETE expenses/:id`
- `POST documents/:ownerType/:ownerId`, `GET|DELETE documents/:id`
- `GET|POST recurring-costs`, `PATCH recurring-costs/:id`,
  `POST recurring-costs/:id/archive|restore`, `GET recurring-costs/occurrences`,
  `POST recurring-costs/occurrences/:id/pay|skip|reset`
- `GET|POST other-payments`, `GET other-payments/export`,
  `PATCH|DELETE other-payments/:id`, `POST other-payments/:id/approve|reject|reset`
- `GET|PUT manual-revenue`, `GET manual-revenue/day`, `DELETE manual-revenue/:id`
- `GET|PUT closings`, `GET closings/form`, `GET|DELETE closings/:id`,
  `POST closings/:id/approve|reopen`
- `GET reports/daily`, `reports/daily/day`, `reports/expenses`,
  `reports/closing-expenses`, `reports/profit` ve `…/export` (günlük özet,
  kapanış giderleri, tahmini kâr)

Bütün tutarlar istek ve yanıtta **kuruş** (tam sayı) olarak gider gelir.

Veri: `expense_categories`, `expenses`, `recurring_costs`,
`recurring_cost_occurrences`, `other_payments`, `closing_payment_lines`,
`cash_closings`, `cash_closing_lines`, `manual_revenues`,
`finance_branch_settings`, `cash_closing_reminders`, `finance_documents`
tabloları (göç `20270123000000_finance`); hepsinde hesap bazlı RLS. Kişisel
veri dışa aktarımında `finance` başlığı altında yer alır.

## Ortam değişkenleri

| Değişken | Önerilen | Açıklama |
| --- | --- | --- |
| `FINANCE_JOBS_INTERVAL_MINUTES` | 15 | Eksik kapanış hatırlatması, sabit maliyet ödemelerinin üretimi ve eski istek anahtarlarının silinmesi (`docs/mali-kayit-tekrari.md`); boş ya da 0 kapalı. Yalnızca bir sunucuda açın. |

## Kararlar ve varsayımlar

- **Modül ve fiyat:** anahtar `FINANCE`, ad "Gider ve kasa", başka modül
  gerektirmez. Fiyat **yer tutucudur**: şube başına aylık ₺340 (KDV hariç).
  Gerçek fiyat `BILLING_PRICING_JSON` ile verilir.
- **Kör çalışma:** kapanışı giren (`CASH_CLOSE_SUBMIT`) kasa tutarını ve
  farkı görmez; görmek için görme ya da onay yetkisi gerekir. Gönderme,
  düzeltme, onay ve silme ayrı yetkilerdir.
- **Geriye dönük giriş:** kapanış girme yetkisi en çok 2 gün geriye izin
  verir; daha eskisi düzeltme yetkisi ister.
- **Gider ve sabit maliyet şubeye bağlıdır.** İşletme geneli bir gider için
  bir şube seçilir.
- **Tedarikçi serbest metindir** (`supplierName`). 48. aşama tedarikçi kartı
  eklediğinde `supplier_id` sütunu eklenir ve aynı adlı kayıtlar karta
  bağlanır; ad alanı yedek olarak kalır.
- **Kasa verisi yalnızca Satış ve kasa modülü açıkken okunur.**
- **Ödeme kalemi eşlemesi:** kasadan gelen ödeme adı, kalemin türüne ve
  varsa "kasadaki ad" eşleşmesine göre bir kaleme bağlanır; bağlanamayan
  tutar ayrı satırda "kaleme bağlanamayan" olarak görünür.
- **Devreden kasa:** ertesi günün açılışı olarak önerilir, zorlanmaz.
- **Kapanış silme kalıcıdır** (denetim kaydıyla); gider ve diğer ödemelerde
  silme yumuşaktır.
- **Tahmini kâr:** sabit maliyete bağlı giderler "sabit maliyet" satırında,
  vade gününde sayılır (ödenen: gerçek tutar, bekleyen: beklenen tutar,
  atlanan: 0); gider satırında ikinci kez sayılmaz. Personel maliyeti
  takvim gününe göredir (mevcut rapor), ciro ve giderler iş gününe göre.
- **Eksik gün:** yalnızca dün için ve şube/gün başına bir kez hatırlatılır;
  takip şubenin ilk kapanışından sonra başlar ki modülü yeni açan işletme
  geçmiş için uyarı yağmuruna tutulmasın.
- **Yetkiler panele giriş sayılır:** bu altı yetkiden birine sahip olan
  kişi panele girebilir (kapanış formu panelde durduğu için).
- **Mobil:** Expo uygulamasına ekran eklenmedi; form dar ekranda web
  üzerinden çalışır.
- **Fire sütunu** stok modülüne (49. aşama) bırakıldı.
- **Demo verisi:** `apps/api/src/demo/` dosyalarına dokunulmadı. Eklenmeye
  değer olanlar: hazır kategorilerle iki haftalık örnek giderler, aylık kira
  ve fatura sabit maliyetleri (biri gecikmiş), birkaç kasa kapanışı (biri
  farklı, biri onay bekleyen, bir eksik gün), kasası bağlı olmayan bir şube
  için elle ciro, onay bekleyen bir diğer ödeme.

## Testler

- API: `src/finance/finance.spec.ts` (birim: takvim, banknot dökümü, kasa
  hesabı, sonuç) ve `test/finance.e2e-spec.ts` (modül kapalı / satın
  alınmamış, yetki ve kapsam reddi, hesaplar arası yalıtım, gider ve belge,
  sabit maliyet üretiminin tekrar çalışınca çoğalmaması, öde / atla / geri
  al, diğer ödeme onayı, kapanış akışı ve kör çalışma, eski veri koruması,
  elle ciro ile kasa verisinin çift sayılmaması, raporlar ve dışa aktarım,
  hatırlatma ve e-posta, denetim, kişisel veri dışa aktarımı).
- Web: `src/pages/panel/finance/finance.test.tsx` (menü ve kilitli modül,
  kör gönderim ve uyarı onayı, onay ve gerekçe, gider ekleme, sabit maliyet
  ödeme, elle ciro, raporlar).
