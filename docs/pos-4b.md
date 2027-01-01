# POS-4b: İşlem ekleri, onay geçmişi ve promosyon ekleri

## İkinci ana dal birleşimi için plan (POS-7)

1. D·P1–P7, D·E1–E6, A·P-58F ve D·E9 için onay, promosyon, geri alma ve kanal fiyatı işlemlerini paket ve QR kayıtlarıyla birlikte koru.
2. D·P1, E·P-10 ve E·P-14 için panel bağlantılarını ve izin testini birleştir. A·S-02 ve E·S-03 için paket bağlantısını dar ekran düğmeleriyle birlikte doğrula.
3. Çakışma işaretlerini tara, tür denetimini ve yerel testleri çalıştır. Veritabanı testlerini yöneticiye bırak.

## İkinci ana dal birleşimi (POS-7)

- POS-7 (`6dd53d2`) ile onay ve promosyon kayıtları, paket ve QR işlemleri aynı modülde çalışacak şekilde birleştirildi. Yeni göç gerekmedi. Paket açılırken ve kapanırken terminale yalnız sayısal adisyon sürümü gönderilir. Geri alma için olay kimliği komut yanıtında kalır.
- Panelde “Onay geçmişi”, “Paket siparişler” ve “QR ve mobil menü” birlikte görünür. “Paket servis” bağlantısı dar ekranda simgeye dönüşür. Menü sırası ve bağlantı hedefi bileşen testinde doğrulandı.
- API tür denetimi ve port istemeyen 900 birim testi geçti. POS web koşusunda 250 test geçti, yalnız bilinen dokuz kroki testi kaldı. Web tür denetiminde aynı dosya adı çakışması sürüyor. Aşağıdaki e2e komutu, paket olaylarının sürümünü ve hesap ayrımını sınayan yeni `pos-delivery` testini de kapsar.

## Ana dal birleşimi için plan

1. D·P1, D·P2, E·S-08, Y-3 için yerinde PIN, uzaktan karar, şube kuralı ve geçmişi birlikte doğrula.
2. D·P3–P7, D·E1–E6, D·R1–R4 için kampanya, yetki, geri alma ve günlük bağlantılarını koru. Demo kurulumunu ve hesap sınırını denetle.
3. E·S-11–13, A·S-01 ve A·S-15 için el terminalini, sürüm bandını ve dil seçimini satış ekranına kat. Önceki koşudaki hataları karşılaştır, yerel testleri çalıştır.

## Ana dal birleşimi

- POS-10c'nin el terminali, sürüm bandı ve uzaktan karar akışı POS-4b'nin kampanya, taşıma ve geri alma işlemleriyle birleştirildi. Yeni göç gerekmedi. Hesap sınırı ve UTC düzeltmeleri korundu.
- Aynı işlem için sırasıyla uzaktan onay ayarındaki açıkça tanımlanmış eşik, şube kuralı ve işletme kuralı kullanılır. Kapalı kural da önceliklidir. Terminal, komut ve önizleme bu sırayı izler. İndirim türünün rol kısıtı iki kanalda da geçerlidir. Artış ve düşüş içeren tek fiyat komutunda gerekli yetkiler birlikte denetlenir.
- Bekleyen talepler ve kararlar `/panel/satis-ekrani/onaylar` adresinde kaldı (`POS_APPROVE`). Uygulanan kararların kanalı ve süresi ile hatalı PIN kayıtları `/panel/satis-ekrani/onaylar/gecmis` adresinde (`POS_MANAGE`).
- Önceki koşudaki dört demo hatası, onaycı bulunmadan kuralların açılması yüzünden aynı 422 yanıtında oluştu. Kurulum artık sahibine önce rastgele geçerli bir PIN tanımlar. PIN günlüğe yazılmaz. Sahip panelden kendi PIN'ini seçebilir.
- Hesap yalıtımı testinde kuralları açmadan önce yetkili kişiye PIN tanımlandı. Uzaktan zayi testi stok listesindeki nedeni kullanıyor. Web denemesinde sunucunun kural nedeniyle onay istediği ikram için terminale de o kural verildi. Yetkisiz ve kuralsız işlem menüde gizli kalır.

## Uygulama planı ve ara kayıttan kalanlar

1. D·P1 onay geçmişini ve D·P2 şube kurallarıyla önizlemeyi iki ayrı hesapla doğrula.
2. D·P3 kampanya listesi, sayaç ve ciroyu, D·P4 koşullar ve simülatörü, D·P5 gün başına saatleri, D·P6 süreli indirimi denetle. Düzenlenen kaydın kuponla yeniden hesaba girmesini engelle.
3. D·P7 indirim türü sınırı, açıklama, rol ve arşivi, D·E1 kalem menüsü, silmeyi geri alma ve indirim kaldırma yetkisini denetle.
4. D·E2 adisyon menüsü ve kişi sayısı, D·E3 taşıma ve geri alma, D·E4 çoklu fiyat, D·E5 elle kampanya ve kupon, D·E6 iptal akışını mevcut testlerle ve eksik senaryolarla doğrula.
5. D·R1 silinen kalem, D·R2 fiyat ve adet etkisi, D·R3 ikram maliyeti ve D·R4 indirim özeti için satış kaydı ve günlük bağlantılarını kontrol et.
6. Yarım kalan ikinci görsel denetimi tamamla. Tarih bağımlılıklarını gider, birim ve bileşen testlerini, tür denetimini çalıştır. Veritabanı koşusunu yöneticiye bırak.

Ara kayıt `aa2e04a` üç göçü, uçları ve ekranları içeriyordu. Görsel denetim bölümü boştu. Düzenlenen promosyonu dışlama, kuponla çakışma ve hesaplar arası erişim için test eksiği vardı.

- **Plan:** `docs/pos-plan.md`, POS-4 bölümü, "POS-4b ekleri" alt maddesi.
- **Önceki aşama:** `docs/pos-4.md`. Oradaki "Yapılmayanlar" tablosunun POS-4b'ye düşen satırları bu aşamada kapandı; tablo güncellendi.
- **Dal:** `pos/04b-islem-ekleri`. Üç API dalı (onay, kalem işlemleri, promosyon) ve iki web dalı (satış ekranı, panel) bu dalda birleşti.
- **Göçler:** `20270301000900_pos_4b_onay`, `20270301000910_pos_4b_kalem_islemleri`, `20270301000920_pos_4b_promosyon`, `20270301000930_pos_4b_indirim_siniri`.
- **Kardo çizelgesine etkisi:** `docs/pos-kardo-cizelge.md` §8. POS-4 bloklarından 14'ü bize geçti, 9'u Kardo'da kaldı.

## Ne yapıldı

### Ara kayıttan sonra

- **D·P1, D·P2.** Fiyat artırma onayı geçmişte adıyla süzülebilir. Önizleme ikram ve indirim kaldırmayı da ilgili tutarla sayar. Kalem ve adisyon menüsünde yetki yoksa açık kural için “Onay iste” görünür. İlgili kural kapalıysa seçenek gizlenir. Artırma yetkisi tek başına da fiyat menüsünü açar.
- **D·P3–P6, D·E5.** Kayıt, güncelleme ve örnek sepette şube, kategori, ürün ve koşulun iki tarafı işletme içinde doğrulanır. Kuponla aynı kampanyayı iki kez hesaba katma ve kuponu kimlikle uygulama engellendi. Birleşebilen kampanyalar kalem ve adisyon düzeyinde kalan tutarı kullanır. Ciro ve indirim toplamları veritabanında 64 bit tam sayıdır. Pasif olmuş seçili kampanya da kaldırılabilir.
- **D·P7, D·E1–E4, D·E6.** Yüzde ve üst sınır uygulama anında saklanır. Adet değişince tutar yeniden hesaplanır. Kısmi taşımada ve iptalde üst sınır paylaştırılır. Kalan kalemin fiyatı, indirimi, ikramı veya notu değiştiyse silme geri alınmaz. Taşıma geri alınırken değişmiş satırlar birleştirilmez. İndirim ve ikram kaldırma yetki, kural eşiği ve günlük denetiminden geçer. Kaldırma yeni bir harcama olarak rol limitine eklenmez. Hedefi aşan sabit indirim sunucuda reddedilir.
- **D·R1–R4.** Silinen kalem ve ikramın satışa aktarımı, fiyat etkisi ve işlem günlüğü mevcut testlerle korunuyor. Adisyon kapsamındaki promosyon adı ve gerekçesi, elle girilmiş bilgi yoksa satış kaydına aktarılıyor.
- **Hesap ayrımı.** İki ayrı hesapta panel ve eşlenmiş terminal kuran dört e2e senaryosu eklendi. Aynı kupon kodunun ayrı hesaplarda kullanılabilmesi de kapsandı.

Birleşim öncesindeki değerlendirmede 17 bloğun 12’sinde öndeydik. D·P1, D·P2, D·E1, D·E2 ve D·E6 diğer aşamalara bağlı maddeler yüzünden Kardo'da kaldı. Uzaktan karar için güncel kapsam `docs/pos-10c.md` belgesinde. Bu birleşimde çizelge yeniden puanlanmadı.

### Onay kuralları ve onay geçmişi (API)

Kod: `pos/approvals.ts`, `pos/ops-approvals.service.ts`, `pos/ops-admin.service.ts`, `pos/ticket-ops.ts:265-280`.

- **Şube başına kural.** `PosApprovalRule.branchId` eklendi. Şube kuralı işletme kuralını ezer; kapalı şube kuralı da ezer (`approvals.ts:31` `resolveRule`). `inherit: true` şube kuralını siler, işletme kuralına dönülür. Kural değişince `settings` olayı yalnız o şubeye gider.
- **Onaycı denetimi.** Etkin kuralın kapsamında onaylayabilecek kimse yoksa kural kaydedilmez: 422 `APPROVER_REQUIRED` (`ops-admin.service.ts:368-385`). Çalışma anında kimse yoksa 403 `POS_NO_APPROVER`, boş onaycı listesiyle; terminal PIN penceresi açmaz.
- **Önizleme.** "Bu kurallarla son 30 günde kaç işlem onaya düşerdi": mevcut ve önerilen kural karşılaştırılır, en çok düşen 3 personel gelir. Yalnız kural sayılır (`basis: 'RULE_ONLY'`); onaycının kendi işlemleri ve taslak kalemler hariç.
- **Onay geçmişi.** Onaylar ve hatalı PIN'ler süzgeçle, sayfalı listelenir. Özet: medyan karar süresi, en çok onaylayanlar, türe dağılım. Her satırda bağlam kartı: adisyon, işlem anının kalem görüntüsü (`snapshot`), isteyenin o günkü iptal/zayi/ikram adedi ve tutarı, şüpheli işaretler.
- **Karar süresi.** 403 gövdesine `requestedAt` eklendi; terminal onaylı yeniden gönderimde geri yollar. `PosApproval.requestedAt` ve `decisionMs` saklanır; istek zamanı [şimdi − 2 sa, şimdi] aralığına kırpılır (`approvals.ts:41`).
- **Karar kanalı (Y-3).** Yerinde PIN ve uygulanan uzaktan karar için `PosApproval` kaydında `decidedVia`, `snapshot` ve `applyStatus` tutulur.

| Uç | İş |
| --- | --- |
| `PUT /pos/ops/rules` | `branchId?` ile şube kuralı; `{action, inherit: true}` şube kuralını siler |
| `GET /pos/ops` | `branchRules`, `branches` (şube başına onaycı sayısı), `approverCount` |
| `POST /pos/ops/rules/preview` | 30 günlük önizleme |
| `GET /pos/ops/approvals` | onay geçmişi: `status`, `action`, `requester`, `approver`, `from`, `to`, `cursor`, `limit` (1–200) |
| `GET /pos/terminal/ops` | çözülmüş kurallar (`scope: BRANCH \| BUSINESS`) |

Hata kodları: 422 `APPROVER_REQUIRED`, 403 `POS_NO_APPROVER`, 400 `POS_RULE_INVALID` (şubesiz `inherit`), 404 bilinmeyen şube, 400 `POS_RANGE_TOO_LONG` (93 günden uzun aralık), 400 `POS_CURSOR_INVALID`.

### Kalem işlemleri (API)

Kod: `pos/ticket-ops.ts`, `pos/tickets.service.ts`, `pos/treat-cost.ts`, `pos/ops-policy.ts`. Bütün komut yanıtlarına `eventId`, `result` ve gerekiyorsa `undo` eklendi.

| Komut / değişiklik | Ne yapar |
| --- | --- |
| `UNDO_REMOVE {eventId}` | Taslak çıkarma (`REMOVE_LINE`), iptal (`VOID_LINE`) ve zayiyi (`WASTE_LINE`) 15 sn içinde geri alır; düğme 5 sn görünür. Yalnız işlemi yapan kişi. Zayi geri alınınca stok zayi hareketi ters hareketle düzelir. |
| `UNDO_MOVE {eventId}` | Ürün taşıma (`MOVE_LINES`) ve masa taşımayı (`MOVE_TABLE`) 30 dk içinde geri alır. Hızlı satıştan masaya taşıma geri alınınca adisyon yeniden masasız olur. |
| `SERVICE_CHARGE` | Kişi başı serviste kişi sayısı sorulur: `guestCount` yoksa 400 `POS_GUEST_COUNT_REQUIRED` (`ticket-ops.ts:530`). Otomatik kişi başı serviste kişi sayısı bilinmiyorsa ücret 0 ve adisyonda `needsGuestCount`. Artık 1 kişi sayılmaz. |
| `PRICE_OVERRIDE` | `lineIds[]` ile çoklu kalem. Değişen ve atlanan kalemler (`SET`, `SAME_PRICE`, `TREAT`) tek yanıtta. Artış ayrı yetki: `POS_PRICE_INCREASE`; düşürme `POS_PRICE_OVERRIDE` (`ops-policy.ts:47-48`). Göç yeni yetkiyi var olan rollere verir. |
| `ADD_ITEM` (açık fiyat) | Önerilenden farklı fiyatla eklenen açık fiyatlı ürün fiyat değişikliği kaydı yazar ("Açık fiyat"). |
| `TREAT` | İkramın reçete maliyeti kaleme ve olaya yazılır (`treatCost`, `result.cost`); reçete yoksa boş, günlükte "Reçete yok". |
| `DISCOUNT` (tanımlı tür) | Türde üst sınır (`maxAmount`), açıklama zorunluluğu (`noteRequired`), rol kısıtı (`roleIds`), aktif/pasif. Rolü listede olmayan kişi seçerse işlem `ROLE` gerekçesiyle yerinde onaya düşer; onaycı türün rollerinden olmalı (`ticket-ops.ts:265`). |

Zayi ve stok:
- Zayi nedenleri stoktaki `StockWasteReason` ile tek liste. Göç POS zayi sebeplerini stoka kopyalar.
- `StockWaste`'e `posTicketId`, `posTicketNumber`, `saleId` eklendi. Stok zayi listesinde adisyon no görünür; POS kaynaklı kayıt stoktan iptal edilemez (409).

Raporlar:
- Fiyat değişiklikleri raporuna 7 günlük adet etkisi: `qtyBefore7`, `qtyAfter7`, `qtyChangePercent`, `partial` (sonraki 7 gün dolmadıysa).
- İşlem günlüğünde ikram maliyeti (`cost`, `costNote`), geri alınan işlemde `undoneAt`, yeni türler "Silme geri alındı" ve "Taşıma geri alındı".
- İndirim türlerinde son 30 gün kullanımı (`usage: {count, amount}`).

Hata kodları: 400 `POS_UNDO_INVALID`, 403 `POS_UNDO_NOT_YOURS`, 409 `POS_UNDO_EXPIRED`, 409 `POS_UNDO_STALE`, 409 `TABLE_OCCUPIED` ve `TICKET_LOCKED` (geri almada), 400 `POS_GUEST_COUNT_REQUIRED`, 400 `POS_PRICE_SET` / `POS_PRICE_SAME` / `POS_LINE_TREAT` (bütün kalemler atlanırsa), 400 `POS_DISCOUNT_INACTIVE`, 422 `NOTE_REQUIRED` (türde not zorunlu), 400 `POS_ROLE_NOT_FOUND`, 400 `POS_REASON_LAST` (son açık zayi nedeni arşivlenemez), 400 `POS_REASON_EXISTS`.

### Promosyon ekleri (API)

Kod: `pos/promo-admin.ts`, `pos/promo-ops.ts`, `pos/promo.controller.ts`, `pos/promotions.ts`.

- **Uygulama biçimi:** `applyMode` = `AUTO` (eskisi gibi), `MANUAL` (personel seçer), `COUPON` (kodla). Kupon kodu işletmede tekil, büyük harfle saklanır. `usageLimit` toplam, `customerLimit` + `customerLimitDays` müşteri başına sınırdır (bkz. "Kullanım hakkı").
- **Kampanya koşulları:** `effectType: CONDITIONS`; kampanya başına en çok 20 koşul. Her koşul "n birincil → m ikincil" ve kendi etkisi (yüzde, tutar, sabit fiyat). Koşul tekrar eder (4 burger → 2 kola); indirimi en ucuz ikincil alır. Tutar ve yüzde 0 olamaz (`promo-admin.ts:62-63`).
- **Gün başına saat programı:** `schedule: [{weekday, start, end}]`. Aynı gün başlayıp biten tarih aralığı kabul. Liste ve ayrıntı tek saat dilimi biçimleyicisini kullanır.
- **Durum ve yönetim:** `ACTIVE`, `SCHEDULED`, `ENDED`, `INACTIVE`, `ARCHIVED`; `startsInMinutes`. Aktif/pasif ve arşiv tek alanlı `PATCH`. Arşivliler varsayılan gelmez (`includeArchived=true`).
- **Ölçüm:** son 30 gün ve tüm zamanlar için adisyon, adet, indirim, ciro, ortalama adisyon (`stats`); kullanılan ve kalan hak (`usage`); bitince otomatik özet (`endSummary`); günlük ayrıntı.
- **Simülatör:** örnek sepet; taslak promosyon ve kayıtlı promosyonlar birlikte, kalem kalem indirim ve nedenler. Veritabanına yazmaz. `excludePromotionIds` ile düzenlenen kayıt dışlanır.
- **Notların dili:** motor notu Türkçe yazar ve adisyona öyle kaydedilir. Adisyon, terminalin kampanya listesi ve simülatör yanıtlarında istek dilinde döner (`promo-note-language.ts`). Motora yeni not eklenirse bu listeye ve altı dile de eklenir; eksikse birim testi kırılır. Kesintide cihazın kendi hesapladığı not Türkçedir.
- **Öncelik:** `PUT order`; ilk sıradaki en yüksek öncelik.
- **Satış ekranı:** elle seçilebilen kampanyaların listesi (uygun mu, değilse neden). Ürün eklenince onu kapsayan elle kampanyalar `campaignChoices` olarak döner (`tickets.service.ts:455-465`).

| Uç / komut | İş |
| --- | --- |
| `GET /pos/ops/promotions?includeArchived=` | liste: durum, ölçüm, kullanım, bitiş özeti |
| `GET /pos/ops/promotions/:id`, `GET …/:id/summary?days=` | ayrıntı ve günlük özet |
| `PATCH /pos/ops/promotions/:id` | `{active?, archived?}` |
| `PUT /pos/ops/promotions/order` | öncelik sırası |
| `POST /pos/ops/promotions/simulate` | örnek sepet |
| `POST /pos/ops/promotions/:id/coupons` | `{requestId, count, prefix?}`: kod partisi üretir; `prefix` en çok 8 harf ya da rakam |
| `GET /pos/ops/promotions/:id/coupons?status=&from=&to=&ticket=&cashier=&batchId=&q=&sort=&dir=&page=` | kod listesi ve durum sayıları |
| `GET …/:id/coupons/export?format=csv\|xlsx` | süzülen kodlar |
| `POST …/:id/coupons/cancel` | `{ids}` ya da `{batchId}`: yalnız kullanılmamış kodlar |
| `GET /pos/terminal/promotions?ticketId=` | elle kampanya listesi |
| `APPLY_PROMOTION {promotionId \| couponCode}`, `REMOVE_PROMOTION {promotionId}` | elle kampanya ve kupon |

Hata kodları: 400 `POS_PROMO_INVALID`, 400 `POS_COUPON_TAKEN`, 400 `POS_PROMO_ORDER_INVALID`, 400 `POS_SIMULATE_INVALID`, 400 `POS_COUPON_INVALID` (+ `reason`: `NOT_FOUND`, `CODE_REQUIRED`, `ARCHIVED`, `INACTIVE`, `EXPIRED`, `NOT_STARTED`, `WRONG_BRANCH`, `LIMIT_REACHED`, `USED`, `RESERVED`, `CANCELLED`), 400 `POS_PROMO_UNAVAILABLE` (aynı nedenler), `POS_PROMO_NOT_MANUAL`, `POS_PROMO_NOT_FOUND`, `POS_PROMO_ALREADY_SELECTED`, `POS_PROMO_NOT_SELECTED`, 409 `POS_COUPON_OFFLINE`, 429 `POS_COUPON_LOCKED`, 400 `POS_COUPON_KIND`.

### Kullanım hakkı

Kod: `pos/promo-rights.ts`. Ayrı sayaç yoktur; hak, kampanyanın uygulandığı adisyonun durumundan bulunur.

- **Hakkı tutan:** ödenmiş adisyon, ödemesi başlamış (kısmi ya da cihazda bekleyen) açık adisyon ve paket siparişi (fiyat müşteriye söylendi). Açık ve ödemesiz adisyon hak tutmaz.
- **Hakkı bırakan:** iptal, birleştirme, ödemenin silinmesi, yeniden açma ve tam iade. Kısmi iade bırakmaz. Tekrar gönderilen istek yeni hak yakmaz.
- **Yarış:** ödeme ve kapanış, uygulanmış sınırlı kampanyaları sabit sırayla kilitler (`pg_advisory_xact_lock`) ve başka adisyonların hakkını yeniden sayar. Hak bittiyse ödeme geri alınır, adisyon o kampanya olmadan yeniden hesaplanıp kaydedilir (`PROMO_LOST` olayı) ve 409 `POS_PROMO_CHANGED` döner: gövdede güncel `ticket`, `total`, `remaining`. Kesintide alınmış ödemede aynı durum `POS_OFFLINE_PAY_STALE` olur; kasa bilinen tutar farkı akışını açar.
- **Müşteri başına:** `customerLimit: 1` ve gün boş "tek sefer"; `customerLimit: M`, `customerLimitDays: N` "son N günde M kez". Müşteri yoksa uygulanmaz, nedeni notta yazar. Üyenin telefonu ve kart kodu tek müşteridir. Ödeme alındıktan sonra müşteri değiştirilemez (409 `POS_PROMO_CUSTOMER_FIXED`).
- **Kesinti:** sınırlı otomatik kampanya kasada uygulanmaz (docs/pos-cevrimdisi.md §25).

### Tek kullanımlık kupon

Kod: `pos/coupon-codes.service.ts`; tablolar `pos_coupon_batches`, `pos_coupon_codes`, `pos_coupon_misses`.

- **Tür:** kuponlu kampanyada `couponKind` = `SHARED` (tek ortak kod, varsayılan ve eski davranış) ya da `SINGLE` (toplu üretilen kodlar, `couponCode` boş). Girilen kod önce ortak kodlarda, sonra tek kullanımlıklarda aranır.
- **Üretim:** partide 1–10.000 kod. 10 hane, güvenli rastgele, `0 O 1 I L U` yok. `requestId` aynıysa sunucu var olan partiyi döner. Girişte büyük-küçük harf, boşluk ve tire önemsizdir.
- **Ön ek:** üretimde isteğe bağlı `prefix` (en çok 8 harf ya da rakam, `YAZ26`); kod `YAZ26-ABCDE-23456` basılır. Boşluk ve tire atılır, `İ` harfi `I` olur; rastgele bölüm yine 10 hanedir. Hatalı ön ek 400 döner.
- **Liste:** `q` kodun her yerinde aranır (yırtık broşürde son beş hane yeter). `sort`: `at` (varsayılan), `createdAt`, `usedAt`, `code`; `dir`: `asc` ya da `desc`. Satırda `createdAt` ve `usedAt` (kullanılmadıysa `null`, hep sonda) ayrı gelir; dışa aktarım aynı sırayı ve iki sütunu taşır.
- **Durum saklanmaz:** `USED` kodun adisyonu kullanım hakkını tutuyor ve kampanya uygulanmış; `RESERVED` ödenmemiş adisyonda ve 4 saat dolmamış; `CANCELLED` elle iptal; kalanı `AVAILABLE`. İptal, yeniden açma ve tam iade bu yüzden kodu kendiliğinden serbest bırakır. Kampanya koşulu tutmadan ödenen adisyon kodu yakmaz.
- **Sonuç:** `GET …/coupons/result?batchId=` → `{ made, claimed, used, sales, discount, members, first, back }`; liste yanıtında `results: true` varsa çağrılır. Tutarlar kuruştur, iade payı düşer. `members` kodu kullanan ve üyesi bilinen kişi (adisyonun üyesi, yoksa kodu uygulamasına ekleyen); `first` üye olarak önceki bir gün hiç gelmemiş (üyelikten önceki geliş bilinmez), `back` ilk kullanımdan sonraki bir gün yeniden gelmiş üyedir.
- **Yarış:** kod girilirken satırı kilitlenir, iki kasadan biri geçer. Süresi dolan kodu başka adisyon alabilir; ilk adisyon ödemede kodunu yitirdiyse "Kullanım hakkı"ndaki 409 `POS_PROMO_CHANGED` akışı işler.
- **Ücretsiz ürün:** `effectType: FREE_ITEM`, yalnız kuponla ve ürün ya da kategori seçilerek. Kapsamdaki en ucuz bir adet yüzde 100 indirimle verilir. Satışta indirimdir (ciroya girmez); kasa ve İkramlar raporunda "Ücretsiz ürün kuponu" olarak da görünür.
- **Yanlış deneme:** kasa başına 10 dakikada 10 yanlış koddan sonra 429 `POS_COUPON_LOCKED`. Sayaç `pos_coupon_misses` tablosundadır (kasa, panelde kişi başına tek satır): bütün sunucular aynı sayacı görür, yeniden başlatma sıfırlamaz. Kod adisyon işleminden önce ayrı bir işlemde aranır (`couponAttempt`); komut geri alınsa da yanlış deneme sayılır.
- **Kesinti:** kod kabul edilmez (409 `POS_COUPON_OFFLINE`); pencere nedenini yazar.

### Ekranlar

**Satış ekranı** (`apps/web/src/pages/pos/`):
- Onay: 403'teki `requestedAt` geri gönderilir. `POS_NO_APPROVER`'da PIN penceresi açılmaz, mesaj görünür. `ROLE` gerekçesi "Rol kısıtı" yazılır.
- "Kampanya / kupon" penceresi ve seçili kampanya rozetleri; ürün eklenince "Kampanya seçiniz" penceresi, "Kampanyasız ekle" seçeneğiyle (`PromoDialogs.tsx`).
- Uzun basış (500 ms) ve sağ tık: kalem menüsü ve masa menüsü. Klavyede menü tuşu ya da Shift+F10 (`useLongPress.ts`).
- Silmede 5 sn "Geri al" (geri sayım, Ctrl+Z). Taşıma geri alması kalıcıdır: ekran yeniden açılınca 30 dk içinde adisyon menüsünde sunulur (`undoStore.ts`, `localStorage`).
- Kişi sayısı penceresi ve "Kişi sayısı girilmedi" uyarısı (`GuestCountDialog.tsx`).
- Fiyat: artırma ve düşürme ayrı yetki; "Fiyat değiştir (çoklu)" ve tek bildirim ("N kalem değişti, M atlandı").
- İndirim penceresi: pasif ve arşivli tür görünmez; üst sınır önizlemede uygulanır; açıklama zorunlu tür açıklama ister; rol kısıtlı türde "Rol kısıtı · onay" rozeti.
- Zayi sebepleri stok listesinden.
- Masa planında sürükle-bırak: boş masaya bırakınca masa taşıma, dolu masaya bırakınca birleştirme özeti. Fare ve dokunmatik; yetki yoksa sürükleme başlamaz (`FloorScreen.tsx`, `FloorMoves.tsx`).
- Görsel düzeltmeler: yana kayma (ekran okuyucu metni), tablette kalem listesi (katlanır döküm) ve pencereler, indirim döküm etiketi, kroki kartları, 44 px dokunma hedefleri.

**Panel** (`apps/web/src/pages/panel/pos/`):
- **Onay geçmişi** (`/panel/satis-ekrani/onaylar/gecmis`, `PosApprovalsPage.tsx`): özet kartları (medyan karar süresi dahil), adreste süzgeçler, satır bağlam kartı, "Daha fazla" ile sayfalama. Uygulanan uzaktan kararlarda kanal gösterilir.
- **İşlem kuralları** (`PosOpsRulesPage.tsx`): kural kapsamı (işletme ya da şube, `?kapsam=`), "işletme kuralına dön", onaycısı olmayan şubede uyarı, `APPROVER_REQUIRED` gösterimi, 30 gün önizlemesi. Eşik ve rol limitleri aynı sekmede.
- **İndirim türleri** (`OpsLists.tsx`): üst sınır, açıklama zorunlu, rol kısıtı, aktif anahtarı, son 30 gün kullanımı, arşivden çıkarma.
- **Zayi sebepleri:** stokla ortak liste; yerleşik neden kilitli; son neden arşivlenemez.
- **İşlem günlüğü:** ikram maliyeti, "Geri alındı" rozeti, geri alma türleri.
- **Promosyonlar** (`PosPromotionsPage.tsx`, `PromotionEditor.tsx`): durum rozetleri ("Başlamasına 3 sa 20 dk"), aktif/pasif, arşiv göster/çıkar, kullanım ve ciro etkisi, bitiş özeti, günlük ayrıntı, sürükle-bırak ve klavyeyle öncelik. Düzenleyicide uygulama biçimi, kupon, kullanım sınırı, kural kurucu (koşullar), gün başına program, satış yoğunluk haritasından saat seçimi (`/sales/breakdown`, `SALES_VIEW` gerekir), sepet simülatörü; "Elle kampanya" ve "Kupon" şablonları.
- **Fiyat değişiklikleri raporu:** 7 günlük adet etkisi sütunu (`lib/salesReports.ts`).
- **Stok zayi listesi:** satış ekranından gelen kayıtta adisyon no; iptal düğmesi yok.
- **Roller:** `POS_PRICE_INCREASE` izni ("Satış ekranında kalemin fiyatını artır").
- Görsel düzeltmeler: ekran okuyucu metni, katalog tablosunda "⋯" menü, rol limitleri ve işlem günlüğünde tablet kart görünümü, düzenleyici yardım metni, düğme kırılmaları, X/Y etiketleri.

## Kardo karşılaştırması

Kaynak kısaltmaları `docs/pos-kardo-cizelge.md` §0 ile aynı: `K` = `kardo-canli-inceleme:docs/kardo-inceleme/`, `KK` = `kardo-kayitlari:docs/kardo-kayitlari/canli-envanter/yeni-panel/`.

| Konu | Kardo'da | Bizde | Bizim fazlamız |
| --- | --- | --- | --- |
| Onay kuralı kapsamı | İşletme başına 7 tür × eşik (`K pos/07:5-16`). | İşletme ve şube düzeyi; şube kuralı ezer, işletme kuralına dönülebilir. | Şube kırılımı; kapsam panelde adreste. |
| Onaycı yoksa | Onaycı kişi listesinden seçiliyor, rol kullanılmıyor (`KK 11:165`). Onaycısız kaydın davranışı kayıtlarda yok (sayfa kaydedilmeden okundu). | Onaycı rolden çözülür. Kural onaycısız kaydedilmez (422); çalışma anında `POS_NO_APPROVER`, boş PIN penceresi yok. | İki uçlu denetim. Uzaktan onaycı kişi ya da rol olarak seçilebilir. |
| Kuralın etkisini görme | Yok. | 30 günlük önizleme: mevcut/önerilen, fark, en çok düşen personel. | Bütünüyle fazla. |
| Onay talepleri sayfası | Talep listesi, süzgeçler, bekleyen talebe karar (`K pos/07:18-19`). | Onay geçmişi: onaylar ve hatalı PIN'ler, süzgeçler, sayfalama. Bekleyen talep ve panelden karar ayrı sayfadadır. | Bağlam kartı, medyan karar süresi, en çok onaylayanlar, şüpheli işaretler. |
| Silmeyi geri alma | Yok; ikram ve indirim kaldırılabilir, zayi geri alınamaz (`K kod/A:81, 91`). | Taslak çıkarma, iptal ve zayi 15 sn içinde geri alınır. | Bütünüyle fazla; zayinin stok hareketi de düzelir. |
| Taşımayı geri alma | Yok (`K pos/12:94`). | Ürün ve masa taşıma 30 dk; kalıcı (ekran yeniden açılınca da). | Bütünüyle fazla. |
| Kişi başı servis | Kişi sayısı soruluyor; kaldırma kapısız (`K kod/A:100`, `K kod/B:65-66`). | Kişi sayısı sorulur; bilinmiyorsa ücret 0 ve uyarı. | Kaldırma yetki, sebep ve kurala tabi. |
| Fiyat değişikliği | Tek yetki; çoklu kalemde değişen/atlanan sayısı tek bildirimde (`K kod/A:102-105`). | Çoklu kalem ve tek bildirim; atlanma nedeni kalem kalem. | Artırma ve düşürme ayrı yetki; açık fiyat farkı rapora; rapor 7 günlük adet etkisi. |
| İkram | Liste değeriyle raporlanır (`KK 08:286-293`). | Reçete maliyeti kalemde, olayda ve işlem günlüğünde. | Maliyet. |
| Zayi | Ayrı işlem; panel atık listesi (`K pos/12:31`, ESL:226). | Nedenler stokla ortak; stok zayi kaydında adisyon no; POS kaydı stoktan iptal edilemez. | Adisyon bağı ve geri alma. |
| İndirim türü | Ad, tür, miktar, arşiv (`KK 02:142-166`). | Aynısı + üst sınır, açıklama zorunlu, rol kısıtı, aktif/pasif, son 30 gün kullanımı, arşivden çıkarma. | Beş ek alan. |
| Kampanya | Liste, form, koşullar "n birincil → m ikincil", silme kalıcı (`KK 02:62-97`). | Aynı koşul yapısı; tek motorda. | Aktif/pasif, arşiv, durum rozeti, kullanım ve ciro, bitiş özeti, simülatör, sürükle-bırak öncelik, kupon ve kullanım sınırı. |
| Happy hour | 7 günlük program, aynı günü reddediyor (`KK 02:99-118`). | Gün başına program, aynı gün kabul. | Yoğunluk haritasından saat seçimi; tek saat dilimi biçimleyicisi. |
| Kampanya seçimi (satış ekranı) | Ürün eklenirken "Kampanya seçiniz", seçim zorunlu (`K kod/A:50`). | Aynı pencere; "Kampanyasız ekle" de var. Elle kampanya listesi ve kupon. | Uygun olmayan kampanyada neden; kupon. |
| Menü açma | ⋮ düğmesi (`K pos/12:23`). | Düğme, F4, uzun basış, sağ tık, Shift+F10. | Masa planında sürükle-bırak taşıma ve birleştirme. |

## Varsayımlar

- Simülatörde taslakla birlikte dışlanan tek kimlik, düzenlenen kayıttır. Kullanım sınırı o kaydın hakkı tutan adisyonlarından okunur. `includeExisting: false` kayıtlı diğer kampanya ve kuponları devreden çıkarır. Yeni taslak kendi etkisini göstermek için seçili denenir.
- `0930` iki boş bırakılabilir sütun ekler. Daha önce sabit tutar olarak kaydedilmiş indirimlerin özgün oranı bilinmediğinden geçmiş hesaplar korunur. Yeni sınır, uygulanmış bir tür panelde değiştirilse de o adisyonda aynı kalır.

- **Elle ve kuponla promosyon onay kuralına düşmez**, otomatik promosyon gibi (Kardo'da da).
- **Kullanım sınırı ödeme anında kesinleşir.** Açık iki adisyonda aynı son hak görünebilir; önce ödeyen alır, öteki yeni tutarı görür.
- **Birleştirme ve kalem taşımada seçili promosyonlar taşınmaz.**
- **Rol kısıtı onaycıyı da kısıtlar:** onaylayanın rolü türün listesinde olmalı. `POS_APPROVE` sahibi bile rolü listede değilse kendi işleminde onaya düşer.
- **Önizleme yalnız kuralı sayar;** yetki ve rol limiti nedenleri sayılmaz.
- **Mevcut zayilerin stok zayi kaydı geriye dönük kurulmadı;** bundan sonra uzlaştırılan fişlerde oluşur.
- **Fiyat değişikliğini geri alan komut yok** (Kardo'da da yok); fiyat yeniden değiştirilerek düzeltilir.
- **Para metinleri:** API "20,00 ₺" biçiminde kalır; satış ekranı tek biçimleyiciyle "₺20,00" gösterir.

## Kardo'dan aynen alınanlar

| Ne | Kaynak |
| --- | --- |
| Kampanya koşulu "n birincil → m ikincil" yapısı | `kardo-kayitlari:docs/kardo-kayitlari/canli-envanter/yeni-panel/02-pos-satis-ayarlari.md:82-97` |
| Gün başına saatli 7 günlük program | aynı dosya `:110-112` |
| Ürün eklerken kampanya seçimi ("Kampanya seçiniz") | `kardo-canli-inceleme:docs/kardo-inceleme/kod/A-adisyon.md:50` |

Esinlenilenler (aynen değil):
- Çoklu fiyat değişikliğinde değişen/atlanan sayısı tek bildirimde (`K kod/A:102-105`). Bizde atlanma nedeni kalem kalem döner.
- Kişi başı serviste kişi sayısının sorulması (`K kod/A:100`).
- "Onaycı yoksa kural kaydedilmez": Kardo davranışı değil, eşleşme tablosunun önerisi (`kardo-kayitlari:docs/kardo-kayitlari/site-semasi-eslesme.md:296`).

## Testler

- **Birim (API):**
  - `approvals.spec.ts`: şube kuralı çözümü, karar süresi ve medyan, olay → onay işlemi, önizleme (işletme ve şube taslağı, kapalı kural), şüpheli işaretleri, sayfa imleci, yerel gün.
  - `promo-admin.spec.ts` işletme kapsamını, taslak kuponun tek uygulamasını ve kayıtlı kullanım sınırını yazma yöntemi olmayan sahte işlemle sınar.
  - `promotions-4b.spec.ts`: elle ve kupon seçimi, kullanım sınırı, koşullar (tekrar, aynı kategori, çoklu koşul, en ucuz ikincil), gün başına program, aynı gün aralığı, tek biçimleyici, liste durumu.
  - `ops-policy.spec.ts`: fiyat artırma ayrı yetki; geri alma süreleri (15 sn, 30 dk).
  - `pricing.spec.ts`: kişi sayısı yokken kişi başı servis 0; türün en çok tutarı.
- **API e2e:**
  - `pos-4b-yalitim.e2e-spec.ts` (4 senaryo) onaylar, kurallar, indirim, rol, silme olayı, kampanya, kupon, sayaç, sıralama ve simülatör için iki hesabı sınar.
  - `pos-approvals.e2e-spec.ts` (5 senaryo): şube kuralı, `APPROVER_REQUIRED`, `POS_NO_APPROVER`, önizleme, onay geçmişi (süzgeç, medyan, bağlam kartı, değiştirilemezlik).
  - `pos-ops-kalem.e2e-spec.ts` (19 senaryo): taslak, iptal ve zayi geri alma; süre ve araya giren değişiklik; zayi nedenleri ve stok zayi kaydı; ikram maliyeti; ürün ve masa taşıma geri alma (hızlı satıştan masaya dahil); kişi başı servis; fiyat artırma yetkisi; çoklu fiyat; açık fiyat kaydı; 7 günlük adet etkisi; indirim türü ekleri.
  - `pos-promotions.e2e-spec.ts` (11 senaryo): kullanım ve ciro, elle kampanya, kupon, koşullar, program, aktif/pasif ve arşiv, simülatör, öncelik, happy hour + elle indirim çakışması, şube ve sipariş türü kapsamı.
- **Web:**
  - `PosTicketOps.test.tsx`: onayda `requestedAt` ve `POS_NO_APPROVER`; kampanya/kupon; "Kampanya seçiniz"; uzun basış ve sağ tık; kalıcı taşıma geri alma; sağ tıkla masa menüsü; sürükle-bırak ve yetkisiz sürükleme; silmede "Geri al" ve Ctrl+Z; `UNDO_MOVE`; kişi sayısı; çoklu fiyat; indirim türü ekleri; "Rol kısıtı".
  - `posApprovals.test.tsx`: özet kartları ve bağlam kartı, adreste süzgeçler, sayfalama, boş/hata/yükleniyor.
  - `posOps.test.tsx`: şube kuralı ve `inherit`, onaycısız şube, önizleme, rol limitleri aynı sekmede, dar ekranda kartlar, indirim türü ekleri, ortak zayi nedenleri, günlükte ikram maliyeti.
  - `posPromos.test.tsx`: durum rozeti, kullanım ve bitiş özeti, arşiv, aktif/pasif, öncelik, günlük ayrıntı, kupon, kural kurucu, gün başına program, yoğunluk haritası, simülatör.
  - `salesReportsQty.test.ts`: 7 günlük adet etkisi metni ve sütunu. `stock-levels.test.tsx`: satış ekranından gelen zayide adisyon no.

## Tarayıcıda görsel denetim

Dar ekranda promosyon düzenleyicinin tam ekran açılması, örnek sepette ürün ve deneme düğmesinin görünmesi bileşen testinde doğrulandı. Sepet satırı dar alanda alt satıra geçer. Uzun kampanya adı ve neden metni kırılabilir. Sepet veya taslak değişince önceki hesap gizlenir. Adet girişinde üç basamaktan fazla ondalık reddedilir.

Bu ortamda Playwright kurulu değildi. Çevrimdışı yerel Chrome denemesi çalıştırma izni alınamadığı için ekran görüntüsü üretmedi. Yönetici demo verisiyle 360, 768 ve 1440 pikselde panelde onaylar, kurallar, indirim türü, kampanya düzenleme ve örnek sepeti, terminalde uzun ad, hatalı kupon, silmeyi geri alma ve çoklu fiyat pencerelerini kontrol etmeli. Yatay taşma, odak, dokunma alanı ve sonuç metinlerinin kesilmesi özellikle denetlenmeli.

## Birleşim öncesi doğrulama

- API'de `npx jest --watchman=false --runInBand --selectProjects unit --testPathPattern=pos/` ile 13 dosyada 109/109 birim testi geçti.
- Web'de POS paneli, terminal, fiyat raporu ve stok zayi listesini kapsayan 15 dosyada 243/243 test geçti. Bu koşuda yalnız kroki modülleri için geçici Vitest ayarında iki dosya uzantısı açıkça verildi. Standart koşuda dokuz kroki testi çakışmadan etkilendi. İlk koşuda zaman aşımına uğrayan ürün seçenekleri testi iki test süreciyle tekrar koşuldu ve geçti. Son olarak standart ayarlarda `TZ=UTC` ile `PosTicketOps.test.tsx` ve `posPromos.test.tsx` birlikte 60/60 geçti.
- `npm run typecheck` API'yi geçti. Web'de yalnız `FloorDesigner.tsx` ile `floorDesigner.ts` kaynaklı TS1149, TS2305 ve TS1261 kaldı. Bu iki dosya ve kalıcı test ayarları değişmedi.

## Birleşim sonrası doğrulama

- İlgili API birim testleri 188/188, web testleri 320/320 geçti. Tam API birim koşusunda 868 test geçti. `error-reporter.spec.ts` içindeki üç denemede yerel sunucu port açamadı (`listen EPERM 127.0.0.1`). API tür denetimi geçti.
- Tam web koşusunda 1.252 test geçti. Yalnız `posFloor.test.tsx` içindeki dokuz kroki testi kaldı. Web tür denetimi ve derlemesi de aynı ad çakışmasında durdu. Derleyici `FloorDesigner` bileşenini `floorDesigner.ts` içinde arıyor.
- Yönetici test PostgreSQL bağlantısını `TEST_ADMIN_URL` ile tanımladıktan sonra ilgili e2e dosyalarını aşağıdaki komutla çalıştırabilir.

```bash
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects db --runTestsByPath test/demo-seed.e2e-spec.ts test/pos-*.e2e-spec.ts)
```

## Yapılmayanlar

Plandan, `docs/pos-4.md` "Yapılmayanlar"dan ve çizelgenin POS-4 bloklarından kalanlar:

| Madde | Durum | Neden | Nerede kapanacak |
| --- | --- | --- | --- |
| PostgreSQL göçleri ve tam API e2e koşusu | Koşulmadı | Veritabanı ve port isteyen testler yöneticiye ait. | Yönetici |
| Gerçek tarayıcıda ikinci görsel denetim | Doğrulanamadı | Yerel tarayıcı başlatılamadı. Bileşen testleri gerçek yerleşimi ölçmüyor. | Yönetici |
| Web tür denetimi, derlemesi ve kroki testi | Bilinen dosya adı çakışması | macOS aynı adlı iki modülü ayıramıyor. Bu dosyalar görev dışında. | Büyük/küçük harfe duyarlı ortam |
| Hata takibinin üç birim testi | Yerel port açılamadı | Test sunucusu bu ortamda dinleme izni alamıyor. | Yönetici |
| Adisyon menüsünde tek fiş ve müşteri nüshası anahtarları | Bekliyor | Fiş ve belge akışları ayrı aşamalarda. | POS-6 ve POS-9 |
| Gerçek telefon bildirimi ve SMS | Sahte sağlayıcı | POS-10c için cihaz kaydı ve canlı sağlayıcı bağlantısı gerekiyor. | POS-10c devamı |
| Ödeme silme ve iade onay kuralının uygulanması | Kural kaydı hazır | Ödeme silme ve iade POS-5'te. | POS-5 |
| "Ödeme alabilir" kişi yetkisi (`POS_TAKE_PAYMENT`) | Yapılmadı | Ödeme yetkileriyle birlikte; bugün terminal rolü ve `POS_SELL`. | POS-5 |
| Ödemeli adisyonda iptal yerine iade akışı; ödenmiş kalemin korunması (kısmi ödeme) | Yapılmadı | Kısmi ödeme ve iade POS-5'te. Bugün ödemeli adisyon iptal ve birleştirmede 409 `POS_TICKET_PAID`. | POS-5 |
| Sadakat kartı barkoduyla müşteri bağlama, ödül kullanımı | Yapılmadı | Sadakat POS-5'te. | POS-5 |
| Taşıma, birleştirme ve iptal fişi yazdırma; mutfak fişinde "ZAYİ"; işlem notunun fişte görünmesi (Kardo `note_visible_on_print`) | Yapılmadı | Yazdırma POS-6'da. | POS-6 |
| İkram, fiyat, sebep, kuver ve masa raporları; "ikramlar ortalamaya katılmasın"; para çekmecesi | Yapılmadı | Rapor ve kasa işi. İkram maliyeti ve 7 günlük adet etkisi bu aşamada geldi; ayrı rapor sayfaları POS-8. | POS-8 (çekmece POS-6 ile) |
| Kupon QR'ı | Yapılmadı | QR menü ve müşteri tarafı. | POS-7 |
| Adisyona sonradan ad verme (ad alanı yalnız ayar açıkken ya da ad varken) | Yapılmadı | POS-4b kapsamında değildi; çizelgede D3-7. | POS-3 ekleri (D3-7) |
| Kişi bazında "yeni sipariş" ve "ödeme" bildirim tercihleri | Yapılmadı | Planda aşaması yok. | Plana yazılmalı (POS-6 / POS-10 adayı) |
| Fiyat değişikliğini geri alma | Bilerek yapılmadı | Kardo'da da yok; yeniden değiştirerek düzeltilir. | — |
| Eski zayilerin stok zayi kaydı | Bilerek yapılmadı | Geriye dönük uzlaştırma yapılmadı. | — |
