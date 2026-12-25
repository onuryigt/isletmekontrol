# Günlük ankette gerekçe

Sunucu hazır; ekran yapılacak (telefonda günlük anket, panelde anket özeti). `reason` isteğe bağlıdır; göndermeyen ekran bugünkü gibi çalışır.

**Yetenek bayrağı:** `GET /inspection-surveys/my` kökünde `acceptsReason: true`. Yoksa sunucu eskidir; `reason` gönderilirse `400` döner.

## Doldurma

`POST /inspection-surveys/my`: her yanıta isteğe bağlı `reason` (en çok 500 karakter; baş ve sondaki boşluk atılır, boş metin yazılmamış sayılır). Evet yanıtına da yazılabilir; "Hayır" seçilince alanı açık gösterin, zorunlu tutmayın.

```json
{ "formId": "…", "branchId": "…", "answers": [
  { "questionId": "…", "yes": false, "reason": "Kapı contası yırtık" },
  { "questionId": "…", "yes": true }
] }
```

`GET /inspection-surveys/my` satırında `answers`: bugün doldurulduysa kişinin kendi yanıtları `[{ "questionId", "yes", "reason": "…" | null }]`, doldurulmadıysa `null`.

## Yönetici özeti

`GET /inspection-surveys/summary` (izin ve şube kapsamı değişmedi):

- `responses[].reasons`: `[{ "questionId", "text", "yes", "reason" }]`, yalnız gerekçesi olan yanıtlar. `no` eskisi gibi soru metinleridir.
- `questions[].reasonCount`: dönemde bu soruya yazılan gerekçe sayısı.

Gerekçe yazıldığı andaki soruyla saklanır; soru sonradan arşivlense de kaybolmaz.

| Durum | Anlamı |
|---|---|
| `400` | Gerekçe metin değil ya da 500 karakterden uzun |
| `403` | Kişi bu şubede çalışmıyor; özetinde izin ya da şube kapsamı yok |
| `404` | Anket bulunamadı (başka hesabınki de) |
| `409` | Bugün zaten dolduruldu |
