# Zayi sınırı

Şube için "zayi maliyeti cironun en çok yüzde kaçı olsun" yazılır. Zayi sayfası sınırı aşan şubeyi, aşan tutarı ve en çok
atılan üç ürünü söyler. Zayi kaydını engellemez, bildirim göndermez.

- `GET /stock/wastes/limits?branchId=`: `from`, `to` (son 30 tam gün; bugün sayılmaz) ve `items`. Oran maliyeti ve ciroyu
  birlikte anlattığı için yalnız zayiyi, stok maliyetini ve ciroyu (`SALES_VIEW` ya da `FINANCE_VIEW`) gören kişiye şube gelir;
  ötekinde `items` boştur. Uç yoksa bölüm görünmez.
- `PUT /stock/wastes/limits` gövde `{ items: [{ branchId, limitPct }] }`: 0,1 ile 50 arasında, en çok bir ondalık; null sınırı
  kaldırır. Aynı görme koşuluna ek olarak `STOCK_MANAGE` ister. Biri reddedilirse hiçbiri yazılmaz. İz: `stock.waste_limit_saved`.

| Alan | Anlamı |
|---|---|
| `days`, `revenue` | Cirosu kayıtlı gün ve toplamı; gider raporundaki ciroyla aynı kural (kasa, yoksa elle giriş) |
| `cost`, `unpriced` | O günlerin iptal edilmemiş zayi maliyeti; alış fiyatı bilinmeyen kayıt sayısı |
| `noRevenue` | Cirosu olmayan güne yazıldığı için sayılmayan kayıt sayısı |
| `ratio` | Yüzde. 14 günden az ciroda null, sınır da karşılaştırılmaz |
| `allowed`, `over`, `products` | Sınırın izin verdiği tutar; aşıldı mı; aşıldıysa en çok atılan üç ürün |
| `canEdit` | Sınırı yazabilir mi |

Cirosu olmayan günün zayisi sayılmaz: karşılığı bilinmiyor. Sayılmayan kayıtlar (fiyatı bilinmeyen, cirosuz gün) sınır aşılmasa da
yazılır; yoksa oran olduğundan küçük görünür. Sayfanın tarih, depo ve neden süzgeçleri bu bölümü değiştirmez.
