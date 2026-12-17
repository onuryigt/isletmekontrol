# 02 · Mağaza operasyonları direktörlüğü

**Görev** — Siparişin hangi kanaldan geldiğini, kim tarafından hazırlandığını, kime teslim edildiğini ve nasıl tahsil edildiğini açıklayabilmek. Yoğun saatte bile her fiziksel teslimin ve her para hareketinin tek bir kayıtla eşleşmesini sağlamak.

**Karaali pilotunun sınırı** — Canlı işlemler GoPOS'ta kalır. Ekip ayrı cihazda örnek menü, kurgusal müşteri, deneme fişi ve test ödemesi kullanır. Gerçek mağazada ikinci bir otomatik kabul, yazıcı bağlantısı veya Caller ID eşlemesi açılmaz. Aşağıdaki süreler, başarı oranları ve görev dağılımı pilot önerisidir. Gerçek şube performansı henüz ölçülmedi.

## Kim hangi kararı verir?

Direktör, şube sorumlusuyla vardiya planını ve hangi kanalların deneneceğini belirler. Her çalışan yanlış şube, hatalı tutar, mahremiyet veya gıda güvenliği riski gördüğünde ilgili işlemi durdurabilir. Vardiya sorumlusu olayı sahiplenir ve zaman çizelgesini tutar. Teknik destek cihaz durumunu, finans para hareketini, mutfak sorumlusu fiziksel üretimi doğrular. Birim yöneticiliği yazılımda ek izin vermez. Her işlem kişisel oturum ve tanımlı şube yetkisiyle yapılır.

| Alt ekip | Vardiyada kendi kararı | Üst onay veya zorunlu devir |
|---|---|---|
| Kasa ve tahsilat | Açılış sayımı, ödeme türü seçimi, onaylı kural içinde hesap bölme, sonuç kontrolü | İptal, iade, indirim sınırı ve kasa farkı için yetkili onaycı. Banka sonucu belirsizse finans |
| Salon ve garson | Masa, kişi sayısı, porsiyon, not ve ürün teyidi. Gönderim öncesi düzeltme | Mutfağa ulaşmış değişiklikte istasyon teyidi. Açık hesap devrinde iki çalışanın karşılıklı kontrolü |
| Mutfak ve KDS | İstasyon sırası, üretim başlangıcı, hazırlık tamamlanınca hazır işareti | Tekrarlanan fiş, yanlış istasyon veya alerjen şüphesinde üretimi durdurup şefle doğrulama |
| Paket ve kurye | Paket içeriği, ödeme işareti, teslim alan ve teslim zamanı kontrolü | Teslim edilemeyen paket veya tahsilat farkı vardiya sorumlusuna. Harici iptal kanalla doğrulanır |
| Menü ve stok | Fiziksel sayım, ürün tükenmesi bildirimi, izin varsa geçici satış durdurma | Ortak menü fiyatını ürün sorumlusu, KDV'yi finans, reçete ve porsiyonu şef onaylar |
| Saha ekipmanı | Kâğıt, bağlantı, ses, güç, test baskısı, yedek cihaz kontrolü | Eşleme değişikliği yetkili yöneticiye, kart ve mali cihaz arızası yetkili servise gider |

## Vardiya provası

1. **Açılış.** Şube ve iş günü, terminal, personel rolü, önceki vardiyadan bekleyenler ve başlangıç nakdi birlikte kontrol edilir. Önceki raporun saatini kaydedin. Bir kasa sürüm raporunun gelmesi yazıcının çalıştığını kanıtlamaz. Mutfakta ve kasada ayrı deneme çıktısı alın.
2. **Salon.** Garson aynı masaya iki farklı porsiyon ve bir ürün notu girer. Kasiyer aynı masada işlem yapmaya çalışır. İkinci cihazın değişiklikleri sessizce ezemediği doğrulanır. Mutfak ürün, miktar ve notu yüksek sesle teyit eder. Ardından bir kalem iptal edilir ve şef değişikliği doğrular.
3. **Paket.** İlk turda kurye atama ve zorunlu süre seçimi kapalıdır. Ürün doğrudan sepete girer, gerekirse satırdan not açılır. İkinci turda şubenin kendi kuryesi için atama açılır. Hazır paket, teslim alan, teslim sonucu ve kapıda kalan tutar eşleştirilir. Gel-al siparişi kurye beklememelidir. Platformda ödenmiş tutar tekrar istenmez.
4. **Stok.** Bir porsiyon ve bir ekstra malzeme için reçete miktarını kaydedin. Satıştan sonraki hareketi gram ve adet bazında karşılaştırın. İadede mutfak ürünün fiziksel olarak geri dönüp dönmediğini bildirir. Tüketilmiş ürünü stokta yeniden kullanılabilir göstermeyin.
5. **Kapanış.** Fiziksel nakdi ikinci çalışanla sayın. Beklenen nakit = açılış + nakit tahsilat + belgeli giriş − nakit iade − belgeli çıkış. Kurye parası kasaya teslim edilene kadar ayrı izlenir. Kart tutarını cihaz raporuyla, platform alacağını kanal dökümüyle karşılaştırın. Farkları birbirine mahsup etmeyin. Açık adisyon, aktarılmamış işlem ve belirsiz ödeme için sorumlu ve takip saati belirleyin.

## Bağlantı kesildiğinde

**Prova senaryosu.** İki test terminali aynı şubede açıkken yalnız A'nın internetini kesin. A'da açık adisyona bir ürün ekleyin. Çevrimdışı nakit izni ve açık kasa varsa örnek nakdi alın. Kuyruk sayısını yazın. B'de aynı adisyona farklı bir ürün ekleyerek çakışma oluşturun. Ayrı bir hesapta çevrimdışı nakit kapalıyken ödeme alınamadığını da sınayın.

- **Kesinti sürerken** her masanın tek sorumlusu olsun. Çevrimdışı kart çekimine geçmeyin. Kalıcı kayıt güvenceye alınamıyorsa işlemi durdurun. Mutfakta iletişim yoksa şef sipariş numarasını tek bir kâğıt listede işaretler. Bu liste mutfak takibi içindir.
- **Bağlantı döndüğünde** aynı cihazdaki sıranın işlenmesini izleyin. Aynı işlem kimliği için tekrar yanıtı ikinci satış sayılmaz. Çakışan hesaptaki sunucu kalemleriyle fiziksel teslimi karşılaştırın. Atlanan komutları tamamlanmış saymayın. Alınmış nakdi müşteriden tekrar istemeyin.
- **Çıkış koşulu** iki cihaz aynı hesapta mutabık, her ürün doğru adetle kayıtlı, örnek nakit tek kez işlenmiş ve bekleyen işlem sıfır. Fark varsa vardiya sorumlusu ile finans tutarı incelemeye alır. Cihaz verisini temizlemeyin, uygulamayı kaldırmayın ve terminali yeniden eşlemeyin.

## Kriz yönetimi

| Belirti | İlk müdahale | Yeniden başlatma kanıtı |
|---|---|---|
| Kart işlemi zaman aşımına uğradı | Aynı tahsilatı kilitli tutun. Yeni işlem başlatmadan işlem kimliğini ve cihaz sonucunu kontrol edin | Finansın banka ve kasa kayıtlarını aynı tutar ve sonuçla eşleştirmesi |
| Yazıcı işi teslim belirsiz durumunda | Kâğıdı ve istasyondaki işi kontrol edin. Aynı fişi otomatik veya elle tekrar göndermeyin | Şefin üretim sayısı teyidi ve ayrı bir test işinin tek çıktı vermesi |
| Mutfak ekranı yenilenmiyor | Şef son görülen siparişi işaretler. Tek yedek listeye geçer | Eski ve yeni bekleyenlerin istasyon bazında karşılaştırılması |
| Aynı dış sipariş yeniden geldi | İlgili kanalı durdurun. Mağaza, dış sipariş numarası, tutar ve içeriği karşılaştırın | Tek kabul, tek üretim ve tek ödeme kaydının doğrulanması |
| Yanlış şubeye veri geldi | İlgili erişimi durdurun. Kişisel veriyi destek sohbetine taşımayın | Güvenlik ekibinin kapsam incelemesi ve ayrı şubelerle erişim testinin geçmesi |

Çift tahsilat, veri kaybı, yetkisiz erişim veya tüm kasaların durması kritik olaydır. İlk beş dakikada vardiya sorumlusu direktörü ve ilgili uzmanı çağırır. On beş dakikada bir etki ve sonraki karar saati bildirilir. Olay kaydına şube, iş günü, işlem kimliği, zaman, etki ve sorumlu yazılır. Şifre, kart verisi, telefon ve adres eklenmez. Pilot kesilirse test cihazları izole kalır. Canlı GoPOS'a deneme fişleri aktarılmaz. Ertesi iş gününde neden, düzeltme sahibi, son tarih ve tekrar testi kaydedilir.

## Ölçüm ve karar

İlk 30 gün her provada ham adetleri kaydedin. İş günü ve şube bazında ölçün. Yoğun saat ile sakin saati ayrı raporlayın. Payda sıfırsa sonuç “ölçülmedi” olur. Aşağıdaki eşikler pilot hedefidir.

| Gösterge | Hesap ve kanıt | Hedef ve sorumlu |
|---|---|---|
| Çift tahsilat | Birden fazla kesin tahsilatı olan tekil ödeme talebi sayısı. Planlı bölünmüş ödemeler ayrı taleptir | 0, finans her kapanışta |
| Kasa farkı | Her çekmece için mutlak değer(sayılan − beklenen), kuruş | Açıklanamayan fark 0, kasiyer |
| Sipariş iletim süresi | Gönderimden ilk doğru istasyon görünümüne saniyelerin yüzde 95'lik dilimi. Ulaşmayanlar ayrıca sayılır | Çevrimiçi en çok 5 sn, kayıp 0, mutfak |
| Kuyruk kurtarma | 100 × doğru ve bir kez sonuçlanan işlemler / kesintide kaydedilen tekil işlemler | %100, saha ekibi her kesinti sonrası |
| Paket doğruluğu | 100 × doğru içerik ve doğru tahsilatla teslim edilen paket / teslim edilen paket | En az %99, paket sorumlusu |
| Reçete farkı | Malzeme başına mutlak değer(ölçülen tüketim − reçeteden beklenen tüketim − kayıtlı fire) | Kontrollü provada 0, stok sorumlusu |
| Yardımsız kullanım | 100 × ilk siparişi yardımsız doğru tamamlayan yeni çalışan / ilk denemeye katılan çalışan | En az %90, salon sorumlusu |

## Depodaki karşılık ve saha hedefi

| Bugün incelenebilen kod | Sahada doğrulanacak koşul |
|---|---|
| [Çevrimdışı işlemler](../../apps/api/src/pos/offline.service.ts) ve [nakit testleri](../../apps/web/src/pages/pos/PosOfflinePayment.test.tsx) | Gerçek tablette uygulama yeniden açılınca kuyruk korunur ve çatışma çözülebilir |
| [İstasyon yönlendirmesi](../../apps/api/src/pos/kitchen/kitchen-routing.ts) ve [baskı durumları](../../apps/api/src/pos/printing/print-queue-machine.ts) | Seçilen yazıcı modeli, ağ kesintisi ve yedek istasyonda fiziksel adet kontrolü |
| [Paket geçişleri](../../apps/api/src/pos/delivery/workflow.ts) ve [köprü sözleşmesi](../../apps/api/src/pos/delivery/BRIDGE.md) | Her sağlayıcının yetkili test mağazasında kabul, iptal, tekrar bildirim ve mutabakat |
| [Seçenek reçeteleri](../../apps/api/src/pos/option-recipes.service.ts) ve [satış kaydı](../../apps/api/src/pos/sales-bridge.ts) | Şubenin porsiyon, fire, iade ve stok birimleriyle birebir karşılaştırma |
| [Kart sürücüleri](../../apps/api/src/pos/card-terminal-drivers.ts) | Yerleşik sürücüler test ve kapalı kip sunuyor. Gerçek banka ve mali cihaz onayı ayrıca gerekiyor |

## İlk 90 gün

- **1–30. gün** — Direktör görev dağılımını kesinleştirir. Şube sorumlusu cihaz listesini ve örnek ürünleri doğrular. Her rol ilk siparişini yardımsız dener. Çıktı, ölçüm tablosu ve açık risk listesidir.
- **31–60. gün** — Ekipler iki yoğun vardiya provasında bağlantı kesintisi, belirsiz ödeme, mükerrer paket ve yanlış istasyon senaryolarını uygular. Her riskin tekrar testi için bir kişi görevlendirilir.
- **61–90. gün** — En az üç ardışık provada kritik olay, kayıp işlem, mükerrer tahsilat ve açıklanamayan fark sıfır olmalıdır. Yetkili cihaz ve sağlayıcı testleri eksikse ilgili kanal kapalı kalır. Direktör, şube sorumlusu ve finans kanıtları birlikte değerlendirir. Canlıya geçiş ayrı işletme kararı gerektirir.

Şubeye özgü sınırlar ve aktarım kontrolü için [Karaali pilot planına](../pos-karaali-pilot.md) bakın.
