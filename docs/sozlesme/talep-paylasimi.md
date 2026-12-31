# Taleplerin paylaşımı: mal hepsine yetmiyorsa kime ne kadar

`GET /stock/product-requests/share?requestId=` (talebin bütün ürünleri) ya da `?supplyWarehouseId=&productId=` (tek ürün). Yalnız okur, göç yok. `{ items: [] }`: mal yetiyor.

**Yetki:** tedarik deposunun şubesinde `STOCK_VIEW` ya da `STOCK_TRANSFER`; talep eden taraf `403` alır. **Bayrak:** talep ayrıntısında ve `pending-demands` kökünde `canShare`. Yoksa sunucu eskidir.

| Alan | Anlamı (stok birimiyle) |
|---|---|
| `free` | Depodaki mal eksi karantina, geri çağırma, onaylanmış talepler ve hazırlanan sevkiyat |
| `reserved` | Onaylanmış, gitmemiş talepler ve hazırlanan sevkiyat |
| `asked` | Onay bekleyen taleplerin toplamı |
| `branches[]` | Şubenin payı (`quantity`), istediği (`asked`), günlük kullanımı (`perDay`), elindekinin (`daysNow`) ve payla birlikte (`daysAfter`) kaç gün yettiği |
| `branches[].requests[].lines[]` | Payın taleplere eskiden yeniye dağılımı; `quantity` **satırın kendi birimiyle**, onaya olduğu gibi yazılır |
| `keep` | Tedarik eden şube malı kendisi de kullanıyorsa kalan; en çok 7 günlük |
| `packQuantity` | Koli katı; paylar katına yuvarlanır |

**Hesap**
- Hızı bilinen şubelerin stoğu aynı gün bitecek biçimde bölünür: önce bitecek olan önce alır. Elde olana şubenin bütün depoları ve yoldaki sevkiyat girer. Hız, son haftaların günlük satışıdır; zayi ve başka şubeye gönderilen sayılmaz.
- Hızı bilinmeyen ya da ürünü kullanmayan şube, istediği miktarın payını alır (`perDay: null`).
- `hidden: true`: kişi o şubenin stoğunu görmüyor. Stok ve hız yazılmaz, hesaba da katılmaz; pay istediğine göredir. İki kişi bu yüzden farklı öneri görebilir.
- Kimse istediğinden çok almaz. Adet bölünmez. Ötekinde pay, dağıtılan miktarın üç hanesine yuvarlanır (12 kg için 0,1 kg).

**Ekran:** onay penceresinde bu talebin payı ve "Önerilen miktarı yaz"; "Bekleyen talepler"de "Paylaştır". Onay yine `POST /stock/product-requests/:id/approve` ile verilir.

**Sınırlar:** başka işletmenin şubesinde hız bilinmez sayılır (ürün kartı ayrıdır). İstenen teslim günü ve son kullanma tarihi hesapta yoktur. Öneri saklanmaz; talepler değişince yeniden hesaplanır.
