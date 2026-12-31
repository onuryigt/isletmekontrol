# Personel maliyeti neden değişti?

`GET /reports/labor-cost` yanıtındaki `why` alanı. Raporun aralığındaki **son iki tam** haftayı ya da ayı kıyaslar (`groupBy`). Süren dönem ve aralık kenarında kırpılmış dönem kıyasa girmez; iki tam dönem yoksa ya da ikisinde de çalışma yoksa `null` gelir.

```json
{
  "before": { "from": "2026-12-14", "to": "2026-12-20", "label": "14–20 Ara", "cost": 200000, "minutes": 900, "net": 900000, "ratio": 22.2 },
  "after": { "...": "aynı alanlar" },
  "diff": 34000,
  "effects": [{ "key": "hours", "effect": 45000, "people": 1 }],
  "people": { "items": [{ "membershipId": "uuid", "personName": "...", "before": { "cost": 0, "minutes": 0 }, "after": {}, "diff": 84000, "cause": "hours", "hours": 45000, "rate": 39000, "gap": 0, "hourly": { "before": 15000, "after": 18000 } }], "rest": { "count": 0, "diff": 0 } },
  "ratio": { "before": 22.2, "after": 30, "costOnly": 26 }
}
```

`effects` toplamı her zaman `diff` eder. Sıfır olan etki listelenmez.

| `key` | Ne demek |
|---|---|
| `hours` | İki dönemde de çalışanların süre farkı, eski saat ücretiyle |
| `rate` | Aynı kişilerin saat ücreti farkı, yeni süreyle. Kuruş kesiri ücret değişimi sayılmaz |
| `started` / `absent` | Yalnız yeni ya da yalnız eski dönemde çalışan kişinin maliyeti |
| `rateGap` | Ücreti girilmemiş günlerin payı, o dönemin kendi saat ücretiyle. Zam gibi gösterilmez, gerçek zammı da örtmez. Dönemlerden birinde hiç ücreti yoksa farkın hepsi buradadır |
| `hidden` | Ücretini görme yetkiniz olmayan kişilerin toplam farkı. Ad, sayı ve neden verilmez |

`ratio.costOnly`: ciro önceki dönemdeki gibi kalsaydı oranın ne olacağı. `costOnly - before` maliyetin, `after - costOnly` cironun payıdır. Ciroyu görmeyen kişide, ciro sıfırsa ya da başka birimde satış varsa `ratio` `null` gelir.

En çok altı kişi tek tek, kalanlar `rest` ile gelir. Yetki raporunkiyle aynıdır (`PAYROLL_VIEW`).

**Asistan:** "Personel maliyeti ne kadar?", "Geçen ay işçilik neden arttı?" gibi sorular (`labor_cost`) aynı hesapla, kredi harcamadan yanıtlanır. Dönem yazılmazsa bu ay; kıyas aynı uzunluktaki önceki dönemledir (sayfadaki gibi son iki tam dönem değil). Kişi adı ve ücreti yanıtta yer almaz. Bugün için sorulamaz. Arşivdeki şube hesaba girmez. Satış grubu verilmemiş dış bağlantıya ciroya oran verilmez.
