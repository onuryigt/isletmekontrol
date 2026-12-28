# Faturaya kalem seçerek itiraz ve şubenin hesap mutabakatı

Sunucu hazır; ekran yapılacak (fatura ayrıntısı, itiraz listesi, merkez ofis ekstresi). Yeni alanlar yalnız eklenir; bugünkü ekran aynen çalışır.

**Yetenek bayrakları:** `GET /finance/invoices/:id/disputes` içinde `acceptsLines: true`; `GET /franchise-office/branches/:id/statement` içinde `acceptsReportedBalance: true`. Yoksa sunucu eskidir.

## 1. Faturaya itiraz

### Kim ne yapar

- **Tedarikçi ya da müşteri faturası:** itirazı biz kaydederiz, biz sonuçlandırırız (bugünkü gibi).
- **Şubeler arası fatura** (`internal: true`; merkezin ücret faturası, faturalı transfer): itirazı faturayı **alan** şube kendi alış faturasından açar. Yalnız faturayı **kesen** taraf sonuçlandırır. İtiraz iki tarafın faturasında ve `GET /finance/invoice-disputes` listesinde görünür.
- Düğmeleri `canDispute`, `canResolve` ve `canReply` ile gösterin; yetkiyi ekranda hesaplamayın.
- Bir faturada aynı anda tek açık itiraz olur.

### Açma

Kalemler ve kalanları: `GET /finance/invoices/:id/returnable` → `lines[]` (`lineId`, `remainingQuantity`, `remainingTotal`). Şubeler arası faturada da okunur (`canReturn` orada `false` kalır).

```json
// POST /finance/invoices/:id/disputes
{ "raisedBy": "US", "reasonCode": "MISSING_QUANTITY", "reason": "2 çuval eksik",
  "lines": [{ "lineId": "…", "quantity": 2 }] }
```

- Kalemde `quantity` yazılırsa tutar faturadan hesaplanır; yalnız fiyata itirazda `amount` (KDV dahil, kuruş) yazılır; ikisi de yoksa kalemin kalanı alınır.
- `lines` yerine eskisi gibi `amount` ya da hiçbiri (faturanın tamamı) gönderilebilir.
- Hazır sebepler aynı yanıttaki `reasons[]` içindedir: `code`, `label`, `needsNote` (açıklama zorunlu), `needsFile` (şubeler arası itirazda kanıt dosyası olmadan kabul edilemez). Listeyi ekrana gömmeyin.

### Kanıt ve yazışma

| Uç | Ne yapar |
|---|---|
| `POST /finance/invoice-disputes/:id/files` | Dosya ekler (multipart `file`; JPEG, PNG, WebP, PDF; itiraz başına 10) |
| `GET /finance/invoice-disputes/:id/files/:fileId` | Dosyayı verir |
| `DELETE /finance/invoice-disputes/:id/files/:fileId` | Yalnız yükleyen, itiraz açıkken |
| `POST /finance/invoice-disputes/:id/messages` | `{ "body": "…" }`; yalnız `internal` itirazda, iki taraf da yazar |

Kanıt isteyen sebepte itiraz dosyasız açılır; `evidenceMissing: true` iken ekran şubeye "dosya ekleyin" desin.

### Sonuç

```json
// POST /finance/invoice-disputes/:id/resolve
{ "outcome": "ACCEPTED", "note": "…", "settlement": "PRICE_DIFFERENCE",
  "lines": [{ "lineId": "…", "amount": 3000 }], "documentNo": "F-1", "documentDate": "2026-12-27" }
```

| `settlement` | Şubeler arası fatura | Cari faturası |
|---|---|---|
| yazılmazsa | fark faturası kesilir | belge açılmaz (`followUp` ne yapılacağını söyler) |
| `PRICE_DIFFERENCE` | iki tarafa onaylı fark faturası; ücret faturasında şubenin merkeze borcu düşer | fark faturası taslağı (`documentNo` zorunlu) |
| `RETURN` | 409; mal transferle döner | kalem ve miktarla iade taslağı (`documentNo` zorunlu) |
| `NONE` | belge açılmaz | belge açılmaz |

- Bir kısmını kabul etmek için `lines` (kalem seçilmiş itirazda) ya da `amount` yazılır.
- Yanıtta `settlementInvoiceId` (itiraz edilen faturanın tarafı), `counterSettlementInvoiceId` (kesenin tarafı), `acceptedAmount`.
- Fark faturası miktarı düşürmez, kalan malı ucuzlatır: sonraki iade indirilmiş fiyattan hesaplanır.
- Şubeler arası fark elle iptal edilmez; ücret faturası ya da transfer iptal olunca birlikte iptal olur.

### Bildirimler

`FINANCE_INVOICE_DISPUTED` (kesen tarafa), `FINANCE_INVOICE_DISPUTE_MESSAGE` (karşı tarafa), `FINANCE_INVOICE_DISPUTE_DECIDED` (itiraz edene). Hepsi kişinin kendi tarafının faturasını açar.

### Hata kodları

| Kod | Durum | Anlamı |
|---|---|---|
| `DISPUTE_OPEN` | 409 | Faturada açık itiraz var |
| `DISPUTE_WRONG_SIDE` | 409 | Şubeler arası faturada itirazı alan şube açar |
| `DISPUTE_EVIDENCE_MISSING` | 409 | Sebep kanıt istiyor, dosya yok |
| `DISPUTE_CLOSED` | 409 | İtiraz sonuçlanmış; ekranı yenileyin |
| `DISPUTE_INVOICE_CANCELLED` | 409 | Fatura bu arada iptal edilmiş |
| `DISPUTE_RETURN_BY_TRANSFER` | 409 | Şubeler arasında iade transferle yapılır |
| `DISPUTE_NOT_INTERNAL` | 409 | Tedarikçi itirazında yazışma e-postayla |
| `DIFFERENCE_EXCEEDS` | 400 | Kalan tutardan fazlası istendi (`remaining`) |

## 2. Şubenin hesap mutabakatı

`PUT /franchise-office/branches/:id/statement/answer` gövdesine iki alan eklendi:

```json
{ "from": "2026-11-01", "to": "2026-11-30", "status": "DISPUTED", "note": null,
  "reportedBalance": 125000, "entryIds": ["…"] }
```

- `reportedBalance`: şubenin kendi hesabındaki bakiye (kuruş; eksi: merkez borçlu). `entryIds`: ekstrenin hatalı bulunan satırları.
- İtirazda not, bakiye ya da satırlardan en az biri yeter. Onayda ikisi de yazılmaz.
- Ekstre yanıtında `ack.reportedBalance`, `ack.difference` (şubenin bakiyesi eksi ekstre), `ack.entryIds`, `ack.files[]` ve satırlarda `disputed`.
- Dosya: önce itiraz kaydedilir, sonra `POST /franchise-office/branches/:id/statement/files?from=&to=` (multipart `file`). Okuma: `GET …/statement/files/:fileId`.
- Merkez `FINANCE_STATEMENT_DISPUTED` bildirimi alır (`entityType: BRANCH`).

## Bilinen sınırlar

- Fark faturası stok kartının maliyetini değiştirmez.
- Şubenin bakiyesi yanlış bulunursa merkez hareketi iptal eder ya da düzeltme girer; şube ekstreyi yeniden yanıtlar.
- Eski sürüme dönülürse fark faturası faturanın açık tutarından düşmeye devam eder, ama eski sürüm kalan kalem tutarını indirmez.
