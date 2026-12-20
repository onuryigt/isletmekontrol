# Yazar kasa (ÖKC) entegrasyonu · ilk dilim

Bu dilim Hugin Cloud Link sunucu uçlarını ve adisyondan yazar kasaya giden satış emrini ekler. Her şey **sahte cihazla** sınandı. Gerçek Hugin ya da Ingenico cihazıyla hiçbir şey denenmedi. Gerçek cihaz için firmaya entegratör başvurusu gerekir; bu ürün sahibinin işidir.

İki yol vardır:

| Yol | Bağlantı | Bu dilimde |
| --- | --- | --- |
| Hugin Cloud Link | Cihaz, Hugin TSM üzerinden **bizim HTTPS sunucumuza** bağlanır, emir çeker | Yazıldı (sahte cihaz) |
| GMP3 (Hugin, Ingenico) | Kasa uygulaması cihaza **yerel ağdan ya da seri porttan** bağlanır | Yalnız tasarım (aşağıda) |

## 1. Hugin Cloud Link sözleşmesi

Kaynak: `github.com/huginsdk/cls-demo` deposunun README'si, `data/` örnekleri, FastAPI ve ASP.NET örnekleri. Postman koleksiyonu depoda yok (README bağlantısı boş), bu yüzden tam yanıt örnekleri görülemedi.

| Metot | Yol | Yön | Anlamı |
| --- | --- | --- | --- |
| GET | `/hugin/v1/orders` | Cihaz çeker | Açık sipariş özetleri: `data.orders[] = {orderId, orderTitle, amount}`. Sipariş yoksa **204**. |
| GET | `/hugin/v1/orders/{orderId}` | Cihaz çeker | Sipariş gövdesi `data`. Yoksa **404** `ERR_NO_ORDER`. |
| POST | `/hugin/v1/orders/{orderId}/result` | Cihaz gönderir | **Hata bildirimi**: `{code, title, description}`. Yanıt `{status:"SUCCESS"}`. |
| POST | `/hugin/v1/sales` | Cihaz gönderir | **Tamamlanan satış**. Yanıt `data.confirmationCode`. |

- Kimlik: her istekte `X-ApiKey`. Yanlışsa **401** `PASSWORD_NOT_ACCEPTED`.
- Zarf: `{status, data?, error?: {code,title,description}, metadata: {timestamp, instance?, settingsHashValue?}}`.
- `GET /orders` isteğe bağlı `X-Settings-Hash` başlığı alır, yanıtta `metadata.settingsHashValue` döner.
- Tutarlar metin ve iki ondalıklı (`"500.00"`). `vatRate` tam sayı yüzde (`10`). Tarih `YYYYMMDD`. `isWaybill` metin (`"false"`).
- Sipariş gövdesi: `orderName, documentType, documentTitle, documentDate, isWaybill, customer?, items[] {name, amount, vatRate, barcode, referenceCode, discount{rate,code,note}, salesPerson, itemNotes}, allowedPaymentTypes[], checkDiscountOnPaymentAttempt[], totals {documentTotal, discount?}, footerNotes[]`.
- Ödeme türleri: `CASH`, `CHECK`, `EFT_POS.QR`, `EFT_POS.PINPAD`, `EFT_POS.NFC`, `EFT_POS.ICC`, `EFT_POS.SPLIT`.
- Satış gövdesi örneği: `saleType, documentTitle, customer, items[] {name, departmentId, quantity, unit, unitPrice, amount, vatRate, discount}, totals {documentTotal, netTotal, discounts[]}, footerNotes`.
- Hugin'e verilen: sunucu adresi (HTTPS zorunlu, `.../hugin/v1`) ve şifre.

### Doğrulanamayanlar

Aşağıdakiler örnekte yok ya da çelişkili. Kodda "doğrulanmadı" diye işaretli, gerçek cihazla teyit edilmeli:

1. **Şifre cihaz başına mı?** Örnek sunucu tek `CLS_API_KEY` kullanır. Biz her cihaza ayrı anahtar veriyoruz. Hugin kayıt başına tek şifre kabul ediyorsa şube/cihaz ayrımı için başka bir yol (ör. şubeye özel adres yolu) gerekir.
2. **Satışın emre bağlanması.** Satış gövdesinde emir kimliği yok. Biz `orderId` varsa onu, yoksa emre verdiğimiz `documentTitle` değerini kullanıyoruz.
3. **Fiş no ve Z no alan adları.** Örnek satışta yok. Biz `receiptNo`/`fiscalReceiptNo` ve `zNo`/`zReportNo` arıyoruz, yoksa fiş no olarak `documentTitle` yazılıyor. Gövde olduğu gibi saklanıyor, sonradan yeniden eşlenebilir.
4. **Bilgi fişi `documentType` değeri.** Örnekte yalnız `E_INVOICE` var. Varsayılan `RECEIPT`, `HUGIN_DOCUMENT_TYPE` ile değişir.
5. **Ödeme türü eşlemesi.** Nakit `CASH`. Kart ve yemek kartı `EFT_POS.ICC`, banka QR ve mobil `EFT_POS.QR`. Cihazın "tahsilat kasada yapıldı" bilgisini nasıl alacağı belli değil; `allowedPaymentTypes` cihazın kendisinin tahsil ettiğini düşündürüyor.
6. **Kalem tutarı.** Örnekte miktar yok, toplamlar kalemlerle tutmuyor (`order-1342`). Biz satır toplamını gönderiyoruz.
7. **Cihazın yoklama aralığı, zaman aşımı ve yeniden deneme davranışı.** Belgelenmemiş. 204'te gövde gönderilmez (HTTP kuralı). `settingsHashValue` anlamı bilinmiyor; biz gelen değeri geri yansıtıyoruz.
8. **Alan uzunlukları** (`orderId`, ürün adı). Biz 12 haneli onaltılık emir numarası veriyoruz.

## 2. Veri akışı

```
Kasa: son ödeme ──> adisyon PAID ──> pos_fiscal_orders (PENDING) ── adisyon ÖKC durumu BUSY (kilitli)
Cihaz: GET /orders ──> GET /orders/{no}  (FETCHED)
  ├─ POST /sales            ──> RECEIPT belgesi, emir DONE, adisyon ISSUED (fiş no)
  ├─ POST /orders/{no}/result ──> emir FAILED, adisyon UNMATCHED (neden)
  └─ yanıt yok, süre doldu  ──> alınmadıysa EXPIRED, alındıysa UNKNOWN (belirsiz); adisyon UNMATCHED
```

- **Emir ne zaman açılır:** adisyonun son ödemesi alınınca, tek emir, bütün ödemeleriyle. Ara ödemede emir yok. "Tek fiş kapalı" ayarı bulut bağlantısında yok sayılır. Kayıtta (gönderimde) kilit konmaz.
- **Ne taşır:** satırlar ve tutarları, KDV oranı (tam yüzde), izinli ödeme türleri ve toplam. İçeride `source` alanında mali satırlar ve ödemeler (tür, tutar) saklanır.
- **Emir açılamazsa** (kesirli KDV, eşlenmemiş ödeme türü, tutmayan toplam) ödeme engellenmez: adisyon `UNMATCHED` olur, neden yazılır, gün sonundaki "eşlenmemiş" listesinde görünür.
- **Tekillik:** adisyonun aynı anda tek açık emri olur (kısmi tekil dizin). Aynı satış ikinci kez gelirse aynı onay kodu döner, ikinci belge yazılmaz. Aynı hata ikinci kez gelirse bir şey değişmez. Tamamlanmış emre gelen hata yok sayılır. Emir satırı `FOR UPDATE` ile kilitlenir.
- **Zaman aşımı:** `HUGIN_ORDER_TIMEOUT_MS` (varsayılan 3 dk). Kasa kalp atışı, panel, kasadaki "Kontrol et" ve cihazın kendi yoklaması süresi geçen emirleri kapatır. Ayrı zamanlayıcı yok.
  - `EXPIRED`: cihaz emri hiç almadı, fiş kesilmedi. Yönetici **Eşle** ile yeni emir açar.
  - `UNKNOWN`: cihaz emri aldı ama dönmedi. **Para tahsil edildi, mali fiş belirsiz.** Adisyon `UNMATCHED`, neden "fiş durumu belirsiz". Cihaz geç de olsa satışı bildirirse belirsizlik kendiliğinden kalkar. Yönetici cihazdaki son fişe bakmadan Eşle'ye basmamalı; basarsa ve iki fiş gelirse ikincisi `UNMATCHED` belge olarak işaretlenir.
- **Tutar farkı:** cihazın bildirdiği `netTotal`/`documentTotal` emirle tutmazsa belge `UNMATCHED`, adisyon eşleme bekler.
- **Cihazdan başlatılan satış** (emre bağlanmayan): `DEVICE_SALE` belgesi, `UNMATCHED`, paneldeki hata listesinde.
- **Fiş iptali:** bulut bağlantısında sunucudan iptal yok, cihazdan yapılır (409).

### Anahtar ve yalıtım

- Panel: `POST /pos/fiscal/:branch/device/:id/cloud-key` anahtar verir, düz metin yalnız bu yanıtta görünür. Yeni anahtar eskisini hemen geçersiz kılar. `DELETE .../cloud-key/:key` iptal eder. Panel yalnız ön eki, oluşturma ve son kullanım zamanını gösterir. `POS_MANAGE` gerekir.
- Veritabanında yalnız SHA-256 özeti var (`pos_fiscal_cloud_keys.key_hash`). Özet `pos_fiscal_cloud_key_resolve` (SECURITY DEFINER) ile hesap, şube ve cihaza çözülür; iptal edilmiş anahtar, arşivlenmiş şube ya da Cloud Link olmayan cihaz dönmez. Gerisi hesabın RLS'i altında.
- Cihaz yalnız kendi şubesinin ve kendi cihaz kaydının emirlerini görür; başka şubenin emir numarasıyla gelen sonuç 404, satış o şubede eşlenmemiş belge olur.
- Cihaz kaydı: marka Hugin, bağlantı Bulut, protokol `CLOUD_LINK`. Sağlık penceresi 2 dk (cihaz yokladıkça güncellenir).
- Üretimde `HUGIN_CLOUD_LINK=on` verilmedikçe uçlar 401 döner ve ödeme yolu "deneme sürücüsü devre dışı" der.

### Dosyalar

- `apps/api/src/pos/edocument/hugin-cloud.ts` — eşleme, emir, süre, sonuç, satış, anahtar.
- `apps/api/src/pos/edocument/hugin-cloud.controller.ts` — cihaz uçları.
- `fiscal.service.ts`, `fiscal.controller.ts`, `fiscal.dto.ts`, `drivers.ts` — mevcut ÖKC akışına bağlantı.
- Göç `20270301006760_pos_hugin_cloud_link`: `pos_fiscal_cloud_keys`, `pos_fiscal_orders`, RLS ve çözücü fonksiyon.
- Testler: `hugin-cloud.spec.ts` (birim), `test/hugin-fake.ts` (sahte cihaz), `test/pos-fiscal-hugin.e2e-spec.ts`.

## 3. Sahte ile gerçek arasındaki farklar

| Konu | Sahte | Gerçek cihazda bilinmiyor |
| --- | --- | --- |
| Şifre | Cihaz başına anahtar | Hugin kayıt başına tek şifre olabilir |
| Satış ↔ emir | `documentTitle` = emir no | Cihaz bunu geri yolluyor mu |
| Fiş/Z no | `receiptNo`, `zNo` | Gerçek alan adları |
| Tahsilat | Kasada alındı, emir yalnız fiş için | Cihaz ödeme ekranı açıyor mu, nakit/kart ayrımı |
| Zaman | Süreyi test kısaltır | Yoklama aralığı, ağ kesintisinde cihaz kuyruğu |
| Belge türü | `RECEIPT` | Doğru değer |
| İptal/iade | Yok | Cihazdan iptal sonrası bildirim gelir mi |
| Z raporu | Gün sonu Z'si mevcut deneme sürücüsünden geçer | Cloud Link'te sunucudan Z isteği yok gibi görünüyor |

## 4. Gerçek cihazda yapılacak doğrulama listesi

1. Hugin'e adres ve şifre bildirimi; cihaz başına ayrı şifre mümkün mü.
2. Boş listede cihazın 204'ü doğru okuması; yoklama aralığı.
3. Tek kalemli nakit satış: emir çekilir, fiş kesilir, `/sales` gelir. Gövdedeki fiş no, Z no, EKÜ alanlarını kaydet.
4. Satışın hangi alanla emre bağlandığını teyit et (`documentTitle`, `orderId` ya da başka).
5. `documentType` değerleri: bilgi fişi, e-Arşiv, e-Fatura.
6. Kart, QR, yemek kartı ve karma ödeme: `allowedPaymentTypes` ile cihazın tahsilat davranışı. Kasada tahsil edilmiş ödemede cihaz yeniden ödeme ister mi.
7. %1, %10, %20 kalemler ve departman eşlemesi.
8. Kâğıt bitti, limit aşımı (`ERR_RECEIPT_LIMIT_EXCEEDED`) gibi hatalarda `/result` gövdesi.
9. Cihaz emri aldıktan sonra fişi kesip ağ kesilirse: sonradan `/sales` yeniden gönderiliyor mu (belirsiz durum).
10. Aynı satışın tekrar gönderilmesi; zarfta beklenen yanıt.
11. Cihazdan başlatılan satış ve cihazdan iptal/iade bildirimi.
12. Z raporu ve gün sonu numaralarının sunucuya gelip gelmediği.
13. HTTPS sertifikası, TLS sürümü, istek zaman aşımı.

## 5. GMP3 (Hugin ve Ingenico) tasarım notu

GMP3'te cihaz sunucuya gelmez; kasadaki uygulama cihaza bağlanır. Hugin'in örnek kütüphanesi (`huginsdk/fpu`, .NET 4.0, Java 6, C++) TCP ve seri port bağlantısı içerir; mesaj katmanında RSA ile anahtar değişimi ve simetrik oturum şifrelemesi görülüyor. Ingenico GMP3 kütüphanesi herkese açık değil; entegratör sözleşmesiyle gelir.

### Ortak sürücü arayüzü önerisi

Mevcut `FiscalDevice` arayüzü (`drivers.ts`) eşzamanlıdır ve sunucuda çalışır. GMP3 için aynı komut kümesi Windows kasada uygulanır, sunucu emri köprü komutu olarak yollar (`PosDeviceCommand`, `FISCAL_*` türleri zaten var):

```
interface Gmp3Driver {
  pair(): Promise<{ serial; registration; version }>          // eşleme ve anahtar değişimi
  status(): Promise<{ ready; paperOut; busy; lastReceipt; lastZ }>
  sale(order: { lines; payments; documentType; buyer? }): Promise<{ receiptNo; zNo; ekuNo? }>
  cancel(receiptNo): Promise<void>
  x(): Promise<Totals>;  z(): Promise<{ zNo; total }>
  lastReceipt(): Promise<{ receiptNo; total }>                // belirsiz sonuç sonrası sorgu
}
```

Hugin ve Ingenico bu arayüzün iki uygulaması olur. Sunucu tarafında emir, sonuç, zaman aşımı ve belirsiz durum Cloud Link'tekiyle aynı tabloyla (`pos_fiscal_orders`) yürür; değişen yalnız taşıyıcıdır (cihaz yoklaması yerine köprü).

### Bağlantı nerede durur

- `apps/windows-branch` köprüsü yerel ağdan (IP/port) ya da seri porttan cihaza bağlanır. Köprü yetenek bildiriminde zaten `ecr` listesi var; sunucu USB/yerel cihazı bu listedeki seri numarasıyla doğruluyor (`FiscalService.problem`).
- Kasa satış ekranı cihaza doğrudan bağlanmaz; tek sahip köprüdür (aynı cihaza iki istemci GMP3 oturumu açamaz).

### Eşleme ve anahtar değişimi adımları

1. Panelde cihaz kaydı: marka, model, seri, sicil, IP/port ya da seri port, yönetici PIN (mevcut alanlar).
2. Köprü cihaza bağlanır, GMP3 eşleme komutunu gönderir; cihaz onayını ekranda ister.
3. Anahtar değişimi (RSA ile oturum anahtarı) köprüde yapılır; oturum anahtarı köprünün yerel deposunda (Windows DPAPI) kalır, sunucuya gitmez.
4. Köprü seri ve sicili sunucuya bildirir; sunucu kayıtla karşılaştırır.
5. Cihaz değişirse ya da eşleme bozulursa bu adımlar baştan.

### İnternet yokken

- GMP3 yerel çalıştığı için fiş internet olmadan da kesilebilmeli: köprü emri yerel kuyruktan alır, sonucu kuyruğa yazar, bağlantı gelince sunucuya iletir (mevcut çevrimdışı kuyruk düzeni, `docs/pos-cevrimdisi.md`).
- Cloud Link internetsiz çalışmaz; kasada tahsilat sürer, emirler süre aşımıyla "eşleme bekliyor"a düşer, bağlantı gelince yöneticinin eşlemesi gerekir.

### Neden bu dilimde yazılmadı

- Windows kasa kodu (`apps/windows-branch`) başka bir çalışmada değişiyor; çakışmamak için dokunulmadı.
- GMP3 protokol ayrıntıları (eşleme mesajları, sertifika, hata kodları) üretici dokümanı ve test cihazı olmadan doğru yazılamaz; Ingenico kütüphanesi açık değil.
- Sahte bir GMP3 sürücüsü yalnız mevcut bellek sürücüsünü tekrar ederdi.

## Yapılmayanlar

- Gerçek cihaz, gerçek ödeme, gerçek mali fiş yok.
- Panel ve kasa ekranında anahtar oluşturma ve emir listesi için arayüz yok; uçlar ve yanıt alanları (`cloudKeys`, `cloudOrders`, ayrıntıdaki `orders`) hazır.
- Cihaz uçlarına istek sınırı ve istek kaydı yok.
- Cloud Link cihazı için gün sonu Z'si sunucudan istenmiyor; mevcut gün sonu akışı bu cihazda denemede bellek sürücüsünü kullanır, üretimde "Z bekliyor" kalır. Gerçek cihazda Z numarasının satışla mı yoksa ayrı bir uçla mı geldiği görülmeli.
- Cihazdan başlatılan satışı bir adisyona bağlayan ekran yok.
