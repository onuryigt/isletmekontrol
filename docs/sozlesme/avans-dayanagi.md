# Avans dayanağı

`GET /pay-estimates/:membershipId/advance?day=&exceptId=`. `PAYROLL_VIEW` ister; kişinin çalıştığı şubelerden birini göremeyen `403` alır. Yalnız okur, göç yok. Adres yoksa sunucu eskidir: ekran kutuyu çizmez.

- `day`: avansın günü (`YYYY-AA-GG`). Verilmezse ya da ileri tarihse bugün.
- `exceptId`: düzeltilen kayıt; kendi tutarı ve ondan sonra yazılan ödemeler sayılmaz.

| Alan | Anlamı |
|---|---|
| `leftOn` | Kişi bu aydan önce ayrılmışsa ayrıldığı gün; ekran ücret kaydı uyarısı yerine bunu yazar |
| `unpricedDays` | Ücret kaydı olmadığı için sayılmayan gün sayısı |
| `priced` | Kişinin o ay ya da geçen ay geçerli ücret kaydı var. `false` ise tutarlar gösterilmez |
| `partial` | Kişi başka işletmede ya da sorulan yetkilinin göremediği şubede de çalışıyor: o çalışma tutara girmez |
| `current` | Ayın 1'inden `day`e: `earned` tahmini hak edilen, `advances` alınan avans, `paid` bu ay için ödenen maaş ve fazla mesai |
| `previous` | Geçen ay: maaşı yazılmamışsa kalanı; avansı hak edilenden fazlaysa (maaşı yazılsa da) eksi kalanı. Yoksa ya da o ay ücret kaydı yoksa `null`. Yalnız fazla mesai ödemek ayı kapatmaz |
| `available` | `current` ile `previous` kalanlarının toplamı, en az 0 |

Hak edilen, tahmini maaşla aynı hesaptır: devamsız ve ücretsiz izinli gün düşülür, onaylı fazla mesai eklenir. Resmi bordro değildir. Ücret kaydı işverene toplam maliyettir; kişinin eline geçecek net bilinmediği için ekran bunu söyler ve tutarı forma yazmaz.

Ödemenin ayı: dönemi yazılmışsa dönem sonunun ayı. Yazılmamışsa avans verildiği ayındır; maaş ve fazla mesai ayın 25'inden önce ödendiyse önceki ayın, sonra ödendiyse o ayındır. İki istisnada ödeme yapıldığı ayındır: kişinin geçen ay hak edişi yoksa, ya da dönemi yazılmamış iki maaşı 6-8 veya 13-15 gün arayla ve yakın tutardaysa (haftalık, on beş günlük ödeme).

Tutar `available`ı aşarsa ekran uyarır, kaydı engellemez. Kasadan verilen avans personel ödemesi olarak yazılmadıysa burada görünmez.
