# Avans dayanağı

`GET /pay-estimates/:membershipId/advance?day=&exceptId=`. `PAYROLL_VIEW` ister; kişinin çalıştığı şubelerden birini göremeyen `403` alır. Yalnız okur, göç yok. Adres yoksa sunucu eskidir: ekran kutuyu çizmez.

- `day`: avansın günü (`YYYY-AA-GG`). Verilmezse ya da ileri tarihse bugün.
- `exceptId`: düzeltilen kayıt; kendi tutarı alınan avanstan sayılmaz.

| Alan | Anlamı |
|---|---|
| `priced` | Kişinin o ay geçerli ücret kaydı var. `false` ise tutarlar gösterilmez |
| `partial` | Kişi başka işletmede ya da sorulan yetkilinin göremediği şubede de çalışıyor: o çalışma tutara girmez |
| `current` | Ayın 1'inden `day`e: `earned` tahmini hak edilen, `advances` alınan avans, `paid` bu ay için ödenen maaş ve fazla mesai |
| `previous` | Geçen ay, yalnız o ayın maaşı yazılmamışsa ve kalanı varsa; yoksa `null` |
| `available` | `current` ile `previous` kalanlarının toplamı, en az 0 |

Hak edilen, tahmini maaşla aynı hesaptır: devamsız ve ücretsiz izinli gün düşülür, onaylı fazla mesai eklenir. Resmi bordro değildir.

Ödemenin ayı: dönemi yazılmışsa dönem sonunun ayı. Yazılmamışsa avans verildiği ayındır; maaş ve fazla mesai ayın 25'inden önce ödendiyse önceki ayın, sonra ödendiyse o ayındır.

Tutar `available`ı aşarsa ekran uyarır, kaydı engellemez. Kasadan verilen avans personel ödemesi olarak yazılmadıysa burada görünmez.
