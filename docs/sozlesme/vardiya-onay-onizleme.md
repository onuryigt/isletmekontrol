# Haftayı onaylamadan önce ne olur: ekran sözleşmesi

`POST /shift-drafts/approve-preview` gövde `{ branchId, from, to, draftIds? }`, yetki `SHIFT_MANAGE`. Hiçbir şey yazmaz, bildirim göndermez.

Sunucu aynı onayı işlem içinde yapar, sonucu okur ve bütünüyle geri alır. Bu yüzden önizleme ile onay hiçbir kuralda ayrışmaz: haftalık süre, dinlenme ve kadro, taslakların **birlikte** yazılmış hâline göre hesaplanır.

```json
{
  "weekStart": "2027-01-04", "draftIds": ["…"], "shifts": 12, "openShifts": 1,
  "people": [{ "membershipId": "…", "personName": "Ayşe Yılmaz", "shifts": 3, "minutes": 1440 }],
  "sources": { "TEMPLATE": 9, "MANUAL": 3 },
  "skipped": [{ "id": "…", "personName": "Can Demir", "startsAt": "…", "endsAt": "…", "reason": "…" }],
  "warned": [{ "id": "…", "personName": "…", "startsAt": "…", "endsAt": "…", "issues": [{ "kind": "WEEKLY_HOURS", "severity": "WARN", "message": "…" }] }],
  "before": { "plannedMinutes": 480, "plannedCost": 100000, "expectedNet": 1000000, "ratio": 10, "overLimit": 0 },
  "after": { "…": "GET /shifts/week-summary ile aynı biçim" },
  "gaps": [{ "day": "2027-01-06", "start": "12:00", "end": "15:00", "required": 3, "before": 0, "planned": 2 }]
}
```

- `skipped`: onaylansa da yayınlanmayacak, taslakta kalacak olanlar ve nedeni.
- `warned`: yayınlanacak ama uyarısı olanlar.
- `sources`: yayınlanacakların kaynağı (elle, şablon, öneri, kopya); kaynağı yazılmamış eski taslak sayılmaz.
- `before` ve `after`: aralığın ortasındaki günün haftası. Maliyet `PAYROLL_VIEW`, beklenen ciro `SALES_VIEW` ister; yetki yoksa boş gelir.
- `gaps`: onaydan sonra da en az kişi sayısının altında kalan saatler (bugün ve sonrası).
- `draftIds`: verilirse yalnız o taslaklar. `POST /shift-drafts/approve` da aynı alanı alır: ekran, gözden geçirilen taslakları gönderir; bu arada eklenen taslak onaya karışmaz. Verilmezse aralıktaki bütün taslaklar onaylanır (eski ekran).

- `stamp`: taslakların önizlemedeki hâli. `POST /shift-drafts/approve` alırsa ve taslak o günden beri değiştiyse `409 DRAFTS_CHANGED` döner; ekran özeti yeniler.

Ekran: "Tümünü onayla" bu özeti açar. "Bunları taslakta bırak" uyarısı olanları çıkarıp rakamları yeniden hesaplatır. Özet hazırlanamazsa nedeni yazılır, onay yine yapılabilir.
