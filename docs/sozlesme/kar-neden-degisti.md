# Kâr neden değişti?

`GET /finance/reports/profit-why?from=…&to=…&businessId=…&branchId=…&spread=…&compare=previous|lastYear` · `FINANCE_VIEW` · yalnız okur, göç yok. Kapsam, tarih sınırı, para birimi ve personel maliyeti yetkisi `GET /finance/reports/profit` ile aynıdır; tutarlar kuruştur.

| Alan | Anlamı |
|---|---|
| `compare` | `previous` (varsayılan): ayın 1'inde başlayan dönem önceki ayın (birkaç aysa önceki ayların) aynı günleriyle; ötekiler 7 günün katı kadar geriyle. `lastYear`: aynı tarihler |
| `previous` | Kıyaslanan günler |
| `running` | Dönem bugünü içeriyor |
| `comparable: false`, `result: null` | Kıyaslanan dönem başka para biriminde |
| `result.before.profit`, `after.profit`, `diff` | İki dönemin tahmini kârı ve farkı; rapordaki rakamların aynısı |
| `result.effects` | `revenue`, `expenses`, `fixedCosts`, `staffCost`, `otherPayments`, `otherCollections`. `effect` kâra etkisidir (artan gider eksi); toplamı `diff`. Büyük etki önce |
| `result.categories` | Gider türüne göre en çok değişen 6 satır ve `rest`; toplamı `expenses` farkı. Aynı adlı türler tek satırdır |
| `result.fixedCosts` | Sabit maliyet kaydına göre aynı düzen; `spread` açıksa döneme düşen pay |
| `hints.staff` | `OK`; `INCOMPLETE`: ücreti ya da şubesi eksik; `EXCLUDED`: iki dönemden birinde bilinmiyor, kıyasa girmedi |
| `hints.pendingFixedCosts` | Bu dönemin ödenmemiş sabit maliyeti, beklenen tutarla sayılır |
| `hints.noExpenses`, `noRevenue` | Dönemde hiç gider ya da ciro kaydı yok: kâr yanıltıcıdır |

**Ekran:** Gider ve kasa raporları, Tahmini kâr sekmesi. Dökümlerde de kâra etkisi yazılır; sabit maliyetin adı kaydına gider.

**Sınır:** tahmini kâr muhasebe kaydı değildir. Stok sayım farkı ve reçete maliyeti bu hesaba girmez; alışlar gider olarak sayılır.

**Asistan:** "Kâr neden düştü?", "Geçen ay kâr neden arttı?" gibi sorular (`profit_why`) aynı hesapla, kredi harcamadan yanıtlanır. Dönem yazılmazsa bu ay. Ayın 1'inde başlamayan dönemde sabit maliyetler günlere yayılır ve bu söylenir. Kâr yanıtının hemen ardından yazılan kısa "neden?" o yanıtın dönem ve şubesini kullanır. Bugün, kâr marjı ve ürün kârı bu hesaba girmez. Sabit maliyet adları yalnız tablodadır. Personel grubu verilmemiş dış bağlantıda personel maliyeti farka hiç girmez.
