# Cihazın etiket yazıcısı ve mutfak cihazının açılış ekranı

Panel ekranı (Yazıcılar, "Terminale göre baskı") ve mutfak ekranının açılışı hazır. Kasadaki "Etiket bas" düğmesi satış ekranını bekler.

## Panel

`GET /pos/printer-terminals?branchId=` satırında üç yeni alan vardır; yoksa sunucu eskidir, yeni alan göndermeyin.

| Alan | Anlamı |
|---|---|
| `labelPrinterId` | Bu cihazdan basılan ürün etiketinin yazıcısı ya da `null` |
| `kitchenScreenId` | Mutfak cihazının açılış ekranı (`kind: KDS`) ya da `null` |
| `kitchen` | Cihazın rolü "Mutfak ekranı" mı (salt okunur) |

`PUT /pos/printer-terminals/:id` ilk ikisini alır. Gönderilmeyen alan değişmez, `null` seçimi kaldırır. Yazıcı ya da ekran bu şubede ve etkin olmalıdır (`400`). Şube kopyalanınca seçim yeni şubedeki karşılığına bağlanır.

## Mutfak ekranı

`GET /pos/kds/state` yanıtında `homeScreen: { id, stationId } | null`. Ekran yalnız açılışta kullanır, elle yapılan seçimi geri almaz. `null` ise cihazda son bırakılan ekran ya da istasyon açılır. Arşivlenen ekran `null` döner.

## Kasadan etiket

`GET /pos/print/status` yanıtında `labelPrinterId`. Doluysa düğme gösterilir; `null` ya da yoksa gösterilmez. Cihazda seçim yoksa şubenin tek etiket yazıcısı gelir; birden çok yazıcı varsa tahmin edilmez.

```
POST /pos/print/labels   (cihaz anahtarı + personel oturumu)
{ "clientRequestId": "uuid", "menuItemId": "uuid", "copies": 2 }
→ { "jobs": [{ "id": "…", "status": "PENDING", "duplicate": false, … }] }
```

- `copies` 1-100, varsayılan 1. Fiyat ve ad sunucudan okunur (şubenin geçerli fiyatı).
- Yanıt gelmezse aynı `clientRequestId` ile yeniden gönderin: iş bir kez açılır.
- `400 POS_LABEL_PRINTER_REQUIRED`: etiket yazıcısı seçilmemiş. `400 POS_LABEL_ITEM`: ürün bu işletmede yok ya da arşivde.
- Bağlantı yokken basılmaz; çevrimdışı kuyruğa koymayın.
