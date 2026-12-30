# Günlük asistan özetinde birden çok şube

Kişi günlük özetine aynı saat dilimindeki öteki şubelerini ekler; her sabah tek bildirim gelir: önce toplam, sonra uyarısı olan şubeler, sonra ötekiler. Özet yalnız raporlardaki sayılardan kurulur, kredi harcamaz.

`GET /notifications/preferences` yanıtına eklenenler:

```json
{ "assistantBrief": { "enabled": true, "branchId": "uuid", "moreBranchIds": ["uuid"], "sendHour": 9, "risksOnly": false }, "assistantBriefMissing": 0, "assistantBriefMax": 50 }
```

**Yetenek bayrağı:** `assistantBrief.moreBranchIds`. Yoksa sunucu yalnız tek şube tanır; alan gösterilmez.

`PUT /notifications/preferences` içinde `assistantBrief.moreBranchIds`:

- Verilmezse kayıtlı liste değişmez (eski ekran). Kapatma isteği ana şubeyle birlikte listeyi de siler.
- Erişilmeyen ya da ana şubeden başka saat dilimindeki şube `400` döner. Ana şube ve yinelenen kimlik listeden ayıklanır.
- Kişinin şu an göremediği kayıtlı şube silinmez, adı ve kimliği dönmez; yalnız sayısı `assistantBriefMissing` olur. Erişim dönünce özete yine girer.

Gönderim: saat ve gün ana şubeye göredir; seçilen saat, şubelerin en geç gün kapanışından önceyse o kapanış beklenir. Ana şubeye erişilemiyorsa özet duraklar. "Yalnızca risk varsa" açıksa şubelerden birinde uyarı olması yeter. Para birimleri toplanmaz, yan yana yazılır. 500 karaktere sığmayan şubeler "+n şube daha" olur.

Gizlilik: bildirim, metninde cirosu yazan bütün şubeleri taşır (`scope_branch_ids`). Kişi bunlardan birini bile göremez olunca eski bildirimin metni ve bağlantısı gizlenir, sessiz saat için bekleyen gönderim yapılmaz.
