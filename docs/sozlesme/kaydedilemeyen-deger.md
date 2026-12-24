# Kaydedilemeyen istek değeri

Sunucu hazır; ekranda zorunlu iş yok. Eskiden `500` dönen iki durum artık alan adıyla `400` döner. Kabul edilen istekler değişmedi: `null` gönderilince varsayılana dönen alanlar ve sunucunun kendisinin temizlediği metinler (duyuru gibi) çalışmayı sürdürür.

| `code` | Ne zaman | `field` |
|---|---|---|
| `TEXT_INVALID` | Metinde sıfır baytı (`\u0000`) ya da eşi olmayan yarım emoji var | Alanın istekteki yolu |
| `VALUE_REQUIRED` | Boş bırakılamayan alana (evet/hayır gibi) `null` geldi | Alanın istekteki yolu |

`PATCH /tasks/:id` gövdesi `{ "checklist": [{ "text": "Vitrin" }, { "text": "Raf\u0000" }] }` ise:

```json
{ "statusCode": 400, "code": "TEXT_INVALID", "field": "checklist.1.text", "message": "Metinde kaydedilemeyen bir karakter var. Metni silip yeniden yazın." }
```

- `message` istek dilindedir ve olduğu gibi gösterilebilir. `field` dizilerde sıra numarası taşır; ekran isterse o alanı işaretler.
- Kayıt oluşmaz; işlem bütünüyle geri alınır. Aynı gövde yeniden gönderilirse yanıt aynıdır, istek kendiliğinden yinelenmez.
- Asistana sorulan soru (`text`) ve belge adı (`attachment.name`) sağlayıcıya gitmeden denetlenir; reddedilen soru kredi ayırmaz.
- Kesintiden sonra yeniden oynatılan kasa işlemleri (`POST /pos/replay` ve ana kasa aktarımı) metin yüzünden reddedilmez: satış yapılmıştır, kaydedilemeyen karakter çıkarılıp işlem kaydedilir. Kasada yapılacak iş yoktur.
