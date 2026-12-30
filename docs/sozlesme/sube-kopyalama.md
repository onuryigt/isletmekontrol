# Şube kopyalama, şube kartı ve zorunlu modül: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Yeni alanların hepsi isteğe bağlıdır; bugünkü ekranlar aynen çalışır. Zamanlar ISO 8601, `message` alanları kişinin dilindedir.

**Yetenek bayrakları** (yoksa sunucu eskidir, yeni alan göndermeyin; eski sunucu bilinmeyen gövde alanına `400` döner):

- `GET /branches` satırlarında `city` anahtarı varsa (değeri `null` olabilir) 1. ve 2. bölüm çalışır.
- `GET /modules/franchise` yanıtında `items[].mandatory` anahtarı varsa 3. bölüm çalışır.

## 1. Şube kopyalama

Yetki: kaynak şubeyi görmek (`BRANCH_VIEW`) ve o işletmede `BRANCH_CREATE`. Yeni şube kaynağın işletmesinde açılır.

### Form: `GET /branches/:id/copy`

```json
{
  "source": { "id": "…", "name": "Merkez", "businessId": "…" },
  "copies": { "areas": 2, "tables": 24, "stations": 1, "prices": 18, "channelPrices": 6 },
  "shared": { "stations": 3, "profiles": 2 },
  "scheduledPrices": 0,
  "canCopy": { "FLOOR": true, "STATIONS": true, "PRICES": true },
  "capacity": { "active": 2, "limit": 5, "full": false },
  "members": [
    { "membershipId": "…", "name": "Ayşe Yılmaz", "roleName": "Garson", "canCopy": true, "reason": null, "message": null },
    { "membershipId": "…", "name": "Can Demir", "roleName": "Muhasebe", "canCopy": false, "reason": "ROLE_EXCEEDS", "message": "Kişinin yetkisi yeni şubede sizin yetkinizi aşıyor." }
  ]
}
```

- `canCopy` değeri `false` olan bölümü kapalı gösterin ve `parts` içinde göndermeyin.
- `capacity.full: true` ise kaydetme `402` döner; şube sınırını baştan söyleyin. `limit: null` sınırsızdır.
- `shared`: işletme geneli istasyon ve terminal profilleri. Yeni şubede kendiliğinden geçerlidir, çoğaltılmaz.
- `scheduledPrices` zamanı henüz gelmemiş şube fiyatlarıdır; zamanı gelmiş olanlar kopyadan önce uygulanır ve taşınır. Sıfırdan büyükse "İleri tarihli N fiyat değişikliği taşınmaz" diye uyarın.
- `members` kaynak şubenin görebildiğiniz ekibidir. `MEMBER_MANAGE` yoksa boş gelir.

### Kaydetme: `POST /branches/:id/copy` → `201`

```json
{ "name": "Moda", "address": "…", "city": "İstanbul", "district": "Kadıköy",
  "parts": ["FLOOR", "STATIONS", "PRICES"], "memberIds": ["…"] }
```

| Alan | Değer | Gönderilmezse |
|---|---|---|
| `name` | 2-120 harf, işletmenin açık şubelerinde tek | zorunlu |
| `address`, `city`, `district`, `latitude`, `longitude`, `geofenceRadiusM` | şube ekleme ile aynı | boş |
| `timezone` | saat dilimi | kaynağın değeri |
| `parts` | `FLOOR`, `STATIONS`, `PRICES`, `HOURS`, `RECEIPTS`, `DELIVERY`, `DEVICES`; `[]` hiçbiri | ilk üçü |
| `memberIds` | en çok 200 kişi (`membershipId`) | hiç kimse |

```json
{
  "branch": { "id": "…", "name": "Moda", "city": "İstanbul", "district": "Kadıköy", "businessId": "…" },
  "copied": { "areas": 2, "tables": 24, "stations": 1, "routes": 9, "prices": 18, "channelPrices": 6 },
  "shared": { "stations": 3, "profiles": 2 },
  "scheduledPrices": 0,
  "stations": [ { "from": "Bar", "id": "…", "name": "Bar (Moda)" } ],
  "members": {
    "added": [ { "membershipId": "…", "name": "Ayşe Yılmaz", "roleName": "Garson" } ],
    "skipped": [ { "membershipId": "…", "name": "Can Demir", "reason": "ROLE_EXCEEDS", "message": "…" } ]
  }
}
```

Ön izlemede `copies`, sonuçta `copied` içinde `optionPrices` gelirse kaynağın şubeye özgü seçenek fiyatı sayısıdır; yoksa alan gönderilmez.

| Bölüm | Taşınan |
|---|---|
| `FLOOR` | Açık bölümler ve masalar: yerleşim, kişi sayısı, sıra, renk kuralı, aksesuar. "Temizlenecek" işareti ve arşiv taşınmaz. |
| `STATIONS` | Yalnız kaynağa özel istasyonlar ve onlara giden ürün/kategori yönlendirmesi. İstasyon adı işletmede tek olduğundan sonuna yeni şubenin adı eklenir (`stations`). |
| `PRICES` | Ürünün şube fiyatı, satışa kapalılığı, personel puanı, kanal fiyatları ve şubeye özel ürün sırası |
| `HOURS` | Haftalık çalışma saatleri, tatil kuralı ve bugünden sonraki özel günler. İki şubede de `BRANCH_UPDATE` ister. |
| `RECEIPTS` | Yalnız kaynağa özel fiş tasarımları, etkinliğiyle. İşletme geneli tasarım zaten geçerlidir. İstasyonu taşınmayan mutfak tasarımı atlanır (`copied.receiptsSkipped`). |
| `DELIVERY` | Paket servis ayarları ve teslimat bölgeleri. Kurye listesi boş, kurye zorunluluğu kapalı gelir; platform bağlantıları, anahtarları ve QR menü taşınmaz. |
| `DEVICES` | Yazıcılar, kasalar ve cihazlar ile aralarındaki bağ. Ağ yazıcısının adresi boş gelir (`copied.printersWithoutAddress`), cihaz eşleşmemiş açılır; anahtar, kuyruk ve bulut yazıcı ayarı taşınmaz. Salon ya da istasyon taşınmazsa onlara giden bağ düşer. |

Son dört bölüm yalnız `canCopy` içinde anahtarı varsa gösterilir ve gönderilir; eski sunucu bilmez. `copies` ve `copied`: `workingDays`, `specialDays`, `receipts`, `deliveryZones`, `deliverySettings` (0 ya da 1), `printers`, `terminals`, `drawers`.

İş günü kesim saati de kaynaktan gelir. Bölge, format ve onay kuralı taşınmaz. `DEVICES` seçilmediyse kayıttan sonra "Yazıcıları ve kasaları ekleyin" diye yönlendirin.

- Hepsi tek işlemdir: hata dönerse hiçbir şey açılmamıştır. Kaynak şube değişmez.
- Seçilen kişiye aynı rolle yeni şube **eklenir**, eski şubesi kalır. Atlanan kişi kaydı durdurmaz; `skipped` doluysa kişileri `message` ile listeleyin.
- Kişi yeni şubede başkasının işlemini onaylama ya da kasa yönetme yetkisi kazanıyorsa, başkasının belirlediği PIN'i kaldırılır ve o PIN'le açılmış kasa oturumları biter. O kişinin `members.added[]` satırında `pinRemoved: true` gelir (yoksa alan gönderilmez): "Yeni PIN'ini Hesabım sayfasından kendisi belirlemeli" diye gösterin. Kendi belirlediği PIN ve `skipped` kişilerin PIN'i kalır.
- `memberIds` doluysa istek hesabın PIN sırasına girer; sıra doluysa `409 POS_PIN_BUSY` döner, hiçbir şey açılmamıştır, istek yeniden gönderilir.
- Yanıt gelmezse isteği yineleyin: `409 BRANCH_NAME_TAKEN` ilk isteğin şubeyi açtığını gösterebilir, şube listesini yenileyin.

| `reason` | Anlamı |
|---|---|
| `ROLE_EXCEEDS` | Kişinin rolü ya da kişiye özel izni, kopyalayanın yeni şubedeki yetkisini aşıyor |
| `NOT_MANAGEABLE` | Kişinin bağlı olduğu şubelerden birini yönetemiyorsunuz |
| `ALREADY_COVERED` | İşletmenin tamamına bağlı, yeni şubeyi zaten görür |
| `OWNER`, `SELF`, `INACTIVE`, `NOT_IN_SOURCE` | Hesap sahibi; kendiniz; pasif; kaynak şubede çalışmıyor |
| `NOT_FOUND` | Yok ya da görme yetkiniz yok; `name` `null` gelir |

| Hata | Ne zaman |
|---|---|
| `400` | Geçersiz ad, bölüm ya da kişi kimliği |
| `402 BRANCH_LIMIT` + `{ limit, active }` | Şube sınırı dolu |
| `403` | İşletmeye şube ekleme yetkisi yok |
| `403 BRANCH_COPY_FORBIDDEN` | Seçilen bölüm için `POS_MANAGE` yetkisi yok ya da kasa modülü kapalı |
| `404` | Kaynak şube yok veya kapsam dışında |
| `409 BRANCH_ARCHIVED` | Kaynak şube arşivde |
| `409 BRANCH_NAME_TAKEN` | İşletmede aynı adlı açık şube var |
| `409 POS_PIN_BUSY` | Kişi seçildi ve hesapta başka personel ya da PIN işlemi sürüyor; yeniden deneyin |
| `409 MEMBER_CHANGED` | Seçilen kişinin kurye vardiyası o sırada değişti; yeniden deneyin |

## 2. Şube kartı

- `POST /branches` ve `PATCH /branches/:id` isteğe bağlı `city` ve `district` alır (en çok 60 harf). `null` ya da `""` boşaltır, gönderilmezse kalır. Şube dönen her yanıtta bulunurlar.
- `GET /branches?summary=true` ve `GET /branches/:id` satıra iki alan ekler. Şube seçicilerinde `summary` göndermeyin.

| Alan | Kime gelir | `null` |
|---|---|---|
| `lastSaleAt` | O şubede `SALES_VIEW` ya da `POS_REPORTS_VIEW` | Hiç satış yok |
| `nextPaymentAt` | Yalnız hesap sahibi | Abonelik yok ya da dönem sonunda bitiyor |

Yetkisi olmayana anahtar hiç gelmez; kartta o satırı göstermeyin. İptal edilen satış sayılmaz. Abonelik hesap içindir, `nextPaymentAt` bütün şubelerde aynıdır.

## 3. Şubede zorunlu modül

Yalnız franchise hesapta, `ACCOUNT_MANAGE` ile. `PUT /modules/franchise/:key` gövdesindeki `rule` isteğe bağlı `mandatory` alır:

```json
{ "revision": 0, "rule": { "payer": "MASTER", "approvalRequired": false, "allowed": true, "mandatory": true } }
```

- `branchId` verilmezse bütün şubelerin varsayılanıdır; şube istisnası onun yerine geçer.
- `mandatory` gönderilmezse geçerli değer kalır; kaldırmak için `false` gönderin. `allowed: false` zorunluluğu da kaldırır; `allowed: false` ile `mandatory: true` birlikte gönderilirse `400 FRANCHISE_RULE_CONFLICT`.
- `items[]` içinde `mandatory` geçerli kuraldır, `enabled` modülün şu an çalışıp çalışmadığıdır. `default` ve `override` içinde `mandatory` yalnız `true` iken bulunur.

Zorunlu modül ya da onu durduracak bağlı modül (kasa için satış) kapatılmak istenirse `409 MODULE_MANDATORY` + `{ module }` döner: `PUT /modules/branches/:id/policy`, `POST /modules/branch-batches/apply` ve `PUT /modules/:key`. Zaten kapalı olan zorunlu modül engel sayılmaz (kasa hesapta kapalıysa satış da kapatılabilir). Toplu önizlemede aynı neden `items[].issue` alanında gelir.

**Zorunluluk ödeme hakkı üretmez ve modülü açmaz.** `mandatory: true`, `enabled: false` ise `preview.decision` nedenini söyler: `AWAIT_PAYMENT` ödeme bekliyor, `ALLOW` hak var ama şubede kapalı ("Şubede açın" diye yönlendirin). Kuraldan önce kapatılmış modül kapalı kalır, açıldıktan sonra bir daha kapatılamaz.
