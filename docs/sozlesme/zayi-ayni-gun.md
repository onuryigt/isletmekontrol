# Her hafta aynı gün atılan ürün: ekran sözleşmesi

`GET /stock/wastes/weekdays`: süzgeçler `GET /stock/wastes` ile aynı; `from`, `to`, `status` uygulanmaz. Yetki zayi listesiyle aynıdır. Yalnız okur.

- **Pencere:** dün biten 28 gün (`from`, `to`); haftanın her günü tam dört kez vardır (`weeks: 4`). Bugün yarım olduğu için girmez. İptal edilen kayıt sayılmaz.
- **`items`:** bir şubede bir ürün. Haftanın bir gününde dört haftanın en az üçünde zayi yazıldıysa o gün `days` içindedir: `weekday` (1 Pazartesi … 7 Pazar), `hits` (kaç hafta), `usual` (atıldığı günlerin ortancası), `least` (en azı). Miktar stok birimiyledir (`unit`; gösterim için `displayUnit`). Aynı günün kayıtları toplanır. O günün `reasonId`, `reasonName`, `surplus` alanları azaltma önerisinin hangi günler için yazılacağını söyler.
- **`weeklyCost`:** yalnız yazılan günlerin haftalık ortalama maliyeti, kuruş. Kişi o şubenin maliyetini görmüyorsa ya da fiyatı bilinmeyen kayıt varsa `null`; sıfır yazmayın.
- **`reasonId`, `reasonName`:** bu günlerde en çok miktarın yazıldığı neden. `surplus`, bu neden "Son kullanma tarihi geçti" ya da "Bozulma" ise doğrudur. Kırılma, hatalı üretim, iade ve işletmenin kendi nedeninde azaltma önerilmez.
- **`canAssign`:** kişi bu şubede görev verebilir. Görev metnine tutar yazmayın; azaltma önerisinden önce o günlerin en az miktarını yazın.
- En çok 20 satır; kalan sayısı `more`. Sıra: haftalık maliyet, sonra kaç kez atıldığı.
