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
- Numara şifreli saklanır ve 24 saat sonra kaydıyla birlikte silinir (değişmedi).
