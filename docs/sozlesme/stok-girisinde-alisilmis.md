# Elle stok girişinde alışılmış mal

`GET /stock/entries/usual?warehouseId=` · `STOCK_ENTRY` ister, depo kişinin kapsamında olmalıdır. Yalnız okur, göç yok, fiyat dönmez. Adres yoksa sunucu eskidir: giriş penceresi eskisi gibi çalışır.

Son 180 günün geçerli girişlerinden (en çok 5.000 satır) hesaplanır. İptal edilen giriş ve arşivdeki ürün katılmaz. Siparişten ve faturadan gelen girişler de sayılır.

| Alan | Anlamı |
|---|---|
| `suppliers[]` | Depoya mal getiren tedarikçiler. Ad serbest metindir; büyük küçük harf ve fazla boşluk ayırmaz |
| `deliveries`, `lastDay` | Bakılan teslim günü sayısı (en çok son 10) ve sonuncusu. Aynı günün girişleri tek teslimdir |
| `items[]` | O teslimlerin en az ikisinde ve %30'unda gelen ürünler, sık gelen önce, en çok 20 |
| `items[].unitId`, `quantity` | En sık yazılan birim ve o birimle günlük miktarın ortancası (hep gerçekten girilmiş bir değer). Arşivlenen birimle yazılmış girişler stok birimiyle döner |
| `ranges[]` | Ürünün bu depoya son 12 giriş günündeki en küçük ve en büyük miktarı, **stok birimiyle**. Dörtten az gün varsa dönmez |

Ekran: tedarikçi yazılınca `items` düğme olarak gelir; dokununca ürün, miktar ve birim satıra yazılır, fiyat boş kalır. Satır varken kalanlar "genelde bunlar da gelir" diye hatırlatılır. Miktar `high`'ın üç katından çok ya da `low`'un üçte birinden azsa satırın altında uyarı çıkar. Hiçbiri kaydı durdurmaz.
