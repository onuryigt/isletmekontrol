# POS-4: Adisyon işlemleri ve yerinde onay

- **Plan:** `docs/pos-plan.md`, POS-4 bölümü. Bu bölüm "Kardo karşılaştırması ekleri" ve "Canlı inceleme ekleri" alt bölümleriyle birlikte okunur.
- **Önceki aşamalar:** `docs/pos-1.md`, `docs/pos-2.md`, `docs/pos-3.md`. POS-3'ün "POS-4 için notlar" bölümü uygulandı.
- **Kardo kayıtları yeniden okundu:**
  - `kardo-canli-inceleme` dalında `docs/kardo-inceleme/pos/10…12` ve `ozet-pos-asamalari.md`;
  - `kardo-kayitlari` dalında site şeması, eşleşme tablosu, POS onayları, indirim türleri ve personel yetkileri.

Bulgular aşağıda.

## Ne yapıldı

### Taslak ve kayıtlı kalem

Kalem, eklendiği düzenleme oturumunda ekleyen kişi için **taslaktır**. Taslak kalemin adedi düşürülür, kalem çıkarılır; sebep ve onay sorulmaz. Kardo da taslak kalemi onaya düşürmüyor.

Düzenleme kirası bırakılınca (masada "Kaydet", adisyondan çıkış) kalemler **kayda geçer** (`sentAt`). Mutfağa gönderim POS-6'da aynı alanı kullanacak.

Kayda geçmiş kalemin durumu:
- `REMOVE_LINE` ya da adet düşürme 400 `POS_LINE_SENT` alır. Kalem iptal ya da zayi ile çıkar.
- Aynı ürün yeniden eklenince ayrı taslak kalem açılır, eski kalemle birleşmez.
- Başkasının, ikram edilmiş ya da indirimli kalemiyle de birleşmez.

### Komutlar

Hepsi `POST /pos/tickets/:id/commands` ile gelir ve `apply` içinde kira, sürüm ve rol denetiminden geçer (`pos/ticket-ops.ts`).

| Komut | Ne yapar |
| --- | --- |
| `TREAT` / `UNTREAT` | İkram. Kalem ve alt satırları 0 ₺ olur. Kısmi adet olabilir (kalem ikiye ayrılır). Liste değeri ikram toplamında kalır. |
| `VOID_LINE` | Kayda geçmiş kalemi iptal eder; kısmi adet olabilir. Taslak kalemde sebepsiz ve onaysızdır. Kalan adet sayacı geri döner. |
| `WASTE_LINE` | Zayi. Ayrı işlem ve ayrı yetki; sayaç geri dönmez, stokta zayi hareketi yazılır. |
| `DISCOUNT` / `REMOVE_DISCOUNT` | Kalem (`lineId`) ya da adisyon indirimi. Tanımlı tür (`discountId`) ya da elle yüzde/tutar. Kaldırılabilir; olay günlüğünde eski değer durur. |
| `SERVICE_CHARGE` | İşletmenin servis ücretini uygular ya da kaldırır (kaldırma indirim sayılır). |
| `PRICE_OVERRIDE` | Kalemin birim fiyatını değiştirir. Liste fiyatı ve sebep saklanır. |
| `CANCEL_TICKET` | Ödemesi alınmamış adisyonu sebeple iptal eder. Kalemler adisyonda kalır; satış kaydı ürünleriyle "iptal" olur. |
| `MOVE_TABLE` | Adisyonu başka masaya taşır. Hızlı satıştan masaya da taşınabilir. |
| `MERGE` / `UNDO_MERGE` | Adisyonu başka adisyona birleştirir; kaynak `MERGED` olur. 30 dk içinde geri alınabilir. |
| `MOVE_LINES` | Kalemleri (kısmi adet, alt satırlarıyla) başka adisyona ya da masaya taşır. Boş masada yeni adisyon açılır; kaynak boşalırsa hedefe karışır. |

Açık fiyatlı ürün (`PosMenuItem.openPrice`, Kardo "dinamik fiyat"):
- `ADD_ITEM` `unitPrice` ister; yoksa 400 `POS_PRICE_REQUIRED` ve önerilen fiyat döner.
- Her giriş ayrı kalemdir.
- Katalogda ürün düzenleyicisinde anahtar olarak açılır.

### Fiyatlama (`pos/pricing.ts`)

Adisyonun bütün toplamları tek motordan çıkar. Sıra:
1. Satır brüt tutarı.
2. İkram.
3. Kalem indirimi; alt satırlara oranla paylaştırılır.
4. Adisyon indirimi; kalan nete oranla paylaştırılır.
5. Servis ücreti: net üzerinden sabit, yüzde ya da kişi başı (`guestCount`). Kişi sayısı yoksa 1 kişi sayılır ve ekranda uyarılır.

KDV her satırın netinden ayrıştırılır. Servis ücretinin KDV'si oranlara net ağırlığıyla paylaştırılır.

`PosTicket` toplamları saklar: `subtotal`, `discountTotal`, `treatTotal`, `serviceChargeTotal`, `total`, `taxTotal`. Ödeme bu toplamı ister. Tamamı ikram ya da %100 indirimli adisyon 0 ₺ ile kapanır.

### Sebepler ve açıklama zorunluluğu

İptal, zayi, ikram, adisyon iptali, indirim ve fiyat değişikliğinde sebep listeden seçilir (`PosReason`, türe göre).
- İşletme kendi listesini tanımlamadıysa hazır liste geçer.
- Panelde hazır liste bir tıkla düzenlenebilir listeye kopyalanır.
- "Diğer" gibi sebepler açıklama ister.
- Ayarlar (`settings.ts`, "İşlemler" grubu) her işlemde açıklamayı zorunlu kılar: `noteOnTreat`, `noteOnVoid`, `noteOnWaste`, `noteOnCancel`, `noteOnDiscount`, `noteOnPriceChange`. Açıklamasız işlem 422 `NOTE_REQUIRED` alır.
- Tanımlı indirim türü kendi adıyla sebep sayılır.

### Yetki, rol limiti, onay kuralı ve yerinde PIN (`pos/ops-policy.ts`)

Yeni yetkiler:

| Yetki | Kapsam |
| --- | --- |
| `POS_MOVE_TABLE` | masa taşıma |
| `POS_MERGE_TABLE` | birleştirme |
| `POS_MOVE_LINES` | ürün taşıma |
| `POS_TREAT` | ikram |
| `POS_VOID` | kalem ve adisyon iptali |
| `POS_WASTE` | zayi |
| `POS_DISCOUNT` | indirim ve servis ücretini kaldırma |
| `POS_PRICE_OVERRIDE` | fiyat değiştirme |
| `POS_APPROVE` | onay verme |

Hazır rollerde yetkiler:
- İşletme yöneticisi ve şube müdürü hepsine sahip.
- Vardiya sorumlusuna Kardo'daki gibi taşıma, birleştirme ve ürün taşıma varsayılan açık.
- Göç, var olan hesapların hazır rollerine de ekler.

Bir işlem üç sebepten yerinde onaya düşer:
1. **Yetki yok.**
2. **Rol limiti aşıldı** (`PosRoleLimit`): tek işlemde indirim yüzdesi ve tutarı, günlük ikram tutarı, günlük iptal adedi ve tutarı, fiyat düşürme yüzdesi. Günlük toplam şubenin saat diliminde bugünün olay günlüğünden hesaplanır.
3. **Onay kuralı** (`PosApprovalRule`, işletme başına): Kardo'nun 7 işlemi + iade, eşik ve üstünde onay (0 = her zaman). Ödeme silme ve iade kuralları POS-5'le uygulanır.

`POS_APPROVE` sahibinin durumu:
- Kendi işleminde kurallardan ve limitlerden muaftır (Kardo'daki gibi); yine de işlemin yetkisi gerekir.
- Başkasının işlemini onaylayabilmesi için hem `POS_APPROVE` hem işlemin yetkisi gerekir.
- Kendi işlemini onaylayamaz.

Onay gerekirse 403 `POS_APPROVAL_REQUIRED` döner. Gövdede işlem, tutar, sebepler, açıklamalar ve onaylayabilecek kişiler (PIN'i olanlar) vardır. Terminal aynı komutu `approval: { membershipId, pin }` ile yeniden gönderir.

PIN denetimi:
- PIN ayrı işlemde doğrulanır (`pos/pin-check.ts`); hatalı deneme komut reddedilse de sayılır.
- 5 hatada PIN 15 dakika kilitlenir (423).
- Her hatalı deneme `PosApproval` `PIN_FAILED` kaydıdır.

Onaylanan işlem `PosApproval` `APPROVED` kaydı açar. Kayıtta isteyen, onaylayan, terminal, tutar, sebepler ve özet bulunur; olay günlüğü kaydı `approvalId` ile buna bağlanır. Uzaktan onayın kanalları POS-10'da gelecek; kural modeli ve kayıt hazır.

### Masa ve adisyonlar arası işlemler

- **Kilitler:**
  - Masa başına işlem kilidi: `pg_advisory_xact_lock('pos-table:<id>')`. Birden çok masada kimlik sırasıyla alınır.
  - İki adisyonu değiştiren komutta satır kilitleri kimlik sırasıyla alınır. Karşılıklı birleştirmede kilitlenme olmaz; biri birleşir, diğeri kapanmış adisyon görür.
  - Hedef adisyonun düzenleme kirası başkasındaysa 409 `TICKET_LOCKED`.
- **Masa taşıma:** dolu masaya taşıma (çoklu adisyon kapalıyken) 409 `TABLE_OCCUPIED` alır; gövdede o masadaki adisyonlar gelir ve terminal birleştirmeyi önerir.
- **Birleştirme:**
  - Kalemler (iptal ve zayi izleri dahil) ve kişi sayısı hedefe geçer.
  - Kaynak `MERGED` olur; satış kaydı silinir, hedefin kaydı güncellenir.
  - İndirimli adisyon önce indirimini kaldırmalı (409 `POS_MERGE_DISCOUNT`). Ödemesi alınmış adisyon birleşmez.
- **Geri alma:** kalemler ve kişi sayısı eski haline döner. Birleştirmeden sonra kalem taşındıysa 409 `POS_UNDO_STALE`; eski masada yeni adisyon açıldıysa `TABLE_OCCUPIED`.
- **Olaylar:** iki adisyonu değiştiren her işlem iki `ticket` olayı ve bir `floor` olayı yayar.

### Satış kaydı, stok ve şüpheli işlem

Satış kaydına yansıyanlar (`mirror.ts`):
- Satırda net tutar, brüt tutar, indirim adı ve sebebi.
- İkram satırı.
- Fişte indirim toplamı, servis ücreti ve ikram toplamı.
- İptal adisyonda iptal notu ve iptal eden.
- İptal ve zayi ile çıkan kalemler "silinen kalem" olur (`SaleRemovedItem`; zayi işaretli, mutfağa gitti mi). Taslak çıkarılan kalem yazılmaz.
- Kalemi kalmamış ama iptal izi olan adisyonun kaydı silinmez.

Stok (`stock-sales.service.ts`):
- Satıştan düşüm açıkken zayi edilen kalem reçeteyle **zayi hareketi** (`WASTE`, kaynak `SALE_WASTE`) olarak düşer.
- Adisyon iptal edilse de zayi kalır; satış silinirse geri yazılır.
- Zayisiz fişin içerik özeti değişmedi; var olan uzlaştırmalar yeniden yapılmaz.

38. aşamanın şüpheli işlem kuralları (iptal, yüksek indirim) POS satışında da tetiklenir; yazma yolu aynı.

### Değiştirilemez olay günlüğü ve işlem günlüğü

- `pos_ticket_events` ve `pos_approvals` satırları yazıldıktan sonra güncellenemez (veritabanı tetikleyicisi). Hesap silinirken satırların silinmesi serbesttir.
- Olay kaydına işlemin parasal etkisi (`amount`) ve onay kaydı bağlanır.
- `GET /pos/ops/log` işlem günlüğünü verir:
  - kapsanan işlemler: ikram, iptal, zayi, indirim ve kaldırılması, fiyat, servis ücreti, adisyon iptali, taşıma, birleştirme, devralma, hatalı onay PIN'i;
  - her kayıtta onaylayan;
  - şüpheli işaretleri: kayda geçmiş adisyonun iptali, %30 ve üstü indirim, %30 ve üstü fiyat düşürme, aynı gün 5+ iptal/zayi, hatalı PIN;
  - personel özeti.

### Panel ve terminal uçları

**Panel** (`POS_MANAGE`, işletme kapsamı):

| Uç | İş |
| --- | --- |
| `GET /pos/ops?businessId` | kuralların hepsi |
| `PUT /pos/ops/policy` | servis ücreti, izinli indirim oranları, "yalnız tanımlı indirimler" |
| `PUT /pos/ops/rules` | onay kuralları |
| `PUT /pos/ops/limits` | rol limitleri |
| `POST /pos/ops/reasons`, `PATCH /pos/ops/reasons/:id` | sebep ekle/değiştir |
| `POST /pos/ops/reasons/defaults/:kind` | hazır listeyi kopyala |
| `POST /pos/ops/discounts`, `PATCH /pos/ops/discounts/:id` | indirim türleri; silinmez, arşivlenir |
| `GET /pos/ops/log` | işlem günlüğü |

**Terminal:**

| Uç | İş |
| --- | --- |
| `GET /pos/terminal/ops` | sebepler, indirim türleri, kurallar, kişinin limiti ve işlem yetkileri |
| `GET /pos/terminal/approvers?action=` | onaylayabilecek kişiler |

Kural değişince terminallere `settings` olayı gider.

### Ekranlar

**Satış ekranı** (`apps/web/src/pages/pos/`):
- Kalem işlemleri menüsü: İkram, İptal, Zayi, İndirim, Fiyat değiştir, Ürünü taşı. Kısmi adet seçilebilir.
- Adisyon menüsü: adisyon indirimi, servis ücreti, masa taşı/birleştir, adisyonu iptal et.
- Sebep ve açıklama penceresi; indirim penceresi (yüzde/tutar/tanımlı, izinli oranlar, canlı önizleme); fiyat ve açık fiyat girişi.
- Yönetici onayı penceresi: onaylayacak kişi ve PIN.
- Taşıma/birleştirmede onay özeti ve "Geri al".
- Kalemde ikram ve indirim rozetleri; toplamda ara toplam, indirim, ikram ve servis ücreti; iptal/zayi edilenler listesi.

**Panel:**
- "İşlem kuralları" sayfası: servis ücreti ve indirim, indirim türleri, sebepler, onay kuralları, rol limitleri.
- "İşlem günlüğü" sayfası: süzgeç, yalnız şüpheli, personel özeti.
- Ayarlarda "İşlemler" grubu (açıklama zorunlulukları).
- Ürün düzenleyicisinde "Açık fiyatlı ürün".

## Kardo karşılaştırması

| Konu | Kardo (kayıt) | Bizde |
| --- | --- | --- |
| Sebep ve açıklama | 5 "not zorunlu" anahtarı var, varsayılan kapalı. Canlı denemede iptal, ikram, atık ve adisyon silme sebep sormadı (`pos/12`). İndirime ayrı sebep listesi yok. | Sebep her zaman listeden seçilir: ayarlanabilir liste, "Diğer" açıklama ister. Açıklama zorunluluğu altı işlemde ayrı ayrı. |
| Yetki | İkili yetkiler (İkram, Ürün iptali, Atık, Masa taşı, Birleştir, Ürün taşı, Fiyat değiştir) | Aynı ayrım; ayrıca rol başına tutar/yüzde/adet limitleri, limit aşınca onay. |
| Onay | 7 işlem × eşik (TRY, işletme geneli). Onaycıya sorulmuyor. Uzaktan push/SMS; POS'ta yerinde PIN kararı. | Aynı 7 işlem + iade, aynı eşik kuralı ve muafiyet. Yerinde PIN onayı bu aşamada; onay kaydı, PIN kilidi, hatalı PIN kaydı. Uzaktan kanal POS-10'da. |
| Ödenmiş adisyon | Kısmi ödemeli adisyonda "Emin misiniz?" ile silme yolu açık (`pos/12`). | Ödemesi alınmış adisyon iptal edilemez, birleştirilemez; yalnız iade (POS-5). |
| İndirim | Tutar / Yüzde / Ön tanımlı; izinli oranlar; "yalnız tanımlı". Kalem indirimi kaldırılamıyor (`pos/12`). | Aynısı + tanımlı türün kapsamı (kalem/adisyon/ikisi). İndirim kaldırılır, izi kalır. Adisyon indirimi kalem indiriminden sonra. |
| Taşıma ve birleştirme | Hedefi onaylama şeridi; geri alma yok. Boş masaya ürün taşıyınca adisyon açılır. | Onay özeti + 30 dk geri alma. Kısmi adetle ürün taşıma, boş masada yeni adisyon. Kilitlenmesiz eşzamanlılık; hedef kirası saygı görür. |
| Zayi | Ayrı işlem ve yetki | Ayrı işlem ve yetki; stokta reçeteyle zayi hareketi, satış kaydında zayi işaretli silinen kalem. |
| Servis ücreti | Sabit / Yüzde / Müşteri başı, otomatik | Aynısı; sipariş türüne göre otomatik; kişi sayısı yoksa uyarı; kaldırma onay kuralına tabi. |
| Açık fiyat | Panelde anahtar var, ek alan açmıyor (`KK 01:70`) | Ürün başına açık fiyat; satışta fiyat sorulur, önerilen fiyatla. |
| Günlük ve rapor | Silinen ürün, fiyat değişikliği, indirim, ikram raporları | İşlem günlüğü (değiştirilemez), onaylayan, şüpheli işaretleri, personel özeti; 38. aşama raporları. |

Kayıtlardan çıkan, planda olmayan ve bu aşamaya eklenen maddeler:
- adet bazlı işlem (Kardo gruplu satırı tek tek açıyor; bizde kısmi adet seçimi);
- boş masaya ürün taşıyınca yeni adisyon;
- birleştirme hedefinde açık masa;
- indirim türlerinin arşivlenmesi;
- taslak kalemin onaydan muaf olması;
- onaycı muafiyeti;
- otomatik servis ücretinin sipariş türü.

"İkramlar ortalama hesap tutarına katılmasın" ayarı ve taşıma/birleştirme/iptal yazdırma POS-6 (yazdırma) ile ele alınacak.

## Varsayımlar

- **Kayda geçme:** mutfağa gönderim (POS-6) gelene kadar "kayda geçme" düzenleme kirasının bırakılmasıdır. Hızlı satışta ödeme alınana kadar kalemler taslaktır.
- **Onay kuralları işletme başına** (Kardo gibi); plan "şube başına" diyordu. Şube kırılımı gerekirse kural tablosuna `branchId` eklenir.
- **İkram limiti** liste değeriyle tartılır. Günlük limitler yapılan işlemlerin hepsini sayar, onaylı olanlar dahil.
- **Servis ücretinin KDV'si** kalemlerin KDV oranlarına paylaştırılır.
- **Birleştirmede kaynağın adisyon indirimi** taşınmaz (önce kaldırılmalı). Servis ücreti hedefin kuralıyla.
- **Tek promosyon motoru** (kampanya, happy hour, süreli indirim) planın izin verdiği gibi ayrı PR'a (POS-4b) bırakıldı. Fiyatlama motoru buna hazır: promosyon satır ya da adisyon indirimi olarak eklenecek.

## Bilinen eksikler

- Promosyon motoru (POS-4b).
- Ödeme silme ve iade onay kuralları POS-5'te uygulanacak; kural kaydı şimdiden tutuluyor.
- Uzaktan onay kanalları POS-10'da.
- Taşıma, birleştirme ve iptal fişinin yazdırılması POS-6'da.
- Kişi başı servis ücreti kişi sayısı girilmediyse 1 kişi sayılır.

## Testler

- **Birim:**
  - `pricing.spec.ts`: ikram, kalem/adisyon indirimi, paylaştırma, servis ücreti, KDV.
  - `ops-policy.spec.ts`: yetki, rol limiti, günlük limit, eşik, onaycı muafiyeti.
- **API e2e:**
  - `pos-ticket-ops.e2e-spec.ts` (17 senaryo): taslak/kayıtlı, iptal ve PIN yolları, zayi ve stok, açıklama zorunluluğu, ikram, rol limiti, tanımlı indirim, onay kuralı, günlük limit, fiyat ve açık fiyat, servis ücreti, adisyon iptali, PIN kilidi, işlem günlüğü, sebep listesi, değiştirilemez günlük.
  - `pos-merge-move.e2e-spec.ts` (6 senaryo): taşıma, eşzamanlı taşıma, birleştirme ve geri alma, kira, karşılıklı birleştirme, kalem taşıma.
- **Web:** satış ekranı ve panel bileşen testleri (bkz. PR açıklaması).
