# Dövizle ödeme: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Döviz tutarları dövizin yüzde biridir (25,00 EUR = 2500).

## Kurlar (panel)
- `GET /pos-admin/currency-rates?businessId=` → `{ currency, revision, codes, canEdit, rates: [{ code, rate, updatedByName, updatedAt }] }`. `codes`: seçilebilen dövizler.
- `PUT /pos-admin/currency-rates` `{ businessId, rates: [{ code, rate }] }`. Tam listedir; gönderilmeyen döviz kapanır. `rate`: 1 dövizin işletme birimindeki karşılığı, elle girilir. Yetki: işletme genelinde `POS_MANAGE`.
- `PUT` isteğinde `expectedRevision`: ekranda görülen listenin `revision` değeri. Liste bu arada değiştiyse 409 `POS_CURRENCY_RATES_STALE` ve `current` (GET yanıtının aynısı) döner, hiçbir şey yazılmaz. Gönderilmezse denetlenmez (eski ekran). Sürüme ana para birimi de girer.
- **Merkez Bankası kuru** (`acceptsAuto: true` olan sunucuda, yalnız ana birimi lira olan işletmede): `GET /pos-admin/currency-rates/central-bank?businessId=` → `{ date, rates: [{ code, rate }] }`, hiçbir şey kaydetmez. Efektif alış kurudur; efektifi yayınlanmayan dövizde döviz alış. Ulaşılamazsa 503 `CENTRAL_BANK_UNREACHABLE`.
- `rates[].marginBp`: doluysa (-2000 ile 2000, on binde) kur kendiliğinden güncellenir: `bülten kuru × (1 + marginBp / 10000)`, dört ondalık. `null`: elle. `PUT`'ta gönderilmezse kuru değişmeyen döviz eskisi gibi kalır, kuru değişen elle olur. Sunucu listeye yarım saatte bir bakar; kur değişince kasalara `menu` gider, işlem kaydına yazılır, `updatedByName` "Merkez Bankası" olur. Bir seferde %20'den büyük değişim yazılmaz, eski kur kalır. Ulaşılamayan günde de eski kur geçer.
- İşletmenin para birimi değişince bütün kurlar kapanır; yeniden girilir. Açık kasalara `menu` olayı gider: yeni birim `GET /pos/menu/terminal` yanıtında `terminal.currency`, kurlar `currencyRates` içindedir. Oturumdaki eski birimi kullanmayın.

## Ödeme (kasa)
- `GET /pos/menu/terminal` yanıtında `currencyRates: [{ code, rate }]`. Boşsa döviz düğmesi görünmez. Kur değişince `menu` olayı gelir.
- `PAY` komutu, nakit yöntemle: `foreign: { code, amount, rate }`, `tendered` gönderilmez, `mode: "FULL"` önerilir. `rate` ekranda görünen kurdur.
- Karşılık = `round(amount × rate)`; kur altı basamaklı tam sayıya çevrilir, yarım kuruş yukarı yuvarlanır. Fazlası işletme biriminde para üstüdür (`change`), azı kısmi ödemedir.
- 409 `POS_CURRENCY_RATE_CHANGED` (`currency`, `rate`: yeni kur): menüyü yenile, yeni tutarı göster. 409 `POS_CURRENCY_CLOSED`. 400 `POS_FOREIGN_INVALID` (nakit değil ya da `tendered` da var). 400 `POS_FOREIGN_OFFLINE`: internet yokken düğme kapalı olmalı.
- Adisyonda ödeme satırı: `payments[].foreign { code, amount, rate }`; fişte de yazar. İade ve para üstü işletme birimindedir. Gün sonu fişinde her döviz ayrı satırdadır ("Nakit EUR: 33,00 = 1.630,00 TL"); "Nakit" yalnız işletme biriminde sayılan paradır.
- Müşteri ekranı: `GET /pos/customer-display/state` → `cart.foreign { code, amount, rate }`, yalnız son başarılı ödeme dövizle alındıysa; değilse `null`. Birim: aynı yanıttaki `currency`.

## Kasa sayımı
- `GET /pos/day-end`: `foreignCurrencies` sayım formunda gösterilecek dövizler. O kasada döviz alındığını söylemez.
- Ara sayım, kasa kapanışı ve gün sonu isteğinde `foreign: [{ code, amount }]`. `cash` ve `denominations` yalnız işletmenin birimidir; sunucu dövizi alındığı ortalama kurla ekler. Tam sayımda kur değişmiş olsa da fark çıkmaz.
- Yanıtta `foreign: [{ code, expected, value, counted, countedValue, diff }]`; `countedValue` sayılan dövizin karşılığıdır, eski kayıtlarda yoktur. `counted: null` sayılmadığını gösterir ve karşılığı nakit farkına düşer. Günün bir kasasında döviz sayılmadıysa gün toplamında `partial: true` gelir: `counted` öteki kasalarda sayılandır, `diff: null`; ekran "bir kasada sayılmadı" yazar. Rapor yetkisi olmayan ara sayımda yalnız kendi yazdığını görür.
- Döviz kasada bırakılmaz: `carryOver` yalnız işletme birimidir. Dövizi sayımda teslim alın.
