# Kasadan sadakat üyesi açma (sunucu sözleşmesi)

İlk kez gelen müşteriye paket satmak ya da puan yazmak için üyelik kasada açılır. İnternet ister.

- **Gösterme:** `GET /pos/terminal/ops` → `can.addMember: true`. Alan yoksa sunucu eskidir, düğmeyi göstermeyin. Yetki: "Sadakat üyesi kaydet, puan ver ve ödül kullandır".
- **Açma:** `POST /pos/terminal/members { name, phone, consent: true }` → 200 `{ created, label }`. `label` adisyondaki yazımdır ("Ayşe D. · 0532 *** ** 01").
- **Adisyona ekleme:** yanıttan sonra aynı telefonla `SET_CUSTOMER` gönderin.
- `created: false`: numara zaten üye; ikinci kart açılmaz. Yanıtı kaybolan istek aynen yinelenebilir.
- `consent`: müşterinin açık rızası. Kutu işaretsiz gelmeli, işaretlenmeden gönderilmemeli.

| Yanıt | Ne zaman |
|---|---|
| 400 `MEMBER_PHONE_INVALID`, `MEMBER_NAME_INVALID` | Cep telefonu ya da ad geçersiz |
| 400 | Rıza işaretlenmedi |
| 403 | Kişinin bu şubede üye kaydetme yetkisi yok |
| 409 `MEMBER_ARCHIVED` | Üyelik arşivde, panelden açılır |
