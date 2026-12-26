# POS-4: Adisyon işlemleri ve yerinde onay

- **Sonraki tur:** `docs/pos-4b.md` (POS-4b: şube başına onay kuralı, onay geçmişi, silme ve taşıma geri alma, kişi başı serviste kişi sayısı, indirim türü ekleri, elle kampanya ve kupon, promosyon ekleri). Aşağıdaki "Yapılmayanlar" tablosu POS-4b'den sonraki durumu gösterir.
- **Plan:** `docs/pos-plan.md`, POS-4 bölümü. Bu bölüm "Kardo karşılaştırması ekleri" ve "Canlı inceleme ekleri" alt bölümleriyle birlikte okunur.
- **Önceki aşamalar:** `docs/pos-1.md`, `docs/pos-2.md`, `docs/pos-3.md`. POS-3'ün "POS-4 için notlar" bölümü uygulandı.
- **Kardo kayıtları yeniden okundu:**
  - `kardo-canli-inceleme` dalında `docs/kardo-inceleme/pos/10…12` ve `ozet-pos-asamalari.md`;
  - `kardo-kayitlari` dalında site şeması, eşleşme tablosu, POS onayları, indirim türleri ve personel yetkileri.

Bulgular aşağıda.

## Ne yapıldı

### Taslak ve kayıtlı kalem

Kalem, eklendiği düzenleme oturumunda ekleyen kişi için **taslaktır**. Taslak kalemin adedi düşürülür, kalem çıkarılır; sebep ve onay sorulmaz. Kardo da taslak kalemi onaya düşürmüyor; ama Kardo'da taslak kişiye bağlı değil, rolsüz personel de siliyor (`K kod/A:86`). Bizde taslak, ekleyen kişinin açık düzenleme oturumuna bağlıdır.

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
| `DISCOUNT` / `REMOVE_DISCOUNT` | Kalem (`lineId`) ya da adisyon indirimi. Tanımlı tür (`discountId`) ya da elle yüzde/tutar. POS-4b ile kaldırma indirim yetkisine ve tutar eşiğine bağlı. Olay günlüğünde eski değer ve indirimi yapan durur. |
| `SERVICE_CHARGE` | İşletmenin servis ücretini uygular ya da kaldırır. Kaldırma indirim sayılır: sebep ister, indirim yetkisi ve kuralına tabidir (Kardo'da kapı dışında). |
| `PRICE_OVERRIDE` | Kalemin birim fiyatını değiştirir. Liste fiyatı ve sebep saklanır; değişiklik 38. aşamanın "fiyat değişiklikleri" raporuna da düşer. |
| `SET_TICKET_NOTE` | Adisyon notu (en çok 300 karakter; boş bırakmak kaldırır). |
| `CANCEL_TICKET` | Ödemesi alınmamış adisyonu sebeple iptal eder. Kalemler adisyonda kalır; satış kaydı ürünleriyle "iptal" olur. |
| `MOVE_TABLE` | Adisyonu başka masaya taşır. Hızlı satıştan masaya da taşınabilir. |
| `MERGE` / `UNDO_MERGE` | Adisyonu başka adisyona birleştirir; kaynak `MERGED` olur. 30 dk içinde geri alınabilir. |
| `MOVE_LINES` | Kalemleri (kısmi adet, alt satırlarıyla) başka adisyona ya da masaya taşır. Boş masada yeni adisyon açılır; kaynak boşalırsa hedefe karışır. Masadaki adisyon aynı anda değişirse 409 `POS_TARGET_CHANGED`: aynı komut yeniden denenir. |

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
5. Servis ücreti: net üzerinden sabit, yüzde ya da kişi başı (`guestCount`). Kişi sayısı yoksa 1 kişi sayılır ve ekranda uyarılır. *POS-4b'de değişti:* kişi sayısı yoksa kişi başı ücret 0 kalır, adisyon `needsGuestCount` taşır ve terminal kişi sayısını sorar (`docs/pos-4b.md`).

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
3. **Onay kuralı** (`PosApprovalRule`, işletme başına; POS-4b'den beri şube kuralı işletme kuralını ezer): Kardo'nun 7 işlemi + iade, eşik ve üstünde onay (0 = her zaman). Ödeme silme ve iade kuralları POS-5'le uygulanır.

`POS_APPROVE` sahibinin durumu:
- Kendi işleminde kurallardan ve limitlerden muaftır (Kardo'daki gibi); yine de işlemin yetkisi gerekir. **İade ayrıdır:** iade kuralı onaycıya da uygulanır (aşağıda "Büyük iadede ikinci onay"). Alınmış ödemeyi silmek de aynı sınıra uyar ("Alınmış ödemeyi silmede ikinci onay").
- Başkasının işlemini onaylayabilmesi için hem `POS_APPROVE` hem işlemin yetkisi gerekir.
- Kendi işlemini onaylayamaz.

**Büyük iadede ikinci onay** ("Müdürün iadesi de onay istesin", `PosOpsPolicy.refundSecondApproval`, varsayılan açık):

- İade kuralı açık ve eşik aşılmışsa `POS_APPROVE` yetkisi olan kişi de onay ister. Onayı `POS_APPROVE` ve `POS_REFUND` yetkisi olan başka biri verir: kasada PIN'iyle ya da uzaktan. Rol limitleri onaycıya yine uygulanmaz.
- Eşik, aynı satışın bugünkü (şube saatiyle) iadelerinin toplamıyla karşılaştırılır. Cihaz yanıtı beklenen iade sayılır, reddedilen sayılmaz. Bu toplam yetkisi az olan kişi için de geçerlidir.
- Açık adisyonda kasası sayılmış ödemenin iadesi (`PAYMENT_RETURN`, `docs/pos-8.md`) aynı kurala ve toplama girer: kasa, panel ve uzaktan onay aynı `REFUND` onayını ister. Puanla ödenen pay da sayılır. Tahsil edilmeyen kayıt (Ödenmez, personel puanı) para çıkarmaz: ikinci onay istemez, toplama girmez.
- Hesap sahibi kendi iadesinde beklemez. Kural kapalıyken ya da toplam eşiğin altındayken hiçbir şey değişmez. Öteki işlemlerde onaycı muafiyeti sürer.
- Kasada PIN'i olan başka onaycı yoksa onay penceresi bunu ve uzaktan kimin onaylayabileceğini yazar. Uzaktan onay için seçilen kişilerden uygun kimse kalmazsa istek hesap sahibine gider; hesap sahibi iade isteğini her zaman onaylayabilir.
- Aynı kural kasa, telefon ve panelden uygulama ödemesi iadesinde (iptal edilen gel-al paketi dahil) geçerlidir. Paket adisyonu satış ekranından iade edilmez. Onay, tutarın ayrıldığı işlemde ve adisyon kilitliyken tartılır: aynı anda başlayan iki iade sınırı birlikte aşamaz. Sonucu beklenen ve bankanın reddettiği (üyeye borç kalan) iade toplama girer, geri bırakılan girmez. Aynı ödemenin eşzamanlı ikinci iadesi 409 alır; aynı `clientRequestId` ile yinelenen istek ilk sonucu döndürür, onay yeniden istenmez. Bir adisyona bağlanmamış uygulama ödemesi satış sayılmaz, kurala girmez. Panelde yalnız PIN'le onay vardır; PIN'li onaycı yoksa iadeyi hesap sahibi yapar.
- Ayar onay kurallarıyla aynı yerde ve aynı yetkiyledir (işletme genelinde `POS_MANAGE`). Kuralın bağladığı kişi onu kendisi gevşetemesin diye, ayar açıkken kapatmak, iade kuralını kapatmak ya da eşiğini yükseltmek (şube kuralı ve uzaktan onay ayarındaki kural dahil) yalnız hesap sahibine açıktır: 403 `POS_REFUND_RULE_OWNER`. Açmak ve sıkılaştırmak serbesttir. Kural ödeme silme onayıyla ortaktır: iki ayardan biri açıkken korunur.
- Kural işlerken iade onayı verebilen kişinin PIN'ini yalnız kendisi ya da hesap sahibi belirler (403 `POS_APPROVER_PIN_OWNER`); yoksa müdür başka yetkiliye PIN yazıp kendi iadesini onun adına onaylardı. PIN kaldırmak serbesttir. Kural kapalıyken PIN yönetimi eskisi gibidir; kural açılmadan önce başkasının belirlediği PIN'leri kişiler yenilemelidir.
- Açma ve kapatma işlem geçmişine yazılır (`pos.refund_second_approval_on`, `pos.refund_second_approval_off`).

**Alınmış ödemeyi silmede ikinci onay** ("Müdür alınmış ödemeyi silerken de onay istensin", `PosOpsPolicy.paymentVoidApproval`, varsayılan açık). Kapanmış satışı yeniden açıp ödemeyi silmek, iade yapmadan aynı parayı kasadan çıkarır; bu yol iade sınırına bağlanır.

Alınmış parayı hangi işlem azaltır:

| İşlem | Para azalır mı | Neden |
| --- | --- | --- |
| Ödeme silme (`PAYMENT_VOID`; kasa ve panel) | evet | onay burada istenir |
| Açık adisyonda ödeme iadesi (`PAYMENT_RETURN`; kasa ve panel) | evet | kasası sayılmış ödeme silinmez, iade edilir; iadenin ikinci onayı istenir |
| Yeniden açma (`REOPEN`) | hayır | ödemeler durur; burada sorulursa aynı iş için iki onay gerekirdi |
| Ödeme düzenleme (`PAYMENT_EDIT`) | hayır | yalnız yöntem değişir, tutar aynı kalır |
| Kalem iptali, indirim, ikram, servis kaldırma | hayır | toplam alınan paranın altına inemez (409 `TICKET_OVERPAID`); önce ödeme silinmelidir |
| Adisyon iptali, birleştirme | hayır | ödemesi olan adisyonda yapılmaz |

- **Hangi ödeme alınmış sayılır:** kapanmış satışla alınan her ödeme (yeniden açılmadan önce alınanlar) ve hiç kapanmamış adisyonda alınalı 15 dakikayı geçen ödeme. Süre, tam ödendiği halde açık bırakılan adisyondan ya da uzun oturan masadan sonradan para çıkarılmasını kapatır.
- **Uygulama ödemesi:** kasada silinince tutar hemen üyenin kartına gider; bu yüzden yeni alınmış olsa da alınmış ödeme sayılır.
- **Neden 15 dakika:** yanlış girilen tutar çoğunlukla hemen fark edilir; henüz kapanmamış adisyonda yeni girilen ödemeyi silip yeniden almak onay istemez. Yeniden açıldıktan sonra girilen ödeme de aynı biçimde düzeltilir. Bilinen sınır: bu süre içinde, kapanmamış adisyonda silinen ödeme bu kurala takılmaz; işlem günlüğünde görünür.
- **Yanlış yöntem:** nakit yerine kart gibi düzeltmeler ödeme düzenleme ile onaysız yapılır. Sunucu bunu kapalı satışta da kabul eder; kasada kapanmış satış önce yeniden açılır, adisyondaki "Ödemeler" düğmesinden "Yöntemi düzelt" seçilir. Silmek ise yeniden alınacağı söylense de onay ister, çünkü silme anında paranın geri alınacağı bilinemez. Kart cihazından geçen ödeme düzenlenemez; silinmesi parayı karta geri verir, onaya tabidir.
- **Sınır ve toplam:** iade kuralının eşiği geçerlidir. Silinen ödemenin bahşişi de müşteriye döndüğü için tutara katılır. Aynı satışta bugün yapılan iadeler ile silinen alınmış ödemeler birlikte toplanır; bu toplam iadede de kullanılır. Cihazın reddettiği silme ve onaysız düzeltilen yeni ödeme toplama girmez. Uygulama ödemesinin iadesi zaten iade kapısından geçer: adisyondaki ödeme silinse de `PAYMENT_RETURN` ile iade edilse de ikinci kez sorulmaz, iki kez sayılmaz. Tahsil edilmeyen kayıtlar (Ödenmez, personel puanı) para değildir.
- **Kim bekler:** hesap sahibi dışında herkes. Onayı `POS_APPROVE` ve `POS_PAYMENT_VOID` yetkisi olan başka biri verir. "Ödeme silme" kuralı ve yetki eksikliği eskisi gibi ayrıca işler; hepsi tek onayda birleşir.
- **Eski kasa sürümü ve uzaktan onay:** işlem yine `PAYMENT_DELETE`tir, kasa bildiği onay penceresini açar. Uzaktan istek seçili onaycılara, uygun kimse yoksa hesap sahibine gider.
- **Panel:** `POST /pos-admin/tickets/:id/payments/:paymentId/void` gövdesi isteğe bağlı `approval: { membershipId, pin }` alır. Eski panel sayfası nedeni hata olarak gösterir.
- **Kesinti:** ödeme silme çevrimdışı kuyruğa alınan işlemlerden değildir; kuyruk bu kuralla karşılaşmaz.
- **Ayar:** iade onayının yanındadır, işletme geneline aittir. Açmak serbest, kapatmak yalnız hesap sahibine açıktır (403 `POS_REFUND_RULE_OWNER`). Eşiği gevşetme ve onay verenin PIN'i için yukarıdaki korumalar bu ayar açıkken de geçerlidir. Geçmişe `pos.payment_void_approval_on` ve `pos.payment_void_approval_off` yazılır.
- Ayar kapalıyken, iade kuralı kapalıyken ya da toplam sınırın altındayken ödeme silme eskisi gibidir. Gün sonu ve raporlar değişmez.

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

38. aşamanın şüpheli işlem kuralları (iptal, yüksek indirim) POS satışında da tetiklenir; yazma yolu aynı. Bildirim adisyon kapandığında ya da iptal edildiğinde, indirim ve ikramda adisyon başına bir kez gider (`docs/asama-37.md`).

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
| `PUT /pos/ops/rules` | onay kuralları; `refundSecondApproval` ve `paymentVoidApproval` (isteğe bağlı, yalnız işletme geneli) |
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
- "Promosyonlar" sayfası:
  - liste: "şu an etkin" durumu ve özet ("Hafta içi 17:00–19:00, İçecekler %20");
  - düzenleyici: Kapsam, Koşul, Zaman, Etki ve Öncelik bölümleri;
  - hazır şablonlar: Happy hour, Süreli indirim, Kampanya, 3 al 2 öde.
- Satış ekranında promosyon rozeti, "Promosyon" satırı ve "Neden bu indirim?" listesi.
- Ayarlarda "İşlemler" grubu (açıklama zorunlulukları).
- Ürün düzenleyicisinde "Açık fiyatlı ürün".

## Kardo karşılaştırması

| Konu | Kardo (kayıt) | Bizde |
| --- | --- | --- |
| Sebep ve açıklama | Not bayrakları (treat/cancel/wasted/price_change) var, varsayılan kapalı. Onay kapısı açık türde her işlemde sebep soruluyor (`K pos/14:95`, `K kod/A:82-105`); kapı kapalıyken ve yetkili personelde sorulmuyor (`pos/12`). | Sebep her işlemde listeden seçilir (kapıdan bağımsız): ayarlanabilir liste, "Diğer" açıklama ister. Açıklama zorunluluğu altı işlemde ayrı ayrı. |
| Yetki | 15+ bayrak, varsayılanları tutarsız; taşıma/birleştirme/ürün taşıma bayrağı yoksa izinli (`K pos/14:72`, `K kod/C:206`). | Tutarlı yetki listesi, varsayılan kapalı; hazır rollerde açıkça verilir. Ayrıca rol başına tutar/yüzde/adet limitleri; limit aşınca onay. |
| Onay | 7 tür (`item_cancel, receipt_cancel, treat, price_change, payment_removal, waste, discount`; iade `payment_removal` içinde, `K kod/B:83`) × eşik. Yerinde PIN kararı var. **Süre aşımı yok** (`K pos/14:39`). Geri almalar kapı dışında (`K pos/14:38`). | Aynı 7 tür + ayrı iade kuralı; aynı eşik anlamı (≥, 0 = her zaman; kaynak `KK yeni-panel/03`). Yerinde PIN onayı, onay kaydı, PIN kilidi ve hatalı PIN kaydı. Uzaktan talepte süre aşımı ve iptal POS-10'da. |
| Ödenmiş adisyon | Ödenmiş kalem ödeme silinmeden kaldırılamıyor (`K kod/A:88`). Ödenmemiş kalemli adisyon "Emin misiniz?" ile siliniyor (`pos/12`). | Ödemesi alınmış adisyon iptal edilemez, birleştirilemez; yalnız iade (POS-5). Kayda geçmiş adisyonun iptali sebep, yetki ve kurala tabi; satış kaydında ürünleriyle "iptal" olarak kalır. |
| İndirim | Kalem: birim/yüzde/ön tanımlı; oran 0 ile kapısız kaldırılıyor, "Onay iste" kipinde kaldırılamıyor. Adisyon indirimi ayrı uçla kaldırılıyor. İstemcide %>100 ve tutar>toplam denetimi yok (`K kod/A:94-98`). | Tanımlı türün kapsamı (kalem/adisyon/ikisi), izinli oranlar, "yalnız tanımlı". Sunucuda sınır denetimi. Kaldırma yetki veya yerinde onayla mümkün. Eski değer olay günlüğünde. Adisyon indirimi kalem indiriminden sonra. |
| Taşıma ve birleştirme | Masa taşıma yalnız boş masaya, birleştirme yalnız dolu masaya, kalem taşıma ikisine de (`K pos/14:88`). İki adisyonda sadakat kartı varsa birleştirme 422 (`K kod/A:111`). Geri alma yok. | Aynı kurallar (dolu masaya taşımada birleştirme önerisi). Onay özeti + 30 dk geri alma. Kısmi adetle ürün taşıma, boş masada yeni adisyon. Kilitlenmesiz eşzamanlılık; hedef kirası saygı görür. |
| Zayi | Ayrı işlem ve yetki; geri alma yok (`K kod/A:91`). | Ayrı işlem ve yetki. Stokta reçeteyle zayi hareketi; satış kaydında zayi işaretli silinen kalem. |
| Servis ücreti (kuver) | Sabit / Yüzde / Müşteri başı; kişi başında kişi sayısı soruluyor (`K kod/A:100`). Kaldırma kapı dışında. | Aynı türler; sipariş türüne göre otomatik. Kişi sayısı yoksa 1 sayılır ve ekranda uyarı (POS-4b'den beri kişi sayısı sorulur, yoksa ücret 0). Kaldırma indirim yetkisi ve kuralına tabi. |
| Açık fiyat | Panelde anahtar var, ek alan açmıyor (`KK 01:70`). | Ürün başına açık fiyat; satışta önerilen fiyatla sorulur. |
| Promosyon | Zamanlı indirim, happy hour ve kampanya ayrı ekranlar (`K pos/13`); happy hour satış indiriminin üzerine yazıyor (`K kod/A:51`); öncelik kuralı yok. | Tek motor: koşul + zaman (gece yarısını aşan aralık) + etki (yüzde, tutar, sabit fiyat, X al Y öde; kalem ya da adisyon) + öncelik ve birleştirilebilirlik. Elle indirimli kaleme uygulanmaz. Adisyonda "neden uygulandı / neden uygulanmadı" açıklaması. |
| Günlük ve rapor | Silinen ürün, fiyat değişikliği, indirim, ikram, kuver ve masa özeti raporları (`K pos/13:52`). | İşlem günlüğü (değiştirilemez), onaylayan, şüpheli işaretleri, personel özeti; 38. aşama raporları. Kuver ve masa özeti raporları POS-8. |

Kayıtlardan çıkan, planda olmayan ve bu aşamaya eklenen maddeler:
- adet bazlı işlem (Kardo gruplu satırı tek tek açıyor; bizde kısmi adet seçimi);
- boş masaya ürün taşıyınca yeni adisyon;
- birleştirme hedefinde açık masa;
- indirim türlerinin arşivlenmesi;
- taslak kalemin onaydan muaf olması;
- onaycı muafiyeti (iade kuralı hariç);
- otomatik servis ücretinin sipariş türü.

"İkramlar ortalama hesap tutarına katılmasın" ayarı ve taşıma/birleştirme/iptal yazdırma POS-6 (yazdırma) ile ele alınacak.

## Varsayımlar

- **Kayda geçme:** mutfağa gönderim (POS-6) gelene kadar "kayda geçme" düzenleme kirasının bırakılmasıdır. Hızlı satışta ödeme alınana kadar kalemler taslaktır.
- **Onay kuralları işletme başına ve şube başına ezilebilir** (POS-4b). POS-4'te Kardo gibi yalnız işletme başınaydı. POS-4b'de `PosApprovalRule.branchId` eklendi: şube kuralı (kapalı olsa da) işletme kuralını ezer, `inherit` ile işletme kuralına dönülür (`docs/pos-4b.md`).
- **İkram limiti** liste değeriyle tartılır. Günlük limitler yapılan işlemlerin hepsini sayar, onaylı olanlar dahil.
- **Servis ücretinin KDV'si** kalemlerin KDV oranlarına paylaştırılır.
- **Birleştirmede kaynağın adisyon indirimi** taşınmaz (önce kaldırılmalı). Servis ücreti hedefin kuralıyla.
- **Promosyon motoru bu PR'da.** Plan "büyürse POS-4b ayrı PR" diyordu; görev yalnız `pos/03b-birlesim` ve `pos/04-islemler` dallarına yazmaya izin verdiği için motor aynı dalda yapıldı.
- **Promosyonun zamanı:** kalem promosyonu sipariş anına göre, adisyon promosyonu şimdiki zamana göre değerlendirilir. Ödeme ve iptalde donar.

### Promosyon motoru (`pos/promotions.ts`)

Kampanya, happy hour ve süreli indirim tek modeldir (`PosPromotion`). Tanımı şunlardan oluşur:
- **Kapsam:** ürün/kategori.
- **Tetik:** Kardo'nun "birincil ürün"ü; ürün/kategori ve en az adet.
- **Koşullar:** en az sepet tutarı, sipariş türü, şube, müşteri şartı.
- **Zaman:** tarih aralığı, haftanın günleri, günlük saat aralığı. Gece yarısını aşan aralık önceki günün programına aittir; saatler şubenin saat dilimindedir.
- **Etki:** yüzde, tutar, sabit fiyat, X al Y öde; kaleme ya da adisyona.
- **Öncelik ve birleştirilebilirlik.**

Uygulama:
- Promosyonlar önceliğe göre uygulanır; birleştirilemeyen ikincisi uygulanmaz.
- Her promosyon için "neden uygulandı / uygulanmadı" açıklaması adisyonda (`promotions`) görünür.
- Elle indirimli ya da ikram kalem promosyon almaz.
- Otomatik promosyon onay kuralına düşmez (Kardo'daki gibi).
- Fiyatlamada sıra: kalem promosyonu elle kalem indiriminden sonra, adisyon promosyonu elle adisyon indiriminden önce.
- Satış kaydında indirim olarak, promosyon adıyla yazılır.

Panel uçları: `GET/POST /pos/ops/promotions`, `PUT /pos/ops/promotions/:id` (arşivleme dahil). Liste "şu an etkin" bilgisini verir.

## Yapılmayanlar

Plandan ve `docs/pos-kardo-cizelge.md`'nin POS-4 bölümünden yapılmayanlar:

| Madde | Durum | Neden | Nerede kapanacak |
| --- | --- | --- | --- |
| Uzaktan onay talebi, talep listesi, bağlam kartı, medyan karar süresi, talepte süre aşımı ve iptal, onaycı başına bildirim kanalı | Kısmen kapandı (POS-4b) | Onay geçmişi sayfası (`/panel/satis-ekrani/onaylar`): süzgeçli liste, bağlam kartı, medyan karar süresi. Uzaktan talep, bekleyen talebe panelden karar, süre aşımı, iptal ve onaycı başına kanal kalan iş. | POS-10 |
| Ödeme silme ve iade onay kuralı | Kural kaydı hazır, uygulanmadı | Ödeme silme ve iade POS-5'te geliyor. | POS-5 |
| "Ödeme alabilir" kişi yetkisi (`POS_TAKE_PAYMENT`) | Yapılmadı | Ödeme yetkileri (`POS_PAYMENT_VOID`, `POS_PAYMENT_EDIT`, `POS_UNPAID`) planda POS-5 grubunda; şimdilik terminal rolü (sipariş terminali ödeme alamaz) ve `POS_SELL` geçerli. | POS-5 |
| Onay kuralının şube başına ezilmesi | Kapandı (POS-4b) | `PosApprovalRule.branchId`; şube kuralı işletme kuralını ezer, `inherit` ile dönülür. Onaycı yoksa kural kaydedilmez (422 `APPROVER_REQUIRED`). | — |
| "Son 30 günde kaç işlem onaya düşerdi" önizlemesi | Kapandı (POS-4b) | `POST /pos/ops/rules/preview`; panelde taslak değiştikçe fark ve en çok düşen personel. | — |
| Elle kampanya seçimi (Kardo "kampanya seçiniz") ve kupon | Kapandı (POS-4b) | `applyMode` `MANUAL`/`COUPON`, `APPLY_PROMOTION`/`REMOVE_PROMOTION`; satış ekranında "Kampanya / kupon" ve ürün eklerken "Kampanya seçiniz". Kupon QR'ı kalan iş. | QR: POS-7 |
| Promosyon: kullanım sayacı ve ciro etkisi, örnek sepet simülatörü, sürükle-bırak öncelik, bitişte otomatik özet, "başlamasına X saat" rozeti, yoğunluk haritasından saat seçimi | Kapandı (POS-4b) | `stats`, `usage`, `endSummary`, `POST …/simulate`, `PUT …/order`, `startsInMinutes`; düzenleyicide `/sales/breakdown` haritası. | — |
| İndirim türünde üst sınır, "not zorunlu" bayrağı, rol kısıtı, aktif/pasif, kullanım sayısı | Kapandı (POS-4b) | `maxAmount`, `noteRequired`, `roleIds` (rolü dışındaki kişi yerinde onaya düşer), `active`, son 30 gün `usage`; arşivden çıkarma. | — |
| Silmede 5 sn "Geri al", sağ tık / uzun basış menüsü, sürükle-bırak taşıma | Kapandı (POS-4b) | `UNDO_REMOVE` (15 sn, düğme 5 sn, Ctrl+Z); `useLongPress.ts` (500 ms, sağ tık, Shift+F10); masa planında sürükle-bırak taşıma ve birleştirme. | — |
| Zayi sebeplerinin stoktaki zayi sebepleriyle ortak listesi; zayi hareketine doğrudan adisyon bağı | Kapandı (POS-4b) | Zayi nedenleri `StockWasteReason`; `StockWaste.posTicketId/posTicketNumber/saleId`; stok zayi listesinde adisyon no. | — |
| İkram maliyetinin reçeteden raporu, fiyat değişikliğinin 7 günlük adet etkisi, "sebebe göre tutar" raporu | Kısmen kapandı (POS-4b) | İkram maliyeti kalemde, olayda ve işlem günlüğünde; fiyat değişiklikleri raporunda 7 günlük adet etkisi sütunu. Ayrı ikram ve sebep raporları kalan iş. | POS-8 |
| Taşıma/birleştirme/iptal fişi yazdırma, "ikramlar ortalamaya katılmasın" | Yapılmadı | Yazdırma ve gün sonu raporu. | POS-6, POS-8 |
| Hızlı satıştan masaya taşımanın geri alınması | Kapandı (POS-4b) | `UNDO_MOVE` adisyonu yeniden masasız hızlı satış yapar; geri alma ekran yeniden açılınca da 30 dk sunulur. | — |
| Kişi başı serviste kişi sayısının uygularken sorulması | Kapandı (POS-4b) | `SERVICE_CHARGE` `guestCount` ister (400 `POS_GUEST_COUNT_REQUIRED`); kişi sayısı yoksa ücret 0 ve `needsGuestCount`; terminalde kişi sayısı penceresi. | — |

## POS-5 için notlar

- **Toplam:** ödeme toplamı `pricingOf(t).total`. İndirim, ikram, promosyon ve servis ücreti sonrasıdır. Parçalı ödemede kalan tutar buradan hesaplanmalı. Tamamı ikram/indirimli adisyon 0 ₺ ile kapanır.
- **Ödenmiş adisyon:** `CANCEL_TICKET` ve `MERGE` ödemeli adisyonda 409 `POS_TICKET_PAID` döner. Kısmi ödeme gelince kalem taşıma (`MOVE_LINES`), kalem iptali ve birleştirme ödenmiş kalemi korumalı (Kardo: ödenmiş kalem ödeme silinmeden kaldırılamaz, `K kod/A:88`).
- **Onay kuralları:** `PAYMENT_DELETE` ve `REFUND` kuralları kayıtlı ve panelde düzenlenebilir. Uygulamak için `ticket-ops.ts` `gate()` çağrılmalı (`ACTION_PERMISSION` şimdilik `POS_VOID`; POS-5 yetkileri gelince değiştirilmeli).
- **Ödemeye geçiş şartı:** Kardo'da ödemeye geçmek için taslak kalem ve bekleyen marş kalmamalı (`K pos/14`). Bizde taslak, düzenleme oturumunun kalemidir (`sentAt`); POS-6 mutfağa gönderimle `sentAt`'ı doldurunca bu şart eklenebilir.
- **Satış kaydı:** satır `total` net, `grossTotal` brüt, `discountTotal` ve fiş `serviceCharge`, `treatTotal` yazılıyor. Ödeme silme `NormalizedPayment.removed` ile yansıtılabilir.
- **Bölme:** hesap bölmede indirim ve promosyon paylaşımı `pricing.ts` satır netinden (`PricedLine.net`) yapılmalı; kuruş kalanı son parçaya (`allocate`).

## Bilinen eksikler

- Ödeme silme ve iade onay kuralları POS-5'te uygulanacak; kural kaydı şimdiden tutuluyor.
- Uzaktan onay kanalları POS-10'da.
- Taşıma, birleştirme ve iptal fişinin yazdırılması POS-6'da.

## Testler

- **Birim:**
  - `pricing.spec.ts`: ikram, kalem/adisyon indirimi, paylaştırma, servis ücreti, KDV.
  - `ops-policy.spec.ts`: yetki, rol limiti, günlük limit, eşik, onaycı muafiyeti.
- **API e2e:**
  - `pos-ticket-ops.e2e-spec.ts` (17 senaryo): taslak/kayıtlı, iptal ve PIN yolları, zayi ve stok, açıklama zorunluluğu, ikram, rol limiti, tanımlı indirim, onay kuralı, günlük limit, fiyat ve açık fiyat, servis ücreti, adisyon iptali, PIN kilidi, işlem günlüğü, sebep listesi, değiştirilemez günlük.
  - `pos-merge-move.e2e-spec.ts` (6 senaryo): taşıma, eşzamanlı taşıma, birleştirme ve geri alma, kira, karşılıklı birleştirme, kalem taşıma.
- **Web:** satış ekranı ve panel bileşen testleri (bkz. PR açıklaması).
