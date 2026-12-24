# Yoğunluk yanıtı (503 `BUSY`): ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Yeni uç, alan ya da yetenek bayrağı yoktur; yanıt eski sunucuda da aynıdır, ekran doğrudan `code` değerine bakar.

**Ne zaman gelir:** İstek veritabanı sırasını (istek başına toplam 4 sn) ya da satır/kasa kilidini (5 sn) zamanında alamadığında. Herhangi bir uçtan gelebilir. Satış ve ödeme isteklerinde kasa ekranının 10 saniyelik kesme süresinden önce dönmesi hedeflenir. Süresi uzatılmış işlerde (kasa açma, kapama, sayım; kilit sınırı 8 sn) ya da art arda birkaç kilit bekleyen istekte daha geç kalabilir; o zaman ekran bugünkü gibi kesilmiş istek akışını uygular ve aynı işlem kimliğiyle sorar.

```json
{ "statusCode": 503, "code": "BUSY", "message": "Sistem şu an yoğun. Biraz sonra tekrar deneyin." }
```

İleti altı dilde gelir, olduğu gibi gösterilebilir.

**Ne demektir:** Bekleyen veritabanı işlemi hiçbir şey yazmadan geri alındı. İşlem birkaç adımlıysa (ör. cihazla ödeme) önceki adım yazılmış olabilir. Bu yüzden:

1. Yazan istek **aynı** `clientOpId` (ya da `requestId`) ile yeniden gönderilir. Yazılmışsa sunucu ilk sonucu döndürür, ikinci kayıt açmaz. Yeni kimlik üretilmez.
2. Okuma isteği doğrudan yeniden gönderilebilir.
3. `/pos/replay` içinde aynı durum işlem satırında `status: "error"`, `error.status >= 500` olarak gelir; kuyruk bugün bunu kendisi yeniden dener, değişiklik gerekmez.

## Bugünkü ekranda eksik olan

`apps/web/src/pages/pos/useTicket.ts`, doğrudan ödeme: 503 alınca `GET /pos/ops/:clientOpId` sorulur. Sunucu "uygulanmadı" derse ekran yine de `POS_PAY_UNKNOWN` ("Ödemenin sonucu bilinmiyor") gösterir. Para güvenli, ama kasiyer gereksiz yere durur.

İstenen davranış, yalnız `err.status === 503 && err.code === 'BUSY'` iken:

- 1 sn, sonra 3 sn bekleyip **aynı istek gövdesi ve aynı `clientOpId`** ile en çok iki kez yeniden dene; düğme bu sırada kapalı kalsın.
- `200` gelirse olağan akış. `409 TICKET_VERSION` gelirse bugünkü sürüm çakışması akışı.
- Yine `BUSY` ise `GET /pos/ops/:clientOpId` sor. `applied: true` ise yanıttaki `ticket` ve `payment` kullanılır. `applied: false` ise ödeme alınmadı: sunucunun iletisini göster, düğmeyi aç, sonraki basışta aynı `clientOpId` kullanılsın.
- Yalnız bu sorgu da yanıtsız kalırsa bugünkü `POS_PAY_UNKNOWN` akışı sürsün.

Diğer 5xx yanıtlarında ve bağlantı kopmasında bugünkü davranış değişmez.

Örnek istek: `POST /pos/tickets/:id/commands`

```json
{ "type": "PAY", "clientOpId": "3f0c…", "version": 7, "paymentMethodId": "9a1b…" }
```
