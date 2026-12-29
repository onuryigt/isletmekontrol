# CSV, JSON, HTML ve düz metin faturadan taslak

Fotoğraf, PDF ve e-Fatura XML kabul eden üç uç artık CSV, JSON, HTML ve düz metin de alır. Metin sunucuda okunur: dışarı
gönderilmez, kredi harcamaz ve belge okuyucu bağlı olmasa da çalışır.

| Uç | Dosya alanı | Yetki |
|---|---|---|
| `POST /ai/invoice-draft?branchId=&kind=` | `file` | AI_USE ve fatura oluşturma (değişmedi) |
| `POST /finance/invoice-reader/read?businessId=` | `file` | fatura oluşturma (değişmedi) |
| `POST /finance/invoice-reader/batches?businessId=` | `files` | fatura oluşturma (değişmedi) |

Yanıttaki `via` artık `XML`, `READER` ya da `TEXT` olabilir. Toplu okumada belge satırının `mimeType` değeri
`text/csv` ya da `text/plain` olur; dosyası aynı uçtan geri iner. Yetenek bayrağı yoktur: eski sunucu bu dosyaları 400
ile (toplu okumada `FAILED` satırıyla) reddeder. Dosya seçiciye `.csv,.txt,.json,.html,.htm,.gif` eklenir.
JSON ve HTML `text/plain` olarak saklanır ve iner: yüklenen sayfa bizim adresimizde sayfa olarak açılmaz.

GIF fatura sunucuda PNG'ye çevrilip (ilk kare) belge okuyucuya fotoğraf gibi gider; kredi kuralı fotoğrafla aynıdır.

## Okunan biçim

Tablo: ayırıcı noktalı virgül, sekme, dikey çizgi ya da virgül. Başlık satırında ürün adı ve birim fiyat (ya da satır
tutarı) sütunu bulunmalı. Tanınan sütunlar Türkçe ve İngilizce adlarıyla ürün, miktar, birim, birim fiyat, KDV dahil
fiyat, KDV oranı, iskonto tutarı ya da yüzdesi (`%10`), tutar, barkod, ürün koduna; belge bilgisi fatura no, tarih, vade, tedarikçi, VKN, para
birimi ve genel toplama karşılık gelir. Belge bilgisi `Fatura No;A1` ya da `Fatura No: A1` satırıyla da yazılabilir.

Tedarikçinin adı ve vergi numarası yalnız dosyada dayanağı varsa yazılır: `Satıcı`, `Tedarikçi` ya da `Firma` yazısının
altında, adı satıcıyı söyleyen alanda ya da alıcının numarası ayrıca yazılıysa ondan önceki tek numarada. `Alıcı`, `Sayın`,
`Fatura Adresi`, `Teslimat` gibi yazıların altındaki numara tedarikçiye yazılmaz. Satıcının adından sonra adres, iletişim ya da tanınan alan
olmayan bir yazı gelirse (`Abone`, `Yetkili Kişi`) satıcının bölümü orada biter. Başlığın hemen
altındaki etiketsiz yazı da ancak şirket adına benziyorsa (`Ltd`, `Şti`, `A.Ş.`) ad sayılır. Satıcı başlığının sağındaki sütunda duran numara yazılmaz. Kimin olduğu belli olmayan numara boş kalır ve
`supplierTaxId` işaretlenir; kişi elle seçer.

Serbest metin: her satırda `Domates 5 kg x 40,00 TL KDV %1`.

```
Fatura No;HAL2027000000005
Tarih;05.03.2027;Tedarikçi;Hal Sebze Ltd.
Ürün;Miktar;Birim;Birim Fiyat;KDV %
Domates;5,5;Kg;40,00;1
Genel Toplam;222,20
```

İki türlü okunabilen (`1.250`), eksik olan ya da satır tutarını tutturmayan alanlar `draft.uncertainFields` listesinde
döner (bkz. okunan-belge-para-birimi-ve-guven.md). Satırda başlıktan çok hücre varsa (virgülle ayrılmış dosyada `40,00`)
sütunlar kaymış olabilir: satırın alanları işaretlenir ve `draft.warnings` nedenini söyler. Bir dosyada tek fatura bulunur; en çok 1 MB ve 200 kalem.

Para birimi yazılı alandan, yoksa tutarların ya da sütun başlığının yanındaki işaretten (`12,50 USD`, `€40`, `Birim Fiyat
(USD)`) okunur. Dosyada hiç yazmıyorsa `draft.currency` null döner ve tutarlar işletmenin para biriminde sayılır; birden çok
para birimi varsa `currency` işaretlenir.

Kalem tablosunun içindeki toplam ve vergi satırları (`Hesaplanan KDV`, `KDV Matrahı`, `Toplam İskonto`) ürün sayılmaz: adı yalnız bu
sözcüklerden oluşan ve yanında tek sayı bulunan satır atlanır. Kalemler ödenecek tutarı tutturmuyorsa taslak uyarır.

## JSON

Alan adları yukarıdaki sütun adlarıyla aynıdır; `birim_fiyat`, `birimFiyat` ve `unitPrice` yazımları tanınır, iç içe nesneler
okunur (`supplier.name`, `product.barcode`, `quantity.value`). Kalem listesi, ürün adı yanında miktar ya da birim fiyat
taşıyan listedir; yalnız ad ve tutar taşıyan liste (ödemeler, vergi dökümü) kalem sayılmaz. Tutarlar lira yazılır, kuruş değil.
`customer`, `faturaAlıcısı`, `deliveryAddress` gibi alanlardaki ad ve vergi numarası tedarikçiye yazılmaz; adı tanınmayan nesnedeki (`muhatap.taxId`) ya da belgenin kökünde satıcı adı olmadan duran numara da boş bırakılır. `kdvDahil: true` ya da `taxIncluded: true`
fiyatları KDV dahil sayar. Belge bilgisi farklı birden çok liste varsa dosya "birden çok fatura" diye reddedilir.

## HTML

Kalem tablosu başlığından bulunur; aynı başlıkla süren tablolar birleşir. Belge bilgisi sayfanın yazısından ve öteki
tablolardan okunur. Tedarikçi kuralı yukarıdakiyle aynıdır. Sayfadaki kod çalıştırılmaz,
dış adreslere gidilmez.

İade faturası JSON, HTML ve metinden ayırt edilmez: `isReturn` her zaman `false` döner.

## Hatalar (400)

| Kod | Ne zaman |
|---|---|
| `UNSUPPORTED_DOCUMENT` | Excel, Word, bozuk GIF, HEIC, RTF ya da tanınmayan ikili dosya |
| `NO_INVOICE_IN_TEXT` | Metinde fatura kalemi yok, birden çok fatura numarası var ya da dosya 1 MB'tan büyük |

`message` istek dilinde gelir ve olduğu gibi gösterilir.
