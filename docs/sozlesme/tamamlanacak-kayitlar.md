# Tamamlanacak giriş çıkış kayıtları

`GET /attendance/gaps?from=&to=&branchId=&membershipId=` (süzgeçler `GET /attendance` ile aynı). `ATTENDANCE_MANAGE` ister; yalnız yönetebildiği şubeler döner, hesap sahibi olmayan kendi kaydını görmez. Yalnız okur, göç yok. Adres yoksa sunucu eskidir: ekran bölümü hiç çizmez.

| `kind` | Ne zaman |
|---|---|
| `NO_CLOCK_OUT` | Çıkış unutulmuş: kayıt 14 saati geçmiş ya da sistem kapatmış. `recordId` dolu |
| `NO_RECORD` | Vardiya bitmiş, giriş çıkış yok **ve** kişi o saatlerde aynı şubenin kasasında en az iki işlem yapmış. `recordId` boş |

Kasada işlemi olmayan kayıtsız vardiya burada çıkmaz: kişi gerçekten gelmemiş olabilir, "Gelmedi" listesindedir. Kişinin kendisi düzeltme istemişse satır çıkmaz; karar talepte verilir.

| Dayanak | Anlamı |
|---|---|
| `shift` | Kaydın vardiyası |
| `till` | Kişinin aynı şubenin kasasındaki ilk ve son işlemi, sayısı. Çevrimdışı işlemde yapıldığı an. Kişinin sonraki girişinden sonrası sayılmaz |
| `usualOut` | Vardiya yoksa: girişe, son 60 günde en az beş kaydın ortanca süresi eklenir |

`suggest`: vardiya bitişi (yoksa `usualOut`), kasadaki son işlem daha geçse o; yalnız kasa varsa son işlem. Kayıtsız vardiyada vardiyanın saatleri, kasada daha erken ya da geç işlem varsa ona kadar uzar. Öneri şimdiyi, kişinin sonraki girişini ve 16 saati aşmaz; aşarsa `null`.

`suggest.sure`: vardiya ya da alışkanlık var ve kasadaki işlemler ondan en çok 90 dakika uzakta. `false` ise ekran tek dokunuş sunmaz, saati yöneticiye sordurur.

## Yazma

- `NO_CLOCK_OUT`: `PATCH /attendance/:id` `{ clockOutAt, reason, onlyIfMissing: true }`. Çıkış bu arada yazıldıysa `409 ATTENDANCE_COMPLETED`, bir şey değişmez.
- `NO_RECORD`: `POST /attendance`. Bu arada kayıt açıldıysa çakışma denetimi `409` döner.

Dayanak `reason` olarak düzeltme geçmişine yazılır. Toplu tamamlamada istekler sırayla gider; birinin hatası ötekileri durdurmaz.
