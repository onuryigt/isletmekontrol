# Asistanın fatura taslağı kartı

`POST /ai/invoice-draft` (AI_USE ve fatura oluşturma yetkisi) yanıtına `reading` nesnesi eklendi. Öteki alanlar aynı.
Yetenek bayrağı: yanıtta `reading` varsa kart çizilir, yoksa bugünkü düz metin yanıt gösterilir.

```json
{
  "via": "READER",
  "result": { "status": "APPLIED", "invoiceId": "…", "path": "…", "notes": ["1 kalem stok kartıyla eşleşmedi; …"] },
  "reading": {
    "supplierName": "Manav Ali",
    "documentNo": "A-12",
    "documentTotal": 44200,
    "currency": "TRY",
    "lineCount": 2,
    "unmatchedLineCount": 1,
    "uncertainFields": ["lines.0.vatRate"],
    "model": "…",
    "durationMs": 3120
  }
}
```

- `documentTotal` belgede yazan ödenecek tutar (kuruş, belgenin para biriminde); okunamadıysa null.
- `unmatchedLineCount` stok kartı bulunmayan kalem sayısı. Satış faturasında, Stok modülü kapalıyken ya da taslak
  açılamadıysa null: "0" değil "bakılmadı" demektir.
- `model` yalnız yapay zekâ okuduğunda dolu; e-Fatura XML ve metin dosyasında null.
- `durationMs` belgenin okunma süresi.
- `uncertainFields` güven yüzdesi yerine kullanılır: hangi alanın denetleneceğini söyler (bkz.
  okunan-belge-para-birimi-ve-guven.md). Modelin kendi güven yüzdesi verilmez.

Öğrenilmiş satır eşleşmeleri artık asistanın alış taslağına da işlenir (stok kartı, birim ve çarpan). Taslak stoğu
etkilemez; onayda etkiler. `reading` konuşmaya kaydedilmez: konuşma yeniden açıldığında yalnız yanıt metni vardır.

`POST /finance/invoice-reader/read` yanıtı da `model` ve `durationMs` alanlarını verir.
