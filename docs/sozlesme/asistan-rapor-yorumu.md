# Satış raporunun yapay zekâ yorumu: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Satış raporu sayfasına "Yorumla" düğmesi konur.

`POST /ai/report-comment` (`AI_USE` ve `SALES_VIEW` ister; kişi başına 15 dakikada 30 istek)

```json
{ "slug": "sell-counts", "params": { "from": "2026-10-01", "to": "2026-10-31", "groupBy": "product", "branchId": "uuid" }, "model": "auto" }
```

`params`, sayfanın adres parametrelerinin tamamıdır: dönem, işletme, şube ve süzgeçler. Sayılar gönderilmez; sunucu raporu kişinin bugünkü yetkisiyle yeniden hesaplar.

```json
{ "text": "...", "model": "model-anahtarı", "credits": 13,
  "report": { "slug": "sell-counts", "title": "Satış sayıları", "range": { "fromDay": "2026-10-01", "toDay": "2026-10-31" }, "currency": "TRY",
              "generatedAt": "2026-11-01T09:00:00.000Z", "totals": { "revenue": 29450 }, "rowsUsed": 80, "rowCount": 412 } }
```

- `report.totals` ekrandaki raporun toplam satırıyla aynı biçimdedir. Ekrandakinden farklıysa rapor açıldıktan sonra satış gelmiştir: raporu yenileyin.
- `rowsUsed`, `rowCount`'tan küçükse "İlk {rowsUsed} satıra göre yorumlandı" yazılır.
- Kişi adı, not ve sebep metni modele gitmez; yanıttaki yerine sunucu gerçek adı yazar.
- Düğme yanıt gelene kadar kapalı kalır: her istek ayrı kredi düşer. Hata yanıtında kredi düşmez.
- Yorum saklanmaz; sayfa kapanınca kaybolur.

| Durum | Yanıt |
|---|---|
| Yetki yok, modül kapalı | `403` |
| Asistan ya da serbest soru ayardan kapalı | `403`, `code: AI_FEATURE_OFF` |
| Rapor yok | `404` |
| Bilinmeyen ya da geçersiz süzgeç | `400` |
| Kredi bitti | `402`, `code: AI_CREDITS_EXHAUSTED` |
| Bütün modeller hata verdi | `502` ya da sağlayıcının durumu, `code: AI_PROVIDER_*` |
