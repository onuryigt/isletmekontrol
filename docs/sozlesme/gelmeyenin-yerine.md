# Gelmeyenin yerine

Vardiyası başladığı hâlde giriş yapmayan kişinin **kalan saatlerine** o anda kim yazılabilir. Göç: `20270301288700_yerine_vardiya` (`shifts.covers_shift_id`).

## `GET /shifts/:id/cover?start=`

`SHIFT_MANAGE` ister ve vardiyanın şubesini kapsamalıdır. Yalnız okur.

| Alan | Anlamı |
|---|---|
| `earliestStart` | En erken başlangıç: sonraki çeyrek saat |
| `startsAt`, `endsAt` | Yazılacak vardiya. `start` verilmezse `earliestStart`; verilirse o saat (dışarıdan gelecek kişi için). Geçmiş saat en erkene, çok geç saat bitişten yarım saat öncesine çekilir |
| `short` | Yarım saatten az kaldı; `candidates` boştur |
| `candidates[]` | Vardiya planındaki öneriyle aynı kural: o saatte engeli olmayan, o şubede çalışan kişiler. Gelmeyen kişinin vardiyası en çok kişi kuralında sayılmaz. Gece yarısından sonra kalan saat asıl vardiyanın gününe sayılır: aynı sabah başlayan vardiyaya dinlenme kuralı uygulanır. `warnings` uyarıdır, engel değildir |
| `candidates[].presence` | `HERE` şu an bu şubede içeride (önce gelir), `ELSEWHERE` başka şubede içeride, `OUT` içeride değil. Çıkışı unutulmuş kayıt (14 saat) içeride sayılmaz |
| `candidates[].phone` | Yalnız `MEMBER_VIEW` kişiyi kapsıyorsa; yoksa `null` |
| `gaps[]` | Kimse gelmezse en az kişi kuralının altında kalan saatler |

`409` kodları: `SHIFT_NOT_STARTED` (daha başlamadı), `SHIFT_ENDED`, `SHIFT_COVERED` (yerine biri yazılmış), `SHIFT_ATTENDED` (kişi giriş yapmış).

## Yazma

`POST /shifts` `{ …, coversShiftId }`. Aynı `409` kodları kilit altında yeniden denetlenir: iki yönetici aynı anda yazarsa biri `SHIFT_COVERED` alır. Aynı kişi (`400`), asıl vardiyadan geç biten (`400`) ve başka şubenin vardiyası (`404`) yazılmaz. Başlangıç 5 dakikadan eskiyse `409 COVER_START_PAST` döner; pencere saatleri her dakika yeniler. Asıl vardiya kişide kalır; "gelmedi" kaydı değişmez. Kişiye her yeni vardiyadaki bildirim gider.

Yerine yazılan vardiya o güne özeldir: haftayı kopyalama ve haftadan şablon çıkarma onu almaz. Silinirse yerine yeniden yazılabilir. Asıl vardiya silinirse yerine yazılan durur, bağı kalkar.

## Gelmiş sayılma

Bir kişi vardiyaya, en çok 3 saat önce ya da vardiya sırasında giriş yaptıysa veya daha önce girip vardiya başladığında hâlâ içerideyse gelmiştir. İkincisi ancak vardiya başlayınca sayılır: bölünmüş günde sabah giren kişi akşam vardiyasına şimdiden gelmiş görünmez. Önceki işinden çıkışı, sonraki vardiyanın başından 15 dakikadan az sonraysa da gelmiş sayılmaz. Çıkışı girilmemiş kayıt, girişten en çok 11 saat sonra başlayan vardiyaya taşınır: akşamki çıkışını unutan kişi sabahki vardiyasına gelmiş sayılmaz. Kural `reports/punctuality.ts` içindeki `cameToShift`tir; gelmedi listesi, geç kalanlar, geç kalma raporu, puantaj, personel puanı, haftalık özet, günün ekibi ve bildirimler aynı kuralı kullanır. Çıkış hatırlatması, kişi içerideyken yerine yazılan ya da hemen ardından başlayan vardiyanın bitişini bekler.

## Listeler

`GET /attendance/missed` ve `GET /attendance/late` satırlarında `cover: { personName, startsAt, endsAt } | null`. Alan yoksa sunucu eskidir: ekran düğmeyi çizmez.

## Kişiye özel izin

Haftalık özet bildirimi ve e-posta rapor alıcı listesi, rolün yanında kişiye verilen ya da kaldırılan izinleri de sayar.
