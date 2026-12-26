# Merkez yazışması: sorumlu, hedef, çok dosya, şubeler arası: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Eski ekran değişmeden çalışır: yeni alanları görmez, şubeler arası yazışmalar listesine gelmez.

**Yetenek bayrağı:** yazışmadaki `firstReply` alanı. Yoksa sunucu eskidir.

## Liste (`GET /hq-messages`)

| Süzgeç | Değer |
|---|---|
| `kind` | `hq` (varsayılan, eskisi gibi), `branch` (şubeler arası), `all` |
| `status` | eskilere ek `overdue`: yanıtı ya da çözüm hedefi geçen açık yazışmalar |
| `assignee` | `me`, `none` ya da üyelik kimliği. Yalnız kişinin kendi yanının sorumlusuna bakar |
| `page`, `pageSize` | 20, 50, 100. Verilirse yanıtta `page`, `pageSize`, `total` gelir. Verilmezse en çok 300 satır |

`counts` eskilere ek `resolveOverdue`, `assignedToMe` ve `overdueAll` verir. `status=overdue` sekmesinin sayısı `overdueAll` alanıdır; eski `overdue` yalnız kişinin kendi geciktirdiğini sayar. Satırda `preview` son mesajın ilk 140 karakteridir.

## Yazışmadaki yeni alanlar

- `peerBranchId`, `peerBranchName`: doluysa şubeler arasıdır. Karşı yanın adı için "Genel merkez" yazılmaz; `waitingOnName` ve mesajdaki `sideLabel` kullanılır.
- `readOnly: true`: kişi yalnız okur (`mySide: null`). Yazma, kapatma, sorumlu ve hedef düğmeleri gösterilmez; sunucu 403 döner.
- `assignee`: kendi yanının sorumlusu. `otherAssignee`: karşı yanınki. Yalnız okuyan `assignees.HQ` ve `assignees.BRANCH` alanına bakar.
- `resolveDueAt`, `resolveOverdue`: çözüm hedefi. Yanıt gelince silinmez (`replyDueAt` silinir).
- `firstReply`: `{ targetMinutes, replyMinutes, waitingMinutes, late }`. Hedef 240 dakika, acilde 60.
- Mesajda `files[]`: `{ id, name, mime, size }`; her biri `GET /hq-messages/attachments/<id>` ile iner. Eski `file` ilk dosyadır.

## İşlemler

| İstek | Gövde |
|---|---|
| `POST /hq-messages`, `POST /hq-messages/:id/messages` | dosyalar `files` alanında, en çok 5 ve her biri 10 MB. Açarken `resolveDueAt` da verilebilir |
| `GET /hq-messages/:id/assignees` | kendi yanında seçilebilecek kişiler |
| `POST /hq-messages/:id/assignee` | `{ "membershipId": "…" }`, kaldırmak için `null` |
| `POST /hq-messages/:id/target` | `{ "resolveDueAt": "…" }`, kaldırmak için `null`. Açan yan ya da genel merkez değiştirir |
| `GET /hq-messages/peers` | `{ from, to }`. `from` boşsa "Şubeye yaz" gösterilmez; `to` içinde `reachable: false` olan seçilemez |
| `POST /hq-messages/peer` | `{ fromBranchId, toBranchId, subject, body, … }`. 409 `HQ_PEER_UNREACHABLE`: karşı şubede yetkili yok |

İki şubeyi de yöneten kişi, sırası gelen şube adına yazar; son mesajı kendi yazdıysa aynı şube adına sürdürür. Kimin adına yazdığını `mySide` ile gösterin.

Arşivdeki şubeyle yazışmaya yanıt 409 `HQ_PEER_ARCHIVED` döner. Üyeliği biten sorumlunun yazışması `assignee=none` listesine girer.

## Bildirim

Sorumlu atanınca ona bildirim gider. Sonraki mesajlar yalnız sorumluya haber verir. Acil konuda, sorumlu yoksa ya da yetkisi kalktıysa o yanın bütün yetkililerine gider.

## İzinler

- `BRANCH_MESSAGE`: başka şubelerle yazışma başlat. Hazır rollerde kapalıdır; işletme açar. Karşı şube bu izin olmadan okur ve yanıtlar.
- `HQ_MESSAGE_VIEW`: yazışmaları yalnız oku. Hazır rollerde kapalıdır.
- Şubeler arası yazışmayı iki şube ve genel merkez görür. Genel merkez yalnız izler. Üçüncü şube görmez.
- Farklı işletmelerin şubeleri de yazışabilir (aynı hesap içinde).
- Eski ekran `readOnly` alanını bilmez: okuma izni verilen kişi yazma düğmelerini görür, sunucu 403 döner. Ekran yapılırken bu alan da işlenmeli.
- Sunucu eski sürüme döndürülürse şubeler arası yazışmalar merkez yazışması gibi görünür; önce kapatılmaları gerekir.
- İki izin de panelin izin listesine ve menü koşuluna (`HQ_PERMS`) eklenmeli.
