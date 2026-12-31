# Vardiya devir notu

Giden vardiya bitmeyen işleri ve isteğe bağlı bir not yazar; gelen vardiya okuyup devralır. İş, biri bitirene kadar şubenin açık listesinde kalır. Kasanın para devrinden ayrıdır: tutar ve sayım beklentisi taşımaz.

**Yetki:** bütün uçlar `TASK_VIEW` ister. Kişi çalıştığı şubeleri ve izninin kapsadığı şubeleri görür; kapsamı `OWN` olan da çalıştığı şubede yazar ve okur. Kapsam dışı şube, devir ve iş 404 döner.

| Uç | İş |
|---|---|
| `GET /shift-handovers?branchId&before` | `{ branches, branchId, open, handovers, nextBefore }`. `branchId` yoksa ilk şube. `open`: bitmeyen işler, acil olan önce, sonra eskiden yeniye (en çok 200). `handovers`: yeniden eskiye 20'şer; sonraki sayfa `before=nextBefore`, orada `open` boştur. |
| `GET /shift-handovers/summary` | `{ open, fresh, branchId }`. `branchId`: en yeni okunmamış notun, yoksa bitmeyen işin şubesi; kart o şubeyi açar. `fresh`: son 36 saatte başkasının yazdığı ve bu kişinin devralmadığı not sayısı. Yalnız çalıştığı şubeler. |
| `POST /shift-handovers` | `{ branchId, note?, items?: [{ text, urgent? }], clientRequestId? }`. Not en çok 2.000, iş 300 karakter, en çok 30 iş. İkisi de boşsa 400. |
| `POST /shift-handovers/:id/receive` | Devralır. İkinci çağrı aynı yanıtı verir. Kendi notu 400, geri alınmış not 409. |
| `POST /shift-handovers/items/:id/done` | `{ done }`. İlk bitirenin adı kalır; `false` işi yeniden açar. |
| `POST /shift-handovers/:id/withdraw` | Yazan kişi yalnız kimse devralmadan, `TASK_MANAGE` her zaman geri alır. Kayıt silinmez, işleri açık listeden düşer. |

**Bildirim:** `SHIFT_HANDOVER`, o şubede vardiyası son 2 saatte başlamış ya da 12 saat içinde başlayacak ve `TASK_VIEW` izni olan kişilere gider. Bildirimde yalnız şube ve iş sayısı yazar, notun metni yazmaz. Bağlantısı `/m/devir?sube=<şube>`; web notun şubesini açar.

**Kişisel veri:** kişinin yazdığı ve devraldığı notlar kendi dökümünde, hepsi hesap dökümünde yer alır. İsim saklanmaz, üyelikten okunur.

Göç: `20270301287400_vardiya_devri` (üç yeni tablo; var olan tabloya kolon eklenmez).

**Yönetici ana sayfası:** `GET /overview/today` içinde `HANDOVER_OPEN`, 24 saatten uzun süredir bitmeyen işleri şube başına tek satırda verir: `data: { count, first, days }`. `first` ve `days` acil olan, yoksa en eski işe aittir. Acil iş varsa önem `critical`. `TASK_MANAGE` ister.
