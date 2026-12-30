# Faturada tevkifat ve KDV istisnası (simpra-musteri-baglanti-48)

Tevkifatta KDV'nin bir bölümü karşı tarafa ödenmez; alıcı onu vergi dairesine yatırır. Örnek: 10.000 TL yemek hizmeti, %10 KDV, 5/10 tevkifat → KDV 1.000, alıcıda kalan 500, ödenecek 10.500.

## Ekranın bilmesi gerekenler

Fatura formunda alanlar kalemin ayrıntısında durur (`InvoiceFormDialog.tsx`): KDV'li kalemde tevkifat kodu ve oranı, %0 kalemde istisna kodu.

`POST /finance/invoices` ve `PATCH /finance/invoices/:id` kalemlerinde üç isteğe bağlı alan (alış ve satış; irsaliyede 400):

| Alan | Değer |
|---|---|
| `withholdingCode` | GİB tevkifat kodu: `6xx` kısmi, `8xx` tam. Boş: `null` |
| `withholdingRate` | KDV'nin onda kaçı alıcıda kalır, 1–10. Kodla birlikte yazılır. `8xx` için 10, `6xx` için 1–9 |
| `exemptionCode` | GİB KDV istisna kodu (`2xx`, `3xx`). Yalnız `vatRate: 0` kalemde |

- Kodun GİB listesinde bulunması ve kodun güncel oranı denetlenmez; liste ve oranlar değişebilir. Kullanıcı muhasebecisinin verdiği kod ve oranı yazar. Tevkifatın uygulanacağı alt tutar sınırı da denetlenmez. Ekran bunu kısa bir notla söylesin.
- `withholdingRate` ekranda "5/10" diye gösterilir.
- Fatura (liste ve ayrıntı): `withheldVat`. **`grandTotal` artık ödenecek tutardır**: tevkif edilen KDV düşülmüştür. `vatTotal` KDV'nin tamamıdır. Tevkifatsız faturada `withheldVat` 0'dır, hiçbir toplam değişmez.
- Ayrıntıda kalem: `withholdingCode`, `withholdingRate`, `withheld`, `exemptionCode`. `lines[].total` matrah + KDV'dir, tevkifat düşülmemiştir.
- Toplam alanında `withheldVat > 0` iken "Tevkif edilen KDV −…" satırı ve "Genel toplam" yerine "Ödenecek tutar" yazılır (PDF böyledir).
- `PATCH` ile `lines` gönderirken üç alanı da gönderin. Hiçbir kalemde bu alanlar yoksa (eski ekran) aynı ad ve KDV oranındaki kalemin kodları korunur; `null` gönderilen alan silinir.
- Kargo KDV'sinde tevkifat yoktur.

## İade ve itiraz

- Asıl faturadan iade, tevkifatı da payı kadar geri alır; kod ve oran iade kalemine geçer.
- `returnable` kalemlerinde yeni `remainingWithheld`. Kalemin `remainingTotal`'ı tevkifat düşülmüş tutardır: `remainingBase + remainingVat - remainingWithheld`.
- İtirazda kalem tutarı da ödenecek tutar üzerinden sınırlanır.

## Raporlar ve muhasebe

- `GET /finance/vat-report`: cari, ay ve toplamda `withheld`. `vat` KDV'nin tamamıdır. Dosyada son sütun "Tevkifat (TL)".
- `GET /finance/vat-locks` özetinde `totals.withheldSales` (alıcıların beyan edeceği) ve `totals.withheldPurchases` (bizim sorumlu sıfatıyla yatıracağımız). `totals.output` satışta alıcıda kalan KDV düşülmüş tutardır; `byRate` KDV'nin tamamını gösterir. `withheldPurchases` ayrı bir beyannameyle ödenir, `payable` içine katılmaz.
- Fatura dosyasında yeni "Tevkifat (TL)" sütunu; "KDV hariç" doğru kalır.
- Muhasebe fişi: satışta 391'e yalnız bizim beyan edeceğimiz KDV yazılır. Alışta 191 KDV'nin tamamı, tevkif edilen bölüm "Sorumlu sıfatıyla ödenecek KDV" (360.02; hesap eşlemesinden değişir).
- Gider kaydı tevkif edilen KDV'yi de taşır: tedarikçiye ödenmese de işletmeden çıkar.

## Gelen e-Fatura

- Belgedeki tevkifat ve istisna kodu okunur, taslağa ve aktarılan faturaya yazılır. `GET /finance/e-belge/incoming/:id` kalemlerinde, yükleme taslağında ve toplu okumada aynı üç alan vardır; form taslağı kaydederken bunları geri göndermelidir.
- Kod yalnız belge toplamında yazıyor ve tutar tek bir kalem kümesiyle tutmuyorsa tahmin edilmez; "toplam farklı" uyarısı çıkar, kullanıcı kodu kaleme yazar.
- Bu sürümden önce gelmiş belgelerde alanlar boştur; belge yeniden yüklenirse aynı kayıt döner. Kodu taslak faturada yazın.

## Kapsam dışı

Adisyondan kesilen satış belgesinde (e-Arşiv, e-Fatura) tevkifat ve istisna yoktur: gerçek entegratör bağlantısı gelince (isletme-115) birlikte yapılır. Kurumsal müşteriye tevkifatlı fatura Finans'taki satış faturasıyla kaydedilir.
