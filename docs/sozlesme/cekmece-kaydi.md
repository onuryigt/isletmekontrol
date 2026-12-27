# Çekmece açılış geçmişi: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Bugünkü ekranın isteği ve yanıtı aynen çalışır.

`GET /pos/drawer/log` (yetki `POS_MANAGE`). Hepsi isteğe bağlı:

- `branchId`: tek şube. Verilmezse `businessId` işletmesinin, o da yoksa hesabın yetkili olunan bütün şubeleri birlikte gelir; `items[].branchName` sütunu gösterilir.
- `from`, `to`: aralık, en fazla 366 gün. Verilmezse son 24 saat.
- `reason`: `SALE`, `NO_SALE`, `REFUND`, `CASH_IN`, `CASH_OUT`.
- `staffId`: yanıttaki `staff[]` listesinden (`id`, `name`, `count`).
- `skip`: bir yanıtta en çok 1000 kayıt gelir (`pageSize`); `total` süzgece uyan bütün kayıtların sayısıdır.

Yanıtta yeni alanlar: `total`, `pageSize`, `staff[]`, `items[].branchId`, `branchName`, `staffId`, `ticketNumber`, `paymentMethodName`. `ticketId` doluysa numaraya dokununca adisyonun panel ayrıntısı açılır; başka şubenin adisyonu için önce o şubeye geçilir.

`summary` şube, aralık ve kişiye göredir, sebep süzgecinden etkilenmez; sebep düğmelerindeki sayılar buradan yazılır.
