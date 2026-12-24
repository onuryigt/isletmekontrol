# Göreve PDF ve görsel dosya ekleme

Sunucu hazır; ekran yapılacak (panelde ve telefonda görev ayrıntısı). Bugünkü fotoğraf uçları (`/tasks/:id/photos`) değişmedi; "fotoğraf zorunlu" koşulunu yalnız fotoğraf karşılar.

**Yetenek bayrağı:** `GET /tasks/day` kökünde `files: { "max": 5, "maxBytes": 10485760, "types": ["application/pdf", "image/jpeg", "image/png", "image/webp"] }`. Yoksa sunucu eskidir. Dosya seçicinin sınırlarını buradan alın.

## Uçlar

| Uç | Ne yapar |
|---|---|
| `POST /tasks/:id/files` | `multipart/form-data`, alan adı `file`, istek başına bir dosya. Görevi tamamlayabilen kişi, görev açıkken. Yanıt görevin son halidir (`201`) |
| `GET /tasks/:id/files/:fileId` | Dosyanın kendisi; görevi görebilen herkes. Oturum başlığı gerekir: `fetch` ile alıp tarayıcı içi adresle açın |
| `DELETE /tasks/:id/files/:fileId` | Yükleyen kişi ya da görevin yöneticisi (merkez onaylı görevde merkez). Yanıt görevin son halidir |

Görev yanıtında (`GET /tasks`, `/tasks/day`, `/tasks/:id` ve görev döndüren bütün uçlar):

```json
"files": [{ "id": "…", "name": "Klima bakımı.pdf", "mimeType": "application/pdf", "sizeBytes": 48213, "createdAt": "…", "uploadedByName": "Ali", "canRemove": true }]
```

- Türü sunucu dosyanın içeriğinden bulur; adın uzantısını buna göre düzeltir. Uzantıya ve tarayıcının söylediği türe bakılmaz.
- Betik, program çalıştırma, gömülü dosya, zengin ortam, XFA formu ya da parola taşıyan veya nesneleri okunamayan PDF reddedilir. Gömülü XML taşıyan elektronik fatura PDF'i de bu kurala girer; ekranda "belgeyi yeniden PDF olarak yazdırın" iletisini gösterin. Bu denetim virüs taramasının yerini tutmaz.
- Görev silinince dosyaları da silinir.

## Hata kodları

| Kod | Durum | Anlamı |
|---|---|---|
| `FILE_TYPE` | 400 | İçerik PDF, JPEG, PNG ya da WebP değil (sahte uzantı dahil) |
| `FILE_UNSAFE` | 400 | PDF çalışan içerik, gömülü dosya ya da parola taşıyor |
| `FILE_TOO_LARGE` | 413 | 10 MB sınırı aşıldı |
| `TASK_AWAITING_APPROVAL` | 409 | Görev merkez onayı bekliyor (bkz. gorev-merkez-onayi.md) |
| (kodsuz) | 400 | Dosya seçilmedi; 5 dosya sınırı doldu; görev tamamlanmış |
| (kodsuz) | 403 / 404 | Görev kişiye atanmamış ya da dosya başkasının / görev ya da dosya bulunamadı |
