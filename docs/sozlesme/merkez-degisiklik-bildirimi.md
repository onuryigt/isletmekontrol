# Fiyat ve menü değişikliği bildirimi, şubenin ürün önerisi (ekran sözleşmesi)

Sunucu hazır, ekran yapılmadı. Bugünkü ekran değişmeden çalışır: bildirimler var olan bildirim kutusuna düşer, ürün önerisi yeni uçlardır. Tutarlar kuruştur (KDV dahil), KDV on bindedir (`1000` = %10).

**Yetenek bayrağı**, `GET /pos/menu?businessId=…` kökünde: `itemProposals` anahtarı yoksa sunucu eskidir, bölüm 2'yi göstermeyin.

```json
"itemProposals": { "canPropose": true, "canDecide": false, "pending": 1 }
```

`canPropose`: kişi en az bir şube için önerebilir. `canDecide`: onaylayıp reddedebilir. `pending`: kişinin gördüğü şubelerde karar bekleyen öneri (rozet).

Ortak hatalar: başka hesabın kaydı `404`; yetki alanı dışındaki şube ya da işletme `403`; geçersiz ya da bilinmeyen alan `400`. `message` kişinin dilinde gelir.

## 1. Değişiklik bildirimi

Ekrandan çağrılacak uç yoktur. Fiyat ya da satış durumu değişince etkilenen şubenin `POS_MANAGE` izni olan kişilerine özet gider; değiştiren kişi almaz.

- Etkilenen şube: ürünün **o şubedeki** satış fiyatı ya da satışta olup olmadığı değişen şube. Kendi fiyatı olan ya da ürünü satmayan şube merkez fiyatından etkilenmez.
- Toplu iş (toplu fiyat ve düzenleme, dosya, arşiv, sürüm yayını, şube farkını döndürme, geri alma, lansman) tek bildirimdir. Birden çok şubeyi yöneten kişi de bir tane alır; yalnız kendi şubelerindeki değişikliği görür.
- Tek tek düzenleme birikir: kişi iki dakika durunca, durmasa da ilk değişiklikten on dakika sonra tek özet gider. Arada eski hâline dönen değişiklik bildirilmez.
- İleri tarihli fiyat ve zamanlanmış sürüm, yazılırken değil uygulandığında bir kez bildirilir. Taslak bildirilmez.
- Yeni ürün, arşivleme, satışa açma ve kapama ile satış kanalı (paket, platform) fiyatları da sayılır.

Bildirim kayıtları (`GET /notifications`):

| `kind` | Ne zaman | Alıcı |
|---|---|---|
| `CATALOG_PRICES_CHANGED` | yalnız fiyat değişti | etkilenen şubenin yöneticileri |
| `CATALOG_MENU_CHANGED` | ürün satışa açıldı ya da satıştan kalktı (fiyatla birlikte olabilir) | aynı |
| `CATALOG_PROPOSAL_NEW` | şube ürün önerdi | karar verebilenler |
| `CATALOG_PROPOSAL_APPROVED` | öneri onaylandı | öneren ve o şubenin yöneticileri |
| `CATALOG_PROPOSAL_REJECTED` | öneri reddedildi; gövdede sebep | aynı |

```json
{ "kind": "CATALOG_PRICES_CHANGED", "title": "Fiyat değişti: 2 ürün · Merkez",
  "body": "Çay ₺20,00 → ₺22,00, Tost ₺90,00 → ₺99,00. Değiştiren: Ayşe Kaya. Neden: Zam",
  "link": "/panel/satis-ekrani/katalog?isletme=…" }
```

Gövdede en çok beş ürün yazılır, kalanı `+12` biçimindedir. Öneri bildirimlerinin bağlantısında `&sube=…` da vardır; öneri ekranı yapılınca katalog bu parametreyle öneri listesini açabilir.

**Tercih:** `GET/PUT /notifications/preferences` listesine `CATALOG` kodu eklendi ("Fiyat ve menü değişiklikleri"). Yalnız `POS_MANAGE` izni olana gelir. Kapatılırsa yukarıdaki beş tür de gitmez. Ad ve açıklama öteki türlerde olduğu gibi Türkçe gelir; ekran sözlüğüne altı dilde eklenmelidir:

- `Fiyat ve menü değişiklikleri`
- `Şubenizde değişen fiyatlar, menüye eklenen ya da satıştan kalkan ürünler, şubelerin önerdiği ürünler ve sonuçları.`

## 2. Ürün önerisi

Hepsi `POS_MANAGE` ister. Öneri katalogda değildir: onaylanana kadar `GET /pos/menu`, kasa, QR menü ve kiosk onu göstermez.

| Uç | Kim | Yanıt |
|---|---|---|
| `GET /pos/item-proposals?businessId=…&branchId=…&status=…&page=1` | şubesini yöneten; `canDecide` ise bütün şubeler | `200` liste, yeniden eskiye, 50'lik sayfa |
| `POST /pos/item-proposals` | şubeyi yöneten | `201` öneri |
| `POST /pos/item-proposals/:id/withdraw` | şubeyi yöneten | `200` öneri |
| `POST /pos/item-proposals/:id/approve` | işletmenin kataloğunu düzenleyen (`canDecide`) | `200` öneri, `itemId` dolu |
| `POST /pos/item-proposals/:id/reject` | aynı | `200` öneri |

`status`: `PENDING`, `APPROVED`, `REJECTED`, `WITHDRAWN`; verilmezse hepsi.

Liste kökü: `canDecide`, `proposeBranchIds` (kişinin öneri yazabildiği açık şubeler; formdaki şube seçimi), `pending`, `total`, `page`, `pageSize`, `items`.

**Öneri yazma** (`branchId`, `name`, `price` zorunlu):

```json
{ "branchId": "…", "name": "Boza", "price": 6000, "taxRateBp": 1000, "menuCategoryId": "…",
  "code": null, "barcode": null, "description": null, "note": "Müşteri soruyor" }
```

`name` 1–120, `code` en çok 30, `description` 1000, `note` 500 karakter. `taxRateBp` verilmezse `1000`.

**Öneri** (bütün uçların yanıtı):

```json
{ "id": "…", "businessId": "…", "branchId": "…", "branchName": "Kadıköy", "status": "REJECTED",
  "name": "Boza", "price": 6000, "taxRateBp": 1000, "menuCategoryId": "…", "code": null, "barcode": null,
  "description": null, "note": "Müşteri soruyor", "proposedByName": "Kadıköy Müdür", "createdAt": "2027-03-01T09:00:00.000Z",
  "decidedByName": "Merkez Menü", "decidedAt": "2027-03-01T10:00:00.000Z", "rejectReason": "Tedarikçimiz yok", "itemId": null }
```

**Onay** gövdesinin hepsi isteğe bağlıdır; verilmeyen alan önerideki gibi kalır. `name`, `price`, `taxRateBp`, `menuCategoryId`, `code`, `barcode` merkezin düzeltmesidir; öneri kaydı şubenin yazdığı hâliyle durur, açılan ürün `itemId` ile bulunur.

```json
{ "price": 6500, "allBranches": false }
```

- `allBranches` verilmezse ürün **yalnız öneren şubede** satışta olur, o an var olan öteki şubelerde kapalı açılır (katalogdaki şube satış durumu). Sonradan açılan şubede ürün satıştadır.
- `true`: bütün şubelerde satışa açılır; öteki şubeler bunu menü değişikliği olarak öğrenir.

**Ret** gövdesi: `{ "reason": "Tedarikçimiz yok" }`, zorunlu, 3–300 karakter. Sebep bildirimle ve listede şubeye döner.

| Kod | Durum | Ekran |
|---|---|---|
| `POS_ITEM_EXISTS`, `POS_ITEM_ARCHIVED_EXISTS` | 400, `itemId` | ürün zaten katalogda ya da arşivde; ürüne bağlantı verin. Onayda gelirse öneri beklemede kalır: adı değiştirin ya da reddedin |
| `BARCODE_TAKEN` | 409 | barkod başka üründe |
| `POS_PROPOSAL_EXISTS` | 409, `proposalId` | aynı şubeden aynı ürün karar bekliyor |
| `POS_PROPOSAL_LIMIT` | 400 | şubenin karar bekleyen 100 önerisi var |
| `POS_PROPOSAL_DECIDED` | 409, `status` | öneri bu arada sonuçlandı; listeyi yenileyin |
| `POS_PROPOSAL_BRANCH_CLOSED` | 409 | öneren şube kapalı; `allBranches: true` ile onaylayın ya da reddedin |
