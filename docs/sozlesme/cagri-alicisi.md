# Çağrının alıcısı (ekran sözleşmesi)

Sunucu hazır. QR menüden, masadaki zilden ya da başka terminalden açılan çağrıyı hangi terminallerin aldığını sunucu belirler; görünme, bildirim ve yanıtlama aynı kurala uyar.

- "Garson çağrısı bildirimi alır" ayarı açık en az bir satış terminali varsa yalnız ayarı açık terminaller alır.
- Hiç yoksa çağrı şubenin eşleşmiş ve iptal edilmemiş bütün satış terminallerine (kasa ve sipariş) düşer.
- Müşteri ekranı, kiosk ve yazdırma köprüsü hiçbir zaman almaz; mutfak ekranı yalnız kendi ayarı açıksa alır. Tek başına mutfak ekranı alıcı sayılmaz, çağrı satış terminallerine de düşer.
- Zil sesi her terminalin kendi zil ayarındadır; kural sesi açmaz.

## Alanlar

| Uç | Alan |
|---|---|
| `GET /pos/delivery/:branchId` | `receivers`: ayarı açık terminallerin adları (değişmedi, yalnız çağrı alabilenler yazılır). `fallbackReceivers`: seçili alıcı olmadığı için çağrıyı alan terminallerin adları; seçili alıcı varsa boş |
| `GET /pos/terminal-events/stream` | `hello` ve `settings` olayındaki `waiterCalls`: bu terminal çağrı alıyor mu. Ayarın kendisi değil, kuralın sonucudur |

Ekran çağrı listesini göstermek için kendi `settings.waiterCalls` ayarına değil akıştaki `waiterCalls` değerine bakmalı. Ayar değişince akıştaki değer en geç bir dakikada yenilenir; yeni açılan çağrının kime gideceği ise çağrı anında hesaplanır.

## Kaçan telefon aramaları

`GET /pos/terminal/delivery/inbox` yanıtında `calls` değişmedi: telefon araması beş dakika boyunca orada görünür. Yanıtlanmadan süresi geçen aramalar `missedCalls` alanına geçer.

- `missedCalls`: `{ id, phone, createdAt }[]`, son 24 saat, en yenisi önce, en çok 50 satır. Telefon siparişi kapalıysa alan gelmez; ekran alan yoksa listeyi gizler.
- Siparişe başlamak ya da silmek için `POST /pos/terminal/delivery/answer/:id`. Aynı numaranın daha eski yanıtsız aramaları da kapanır; başka numaralar kalır.
- Numara şifreli saklanır ve 24 saat sonra kaydıyla birlikte silinir. Yarım saat içinde art arda gelen aramaların kaydı ilkiyle birlikte silinir.

### Kaçan telefonların sonucu

Arama kaydı silinirken geriye numarasız bir sonuç kalır (`pos_phone_attempts`: an, sonuç, daha önce sipariş vermiş mi). Numara, ad ya da müşteri kimliği yazılmaz; sonuç 90 gün sonra silinir.

`GET /pos/delivery/:branchId/caller/missed` (`POS_MANAGE`; panel yanıtında `missedCallReport: true` varsa sorun): `{ days: 30, from, calls, missed, ordered, lost, lostKnown, worst }`.

- Yarım saat içinde art arda gelen aramalar bir kez sayılır. Beş dakikada kasada açılan ya da yarım saatte o numaraya sipariş girilen arama kaçmış sayılmaz (telefon elden açılmış olabilir).
- `ordered`: kaçtı ama ilk aramadan sonraki 24 saatte sipariş verdi. `lost`: vermedi; `lostKnown` bunlardan daha önce sipariş vermiş olanlar.
- `worst`: en çok kaçan saat (`HOUR`, 0-23) ve günler (`DAY`, 0 pazar), en çok 3. En az 10 arama ve 5 kaçan gerekir; genel oranın en az 1,5 katı olmalı ve rastlantıyla açıklanabilen yazılmaz.
- Son 24 saat sonuçlanmadığı için girmez. Kayıt bu sürümle başlar (`from`: ilk kaydın günü).
