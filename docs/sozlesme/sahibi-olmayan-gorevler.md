# Sahibi bugün olmayan görevler

`GET /tasks/stranded?branchId=`. `TASK_MANAGE` ve `ATTENDANCE_VIEW` ikisinin de kapsadığı şubeler döner; `TASK_MANAGE` yoksa `403`, giriş çıkışı göremeyene boş liste. Yalnız okur, göç yok. Adres yoksa sunucu eskidir: ekran bölümü çizmez.

Bakılan görevler: bir kişiye verilmiş, açık, merkez onayı beklemeyen; son zamanı bugün ya da son 7 günde geçmiş. Rol ve ekip görevi girmez.

| `reason.kind` | Ne zaman |
|---|---|
| `LEAVE` | Bugün onaylı tam gün izinli. `until` iznin son günü. İzin türü yazılmaz |
| `NO_SHOW` | Vardiyası başlayalı 5 dakikadan çok oldu, giriş yok. Yalnız bugün o şubede giriş yapan varsa söylenir |
| `OUT` | Bugün çıkış yaptı ve süren vardiyası yok. `at` çıkış saati |
| `OFF` | Bugün vardiyası yok. Yalnız bugün o şubede vardiya planı varsa söylenir |

Kişi içerideyse, molaya çıkmış olabilirse ya da son zamandan önce (gecikmiş görevde gün içinde) vardiyası başlayacaksa görev çıkmaz. Planı ve giriş çıkışı kullanmayan işletmede tahmin yürütülmez.

`takeovers`: en çok 3 kişi. O an o şubede içeride olanlar (`HERE`); kimse yoksa son zamandan önce vardiyası başlayacaklar (`COMING`, `startsAt`). Görevin sahibiyle aynı roldekiler, sonra bugünkü açık görevi az olanlar önde. İzinliler çıkmaz.

## Devretme

`PATCH /tasks/:id` `{ assigneeId, fromAssigneeId }`. `fromAssigneeId` ekranda görülen sahiptir: görev bu arada bitmiş ya da başkasına verilmişse `409 TASK_MOVED`, bir şey değişmez. Yeni kişiye bildirim gider. Geri almak aynı isteğin tersidir.
