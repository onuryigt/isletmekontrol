# Ciro neden değişti?

`GET /sales/why?from=…&to=…&businessId=…&branchId=…&compare=week|previous|lastYear&sameTime=1` · `SALES_VIEW` · yalnız okur, göç yok. Kapsam, tarih sınırı ve para birimi kuralları `GET /sales/summary` ile aynıdır; tutarlar kuruştur.

| Alan | Anlamı |
|---|---|
| `compare` | `week` (varsayılan): haftanın aynı günleri, 7 günün katı kadar geri. `previous` ve `lastYear`: özetteki dönemler; rakamlar özetle aynıdır |
| `sameTime=1` | Dönem sürüyorsa kıyas dönemi de bugünkü saate denk gelen anda kesilir. Dönemin sürdüğü şubenin iş gününe göredir (04.00'te kapanan şubede gece 01.00 dünün devamı); yaz saati değişse de duvar saati aynıdır |
| `open=1` | Arşivlenen şubeler sayılmaz (ana sayfadaki kart gibi) |
| `ownDay=1` | Günü henüz başlamamış şube kendi süren iş günüyle ve onun kıyas günüyle sayılır (gün seçilmemiş ana sayfa kartı gibi) |
| `comparable: false`, `result: null` | Kıyaslanan dönem başka para biriminde |
| `result.before`, `after` | Net, brüt, iade, fiş, ortalama, indirim, iptal, satış yapılan gün, fiş başına ürün |
| `result.split` | `receipts + basket + returns = diff`, kuruşu kuruşuna. Fiş sayısının etkisi iki dönemin ortalama fiş tutarıyla çarpılır; bir dönemde hiç fiş yoksa farkın hepsi `receipts` olur |
| `result.branches`, `channels`, `hours` | En çok değiştiren 6 satır; `rest` kalanların sayısı ve farkı. `items + rest = diff`. Kendi kasamızın satışı kanal yerine sipariş türüyle ayrılır |
| `result.products` | Aynı düzen, ayrıca adetler. Fişe yazılan indirim ürüne dağıtılmadığı için toplamı `diff` olmayabilir. Kapsamda birden çok işletme varsa aynı ürün kodu işletme başına ayrı satırdır |
| `hints.laterSales` | Dönem sürüyorsa kıyas döneminde bu saatten sonra yapılan net satış |
| `hints.fewerDays` | Kıyas dönemine göre daha az gün satış yapan şubeler |

**Ekranlar:** ana sayfada günün cirosu (`week`, `open=1`, bugünse `sameTime=1`, gün seçilmediyse `ownDay=1`) ve satış eğilimi (`previous`), Satışlar sayfası (seçili karşılaştırma). Karışık para biriminde düğme çıkmaz.

**Sınır:** nedenler sayılardan çıkar; hava, tatil ya da çevredeki etkinlik bilinmez.

**Asistan:** "Ciro neden düştü?", "Bu ay satışlar neden arttı?" gibi sorular (`revenue_why`) aynı hesapla, kredi harcamadan yanıtlanır. Dönem yazılmazsa son 7 gün; tek gün geçen haftanın aynı günüyle, süren dönem öncekinin aynı saatine kadar karşılaştırılır. Ciro yanıtının hemen ardından yazılan kısa "neden?" o yanıtın dönem ve şubesini kullanır. Ürün, kişi ya da kanal adı geçen soru bu hesaba girmez.
