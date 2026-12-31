# Bugün ne kadar üretmeli: ekran sözleşmesi

`GET /production/suggestions?businessId=…&branchId=…&days=2` (hepsi isteğe bağlı; `days` 1, 2 ya da 3, bugün dahil). Yetki `STOCK_VIEW`, `PRODUCTION_MANAGE` ya da `PRODUCTION_APPROVE`; kişi yalnız gördüğü şubeleri alır. Yalnız okur.

```json
{
  "days": 2, "unknown": 1,
  "items": [{
    "recipe": { "id": "…", "name": "Pide hamuru" }, "product": { "id": "…", "name": "Pide hamuru", "unit": "kg" },
    "branch": { "id": "…", "name": "Merkez" },
    "quantity": 5, "batches": 1, "yieldQuantity": 5,
    "need": 7, "missing": 5, "today": true, "usedToday": 1, "stock": 2, "open": 0,
    "expected": [{ "day": "2026-12-31", "quantity": 4, "basis": 4, "sameWeekday": true }],
    "short": ["Un"],
    "last": { "sourceWarehouseId": "…", "outputWarehouseId": "…", "lineId": null }
  }]
}
```

- **Kullanım**: ürünün şubede satışla, üretimde malzeme olarak ve başka şubeye gönderimle çıkışı; geri alınan düşülür. Geri alınan üretim, geri alındığı gün ne olursa olsun, hiç kullanılmamış sayılır. Zayi ve şube içi depo aktarımı kullanım değildir. Satışta malzemesine açılan yarı mamul kendi stoğundan düşmediği için burada çıkmaz.
- **Beklenen** (`expected`): son 8 haftada haftanın aynı günlerinin ortalaması; ilk kullanımdan beri aynı günden 3 taneden az varsa bütün günlerin ortalaması (`sameWeekday: false`). `basis` ortalamaya giren gün sayısı. Kullanımsız gün sıfır sayılır, bugün ortalamaya girmez.
- **Gereken** (`need`): bugün beklenenden bugün gidenin çıkarılmış hâli ve sonraki günler. Raf ömrü daha kısa ürün için, ömrünün yettiği günden ötesi sayılmaz.
- **Eksik** (`missing`): gerekenden eldeki (`stock`) ve açık iş emirlerinden çıkacak (`open`) düşülür. Süresi geçmiş, karantinadaki ve geri çağrılan parti eldekine katılmaz. İş emri, ürünü o şubeye giriyorsa ve plan günü aralığın içindeyse sayılır. Plan günü geçmiş ve hiç başlatılmamış emir sayılmaz; miktarı `late` alanındadır. Gerekenin yirmide birinden az eksik yazılmaz.
- **Son günü gelen** (`expiring`): eldekinin, aralık bitmeden son günü gelip kullanılmadan kalacak kısmı. Eksik hesabında eldekinden düşülür; `stock` alanı bütün kullanılabilir stoktur.
- **Miktar** (`quantity`): eksik, reçete veriminin tam katına (`batches`) yukarı yuvarlanır.
- `today`: eldeki ile açık iş emirleri bugünün kalanına da yetmiyor; bunlar üstte gelir.
- `short`: bu miktar için şubenin bütün depolarında toplam yetmeyen malzemeler. Kesin ihtiyaç iş emri penceresinde depo seçilince görünür.
- `last`: reçetenin o şubedeki son iş emrinin depo ve hattı; hiç yoksa `null`.
- `unknown`: kullanımı bir haftadan kısa izlenen ya da satışı stoktan düşmemiş ürün sayısı. Bunlara sayı uydurulmaz.

Resmî tatil, hava ve kampanya hesaba girmez.

Ekran: Üretim sayfasında iş emirlerinin üstünde bölüm. "İş emrini hazırla" yeni iş emrini reçete, depo, hat ve miktar dolu açar; kaydı kişi yapar.
