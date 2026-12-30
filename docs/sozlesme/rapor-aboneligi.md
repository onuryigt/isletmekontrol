# Rapor aboneliği: süzgeçli rapor, aylık gönderim, stok bölümü, geçmiş dosya

Sunucu hazır, ekran yapılmadı. Bugünkü ekran değişmeden çalışır: yeni alanları göndermeden kaydederse kayıtlı rapor ve ay günü korunur.

**Yetenek bayrağı:** `GET /report-subscriptions/catalog` yanıtındaki `reports`. Yoksa sunucu eskidir; aşağıdaki alanlar gönderilmez, uçlar çağrılmaz. `SALES_VIEW` ister; yanıt kişiye göredir.

```json
{
  "sections": [{ "key": "stockCritical", "label": "Kritik stok", "description": "..." }],
  "frequencies": ["DAILY", "WEEKLY", "MONTHLY"],
  "reports": [{ "slug": "sell-counts", "title": "Satış sayıları", "group": "...", "description": "...", "filters": ["groupBy", "categories", "q"] }],
  "deliveryFiles": true, "fileTtlDays": 35, "mailEnabled": false,
  "weekdays": [], "defaultTimeZone": "Europe/Istanbul", "maxRecipients": 30
}
```

- `sections` etiketleri istek dilinde gelir. `reports` başlıkları Türkçe gelir; satış raporları sayfasındaki gibi ekranın sözlüğünden çevrilir.
- `filters`, satış raporları sayfasındaki süzgeç adlarıdır. Tarih süzgeçleri listede yoktur: dönemi abonelik belirler.
- `mailEnabled: false` ise "E-posta gönderimi kapalı; dosyalar buradan indirilir" uyarısı gösterilir. Abonelik yine çalışır: gönderimler "atlandı" yazar, dosyaları saklanır.

## Kaydetme

`POST /report-subscriptions`, `PUT /report-subscriptions/:id`, `POST /report-subscriptions/preview`. Yeni alanlar isteğe bağlıdır:

```json
{
  "name": "Aylık paket satışlar", "sections": ["totals", "stockCritical"],
  "frequency": "MONTHLY", "monthDay": 31, "sendHour": 8,
  "businessId": "uuid", "branchId": null, "memberIds": ["uuid"], "emails": [],
  "report": { "slug": "ledger", "format": "csv", "params": { "orderType": "DELIVERY" } }
}
```

| Alan | Kural |
|---|---|
| `monthDay` | 1-31, `MONTHLY` için zorunlu. Ay kısaysa son gün. Dönem önceki takvim ayıdır |
| `report` | `null` raporu kaldırır; `PUT`'ta hiç gönderilmezse kayıtlı rapor kalır |
| `report.format` | `csv`, `xlsx` (varsayılan) ya da `pdf`; katalogdaki `reportFormats` yoksa `pdf` gönderilmez |
| `report.params` | Satış raporları sayfasının adres parametreleri, hepsi metin. Tarih alanları yok sayılır. Bölge, format, çıkarılan şube ve sütun seçimi: `rapor-suzgec-sutun-pdf.md` |
| `sections` | `report` varsa boş dizi olabilir |

`GET /report-subscriptions` satırında `monthDay` ve `report` (`{slug, title, format, params}` ya da `null`) gelir. Raporun şubesi ayrı seçilmez, aboneliğin kapsamıdır. "Bu süzgeçlerle abone ol" düğmesinde sayfadaki işletme ve şube, aboneliğin `businessId` ve `branchId` alanına yazılır; `params` içinde farklı bir şube gönderilirse `400` döner.

| Durum | Yanıt |
|---|---|
| Rapor yok ya da kişinin göremediği rapor | `404` |
| Bilinmeyen ya da geçersiz süzgeç, bilinmeyen sütun, kapsamla çelişen şube | `400` |
| Süzgeçteki bölge ya da format yok | `404` |
| Aylıkta gün yok; ne bölüm ne rapor seçilmiş | `400` |
| Alıcı seçilenlerden hiçbirini göremiyor (rapor `staff-hours` ise çalışma saatlerini, `staff-demographics` ise personeli görme izni de aranır) | `400` |

## Alıcının yetkisi

İçerik her alıcı için onun o anki izniyle hazırlanır; görmediği bölüm ve rapor hiç yazılmaz. `GET /report-subscriptions/recipients` satırında `canSeeSales` yanında `canSeeStock` gelir. Yalnız stok izni olan kişi, stok bölümü (anahtarı `stock` ile başlayanlar) seçili abonelikte alıcı olabilir. `stockCritical` ve `stockOnHand` gönderim anını, `stockUsage` (tüketim) ve `stockCounts` (sayım farkı) aboneliğin dönemini yazar. Hesap dışı adrese aboneliği kaydedenin izniyle gider.

Önizleme (taslak ve `GET /report-subscriptions/:id/preview`) önizleyen kişinin izniyledir ve iki yeni alan döner: `hiddenSections: ["stockOnHand"]` ve `report: { "title", "filename", "bytes", "rows", "attached", "error" }`. `attached: false` dosyanın e-postaya sığmadığını ve yalnız panelden ineceğini söyler.

## Geçmiş gönderimler ve dosyalar

`GET /report-subscriptions/:id/deliveries` satırına eklenenler:

```json
{ "status": "FAILED", "uncertain": true,
  "files": [{ "id": "uuid", "fileName": "satis-ledger-2026-11-01_2026-11-30.csv", "mime": "text/csv; charset=utf-8", "sizeBytes": 5120, "expiresAt": "2027-01-05T05:00:00.000Z", "downloadable": true }] }
```

- `uncertain: true`: sunucu gönderirken kapandı, e-posta gitmiş olabilir; "Sonucu bilinmiyor" yazılır, "Gönderilemedi" değil.
- Bir alıcının içeriği hazırlanamazsa (ör. satışlar iki para biriminde) yalnız o satır `FAILED` olur, `error` nedeni yazar; ötekilere gider. Hiçbiri hazırlanamazsa `recipient: "-"` olan tek satır yazılır.
- Aynı alıcı aynı dönemde başarısız olup sonra gönderildiyse iki satır görünür.
- `downloadable: false` ise düğme kapalı gösterilir.

`GET /report-deliveries/received` kişiye gelen dosyaları döner; izin istemez, satış izni olmayan alıcı da açabilir:

```json
{ "ttlDays": 35, "items": [{ "id": "uuid", "name": "Aylık paket satışlar", "subject": "...", "isTest": false, "createdAt": "...", "periodFrom": "2026-11-01", "periodTo": "2026-11-30", "files": [] }] }
```

`GET /report-deliveries/files/:id/download` e-postayla giden dosyanın aynısını indirir. Alıcı kendi dosyasını, aboneliği görebilen kişi o aboneliğin dosyalarını indirir; ikisinde de içeriğin gerektirdiği izin yeniden aranır.

| Durum | Yanıt |
|---|---|
| Dosya yok, süresi doldu, başkasının ya da başka hesabın | `404` |
| Kişi içindeki bilgilerden birini artık göremiyor | `403 REPORT_ACCESS_CHANGED` |
