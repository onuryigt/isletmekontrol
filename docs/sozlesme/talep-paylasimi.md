# Taleplerin paylaşımı: mal hepsine yetmiyorsa kime ne kadar

`GET /stock/product-requests/share?requestId=` (talebin bütün ürünleri) ya da `?supplyWarehouseId=&productId=` (tek ürün). Yalnız okur, göç yok. `{ items: [] }`: mal yetiyor.

**Yetki:** tedarik deposunun şubesinde `STOCK_VIEW` ya da `STOCK_TRANSFER`; talep eden taraf `403` alır. **Bayrak:** talep ayrıntısında ve `pending-demands` kökünde `canShare`. Yoksa sunucu eskidir.

| Alan | Anlamı (stok birimiyle) |
|---|---|
| `free` | Depodaki mal eksi karantina, geri çağırma, onaylanmış talepler ve hazırlanan sevkiyat |
| `reserved` | Onaylanmış, gitmemiş talepler ve hazırlanan sevkiyat. "Sonraki sevkiyata bırak" ile kalan miktar ayrılmış sayılmaz |
| `asked` | Onay bekleyen talepler ile sonraki sevkiyata bırakılmış miktarın toplamı |
| `branches[]` | Şubenin payı (`quantity`), istediği (`asked`), günlük kullanımı (`perDay`), elindekinin (`daysNow`) ve payla birlikte (`daysAfter`) kaç gün yettiği |
| `branches[].carried` | `asked`'in önceki onaydan sonraki sevkiyata bırakılmış kısmı; şubenin payından önce bu düşülür |
| `branches[].requests[].lines[]` | Payın taleplere eskiden yeniye dağılımı; `quantity` **satırın kendi birimiyle**, onaya olduğu gibi yazılır |
| `keep` | Tedarik eden şube malı kendisi de kullanıyorsa kalan; en çok 7 günlük. Kendi deposundan gelen talep bunun içindedir |
| `packQuantity` | Bütün paylar bu kolinin katıdır: ürünün koli katı, yoksa bütün şubelerin istediği koli. Şubeler farklı istediyse ya da mal bir koliden azsa `null` |
| `branches[].packQuantity` | Bu şubenin payının katı olduğu koli. Adetli üründe yalnız koliyle isteyene uygulanır (en yakın kata yuvarlanır); artan adet, adetle isteyene gider |

**Hesap**
- Hızı bilinen şubelerin stoğu aynı gün bitecek biçimde bölünür: önce bitecek olan önce alır. Elde olana şubenin bütün depoları, yoldaki sevkiyat ve onaylanıp daha gitmemiş talepleri girer. Hız, son haftaların günlük satışıdır; zayi ve başka şubeye gönderilen sayılmaz.
- Hızı bilinmeyen ya da ürünü kullanmayan şube, istediği miktarın payını alır (`perDay: null`); bu depodan önceden onaylanmış miktar, hızı bilinen şubelerle karışık da olsa payından sayılır.
- `hidden: true`: kişi o şubenin stoğunu görmüyor. Stok ve hız yazılmaz, hesaba da katılmaz; pay istediğine göredir. İki kişi bu yüzden farklı öneri görebilir.
- Kimse istediğinden çok almaz. Adet bölünmez. Ötekinde pay, dağıtılan miktarın üç hanesine yuvarlanır (12 kg için 0,1 kg).

**Ekran:** onay penceresinde bu talebin payı ve "Önerilen miktarı yaz"; "Bekleyen talepler"de "Paylaştır". Onay yine `POST /stock/product-requests/:id/approve` ile verilir.

**Sınırlar:** başka işletmenin şubesinde hız bilinmez sayılır (ürün kartı ayrıdır). İstenen teslim günü ve son kullanma tarihi hesapta yoktur. Öneri saklanmaz; talepler değişince yeniden hesaplanır.
