# Sevkiyat aşamaları, gönderenin fark kararı, şube fiyatı (ekran sözleşmesi)

Sunucu hazır, ekran yapılmadı. Yeni alanların hepsi isteğe bağlıdır; göndermeyen ekran ve kesintideki eski cihaz bugünkü gibi çalışır. Tutarlar kuruştur, oranlar on bindedir (1500 = %15), günler `YYYY-AA-GG`, anlar ISO 8601.

**Yetenek bayrakları** (yoksa sunucu eskidir, o bölümün alanlarını göndermeyin):

- `GET /stock/transfers` ve `GET /stock/transfers/targets` kökünde `acceptsPreparing: true`: 1. ve 2. bölüm.
- `GET /stock/transfers/targets` kökünde `acceptsPriceSuggestions: true`: 3. bölüm.

Ortak hatalar: başka hesabın kaydı `404`; yetki alanı dışındaki şube `403`; bilinmeyen alan `400`. `message` kişinin dilinde gelir. Düğmeleri ayrıntıdaki `can` ile gösterin.

## 1. Hazırlanan ve planlanan sevkiyat

Durumlar: `PREPARING` (Hazırlanıyor) → `IN_TRANSIT` (Yolda) → `RECEIVED` ya da `CANCELLED`. "Gecikti" ayrı durum değildir: `late: true`, planlanan zamanı geçmiş ve teslim alınmamış demektir (hazırlanan ya da yoldaki). Cihaz saatiyle kendiniz hesaplamayın.

**Hazırlamak**: `POST /stock/transfers` bugünkü gövdeye ek olarak:

```json
{ "sourceWarehouseId": "…", "targetWarehouseId": "…", "prepare": true, "plannedAt": "2027-03-04T09:00:00+03:00",
  "vehicle": "34 ABC 12", "route": "Anadolu yakası", "sourceDecides": true, "lines": [ … ] }
```

- Stok düşmez. `receiveNow: true` ya da `invoiced: true` ile birlikte `400`; bunlar gönderirken seçilir.
- `plannedAt` saat dilimi taşır, bugünden en çok bir yıl uzak olabilir. `vehicle` en çok 80, `route` 120 karakter. Bu üçü hazırlanmadan doğrudan gönderilen transferde de yazılabilir.
- `clientRequestId` bugünkü gibi çalışır; plan alanları da içeriğe sayılır.

**Uçlar** (hepsi gönderen şubede `STOCK_TRANSFER` ister, transfer ayrıntısını döner):

| Uç | Ne yapar |
|---|---|
| `PUT /stock/transfers/:id` | Hazırlanan sevkiyatın satırlarını, notunu, planını değiştirir; stok oynamaz |
| `PATCH /stock/transfers/:id/plan` `{ plannedAt, vehicle, route }` | Yalnız planı değiştirir; yoldaki ve faturalı sevkiyatta da. Gönderilmeyen alan değişmez, `null` boşaltır. Teslimden sonra `409` |
| `POST /stock/transfers/:id/dispatch` `{ transferDate, receiveNow, invoiced, force, confirmShortLife }` | Gönderir: stok bu anda düşer. Hepsi isteğe bağlı; `transferDate` verilmezse bugün |
| `POST /stock/transfers/:id/cancel` | Hazırlananı da iptal eder; stok oynamaz |

- Fiyat hazırlanırken yazılandır, gönderirken değişmez. Hazırlanırken fiyatı bilinmeyen satır gönderirken yeniden aranır.
- Stok gönderirken aranır: yetmezse bugünkü `409` (`force: true` ile gider), sevkiyat hazırlanıyor kalır. Parti seçimi hazırlarken de denetlenir; kısa ömür (`409 LOT_SHORT_LIFE`) gönderirken sorulur.
- İkinci gönderme `409 TRANSFER_NOT_PREPARING`: ayrıntıyı yeniden okuyun.

**Liste**, `GET /stock/transfers`: hazırlananlar **istenmeden gelmez** (eski ekran bugünkü listesini görsün diye). Yeni ekran `includePreparing=true` göndersin. `status=PREPARING` yalnız hazırlananları, `late=true` gecikenleri (hazırlananlar dahil), `decision=PENDING` karar bekleyenleri verir. Dosya (`/export`) aynı süzgeçleri alır. `total` alanına `preparing`, `late`, `pendingDecisions` eklendi; `total.amount` ve ürün kırılımı hazırlananları saymaz (`status=PREPARING` hariç).

Satırda ve ayrıntıda yeni alanlar:

```json
{ "plannedAt": "2027-03-04T06:00:00.000Z", "vehicle": "34 ABC 12", "route": "Anadolu yakası", "late": false, "deliveredLate": false,
  "preparedByName": "Ayşe", "sentAt": null, "sentByName": null, "sourceDecides": true, "differenceDecision": null }
```

`sentAt` ve `sentByName` gönderilene kadar boştur (`sentAt` bu sürümden önceki transferlerde hep boştur). `can` alanına `dispatch`, `plan`, `decideDifference` eklendi.

**Talepten hazırlamak**: `POST /stock/product-requests/ship` gövdesine `prepare`, `plannedAt`, `vehicle`, `route`, `sourceDecides`. Talebin `status` değeri `SHIPPED` ya da `PARTIAL` olur, `preparing: true` ve tamamı hazırlanıyorsa `statusLabel` "Sevkiyat hazırlanıyor" gelir; rozeti bununla yazın. Talep edene bildirim gönderilince gider. Sevkiyat iptal edilirse talep yeniden sevk edilebilir. Onay ekranındaki `reserved` hazırlanan sevkiyatları da sayar.

## 2. Teslim farkında gönderenin kararı

`sourceDecides: true` olan sevkiyatta farkı gönderen karara bağlar. Gönderilmezse: başka şubeye **hazırlanan** sevkiyatta `true`, ötekilerde `false`. Teslim alan da `POST /stock/transfers/:id/receive` gövdesinde `shortageAction: "SOURCE_DECIDES"` ile kararı bırakabilir.

- Teslimde sağlam gelen miktar hemen girer, fark `differenceDecision: "PENDING"` olur. Eksik miktar karara kadar iki depoda da görünmez ve kayıp tutarına girmez.
- Teslim alanın seçtiği akıbet (`RETURN_TO_SOURCE`, `WRITE_OFF`, `NEXT_SHIPMENT`) yalnız öneridir: `shortageProposal`, `shortageProposalLabel`. Seçmesi zorunlu değildir. Teslim ekranında `sourceDecides` ise "Karar gönderende" yazın.

`POST /stock/transfers/:id/difference-decision` (gönderen şubede `STOCK_TRANSFER`):

```json
{ "shortageAction": "RETURN_TO_SOURCE", "note": "Araçta bulundu" }
```

- Eksik varsa `shortageAction` zorunludur (`400`). Yalnız hasar ya da fazla varsa göndermeyin; karar farkı görüp kapatmaktır.
- `RETURN_TO_SOURCE` eksiği bugünün tarihiyle kaynağa sokar, `NEXT_SHIPMENT` ayrıca sevke hazır taslak açar (yanıtta `nextShipment`), `WRITE_OFF` kayba yazar.
- Karar bir kez verilir: ikincisi `409 DIFFERENCE_NOT_PENDING`. Geri almak için transfer iptal edilir.
- Yanıtta `differenceDecision: "DECIDED"`, `differenceDecidedAt`, `differenceDecidedByName`, `differenceDecisionNote`.
- Karar beklerken fark faturası açılmaz: `409 DIFFERENCE_PENDING`.

`GET /stock/transfer-differences` `decision=PENDING|DECIDED` süzgecini alır; satırda `decision`, `decidedByName`, `decisionNote`, `total.pendingDecisions` (transfer sayısı) gelir.

## 3. Kartta şube fiyatı ve indirimi

`POST` ve `PATCH /stock/products` iki alan alır, ürün yanıtlarında aynı adla döner:

```json
{ "branchPrice": 1400, "branchDiscountBp": 500 }
```

- `branchPrice`: **stok birimi** başına kuruş, KDV hariç, en çok 6 ondalık (`1.45` geçerli: kuruşun küsuratı; gram kartında gerekir). `null`: şube fiyatı yok. `branchDiscountBp`: 0–10000; şube fiyatı boşsa uygulanmaz.
- Stok birimi değişince fiyat yeni birime çevrilir; başka aileye geçerse boşalır.

**Transferde öneri.** Satırda `unitPrice` gönderilmezse sunucu sırayla şube fiyatını (yalnız başka şubeye) ve kartın maliyetini kullanır. `discountBp` da gönderilmezse kartın indirimi uygulanır; `0` göndermek indirimi elle kaldırır. `unitPrice` gönderilip `discountBp` gönderilmezse indirim 0'dır.

Formu doldurmak için `POST /stock/transfers/prices` (kayıt açmaz; `STOCK_TRANSFER`):

```json
{ "sourceWarehouseId": "…", "targetWarehouseId": "…", "transferDate": "2027-03-04", "lines": [ { "productId": "…", "unitId": "…" } ] }
```

```json
{ "priceHidden": false, "items": [ { "productId": "…", "unitId": "…", "source": "CARD", "unitPrice": 1400, "exactUnitPrice": null, "discountBp": 500 } ] }
```

- Fiyat satırın birimiyledir ve istekteki sırayla döner. `source`: `CARD` şube fiyatı, `COST` maliyet, `null` fiyat bilinmiyor.
- `exactUnitPrice` doluysa gerçek fiyat odur (küsuratlı); `unitPrice` yuvarlanmıştır.
- **Kişi fiyata dokunmadıysa `unitPrice` ve `discountBp` göndermeyin**: yuvarlanmış fiyat göndermek elle değişiklik sayılır. Hedef, tarih ya da birim değişince yalnız dokunulmamış satırları yeniden doldurun.
- `priceHidden: true`: kişi maliyet görmüyor. Fiyat sütununu göstermeyin; öneri gönderimde yine uygulanır.

Transfer ayrıntısının satırında `priceSource` (`CARD`, `COST`, `MANUAL`; bu sürümden önceki satırda `null`), elle değiştirildiyse `suggestedUnitPrice` ve `suggestedDiscountBp` (maliyetle gelen öneride boş). Bunlar yalnız gönderen şubeyi görene gelir. Elle değişiklik işlem geçmişine de yazılır. Kartın sonradan değişmesi eski, hazırlanan ve yoldaki sevkiyatı değiştirmez.
