# Mali kayıt isteğinin güvenle yinelenmesi

Bağlantı koparsa istemci kaydın oluşup oluşmadığını bilemez. İsteğe konan
anahtar sayesinde aynı istek yeniden gönderilebilir; ikinci bir kayıt oluşmaz.

## Uçlar

| Uç | Olağan durum | Kayıt |
| --- | --- | --- |
| `POST /finance/expenses` | 201 | gider |
| `POST /finance/invoices` | 201 | fatura, ödeme, tahsilat, irsaliye |
| `POST /finance/other-payments` | 201 | diğer ödeme / tahsilat |
| `POST /staff-payments` | 201 | personel hak edişi / ödemesi |
| `POST /finance/recurring-costs/occurrences/:id/pay` | 200 | ödemeden doğan gider |

## Sözleşme

- İstek başlığı `Idempotency-Key`: isteğe bağlı, UUID. İstemci her yeni kayıt
  için yeni anahtar üretir, yalnız aynı isteği yinelerken eskisini kullanır.
  Başlık yoksa yineleme tanınmaz, istek yeni kayıttır.
- Aynı hesap, aynı kişi, aynı uç, aynı anahtar ve aynı gövde: yeni kayıt
  oluşmaz. İlk kaydın **güncel** hali olağan durum koduyla ve
  `Idempotent-Replayed: true` yanıt başlığıyla döner.
- Gövde karşılaştırmasında alan sırası önemsizdir; dizi sırası, değer türü ve
  `null` ile hiç gönderilmemiş alan farkı önemlidir. Yinelerken aynı gövde
  gönderilmelidir.

| Durum | Kod | `code` |
| --- | --- | --- |
| Başlık var ama UUID değil | 400 | `REQUEST_KEY_INVALID` |
| Aynı anahtar başka gövde ya da başka uçla (başka ödemenin `pay` ucu dahil) | 409 | `REQUEST_KEY_USED` |
| İlk kayıt sonradan silinmiş ya da ödeme geri alınmış | 409 | `REQUEST_RECORD_REMOVED` |
| Kişinin kaydı girme yetkisi ya da kapsamı artık yok | 403 | (olağan yetki yanıtı) |

- Anahtar kişiye ve hesaba özeldir. Başkası aynı anahtarı kullanırsa kendi
  kaydını oluşturur; anahtarın kullanılmış olduğunu öğrenmez.
- Eşzamanlı kopyalar ilk işlemin bitmesini bekler. İlki kaydedildiyse aynı
  kaydı alırlar, geri alındıysa biri kaydı oluşturur.
- Hata alan istek anahtar bırakmaz; düzeltilip aynı anahtarla gönderilebilir.
- İşlem 5 saniyelik süreyi aşarsa istek ve onu bekleyen kopyalar 500 alır; ne
  kayıt ne anahtar kalır. 5xx ve bağlantı hatasında aynı anahtarla yinelenir.

## Kararlar

- **Silinen kayıt:** sessizce yenisi açılmaz, 409 döner. Geç gelen bir kopya,
  bilerek silinen gideri ya da geri alınan ödemeyi geri getirmemelidir.
  Personel ödemesi "Silinenler"den geri alınırsa yineleme yeniden çalışır.
- **İptal edilen fatura:** kayıt durduğu için `CANCELLED` durumuyla döner.
- **Yinelemede yalnız yetki denetlenir.** Sonradan arşivlenen şube ya da
  kapanan dönem, ilk kaydın gösterilmesini engellemez.
- **Sabit maliyet ödemesi:** art arda yineleme zaten 409 dönüyordu, ama
  yanıtı kaybolan istemci bunun kendi ödemesi olduğunu bilemiyordu; eşzamanlı
  istekler ise birden çok gider yazabiliyordu. Artık anahtarlı ya da
  anahtarsız, aynı ödemeye gelen ödeme, atlama ve geri alma istekleri sıraya
  girer; ilki geçer, uymayanı 409 alır. Atlanmış ödeme de geri alınmadan
  ödenemez (409): atlama kararının üstüne sessizce gider yazılmaz. Ödemesi geri
  alınan ve sonra sabit maliyetle birlikte silinen beklenen ödemede yineleme 404 alır.
- **Saklama:** en az 30 gün. Daha eski anahtarları finans zamanlayıcısı
  (`FINANCE_JOBS_INTERVAL_MINUTES`) siler; kayıtlara dokunmaz. Zamanlayıcı
  kapalıysa satırlar birikir. Silinmiş anahtarla gelen istek yeni kayıttır.

## Veri

`request_keys` (göç `20270301183000_mali_kayit_tekrari`): hesap, kişi, anahtar,
uç, gövdenin SHA-256 özeti, kaydın kimliği, zaman. Gövdenin kendisi tutulmaz.
Hesap bazlı RLS zorunludur; satır, kayıtla aynı işlemde yazılır. Uygulama rolü
satırı değiştiremez. Ortak kod `apps/api/src/common/request-key.ts`.

Web başka bir adresten sunuluyorsa (`CORS_ORIGINS`) iki başlığa da izin
verilir. Yeni ortam değişkeni yoktur.
