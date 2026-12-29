# Eğitim oturumunda puan ve "katılmadı"

Sunucu hazır; ekran yapılacak (panelde oturum ayrıntısı, telefonda Eğitimlerim). Yeni alanlar isteğe bağlıdır; bugünkü ekran aynen çalışır.

**Yetenek bayrağı:** `GET /training-sessions` satırlarındaki `counts.absent`. Alan yoksa sunucu eskidir; `absent` ve `score` gönderilirse `400` döner.

## Yoklama ve puan

İzin `PERSONNEL_MANAGE`, oturumun şubesini kapsamalı.

| Uç | Ne yapar |
|---|---|
| `POST /training-sessions/:id/check-in` | `{ membershipId, present, absent?, score? }`. `present: true` katıldı, `score` (0-100 tam sayı) ile puanı da yazar; `score` yoksa puana dokunmaz. `present: false, absent: true` katılmadı. Yalnız `present: false` yoklamayı geri alır ve puanı siler |
| `PUT /training-sessions/:id/attendees/:membershipId/score` | `{ "score": 85 }`, silmek için `null`. Oturum bittikten sonra da çalışır; kişinin belgesindeki puan da değişir |
| `POST /training-sessions/:id/close` | Yoklamada bulunmayan herkesi katılmadı yapar (bekleme listesindekiler hariç), belgeyi yalnız katılana verir. Yanıta `absent` sayısı eklendi |

- Katılmadı işaretlenen kişinin yeri boşalır; yeri dolduysa işaret geri alınırken `409` döner. Sonradan oturum koduyla gelirse, yer varsa katılmış sayılır.
- Puan 0-100 aralığındadır; belgeye basılır. Puansız bitirmek serbesttir.

`GET /training-sessions/:id` içinde `attendees[]` ve `GET /training-sessions/my` satırları:

```json
{ "attendance": "PRESENT", "score": 85, "certificateId": "…" }
```

`attendance`: `PRESENT`, `ABSENT` ya da henüz belli değilse `null`. Eskiden bitirilmiş oturumlarda yoklaması olmayan `ABSENT` gelir. `counts.absent` katılmayan sayısıdır.

| Kod | Durum | Anlamı |
|---|---|---|
| `ATTENDEE_NOT_PRESENT` | 409 | Puan yalnız yoklamada bulunana verilir |
| (kodsuz) | 400 | Puan aralık dışı; `present: false` ile puan ya da `present: true` ile `absent` gönderildi |
| (kodsuz) | 403 / 404 | Yetki yok / oturum başka şubenin ya da hesabın |
| (kodsuz) | 409 | Oturum iptal edildi ya da (yoklamada) bitti; kontenjan dolu |

## Oturum listesinde arama

`GET /training-sessions?q=<yazı>` (en çok 100 karakter): oturum, eğitmen, yer, kurs ve katılımcı adında arar; büyük küçük harf ve Türkçe harf ayrımı yoktur. Öteki süzgeçlerle birlikte kullanılır. Kişi göremediği katılımcıyı adından bulamaz. Eski sunucu `q` alanını `400` ile reddeder: bu durumda ekrandaki listede aramayı sürdürün.
