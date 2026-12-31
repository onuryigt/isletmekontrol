# Stok değeri neden değişti?

`GET /stock/levels/value-why`: stok durumundaki "Stok değeri"nin seçilen günden bugüne farkı. Süzgeçler `GET /stock/levels` ile aynıdır (`businessId`, `branchId`, `warehouseId`, `categoryId`, `q`, `critical`), ayrıca `days`: 7, 30 (varsayılan) ya da 90. `hideZero` geçmez: bitmiş ürün de farkın nedenidir. Yetki `STOCK_VIEW`.

```json
{
  "days": 30, "from": "2026-12-01", "firstDay": "2026-12-02", "to": "2026-12-31",
  "before": 10000, "after": 42000, "diff": 32000,
  "effects": [{ "key": "purchase", "effect": 30000, "products": 1 }],
  "products": { "items": [{ "productId": "uuid", "productName": "Un", "unit": {}, "displayUnit": null, "before": { "quantity": 10, "cost": 1000, "value": 10000 }, "after": {}, "diff": 32000, "cause": "purchase" }], "rest": { "count": 0, "diff": 0 } },
  "unpriced": 0
}
```

- `from` gününün **sonu** ile şimdi kıyaslanır; `firstDay` farka giren hareketlerin ilk belge günüdür. `after`, sayfadaki stok değerine eşittir.
- `effects` toplamı her zaman `diff` eder. Sıfır olan etki listelenmez.
- Miktar değişimi **bugünkü** alış fiyatıyla, fiyat değişimi başta eldeki miktarla çarpılır. Bu yüzden `purchase`, alış faturalarının toplamı değildir.

| `key` | Ne demek |
|---|---|
| `purchase` / `sale` / `waste` / `count` / `production` | Bu türdeki hareketlerin neti, iptalleri düşülmüş |
| `transfer` | Kapsam dışına giden ya da dışından gelen mal. İki ucu da kapsamdaysa sıfırdır; yoldaki mal varışa kadar değere girmez |
| `adjustment` | Açılış miktarı, elle düzeltme ve depo sıfırlama |
| `price` | Başta eldeki malın bugünkü ve o günkü alış fiyatı arasındaki farkı |
| `costGap` | Başta elde olup o günkü fiyatı bilinmeyen ya da bugün fiyatı olmayan ürünün farkı; zam ya da alış gibi gösterilmez |

O günkü fiyat: fiyat geçmişindeki son geçerli kayıt; üretilen malda daha yeni üretim (aynı günse sonra yazılan); kaydı olmayan kartta o gün bitmeden yazılmış son fiyatlı hareket, o da yoksa kayıtlardan önceki fiyat. İptal edilen alışın fiyatı (o sırada yapılan satıştan gelse de) ve parçalamada pay verilmeyen parçanın 0 lirası sayılmaz. Belge tarihi geçmişe yazılan giriş, yazıldığı günden değil belge gününden sayılır.

`unpriced`: elde olan ama alış fiyatı bulunmayan ürün sayısı. En çok altı ürün tek tek, kalanlar `rest` ile gelir. Bugün arşivde olan ürün, sayfadaki gibi, iki uçta da sayılmaz.

**Asistan:** "Stok değeri ne kadar?", "Stok değeri bu hafta neden düştü?" gibi sorular (`stock_value`) aynı hesapla, kredi harcamadan yanıtlanır. Dönem yazılmazsa bu ay; dönemden önceki gün sonu ile kıyaslanır. Bitmiş dönemde ("geçen ay") son değer bugünkü stok değil, dönemin son gününün sonudur. Ürün, kategori ve şube şube döküm asistanda yoktur; stok ekranındadır.
