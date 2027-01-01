# Sahibi bugün olmayan görevler

`GET /tasks/stranded?branchId=`. `TASK_MANAGE` ve `ATTENDANCE_VIEW` ikisinin de kapsadığı şubeler döner; `TASK_MANAGE` yoksa `403`, giriş çıkışı göremeyene boş liste. Yalnız okur, göç yok. Adres yoksa sunucu eskidir (`404` ya da `400`): ekran bölümü çizmez.

Bakılan görevler: bir kişiye verilmiş, açık, merkez onayı beklemeyen; son zamanı bugün (gece 04.00'e kadar olan kapanış işi dahil) ya da son 7 günde geçmiş. En çok 200; sınır dolarsa en eski gecikenler düşer. Rol ve ekip görevi girmez.

| `reason.kind` | Ne zaman |
|---|---|
| `LEAVE` | Bugün onaylı tam gün izinli. `until` iznin son günü. İzin türü yazılmaz |
| `NO_SHOW` | Bugünkü vardiyası başlayalı 5 dakikadan çok oldu, giriş yok. Çıkışı unutulan giriş gelmiş sayılır; saatlik izin vardiyanın başını kapsıyorsa izin bitince bakılır, tamamını kapsıyorsa kişi izinlidir (`LEAVE`); gece yarısından sonra dün izinli olan da öyle. Yalnız bugün o şubede giriş yapan varsa söylenir |
| `OUT` | Bugün başlayan işinden ya da (görev bu gecenin kapanış işiyse, gecikmişse ya da son zamanı çıkıştan sonraki 3 saat içindeyse) son 3 saat içinde çıkış yaptı ve süren vardiyası yok. `at` çıkış saati |
| `OFF` | Bugün vardiyası yok. Vardiyaya yazılmayan kişi için söylenmez. Yalnız bugün o şubede vardiya planı varsa söylenir |

Kişi içerideyse, molaya çıkmış olabilirse ya da son zamandan önce (gecikmiş görevde gün içinde) vardiyası başlayacaksa görev çıkmaz. Planı ve giriş çıkışı kullanmayan işletmede tahmin yürütülmez.

`takeovers`: en çok 3 kişi. O an o şubede içeride olanlar (`HERE`); kimse yoksa son zamandan önce vardiyası başlayacaklar (`COMING`, `startsAt`). Görevin sahibiyle aynı roldekiler, sonra bugünkü açık görevi az olanlar önde. İzinliler ve aynı görevi zaten almış olanlar çıkmaz.

## Devretme

`PATCH /tasks/:id` `{ assigneeId, fromAssigneeId }`. `fromAssigneeId` ekranda görülen sahiptir: görev bu arada bitmiş ya da başkasına verilmişse `409 TASK_MOVED`, bir şey değişmez. Yeni kişiye bildirim gider. Geri almak aynı isteğin tersidir.
