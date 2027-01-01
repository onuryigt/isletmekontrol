# Parçalama: ekran sözleşmesi

Bütün et, karkas ya da bütün balık parçalara ayrılır: bir ürün depodan düşer, birçok ürün depoya girer. Reçete gerekmez.

## `POST /production/cuttings`

```json
{ "clientRequestId": "uuid", "sourceWarehouseId": "uuid", "outputWarehouseId": null, "productId": "uuid", "quantity": 10, "unitId": "uuid",
  "lotId": null, "day": "2026-12-27", "note": null, "force": false,
  "lines": [{ "productId": "uuid", "quantity": 6, "unitId": "uuid", "costShareBp": null, "lotNo": null, "expiryDate": null }] }
```

- `outputWarehouseId` boşsa parçalar aynı depoya girer. `day` boşsa bugündür. En çok 40 parça.
- `clientRequestId` ekran açılınca bir kez üretilir, yeniden gönderirken değişmez. Tekrar gelen istek ilk kaydı `duplicate: true` ile döndürür; aynı kimlikle başka içerik 409 `REQUEST_ID_REUSED` alır.
- Maliyet payı `costShareBp` onbindedir (2500 = yüzde 25). Ya bütün parçalara yazılır (toplam 10000) ya hiçbirine. Yazılmazsa girenin maliyeti ağırlığa göre bölünür. Kemik gibi değeri olmayan parçaya 0 yazılabilir; bu parçanın fiyatı değişmez.
- Fire ayrıca girilmez: parçalanan miktardan parçalar çıkınca kalandır. Maliyeti parçalara biner.
- Parti takipli parçada `lotNo` boşsa numara kendiliğinden verilir; `expiryDate` boşsa ürünün raf ömründen hesaplanır. `lotId` parçalanan üründe önce düşecek partidir.
- Parçalanan ürünün fiyatı yoksa kayıt yapılır, `costIncomplete` doğru gelir ve parçaların fiyatı değişmez.

Hatalar (400): `CUTTING_OUTPUT_EXCEEDS_INPUT`, `CUTTING_SHARES_PARTIAL`, `CUTTING_SHARES_TOTAL`, `CUTTING_SHARES_NEEDED` (parçalanan ürün ya da bir parça adetle sayılıyor ya da birimleri farklı türden; pay yazılmalı). Bütün tavuk gibi adetle sayılan ürün parçalanabilir: paylar yazılır, fire hesaplanmaz.

Geri çağrılan ya da karantinadaki parti parçalanmaz; temiz miktar yetmiyorsa 409 `LOT_BLOCKED` döner ve `force` bunu geçemez. Depoda yeterli ürün yoksa stok çıkışındaki 409 döner; stok düzeltme yetkisi olan `force` ile kaydedebilir.

## Okuma

- `GET /production/cuttings?businessId&branchId&productId&status&from&to&page`: varsayılan son 31 gün, sayfada 50 kayıt. `productId` parçalanan üründür. `canCreate` düğmeyi gösterir.
- `GET /production/cuttings/:id`: tek kayıt. Oluşturma ve geri alma da aynı biçimi döndürür: `no`, `status` (`DONE`, `REVERSED`), `branch`, `outputBranch`, `sourceWarehouse`, `outputWarehouse`, `product`, `quantity`, `unit`, `waste` (`quantity`, `unit`, `percent`; birimler kıyaslanamıyorsa boş), `totalCost` (kuruş; fiyat bilinmiyorsa ya da görülemiyorsa boş), `costHidden`, `lines` (`yieldPercent`, `cost`, `lotNo`), `reversed`, `canReverse`.
- `GET /production/cuttings/yields?businessId&branchId&productId&from&to`: varsayılan son 90 gün. Ürün başına kayıt sayısı, ortalama fire (`wastePercent`) ve her parçanın girene oranı (`yieldPercent`; yalnız o parçanın çıktığı kayıtlar sayılır). Yeni kayıtta "genelde yüzde 60 but çıkıyor" karşılaştırması için kullanılabilir.

- `GET /production/cuttings/shortfalls?businessId&branchId&productId&from&to`: olağandan çok fire; varsayılan son 30 gün. Göç yok.
  - `items` (en çok 30; `count` hepsi): firesi alışılmıştan belirgin çok olan kayıt. Alışılmış fire, aynı şubede aynı üründen **aynı parçaları** çıkaran öteki kayıtların ortancasıdır (aralıktan 180 gün öncesine kadar, en az beş kayıt). Fark girenin en az yüzde 3'ü ve ürünün kendi oynaklığının üç katı olmalıdır. `wastePercent`, `usualPercent`, `extra` (fazla giden miktar, `unit` ile), `amount` (kuruş; girenin maliyetiyle), `piece` (genelde çıkandan en çok eksik kalan parça), `createdByName` (kaydeden; kesen olmayabilir).
  - `branches`: aynı işi öteki şubelerden sürekli çok fireyle yapan şube. İki tarafta en az altı kayıt, yüzde 2 fark ve rastlantıya düşmeyen sıra farkı ister. Kişi kıyaslanmaz.
  - Maliyeti görmeyene, alış fiyatı bilinmeyen kayıtta ve toplamında tutar `null` gelir. Kıyas kişinin gördüğü şubelerledir; geri alınan kayıt sayılmaz.
  - **Ekran:** Üretim, Parçalama, "Verim" görünümü. Söylenecek bir şey yoksa bölüm görünmez.

## `POST /production/cuttings/:id/reverse`

`{ "reason": "sebep" }`. Ürün geldiği partiye döner, parçalar düşer. Parti takipli parçanın bir kısmı kullanılmışsa 409 `PRODUCED_LOT_USED` döner. Parti takibi parçalamadan sonra açılmışsa ve depoda başka parti varsa 409 `PRODUCED_LOT_UNKNOWN` döner. Parti takipsiz parçada yalnız depo miktarına bakılır: yetmiyorsa 409. Depolardan biri arşivdeyse 409 `WAREHOUSE_ARCHIVED`. Hiçbirinde stok değişmez. İkinci deneme 409 `CUTTING_REVERSED` alır. Parçalara yazılmış son alış fiyatı geri dönmez.

## Yetki

Kaydetme üretim yönetme, geri alma üretim onaylama yetkisi ister; ikisi de hem kaynak hem ürün deposunun şubesinde aranır. Maliyeti yalnız stok değerini görebilen görür.

## Üretim iş emri

Aynı kurallar iş emrinde de geçer: malzemenin geri çağrılan ya da karantinadaki partisi kullanılmaz (409 `LOT_BLOCKED`), üretilen partinin bir kısmı kullanılmışsa üretim geri alınmaz (409 `PRODUCED_LOT_USED`), ürün başka şubeye girdiyse geri almak için orada da yetki gerekir. Yeni mal gelmişse önce girişi yapılır.

## Geri çağırma

Geri çağrılan partiden kesilen parçalar da zincirde listelenir. `productionChain.lots[].cuttings` (`id`, `no`) partinin çıktığı parçalamalardır; `productionChain.untrackedPieces` parti takipsiz parçalardır (`branchName`, `warehouseName`, `product`, `quantity`) ve elle aranmalıdır.
