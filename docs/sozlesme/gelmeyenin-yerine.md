# Gelmeyenin yerine

Vardiyası başladığı hâlde giriş yapmayan kişinin **kalan saatlerine** o anda kim yazılabilir. Göç: `20270301288700_yerine_vardiya` (`shifts.covers_shift_id`).

## `GET /shifts/:id/cover`

`SHIFT_MANAGE` ister ve vardiyanın şubesini kapsamalıdır. Yalnız okur.

| Alan | Anlamı |
|---|---|
| `startsAt`, `endsAt` | Yazılacak vardiya: sonraki çeyrek saatten asıl vardiyanın sonuna |
| `short` | Yarım saatten az kaldı; `candidates` boştur |
| `candidates[]` | Vardiya planındaki öneriyle aynı kural: o saatte engeli olmayan, o şubede çalışan kişiler. `warnings` uyarıdır, engel değildir |
| `candidates[].presence` | `HERE` şu an bu şubede içeride (önce gelir), `ELSEWHERE` başka şubede içeride, `OUT` içeride değil |
| `candidates[].phone` | Yalnız `MEMBER_VIEW` kişiyi kapsıyorsa; yoksa `null` |
| `gaps[]` | Kimse gelmezse en az kişi kuralının altında kalan saatler |

`409` kodları: `SHIFT_NOT_STARTED` (başlamadı ya da ilk 5 dakikası), `SHIFT_ENDED`, `SHIFT_COVERED` (yerine biri yazılmış), `SHIFT_ATTENDED` (kişi giriş yapmış).

## Yazma

`POST /shifts` `{ …, coversShiftId }`. Aynı `409` kodları kilit altında yeniden denetlenir: iki yönetici aynı anda yazarsa biri `SHIFT_COVERED` alır. Aynı kişi (`400`), asıl vardiyadan geç biten (`400`) ve başka şubenin vardiyası (`404`) yazılmaz. Asıl vardiya kişide kalır; "gelmedi" kaydı değişmez. Kişiye her yeni vardiyadaki bildirim gider.

Yerine yazılan vardiya o güne özeldir: haftayı kopyalama ve haftadan şablon çıkarma onu almaz. Silinirse yerine yeniden yazılabilir. Asıl vardiya silinirse yerine yazılan durur, bağı kalkar.

## Listeler

`GET /attendance/missed` ve `GET /attendance/late` satırlarında `cover: { personName, startsAt, endsAt } | null`. Alan yoksa sunucu eskidir: ekran düğmeyi çizmez.

## Kişiye özel izin

Haftalık özet bildirimi ve e-posta rapor alıcı listesi, rolün yanında kişiye verilen ya da kaldırılan izinleri de sayar.
