# 48. aşama: cari hesaplar ve faturalar

Gider ve kasa modülü (`FINANCE`, varsayılan kapalı, ücretli) bu aşamada
tedarikçi ve müşteri işletme kartları, beş tür belge (gelir faturası, gider
faturası, ödeme, tahsilat, irsaliye), onay akışı, cari bakiye ve ekstre,
fatura kalemleri listesi, ortak etiketler ile KDV raporlarını kazandı.

Kapsanan maddeler: M10 (tedarikçiler), M11 (müşteri işletmeler), M12
(faturalar), M13 (fatura kalemleri), M14 (KDV raporları), M15 (ürün KDV
grupları), R12 (cari ekstre), N7 (etiketler).

Bu aşamada **yapılmayanlar** (plan gereği sonraya bırakıldı): e-Belge ve
gelen e-faturalar (N4), kalemin stok kartıyla eşlenmesi (N5), kalemlerin
fotoğraftan okunması (N6). Fatura kalemi stok tablosuna bağlanmaz; ürün adı,
miktar, birim, KDV oranı ve fiyat kalemin kendi üstünde durur. 50. aşama
kalemi stok kartına bağlayacak ve onay anında stok ile maliyet etkisini
uygulayacak (aşağıda "Onay etkilerinin tek yeri").

Rakip üründe bu ekranların ayrıntısı incelenemedi: cari ekstre çıktısının
biçimi, fatura onay akışının adımları ve KDV raporunun sütunları için
"Kardo'da görülemedi". Tasarım yalnızca yetenek düzeyindeki madde listesine
göre yapıldı.

## Yetkiler

Modül aynı kaldı: `FINANCE`. Üç yeni izin eklendi; görmek için 47. aşamanın
`FINANCE_VIEW` izni kullanılır.

| İzin | Ne sağlar |
| --- | --- |
| `INVOICE_CREATE` | Belge girer, düzenler, onaya gönderir; cari kart açar ve düzeltir |
| `INVOICE_APPROVE` | Onaylar, reddeder, onayı kaldırır, iptal eder |
| `INVOICE_DELETE` | Taslak, onay bekleyen ya da reddedilmiş belgeyi siler |
| `FINANCE_VIEW` | Carileri, belgeleri, kalemleri ve KDV raporlarını görür |
| `FINANCE_MANAGE` | Etiketleri ve ürün KDV gruplarını yönetir (işletmenin tamamını kapsıyorsa) |

Hazır rollerde: Hesap Sahibi hepsini alır; İşletme Yöneticisi üçünü de alır;
Şube Müdürü yalnızca `INVOICE_CREATE` alır (girer ama onaylayamaz ve
silemez). Var olan hesapların hazır rollerine izinler geçiş betiğiyle eklenir.

Girme, onaylama ve silme birbirinden ayrıdır: yalnızca giren kişi onay ve
silme düğmesini görmez, sunucu da 403 döner. Modül kapalıyken bütün uçlar 403
`MODULE_DISABLED` döner.

## Cari kartlar (M10, M11)

Tedarikçi ve müşteri işletme tek bir kart tablosunda durur
(`ledger_parties`); bir firma hem tedarikçi hem müşteri olabilir. Kart
işletme düzeyindedir.

- Alanlar: firma adı, ilgili kişi, telefon, faks, e-posta, adres, il, vergi
  dairesi, VKN ya da TCKN, IBAN, vade günü, not, etiketler.
- Vergi numarası denetimi: VKN 10 hane ve denetim hanesi, TCKN 11 hane ve
  denetim haneleri. Hatalı numara 400 `TAX_ID_INVALID`.
- Aynı işletmede aynı vergi numarasıyla ikinci kart açılamaz (409
  `TAX_ID_IN_USE`); vergi numarası olmayan aynı adlı ikinci kart da açılamaz
  (409 `PARTY_NAME_IN_USE`).
- Liste: arama (ad, ilgili kişi, telefon, vergi no), il, bakiye durumu
  (bakiyesi olan, vadesi geçen, bakiyesi olmayan), etiket ve arşiv süzgeci;
  Excel ve CSV.
- Arşivleme ve geri alma onay ister. Arşivli karta yeni belge girilemez;
  eski belgeler ve bakiye durur.
- Bakiye saklanmaz; her seferinde onaylı belgelerden hesaplanır. Kişi
  yalnızca kapsadığı şubelerin belgelerini görür; hesap bu belgelerle yapılır
  ve ekranda bunun notu çıkar.

### Cari sayfası ve ekstre (R12)

Dört sekme: özet (borç, alacak, vadesi geçen, onaylanmamış belgeler, son
ödeme), belgeler, ödemeler ve tahsilatlar, cari ekstre.

Ekstre tarih aralığıyla çalışır: aralık öncesi "devreden bakiye", her satırda
borç, alacak ve yürüyen bakiye, altta dönem toplamı ve kapanış bakiyesi.
Taslak ve onay bekleyen belgeler soluk görünür ve bakiyeye girmez; reddedilen
ve iptal edilen belgeler ekstrede yer almaz. Excel, CSV ve yazdırma vardır.
Hem tedarikçi hem müşteri olan firmada iki hesap ayrı ayrı izlenir.

## Faturalar (M12)

| Tür | Karşı taraf | Cari etkisi (onaylanınca) |
| --- | --- | --- |
| Gider faturası | Tedarikçi ya da kendi şubemiz | Tedarikçiye borç artar |
| Gelir faturası | Müşteri işletme ya da kendi şubemiz | Müşteriden alacak artar |
| Ödeme | Tedarikçi | Borç azalır |
| Tahsilat | Müşteri işletme | Alacak azalır |
| İrsaliye | Tedarikçi, müşteri ya da kendi şubemiz | Yok |

İade faturası aynı türün ters yönlü kaydıdır. Karşı tarafı kendi şubemiz olan
belge cari bakiyeyi değiştirmez.

Belgede: şube, belge no ve tarihi, vade tarihi, açıklama, etiketler, eklenen
dosya (fotoğraf ya da PDF) ve kalemler. Kalemde ürün adı, miktar (üç
ondalığa kadar), birim, birim fiyat, KDV oranı ya da ürün KDV grubu, satır
iskontosu, ÖTV, "fiyata KDV dahil" seçimi ve kalem etiketleri bulunur.

### Tutar hesabı

Bütün tutarlar kuruştur. Hesap sunucuda `computeInvoice` ile yapılır; form
aynı kuralla anlık önizleme gösterir, kaydedilen değer sunucunun hesabıdır.

1. Satır brütü = miktar x birim fiyat, kuruşa yuvarlanır (yarım kuruş
   yukarı). Hesap tam sayılarla yapılır, kayan nokta hatası birikmez.
2. Satır iskontosu düşülür. Fiyat KDV dahilse matrah `tutar x 100 / (100 +
   oran)` ile bulunur ve KDV, yazılan tutar korunacak şekilde kalandan gelir.
3. Fatura iskontosu satırlara matrahları oranında dağıtılır; artan kuruşlar
   en büyük kalanı olan satırlara verilir, toplam korunur.
4. ÖTV matraha eklenir, KDV bunun üstünden hesaplanır.
5. KDV satır satır yuvarlanır ve orana göre dökülür. Kargo kendi KDV
   oranıyla ayrı bir matrahtır.
6. Yuvarlama farkı (en çok 1,00 TL, eksi olabilir) kâğıt faturayla kuruş
   farkını kapatır.

### Durum akışı

Taslak → onay bekliyor → onaylı ya da reddedildi. Onaylı belge için "onayı
kaldır" (taslağa döner) ve "iptal et" (kayıt olarak kalır, yeniden
onaylanamaz) vardır.

- **Taslak, onay bekleyen ve reddedilen belge hiçbir bakiyeyi ve başka hiçbir
  kaydı değiştirmez.** Bakiye, ekstre toplamı, kalem listesi, KDV raporu ve
  gider listesi yalnızca onaylı belgeleri sayar.
- Onaya gönderince onaylayabilenlere, onay ya da ret sonrası belgeyi girene
  bildirim gider. Ret, onayı kaldırma ve iptal gerekçe ister.
- Onaylı belge düzenlenemez; önce onayı kaldırılır.
- Silme yalnızca onaylanmamış belgede ve `INVOICE_DELETE` ile yapılır; onaylı
  ya da iptal edilmiş belge silinemez. Silme, iptal ve onay kaldırma onay
  penceresi açar ve denetim kaydına düşer.
- Onay kuyruğu, Faturalar sayfasındaki "Onay bekleyen" sekmesidir; sekmede
  bekleyen belge sayısı görünür.

### Ödeme ve tahsilat eşleme

Ödeme ve tahsilat belgesi yalnızca tutar taşır ve onaylanınca bakiyeyi
düşürür. Belge, aynı carinin açık faturalarına dağıtılabilir: elle tutar
yazılır ya da "eski vadeden başlayarak dağıt" kullanılır. Her faturanın açık
tutarı = genel toplam eksi onaylı eşlemeler. Onay bekleyen ödemenin eşlemesi
açık tutarı düşürmez, ayrı gösterilir. Faturanın onayı kalkar ya da fatura
iptal edilirse ona yapılan eşlemeler silinir.

Vade görünümleri: vadesi geçen, yedi gün içinde vadesi gelen, açık ve
ödenmiş. Faturalar sayfasının üstünde toplam borç, toplam alacak ve vadesi
geçenler özetlenir.

### Onay etkilerinin tek yeri

Onayın yan etkileri tek bir sınıfta çalışır:
`apps/api/src/finance/invoice-effects.ts` içindeki `InvoiceEffects`.
`onApproved` onay anında, `onReverted` onay kalkınca ya da belge iptal
edilince çağrılır; ikisi de onayla aynı veritabanı işlemi içindedir.

Bugünkü etkiler: cari bakiye (hesaplanır) ve gider kaydı. Gider kategorisi
seçilmiş tedarikçi gider faturası onaylanınca 47. aşamanın gider listesine
kaynağı "Onaylı faturadan" olan tek bir gider düşer; onay kalkınca gider
silinir, yeniden onaylanınca geri gelir. Bu gider elle değiştirilemez.

50. aşama stok girişini ve maliyet güncellemesini buraya ekler; kalemler
etkiye hazır verilir.

## Fatura kalemleri (M13)

Onaylı faturaların satırları tek listede: tarih, ürün, cari, miktar, KDV
hariç birim fiyat, matrah, KDV, toplam. Süzgeçler: tarih aralığı, şube, belge
türü, cari, KDV oranı, etiket, arama. Her satır aynı tedarikçiden önceki
alıma göre fiyat değişimini gösterir. Ürün adına tıklayınca fiyat geçmişi
açılır: tedarikçi başına son fiyat, önceki fiyata göre değişim, en düşük ve
en yüksek fiyat, son alışlar ve en uygun tedarikçi. Excel ve CSV vardır.

Ürünler ada göre eşlenir (büyük küçük harf ayrımı olmadan). Fatura formu,
seçilen tedarikçiden daha önce alınan ürünlerin son fiyatını ve birimini
önerir.

## Etiketler (N7)

Etiket işletme düzeyindedir, bir yönü (gelir, gider ya da ikisi) ve sekiz
renkten biri vardır. Aynı etiket faturaya, fatura kalemine, cari karta,
gidere ve sabit maliyete takılır; bu listelerin hepsi etikete göre süzülür.
Gelir yönlü etiket gider belgesine takılamaz. Etiket silinmez, arşivlenir;
arşivli etiket eski kayıtlarda görünmeye devam eder, yeni kayıtta seçilemez.

## KDV raporları (M14) ve ürün KDV grupları (M15)

Tedarikçi ve müşteri KDV raporu: dönem içindeki onaylı faturalar cari bazında
ve KDV oranına göre matrah ve KDV olarak dökülür; orana ve aya göre toplamlar
ayrıca verilir. İade faturaları eksi yazılır. Süzgeç verilmezse içinde
bulunulan ay gelir. Excel ve CSV vardır. Raporu `FINANCE_VIEW` sahibi görür.

Ürün KDV grupları (ad, sıra, oran) işletme düzeyinde tanımlanır; dört hazır
grup (%20, %10, %1, %0) kendiliğinden gelir. Fatura kalemi oranını gruptan
seçer ama oranı kendi üstünde saklar: grubun oranı sonradan değişse de eski
faturalar değişmez. Grup silinmez, arşivlenir.

## 47. aşamayla bağlantı

- Gider ve sabit maliyet bir tedarikçi kartına bağlanabilir. Serbest metin
  olarak yazılan ad bir kartın adıyla aynıysa kayıt o karta bağlanır; kart
  açıldığında ya da adı değiştiğinde aynı adlı eski kayıtlar da bağlanır.
  Bu kayıtlar cari bakiyeyi değiştirmez, cari sayfasında bilgi olarak görünür.
- Sabit maliyet "ödendi" denince oluşan gider, tedarikçiyi ve etiketleri
  devralır.
- Gider ve sabit maliyet listeleri etikete ve tedarikçiye göre süzülür.
- Rapor özetinde "Cari durum" bandı toplam borcu, toplam alacağı, vadesi
  geçenleri ve onay bekleyen belge sayısını gösterir. Gider grafiğinde
  faturadan gelen giderler ayrı bir kaynaktır.

## Sayfalar

Yönetim panelinde yeni "Cari ve fatura" menü grubu:

| Adres | Sayfa |
| --- | --- |
| `/panel/finans/faturalar` | Faturalar ve onay kuyruğu (`?belge=`, `?durum=`, `?vade=`) |
| `/panel/finans/tedarikciler` | Tedarikçiler |
| `/panel/finans/musteri-isletmeler` | Müşteri işletmeler |
| `/panel/finans/cariler/:id` | Cari sayfası (`?sekme=ozet|belgeler|odemeler|ekstre`) |
| `/panel/finans/fatura-kalemleri` | Fatura kalemleri ve fiyat geçmişi |
| `/panel/finans/kdv-raporlari` | KDV raporları ve ürün KDV grupları |
| `/panel/finans/etiketler` | Etiketler |

Fatura bildirimleri ilgili belgeyi açar.

## API

Hepsi `/finance` altındadır.

- `GET ledger/meta`, `GET ledger/scope`
- `parties`: `GET`, `GET export`, `POST`, `GET|PATCH :id`,
  `POST :id/archive|restore`, `GET :id/statement`, `GET :id/statement/export`
- `tags`, `vat-groups`: `GET`, `POST`, `PATCH :id`, `POST :id/archive|restore`
- `invoices`: `GET`, `GET export`, `GET summary`, `GET open`, `POST`,
  `GET|PATCH|DELETE :id`, `POST :id/submit|approve|reject|unapprove|cancel`,
  `PUT :id/allocations`
- `invoice-lines`: `GET`, `GET export`, `GET price-history`,
  `GET price-hints`, `GET product-names`
- `vat-report`, `vat-report/export` (`side=SUPPLIER|CUSTOMER`)
- Dosya: `POST documents/INVOICE/:id` (47. aşamanın belge uçları)

## Veri

Yeni tablolar: `ledger_parties`, `ledger_tags`, `ledger_tag_links`,
`vat_groups`, `ledger_invoices`, `ledger_invoice_lines`,
`ledger_allocations`. `expenses` tablosuna `supplier_id` ve `invoice_id`,
`recurring_costs` tablosuna `supplier_id` eklendi. Hepsinde `account_id` ve
satır düzeyi güvenlik kuralı vardır; hesap verisi dışa aktarımına dahildir.
Geçiş klasörü: `20270124000000_ledger`.

## Kararlar ve varsayımlar

- **Tek kart tablosu.** Tedarikçi ve müşteri ayrı tablolar yerine tek kartta
  iki işaretle tutuldu; aynı firma iki rolde de olabiliyor ve vergi numarası
  tekilliği tek yerde denetleniyor. 49. aşama tedarikçiyi serbest metin
  tutuyor; kartlara bağlama bu aşamanın alanıdır.
- **Bakiye saklanmaz, hesaplanır.** Onay, onay kaldırma ve iptal bakiyeyi
  kendiliğinden doğru bırakır; "bakiye bozuldu" türünde bir hata olamaz.
- **Kendi kendini onaylama serbest.** Hem girme hem onaylama izni olan kişi
  kendi belgesini onaylayabilir, taslağı doğrudan da onaylayabilir. Küçük
  işletmede tek yetkili olabilir; ayrım izinlerle yapılır.
- **Onay bekleyen belge düzenlenebilir** ve onay bekliyor olarak kalır;
  reddedilen belge düzenlenince taslağa döner.
- **İptal kalıcıdır.** İptal edilen belge yeniden onaylanamaz; numarası yeni
  bir belgede kullanılabilir.
- **Aynı belge numarası**, aynı işletme, tür ve cari için iki kez girilemez
  (409 `DOCUMENT_NO_IN_USE`). Ödeme ve tahsilata numara yazılmazsa sistem
  üretir.
- **Geleceğe tarihli belge girilemez**; vade belge tarihinden önce olamaz;
  irsaliye dışında toplamı sıfır olan belge kaydedilmez.
- **İrsaliye kalemleri** kalem listesinde görünür ama fiyat geçmişine ve KDV
  raporuna girmez.
- **Ödeme belgesinde ödeme şekli** varsayılan havale/EFT'dir. "Kasadan" ödeme
  kasa kapanışının gider satırıdır, burada seçilemez.
- **Gider kaydı yalnızca kategori seçilmişse açılır.** Böylece mal alımı
  faturası, ileride stok maliyeti olarak izlenecekse giderlere iki kez
  yazılmaz.
- **Kapsam.** Kart işletme düzeyinde, belge şube düzeyindedir. Şube kapsamlı
  kişi kartı görür ama yalnızca kendi şubelerinin belgelerini ve o belgelerden
  hesaplanan bakiyeyi görür.
- **Etiket ve KDV grubu yönetimi** işletmenin tamamını kapsayan
  `FINANCE_MANAGE` ister; tek şubenin yöneticisi ortak tanımı değiştiremez.
- **KDV raporu** yalnızca `FINANCE_VIEW` ile görülür; yalnızca fatura giren
  kişi KDV sayfasında ürün KDV gruplarını görür.
- **Listeler** en çok 1000 kayıt döndürür ve kesildiğini söyler; tamamı dışa
  aktarımla alınır.
- **Bildirim tercihi.** Fatura bildirimleri var olan "Gider ve kasa" bildirim
  sınıfındadır. Bu sınıfın tercih satırı 47. aşamada yalnızca kasa kapanışı
  girebilenlere gösteriliyor; fatura bildirimi alan ama kapanış giremeyen
  kişi bildirimi alır fakat tercih satırını görmez. Düzeltmesi küçük bir
  değişikliktir, başka aşamanın alanına girmemek için yapılmadı.
- **Menüde bekleyen onay sayısı** gösterilmiyor; sayı Faturalar sayfasındaki
  sekmede ve rapor özetindeki bantta yer alır.
- **Modül adı** "Gider ve kasa" olarak kaldı; açıklamasına cari ve fatura
  eklendi.
- **Tutar sınırı.** Bir belgenin toplamı en çok 20.000.000,00 TL olabilir
  (tam sayı sütununa sığan değer).
- **Demo verisi eklenmedi.** `apps/api/src/demo/` tasarım akışına aittir ve
  47. aşamanın finans verisi de orada yok. Eklenecekse gerekenler: FINANCE
  modülünün demo hesabında açılması, iki tedarikçi ve bir müşteri kartı,
  birkaç onaylı ve bir onay bekleyen gider faturası, bir ödeme ve eşlemesi,
  iki etiket; hepsi belge numarasına göre yinelenmeden çalışacak biçimde.

## Testler

- `apps/api/src/finance/ledger.spec.ts`: yuvarlama, oranlı paylaştırma,
  fatura hesabı, VKN ve TCKN denetimi, bakiye ve ekstre, vade durumu.
- `apps/api/test/ledger.e2e-spec.ts` (28 test): modül kapalı, izin ayrımı
  (girme, onaylama, silme), hesap ayrımı, şube kapsamı, yuvarlama örnekleri,
  bakiye (taslak etkisiz, onay etkili, onay kaldırma ve iptal geri alır),
  eşleme, vade görünümleri, etiketler, KDV grupları, raporlar, dışa aktarma,
  denetim kaydı, hesap verisi dışa aktarımı.
- `apps/web/src/pages/panel/finance/ledger.test.tsx` (20 test): yardımcılar,
  menü, cari listesi ve kartı, ekstre, onay kuyruğu, fatura ve ödeme formu,
  kalemler ve fiyat geçmişi, etiketler, KDV raporu ve grupları, gider formu
  ve rapor özeti bağlantısı.
