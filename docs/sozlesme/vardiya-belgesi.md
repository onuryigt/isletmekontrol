# Vardiyaya yazılan kişinin belgesi

Zorunlu belgesi (hijyen gibi) çalışacağı gün dolmuş ya da hiç olmayan kişi, vardiya haftasının üstünde ve belge takibinde
söylenir. Yalnız okur: vardiyayı engellemez, silmez, bildirim göndermez.

## `GET /personnel/documents/shift-gaps?branchId=&weekStart=YYYY-MM-DD`

`PERSONNEL_VIEW` ister; yetkili özlük dosyasını göremediği kişiyi bu listede de görmez. Yanıt: `branchId`, `weekStart`, `rows`.
Uç yoksa vardiya sayfasında bölüm görünmez.

| Alan | Anlamı |
|---|---|
| `membershipId`, `personName` | Kişi |
| `typeId`, `typeName` | Hesapta zorunlu işaretli, arşivlenmemiş belge türü |
| `expiresOn` | Belgenin son günü; belge kayıtlı değilse null |
| `days` | Haftanın bugünden sonraki (bugün dahil), belgenin geçerli olmadığı vardiya günleri |

- Belge son günü dahil geçerlidir. Aynı türden birkaç belge varsa en geç biten (ya da süresiz olan) sayılır.
- Gün, vardiyanın başladığı andır ve şubenin saatine göredir. Yalnız yayınlanmış vardiyalar sayılır, taslaklar sayılmaz.

## Belge takibinde

`GET /personnel/documents/tracking` satırlarına `uncoveredShiftOn` eklendi: önümüzdeki 30 günde bu belge geçerli olmadan
çalışacağı ilk gün, yoksa null. Burada zorunlu olmayan ama kayıtlı ve süresi dolan belge de sayılır.
