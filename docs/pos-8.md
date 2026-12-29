# POS-8 Kasa vardiyası ve gün sonu

## POS-8 ve POS-9 birleşim planı

1. D·E11, D·E15, E·P-15 ve E·S-07 kapsamında iki aşamanın şema, modül, hesap süzgeci, menü ve istemci kayıtlarını koru.
2. D·E11 ve E·S-07 için eşlenmemiş adisyonları göster. Gün sonunda şubenin iş günü ve net fiş tutarıyla ÖKC Z raporunu iste.
3. D·S5, D·E15 ve E·P-15 için sonucu gün sonuna kaydet. Cihaz sorununda kasayı kapatıp Z bekliyor uyarısı ver. Belge numarası ve kuruş farkını terminalde ve panelde göster.
4. Yetkiyi, hesap sınırını, tutar farkını, tekrar denemeyi ve ekranı sına.

## Uygulama planı

1. D·E14, D·S6, KP-78/117 için kasayı aç, önceki bırakılanı öner, kasiyeri devret, nedenli hareketleri ve POS-6 çekmece açılışlarını sırala. Nakit ve kapalı gün denetimini sunucuya koy.
2. D·E12, D·R8 için gideri ortak gider kaydına yaz, değişikliği ve silmeyi onayla, izini sakla.
3. D·E11, D·E15, D·S5, A·S-14, KP-37…39 için açık adisyon, bekleyen ödeme/iptal, tutar ve entegrasyon kontrolleri, kör sayım, bankalar, fark nedeni, panel kapanışı, Z, yazdırma ve PIN'e dönüşü bağla.
4. D·E13, D·S2/4/7, D·A1, D·R5…8, KP-115/116 için şube saatli X, on kart, süzgeçler, ödeme dökümü, işlem ve satış özetleri, uyuşmazlık takibi ve yetkileri tamamla.
5. C·P3-17, F·P-01, F·M-02, Y-6…9 ve Y-14 için açık hesap, uyarı, kanal, reçete ve mobil kapanış göstergelerini ekle.
6. Para kurallarını, hesap sınırını ve ekranları sına. Veritabanı testlerini yöneticiye bildir.

## Uygulanan akış ve karşılaştırma

Satış terminalinde menüden **Kasa ve vardiya**, **Giderler** veya **Gün sonu ve raporlar** açılır. Panelde yol `/panel/satis-ekrani/kasa`. Yönetici mobil ekranı aynı şube özetini kullanır. Göç `20270301001300_pos_8_kasa`, ayrılan aralık 1300–1399.

| Çizelge | Uygulama ve görünür fark | Denetim |
| --- | --- | --- |
| KP-78, KP-117, D·E14, D·S6 | Önceki bırakılan tutarı önerme, değişince uyarı, nakit seçilince açılış, gerekçeli para giriş ve çıkışı, ara çekim, kasiyer devri. Açılış, hareketler, POS-6 satışsız açılışları, X ve Z tek çizelgede. Kasiyer ve tarih seçilebilir. | `PosScreen.test.tsx`, `Drawer.test.tsx`, `pos-drawer-session.e2e-spec.ts` |
| D·E12, D·R8 | Kategoriye dokununca açıklama gelir. Tutar pozitif, açıklama zorunlu. Fiş fotoğrafı, oluşturan ve saat görünümü. POS kaynaklı ortak giderde düzeltme ve silme yönetici yetkisi veya yetkili PIN'i, gerekçe, onay ve hareket kaydı ister. Finans raporunda kasadan ödenen giderler ve Excel aynı kaydı kullanır. | `Drawer.test.tsx`, `pos-drawer-session.e2e-spec.ts`, `pos-day-end.e2e-spec.ts` |
| KP-37…39, D·E11, D·S5, A·S-14, Y-4 | Gider listeli tek kapanış akışı. Açık masa adları ve bekleyen işlem denetimi, 5 kuruştan 200 liraya kadar küpür veya toplam, ekran tuşları, banka satırları ve mobil beyan. Yöntem farkı gerekçesizse 422. Sayım kaydından sonra beklenen, sayılan ve fark gösterilir. Sunucuda oturum sona erer ve ekran en geç 10 saniyede PIN'e döner. | `rules.spec.ts`, `report.spec.ts`, `Drawer.test.tsx`, iki yeni e2e |
| KP-115, D·E13, D·S2, D·S7, D·A1 | Yetkili kasiyerde varsayılan X kendi vardiyasıdır. Şube saati, tarih, personel ve terminal süzgeçleri, 10 kart, açık listesine geçiş, kategori, ödeme yöntemi, paket platformu, kanal, saat ve personel dökümleri. Cari ve ikram için POS-5 ortalama ayarları uygulanır. Ödeme işlemleri CSV olarak indirilebilir. | `rules.spec.ts`, `report.spec.ts`, `Drawer.test.tsx`, `posPanel.test.tsx` |
| KP-115, D·R5…7 | Kişi başına servis ücreti, kuver ve saatlik kişi başı ciro, masa oturma ortalaması ve ilk renk eşiği, çalışan başına sepet, ürün, ikram, indirim ve zayi. İşlem türünden ikram maliyeti, fiyat değişikliği, iptal, kampanya ve kupon incelenir. Zayi ürün ve sebebe göre liste tutarından toplanır. Dönemsel ve ayrıntılı raporlar için mevcut satış raporları da geçerli. | `report.ts`, `report.spec.ts`, `Report.tsx` |
| KP-116, D·S4 | Fiş kalemi ve ödeme uyuşmazlıkları, şube sayaçları, eksik, fazla, inceleme bekleyen ve uzlaştırılan süzgeçleri, yetkili notu. POS kaynağında tolerans sıfır. Dış kasanın kendi eşiği geçerli. | `report.spec.ts`, `Panel.tsx` |
| D·E15 | X ve Z işletme raporları POS-6 REPORT şablonuna ve kuyruğuna gider. Satışsız açılış sayısı, tartılı ürün ve ödeme dökümü de fişte yer alır. Z ile satış günü kilitlenir. ÖKC Z yanıtı cihaz bazında, sayım farkından ayrı gösterilir. | `fiscal.ts`, `rules.spec.ts`, `pos-day-end.e2e-spec.ts` |
| C·P3-17, F·P-01, F·M-02, Y-6…9, Y-14, §7 maddeleri 21…25 | Panelde ve mobilde açık sayı, tutar, kalan ve en uzun açık adisyon. Panelde üç kanal, stok nabzında reçetesiz satırlar ve satış düşümüne bağlantı. Uzun açık, dört haftaya göre ikram oranı, sınırı geçen satışsız açılış ve kasa farkı dikkat listesinde. Mobilde Z, kasa farkı ve onay durumu. | `Drawer.test.tsx`, `drawer.test.tsx`, iki yeni e2e |

Kardo'nun POS kapanışında açık masa yalnızca uyarı verir, beklenen ile sayılan farkı gösterilmez ve küpürler 1–200 lira ile sınırlıdır (çizelge §6, K kod/B:152–160). D·E11–14 için yukarıdaki ilavelerle uygulama kapsamı bizde daha geniş. D·E15 için deneme cihazına komut gidiyor. Fiziksel cihazla sonuç karşılaştırılmadı. Canlı karşılaştırma, hız ölçümü ve mobil sonuç henüz doğrulanmadı.

## Kurallar ve varsayımlar

- Şube tek ortak kasayla başlar; yönetici yeni kasa ekleyebilir (`sozlesme/cok-kasa.md`). Bir kasanın aynı anda tek açılışı olur. Kasa sayıldıktan sonra aynı gün yeniden açılabilir ("Kasa ve gün"); personel değişiminde devir kaydı tutulur. Ödeme alabilen terminalde `POS_TAKE_PAYMENT` ile kasa açılır. Hareketleri ve kapanışı sorumlu kasiyer veya ödeme yetkili POS yöneticisi yapar. Çekmeceyi elle açmak için `POS_CASH_DRAWER`, X ve panel için `POS_REPORTS_VIEW`, şube kuralları ve uzlaştırma için `POS_MANAGE` gerekir.
- Gün şubenin saat diliminde, kesim saati varsa o saatte, yoksa geceye taşan çalışma düzeninde kapanış saatinde, diğer durumlarda 00.00'da başlar. Başlangıç dahil, bitiş hariçtir. Başlık son dakikayı gösterir. Tutarlar tam kuruştur.
- Açık adisyon, bekleyen ödeme, iade, cihaz iptali, uzaktan karar veya uygulanacak onay, teslim edilmemiş kurye nakdi gün sonunu durdurur. Yalnız kasa sayımında açık adisyon ve onay beklenmez. Açık adisyon günün süresi dolmadan devredilmez ("Açık adisyonun devri"). Entegrasyonsuz ödeme ve hatalı fişler inceleme uyarısıdır. POS-10c kararları kendi akışında sonuçlanır. Gider düzeltmesi için yerel POS-4 onayı kullanılır.
- Nakit, açılış ve net girişe para üstü ve nakit bahşiş düşülmüş satışlar ve nakit cari tahsilat eklenerek bulunur. Kasadan gider, başarılı nakit iade ve personele ödenen nakit dışı bahşiş düşülür. Kurye vardiyası bağlı teslimatın nakdi POS-7 ödemesinde bir kez sayılır. Kurye vardiya toplamı tekrar eklenmez. Kart ve mobilde tahsilat ve bahşiş beyana dahildir. Bir yöntemdeki açık diğerindeki fazlayla kapanmış olsa da gerekçe istenir.
- Z'nin fiş toplamı satış eksi iadedir. Ciro dışı kalemler ciro kartında düşülür. Giriş, avans, cari tahsilat ve bahşiş satış cirosunu büyütmez. Bankalar ayrı saklanır, beyan edilen kart bunların toplamıdır. Finans kalemlerinde mobil çevrimiçine eşlenir. Cari satış ve diğer ödeme önce panelde yönteme bağlanan, sonra adı ya da eşleşmesi tutan kaleme yazılır. Böyle bir kalem yoksa cari satış “Cari hesap”, diğer ödeme “Diğer” kaleminde durur, kalem gerekince açılır. Havale kalemine yalnız adında havale, EFT veya FAST sözcüğü geçen ödeme düşer. İade, ödemesinin (bankaya bağlıysa o bankanın) kaleminden düşer. POS özeti özgün türleri korur.
- Kasada sayılmayan türlerin (yemek kartı, çevrimiçi, cari, diğer) beyanı sistem tutarıyla doldurulur, toplam böylece tutar. Bu pay kapanış kaleminde `undeclared`, kapanışta ve listede `undeclaredTotal` alanındadır. Bütünü sayılmayan kalemin `diff` alanı boştur. Beyan sonradan değiştirilirse işaret kalkar. Eski kapanışlarda işaret yoktur, `undeclared` 0 gelir.
- X raporunun şube kapsamı, aralık verilmezse açık kasanın gününü okur; süresi dolan kasada da kapatılacak gün görünür.
- X yanıtı, gün sonu yanıtı ve kasa geçmişindeki `snapshot` `paymentBreakdown` taşır: tür ve ada göre brüt ile başarılı iade, bahşişsiz. Ödenmez, puan ve sadakat para alınmadığından girmez. Birimler karışıksa, iadenin birimi bilinmiyorsa veya kayıt eskiyse `null` gelir. Basılan raporda türlerin toplamı “Brüt toplam”dır. İade varsa altında iadeler ve “Net ödeme” yer alır.
- `CashClosing.systemSnapshot`, satırlar, `PosDayClose`, kasa oturumu, hareket ve isteğe bağlı yazdırma işi aynı işlemde kaydedilir. Finans modülü kapalıyken de POS kapanışı çalışır. Modül açılınca aynı kayıt görünür. Aynı gün için panelde önceden oluşturulmuş kapanışın üzerine yazılmaz. Finans onayı, düzenleme ve silme için sırasıyla `FINANCE_APPROVE`, `CASH_CLOSE_EDIT`, `CASH_CLOSE_DELETE` geçerlidir. Gerekçeli yeniden açma finans beyanını düzeltir, Z kilidini kaldırmaz.
- POS-3 tükendi işaretlerini gün sonunda temizleme ayarı ilk kurulumda kapalıdır. Açılırsa yalnız sınırsız süreli tükenme işaretleri ve sıfır kalanlar temizlenir. Uzun açık eşiği işletme ayarından gelir. Şube varsayılanları günde üç satışsız açılış, ikram oranında beş puan ve dört haftaya göre yüzde elli sapmadır.
- Hesap sınırında terminal anahtarı ve personel oturumu veya panel hesabı, şube kapsamı, sorgu süzgeci, ilişkiler ve PostgreSQL satır güvenliği birlikte uygulanır. Şube kilidi eşzamanlı tahsilatla kapanışı sıralar. Kasa gerektiren nakit ve kapalı iş gününde satış kuralları ortak ödeme, paket ve cari yazma yollarına veritabanında uygulanır.

## Gece yarısından sonra nakit

Kasa açık kaldığı sürece alınan para, takvim ne derse desin kasanın açıldığı iş gününe yazılır. Gün sonu o parayı sayar.

- **Süre.** Kasa, açılış gününden sonraki iş gününün sonuna kadar para alır. Gece yarısını aşan servis ve ertesi gün ilk kez giren kişi durmaz. Unutulan kasa en çok bir günü üstüne alır, haftayı yutmaz. Süre dolunca nakit satış, nakit iade, nakit cari tahsilat, giriş, çıkış ve yeni gider reddedilir. Devir ve gün sonu açık kalır. Kartlı satış sürer ve kendi iş gününe yazılır.
- **Günün aralığı.** Önceki günün bittiği yerde başlar, kasa takvim gününü aştıysa kapandığı anda biter (`covers_until`). Art arda günler ne çakışır ne boşluk bırakır. Z ve mali Z planı da kapanış anında biter; sonradan alınan mali Z yeni kasanın fişlerini saymaz. Aralığı `drawer/session-day.ts` (`dayWindow`), bir anın gününü veritabanında `pos_business_day` verir; ikisi aynı kuraldır (`pos-kasa-gunu.e2e-spec.ts`). Satışın iş günü (`sale_set_business_date`), adisyonun günü, cari tahsilat, X, Z, gün özeti ve finans kapanışı bunu kullanır. Kasa dün açılıp gece 02.00'de kapandıysa 02.00'den sonraki satış bugünündür.
- **Kapanmış gün.** Kapanan kasanın aralığına sonradan ödeme, tahsilat, iade ya da satış yazılmaz. Geç gelen çevrimdışı ödeme süren güne, süren kasaya düşer.
- **Açık adisyon.** Süresi dolan günün gün sonu açık adisyonu beklemez ("Açık adisyonun devri"); yoksa nakitle ödenecek masa ile gün sonu birbirini kilitlerdi. Adisyon açık kalır, kalanı sonraki kasada tahsil edilir, satış ödendiği güne yazılır. Önceden alınan kısım finans kapanışında ayrı görünür ("Günler arası adisyon tahsilatı"). Süre dolmadan açık adisyon gün sonunu eskisi gibi durdurur.
- **Kurye nakdi ve yoldaki paket.** Kuryenin topladığı ama devretmediği nakit, süresi dolan kasada da gün sonunu durdurur. Teslimat sürerken vardiya kapanmaz; tek istisna süresi dolan kasadır, çünkü orada paket nakitle teslim edilemez. `POST /pos/terminal/delivery/shift/close` toplanan nakdi eski vardiyayla devreder, bitmemiş paketleri kuryenin yeni açılan vardiyasına taşır ve yanıtta `movedDeliveries` verir. Paket açık adisyon olarak sonraki kasaya geçer, parası teslim edildiği güne ve o an açık kasaya yazılır. Üzerinde nakit olmayan kurye gün sonunu durdurmaz, vardiyası sürer. Panodaki `couriers[].canHandOver` devrin kabul edilip edilmeyeceğini söyler. İstekteki isteğe bağlı `shiftId` ve `expectedCash` (kuruş) ekranda onaylanan vardiya ve tutardır; uymazsa 409 `POS_COURIER_SHIFT_CHANGED` döner. Aynı devir yinelenirse aynı vardiya `alreadyClosed: true` ile döner, sonradan açılan vardiyaya dokunulmaz. Ödeme düzeltmesi ile kapanış aynı şube kilidini alır; kapanan vardiyanın nakdi düzeltmeyle değişmez. X ve panel raporunun kurye özetinde, süresi dolan kasa kapanmadan yapılan devir o kasanın gününde "Devredilen nakit" olarak görünür; devrin yapıldığı günün raporuna eklenmez.
- **Ret yanıtı.** 409 `DRAWER_REQUIRED`: `reason` `NOT_OPENED` (kasa açılmamış) ya da `EXPIRED` (süresi dolmuş, `businessDate` gününün gün sonu alınmalı). 409 `DAY_CLOSED`: `businessDate`. 409 `ALREADY_OPEN`: `businessDate`, `acceptsUntil`, `expired`, `cashier`. Çevrimdışı kuyrukta ek alanlar `error.details` içindedir.
- **Geçiş.** Göç `20270301192000_pos_gece_yarisi_nakit`. Göç anında süresi dolmuş kasalar takvim günüyle kalır. Yayın aralığında önceki sürüm kasayı takvim gününe göre sayıp kapatırsa sonraki günün satışları kendi gününe döner (`pos_till_recount`).

Kasa ve günün ayrılmasıyla birlikte:

- Yalnız sayılan kasa (`endDay: false`) gününü aştıysa `covers_until` o sayımda yazılır. Günün aralığı, o günün en geç biten kasasına göredir.
- Kasa süresi (`acceptsUntil`) paranın, günün süresi açık adisyonun sınırıdır. Kasa erken sayılınca kasa süresi kısalır, günün süresi kısalmaz.
- Çok kasada arama ayrıca kasaya göre daralmalı, bir gün son kasası kapanınca bitmelidir: `pos_previous_till`, `pos_business_day`, `sale_set_business_date` ve `dayWindow` birlikte değişir.

## Günler arası adisyon tahsilatı

Bir kısmı ödenmiş adisyon sonraki güne kalınca para alındığı günün kasasında, satış adisyonun kapandığı gündedir. Z ve sayım iki günde de tutar. Finans kapanışı aradaki tutarı `carriedCollections` alanında ayrı gösterir; `totalDiff` yalnız gerçek açık ya da fazladır. Ciro günü, KDV, Z toplamı ve sayılan nakit değişmez.

`carriedCollections: { total, open, earlier, tickets: [{ ticketId, number, open, earlier }] } | null`, tutarlar kuruş:

- `open`: o gün alınan, gün biterken açık kalan adisyonların tahsilatı. `earlier`: o gün kapanan adisyonların önceki günlerde alınmış tahsilatı. `total = open − earlier`.
- `totalDiff = declaredTotal − (system.total + carriedCollections.total)`. `system.total` ve `systemTotal` fiş toplamı olarak kalır. Kalemlerin `system` tutarı o gün alınan paradır.
- Örnek: 300 TL'lik adisyonun 100 TL'si ilk gün, 200 TL'si ikinci gün alındı. İlk gün `system.total` 0, `total` +100, fark 0. İkinci gün `system.total` 300, `total` −100, fark 0.
- Alan şuralardadır: `GET /finance/closings/form` (kökte ve `closing` içinde), `GET /finance/closings` satırları, `GET /finance/closings/:id`, kapanış kaydetme, onaylama ve yeniden açma yanıtları, `GET /finance/reports/daily/day` içindeki `closing`. Günler arası tahsilat yoksa ya da kişi sistem tutarını görmüyorsa null gelir. Gün sonu e-postasında ve onay bildiriminde "Günler arası adisyon tahsilatı" adıyla yazar.
- Ekran canlı farkı kendisi hesaplıyorsa `declaredTotal − form.system.total − (form.carriedCollections?.total ?? 0)` kullanmalı ve tutarı ayrı satırda göstermelidir.

Kurallar:

- Yalnız iki durum sayılır: aralıkta alınıp satışı sonraya kalan ve satışı aralıkta olup önceden alınan ödeme. Başka her uyuşmazlık farkta kalır. Adisyon birkaç kapanış açık kalırsa her gün yalnız kendi parasını gösterir.
- Bahşiş sayılmaz. Ödenmez, personel puanı ve sadakat fiş toplamından zaten düşülür. İade kendi gününün satışında ve ödemesindedir; ödeme burada brüt alınır.
- Satış ekranının kapanışı tutarı kapanış anında `CashClosing.systemSnapshot.carriedCollections` alanına yazar. Panelden girilen kapanışta (kasa açılmadan kart alınan gün, silinip yeniden girilen gün) taslakta o anki tutar okunur, gönderilince saklanır. Gönderilmiş kapanış yeniden kaydedilirse tutar yeniden hesaplanır; gönderildikten sonra alınan kısmi ödeme de sayılır. Karşılaştırılan veri elle ciroysa ya da o gün hiç satış yoksa hesaplanmaz.
- Daha önce saklanan kapanışta alan yoktur; farkı eskisi gibi okunur. Yayından önce kapanan günden kalan adisyon ilk günde eski farkı gösterir, kapandığı günde fark göstermez. Göç yoktur.
- Sayılmayan pay (`undeclaredTotal`) beyanın içindedir, ayrıca eklenip çıkarılmaz: `declaredTotal = system.total + carriedCollections.total + totalDiff` her ekranda tutar. Günlük rapordaki gün dökümünün `closing` alanı `systemTotal` ve `undeclaredTotal` da taşır. Pay 0 değilse kapanış formu, liste, gün dökümü ve gün sonu e-postası “Beyanın sayılmayan kısmı” satırını yazar.
- Önceki günün iadesi kalemi eksiye düşürebilir (banka, cari). Kapanış formu kayıttaki eksi tutarı gösterir ve aynen geri gönderir. Sistem tutarını gören kişi, kaleme sistemdekiyle aynı eksi tutarı da yazabilir: panelden girilen kapanışta ya da kalem yanlışlıkla 0 kaydedildiyse. Başka her eksi beyan ekranda da sunucuda da reddedilir. Satış ekranının tuş takımında banka ve mobil için ± tuşu vardır.
- Kapanış tek para birimlidir (işletmenin birimi); tutar o birimdedir.

## POS-9 bağlantısı ve sonraki aşamaya notlar

- `DrawerService.close` sayım denetiminden sonra aynı işlemde `FiscalEnd.close` üzerinden `FiscalService.zReport` çağırır. Kasaya özel bellek sürücüsü kaldırıldı. Mali belge, cihazın son Z numarası, `PosDayClose.fiscalZ` ve kasa oturumu birlikte kaydedilir. Göç `20270301001410_pos_9_gun_sonu`.
- Şubenin aynı iş günü ve aynı POS satış satırları kullanılır. İade asıl adisyonun cihazına yazılır. Beklenen tutar satış eksi iadedir. Başarılı mali fişler eksi mali iadelerle karşılaştırılır. ÖKC eksi POS farkı bir kuruş olsa da gösterilir. Eksik cihaz varken toplam fark hesaplanmaz. Kör sayımda yalnız eşlenmemiş adisyonun numarası ve gerekçesi gösterilir.
- **Varsayım** — Cihaz hatası veya meşgul cihaz kasayı açık bırakmaz. Kasa kapanır, satış kilidi ve PIN'e dönüş korunur. Başarı `OK`, cihaz hatası `ERROR`, meşgul cihaz, eksik eşleme veya yönetici yetkisi bekleyen kayıt `PENDING` olur. Son iki durumda ekranda “Z bekliyor” ve nedeni görünür. ÖKC bağlantısı kapalı ya da cihazı olmayan şubede, o gün mali belge de kesilmemişse sonuç `NOT_CONFIGURED` olur: Z beklenmez, fişte “Cihaz yok” yazar. Bu kayıt da eski cihazsız “Z bekliyor” kaydı da yeniden denenince aynı yansız sonucu alır. Ödeme, iade, cihaz iptali ve açık adisyon engelleri sürer.
- **Kasa ve gün sonu** panelinde rapor gören POS yöneticisi eksik Z'yi yeniden deneyebilir. Aynı şube kilidi kullanılır. İlk sayım, finans beyanı, iş günü aralığı ve başarılı cihaz belgeleri korunur. Güncel sonuç kasa oturumunda ve gün sonu kaydındadır. Finansın kapanış anındaki görüntüsü değişmez. Gerçek sağlayıcı işlem geri alınırsa cihazdaki sonucu uzlaştırmalı.

## Test sitesinde deneme

1. Deneme şubesinde POS ve satışları açın. POS-9 deneme cihazını ve ürünün KDV departmanını tanımlayın. İsteğe bağlı finansı ve POS-6 deneme yazıcısını etkinleştirin. Şube müdürüne rapor ve çekmece yetkisi verin.
2. Kasiyer PIN'i ile 20 TL tutarlı adisyon açın. Nakit seçilince açılışı 100 TL girin. Adisyon açıkken gün sonunun engellendiğini görün.
3. 50 TL alıp 30 TL para üstü verin. Kasadan 5 TL gider ve 10 TL gerekçeli ara çekim kaydedin. Gideri düzeltme ve silme denemesinde onay kontrolünü inceleyin.
4. Müdüre devredin. Müdür PIN'i ile X'te şube süzgecini seçin. Ciro 20 TL olmalı. Yazdırın, zaman çizelgesini ve kuyruğu açın.
5. Gün sonunda beklenen gösterilmeden 104 TL sayın. Gerekçesiz kayıt reddedilmeli. 105 TL olarak düzeltip 50 TL bırakın. Z ve PIN'e dönüşü kontrol edin. Aynı iş gününde yeni adisyon açılamamalı.
6. Panelde kasa özeti ve finans formunda fiş toplamı 20 TL, sayım 105 TL ve fark sıfır olmalı. Onaylayın. Yetkisiz ve gerekçesiz yeniden açma engellenmeli. Sonra yetkili ve gerekçeli açmayı deneyin.
7. Başka deneme şubesinde finans kapalıyken iki banka satırı, kurye nakdi, cari tahsilat ve iade ile tekrarlayın. Şubeler arası sayaçları ve ikinci hesaptan erişim engelini kontrol edin.

## Birleşim doğrulaması

`drawer/fiscal.spec.ts` iki cihaz, iade, bir kuruş farkı, tekrar, kesinti, yetki ve üretim engelini sınar. `Drawer.test.tsx` sayım öncesi uyarı ve kayıt sonrası Z sonuçlarını sınar. Birleşik koşuda 52 dosyada 472 birim testi, 36 dosyada 514 web testi geçti. E2e komutu [POS-9 doğrulamasında](pos-9.md#birleşim-doğrulaması).

## POS-8 ilk doğrulaması

- Prisma istemcisi üretildi. Yerel doğrulama için iki veritabanı adresi geçici olarak tanımlandı, `prisma validate` geçti. Doğrulama veritabanı açmaz.
- API'de 50 dosya, 447 test ve 11 kayıtlı çıktı geçti. Web'de 35 dosya ve 505 test geçti. İlk web koşusunda yeni durum isteği test sunucularında tanımsızdı. Üç satış senaryosunun test verisine açık kasa yanıtı ve kapalı kasa için ayrı senaryo eklendi.
- API ve web tip denetimi, web üretim derlemesi ve `git diff --check` geçti. Web testlerinde React güncelleme uyarıları, derlemede büyük dosya uyarısı var.

```sh
(cd apps/api && PRISMA_GENERATE_SKIP_AUTOINSTALL=true npm run prisma:generate)
(cd apps/api && APP_DATABASE_URL=postgresql://localhost/pos8 DATABASE_URL=postgresql://localhost/pos8 ../../node_modules/.bin/prisma validate)
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects unit --runTestsByPath $(rg --files src/pos src/finance src/overview -g '*.spec.ts'))
(cd apps/web && npx vitest run --maxWorkers=3 src/pages/pos src/pages/panel/pos src/pages/panel/finance/finance.test.tsx)
npm run typecheck
npm run build -w apps/web
git diff --check
```

## Yapılmayanlar

- ÖKC ve e-belge sağlayıcıları deneme kipinde. Fiziksel ÖKC, canlı banka, dış platform, yazıcı ve çekmeceye bağlanılmadı. Bu aşamada deneme sağlayıcıları ve mevcut kuyruk kullanılıyor. Gerçek kullanım için cihaz bağdaştırıcısı, yetkili servis bilgileri ve fiziksel doğrulama gerekli.
- PostgreSQL ve port isteyen e2e çalıştırılmadı. Göçün uygulanması, satır güvenliği, eşzamanlılık ve kasa kilidinin gerçek veritabanı davranışı yönetici ortamında doğrulanmalı. Mevcut `pos-drawer.e2e-spec.ts` POS-6 cihaz testleri olduğu için yeni dosyanın adı `pos-drawer-session.e2e-spec.ts`.
- Mobil bağımlılıklar bu klasörde kurulu değil. Yönetici ekranı ve bileşen testi yazıldı, çalıştırılamadı. Ağ ve kurulum gerektiren adım atılmadı.
- Test sitesinde süre ve dokunma sayısı ölçülmedi. 90 saniye giriş, iki dakika kapanış ve üç dokunuşla gider hedefleri doğrulanmış sonuçlar değil. Canlı hesap, dağıtım, tüm depo testleri ve dal işlemleri yöneticiye bırakıldı. İngilizce terminal seçeneğinde ana eylemler çevrildi. Bazı ayrıntı ve sunucu mesajları Türkçe kalır.

Yönetici, yalnızca silinip yeniden kurulabilen test veritabanına erişen `TEST_ADMIN_URL` tanımlı ortamda aşağıdaki ilk komutu çalıştırabilir. İkinci komut mobil bağımlılıkların bulunduğu ortam içindir.

```sh
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects db --runTestsByPath test/pos-drawer-session.e2e-spec.ts test/pos-day-end.e2e-spec.ts)
(cd apps/mobile && npx jest --watchman=false --runInBand __tests__/drawer.test.tsx)
```

Ortak test hazırlığı kasa gerektiren nakit işlemleri için yetkili ilk girişte şube kasasını açar. Yeni senaryolarda `startDrawer=false` ile açılışın kendisi sınanır. Birleştirme öncesinde POS testlerinin tamamını ve finans kapanışını da çalıştırın.

```sh
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects db --testPathPattern='test/(pos-|finance\.e2e)')
```

## POS-8 ilk aşamada değişen dosyalar

Toplam 60 dosya. 20 yeni, 40 güncellenen dosya var.

### API ve göç (29)

- [`apps/api/prisma/migrations/20270301001300_pos_8_kasa/migration.sql`](../apps/api/prisma/migrations/20270301001300_pos_8_kasa/migration.sql) (yeni)
- [`apps/api/prisma/schema.prisma`](../apps/api/prisma/schema.prisma)
- [`apps/api/src/access/permissions.ts`](../apps/api/src/access/permissions.ts)
- [`apps/api/src/access/role-templates.ts`](../apps/api/src/access/role-templates.ts)
- [`apps/api/src/db/tenant-filter.ts`](../apps/api/src/db/tenant-filter.ts)
- [`apps/api/src/finance/closings.service.ts`](../apps/api/src/finance/closings.service.ts)
- [`apps/api/src/finance/expenses.service.ts`](../apps/api/src/finance/expenses.service.ts)
- [`apps/api/src/finance/finance-common.ts`](../apps/api/src/finance/finance-common.ts)
- [`apps/api/src/finance/finance-reports.service.ts`](../apps/api/src/finance/finance-reports.service.ts)
- [`apps/api/src/finance/finance.dto.ts`](../apps/api/src/finance/finance.dto.ts)
- [`apps/api/src/finance/finance.spec.ts`](../apps/api/src/finance/finance.spec.ts)
- [`apps/api/src/finance/finance.ts`](../apps/api/src/finance/finance.ts)
- [`apps/api/src/modules/modules.ts`](../apps/api/src/modules/modules.ts)
- [`apps/api/src/overview/attention-extras.service.ts`](../apps/api/src/overview/attention-extras.service.ts)
- [`apps/api/src/overview/attention.ts`](../apps/api/src/overview/attention.ts)
- [`apps/api/src/pos/drawer/drawer.controller.ts`](../apps/api/src/pos/drawer/drawer.controller.ts) (yeni)
- [`apps/api/src/pos/drawer/drawer.dto.ts`](../apps/api/src/pos/drawer/drawer.dto.ts) (yeni)
- [`apps/api/src/pos/drawer/drawer.service.ts`](../apps/api/src/pos/drawer/drawer.service.ts) (yeni)
- [`apps/api/src/pos/drawer/finance.ts`](../apps/api/src/pos/drawer/finance.ts) (yeni)
- [`apps/api/src/pos/drawer/fiscal.ts`](../apps/api/src/pos/drawer/fiscal.ts) (yeni)
- [`apps/api/src/pos/drawer/report.spec.ts`](../apps/api/src/pos/drawer/report.spec.ts) (yeni)
- [`apps/api/src/pos/drawer/report.ts`](../apps/api/src/pos/drawer/report.ts) (yeni)
- [`apps/api/src/pos/drawer/rules.spec.ts`](../apps/api/src/pos/drawer/rules.spec.ts) (yeni)
- [`apps/api/src/pos/drawer/rules.ts`](../apps/api/src/pos/drawer/rules.ts) (yeni)
- [`apps/api/src/pos/pos.parts.ts`](../apps/api/src/pos/pos.parts.ts)
- [`apps/api/test/pos-day-end.e2e-spec.ts`](../apps/api/test/pos-day-end.e2e-spec.ts) (yeni)
- [`apps/api/test/pos-drawer-session.e2e-spec.ts`](../apps/api/test/pos-drawer-session.e2e-spec.ts) (yeni)
- [`apps/api/test/pos-helpers.ts`](../apps/api/test/pos-helpers.ts)
- [`apps/api/test/pos5-kit.ts`](../apps/api/test/pos5-kit.ts)

### Web (24)

- [`apps/web/src/api/types.ts`](../apps/web/src/api/types.ts)
- [`apps/web/src/lib/attention.ts`](../apps/web/src/lib/attention.ts)
- [`apps/web/src/lib/finance.ts`](../apps/web/src/lib/finance.ts)
- [`apps/web/src/lib/modules.ts`](../apps/web/src/lib/modules.ts)
- [`apps/web/src/lib/permissions.ts`](../apps/web/src/lib/permissions.ts)
- [`apps/web/src/pages/panel/finance/CashClosingPage.tsx`](../apps/web/src/pages/panel/finance/CashClosingPage.tsx)
- [`apps/web/src/pages/panel/finance/ClosingFormDialog.tsx`](../apps/web/src/pages/panel/finance/ClosingFormDialog.tsx)
- [`apps/web/src/pages/panel/finance/ExpensesPage.tsx`](../apps/web/src/pages/panel/finance/ExpensesPage.tsx)
- [`apps/web/src/pages/panel/pano/PanoSection.tsx`](../apps/web/src/pages/panel/pano/PanoSection.tsx)
- [`apps/web/src/pages/panel/pos/posNav.tsx`](../apps/web/src/pages/panel/pos/posNav.tsx)
- [`apps/web/src/pages/panel/pos/posPanel.test.tsx`](../apps/web/src/pages/panel/pos/posPanel.test.tsx)
- [`apps/web/src/pages/pos/PosD1a.test.tsx`](../apps/web/src/pages/pos/PosD1a.test.tsx)
- [`apps/web/src/pages/pos/PosScreen.test.tsx`](../apps/web/src/pages/pos/PosScreen.test.tsx)
- [`apps/web/src/pages/pos/PosShell.tsx`](../apps/web/src/pages/pos/PosShell.tsx)
- [`apps/web/src/pages/pos/TerminalApp.tsx`](../apps/web/src/pages/pos/TerminalApp.tsx)
- [`apps/web/src/pages/pos/drawer/Drawer.test.tsx`](../apps/web/src/pages/pos/drawer/Drawer.test.tsx) (yeni)
- [`apps/web/src/pages/pos/drawer/Drawer.tsx`](../apps/web/src/pages/pos/drawer/Drawer.tsx) (yeni)
- [`apps/web/src/pages/pos/drawer/Panel.tsx`](../apps/web/src/pages/pos/drawer/Panel.tsx) (yeni)
- [`apps/web/src/pages/pos/drawer/Report.tsx`](../apps/web/src/pages/pos/drawer/Report.tsx) (yeni)
- [`apps/web/src/pages/pos/drawer/types.ts`](../apps/web/src/pages/pos/drawer/types.ts) (yeni)
- [`apps/web/src/pages/pos/payment/PaymentScreen.test.tsx`](../apps/web/src/pages/pos/payment/PaymentScreen.test.tsx)
- [`apps/web/src/pages/pos/payment/usePayments.tsx`](../apps/web/src/pages/pos/payment/usePayments.tsx)
- [`apps/web/src/pages/pos/posApi.ts`](../apps/web/src/pages/pos/posApi.ts)
- [`apps/web/src/pages/pos/routes.tsx`](../apps/web/src/pages/pos/routes.tsx)

### Mobil (5)

- [`apps/mobile/__tests__/drawer.test.tsx`](../apps/mobile/__tests__/drawer.test.tsx) (yeni)
- [`apps/mobile/src/lib/permissions.ts`](../apps/mobile/src/lib/permissions.ts)
- [`apps/mobile/src/lib/queries.ts`](../apps/mobile/src/lib/queries.ts)
- [`apps/mobile/src/screens/manager/DrawerSummary.tsx`](../apps/mobile/src/screens/manager/DrawerSummary.tsx) (yeni)
- [`apps/mobile/src/screens/manager/ManagerHomeScreen.tsx`](../apps/mobile/src/screens/manager/ManagerHomeScreen.tsx)

### Belgeler (2)

- [`docs/pos-8.md`](../docs/pos-8.md) (yeni)
- [`docs/pos-devir.md`](../docs/pos-devir.md)

## Ürün satış listesi ve kurye özeti

`GET /pos/reports/x` yanıtında `applied`, `products` ve `couriers`; `GET /pos-admin/drawers/:id` yanıtında `stats.products` ve `stats.couriers` bulunur.

- Liste, cironun hesaplandığı fişlerden çıkar. `reconcile.difference` sıfır değilse gösterilir, gizlenmez.
- `POST /pos/reports/x/print` `clientRequestId` ile çalışır; aynı kimlik ikinci fiş bastırmaz.
- Bir fiş en çok 600 satırdır (`POS_REPORT_TOO_LONG`).
- Listeler gün sonu kapanışında (Z) hesaplanmaz.
- `sessionId` yalnız içeride kullanılır; çok kasa işinin 5. diliminden önce uçlarda açılmaz.

### Para birimi

- `products` ve `couriers` kendi `currency` ve `currencies` alanını taşır. Birim satışın saklanan kodudur; satış yoksa işletmenin bugünkü ayarıdır. İkisi farklı olabilir. Kurye nakdinin birimi, o nakdi oluşturan teslimatların satışından okunur.
- Tek birimde tutarlar olduğu gibidir, `currencyTotals` boş dizidir.
- Birden çok birimde `currency` null olur ve o listedeki bütün tutarlar null gelir: kategori, ürün, seçenek, `reconcile`, kurye satırı ve `couriers.totals`. Yalnız tek birimde satılan ürünün tutarı da null'dır, çünkü satırda birim yazmaz. Adet, kg, ikram, iade adedi, teslimat sayısı ve süre kalır. Ürün ve kategoriler ada göre sıralanır.
- Birim başına toplam `products.currencyTotals`, `couriers.totals.currencyTotals` ve raporun `currencyTotals` (birim başına ciro) alanındadır.
- Fişte işletme ya da satış lira dışındaysa bölüm başlığı birimi yazar, örneğin "Ürün satışları (EUR)". Karışık birimde X ve Z fişi adetleri, birim başına toplamı ve "Birden çok para birimi var, tutarlar toplanmaz." notunu basar. Toplanmış ciro, indirim, ikram, fiş toplamı ve ödeme tutarı basılmaz. Lira işletmenin fişi değişmez.
- Ödeme ve iptal, satışı bu aralıkta olmayan adisyona da ait olabilir (açık adisyona alınan parça ödeme gibi). Birimleri raporun `paymentCurrencies` ve `voidCurrencies` dizisindedir: adisyonun satışından, satış yoksa bugünkü ayardan okunur; kayıt yoksa dizi boştur. Fişte ödeme türleri, "Ödeme tutarı" ve "Ödenmez" ile "İptal ve iade tutarı" kendi birimiyle yazılır; o dizide birden çok birim varsa tutarı basılmaz, not yazılır. Ekran da `methods` toplamını yalnız `paymentCurrencies` tek birimse göstermelidir.
- Karışık X raporunun kasa hareketindeki tutarı 0 yazılır. Raporun kök toplamları (`revenue`, `receiptTotal`, `cards`, `categories`, `methods`, `staff` ve benzerleri) karışık birimde sayı olarak kalır; ekran bunların yerine `currencyTotals` göstermelidir.
- Z'nin sayım satırları (açılış, nakit, kart, fark) ve gün sonu kaydı sayı olarak kalır; fişte işletmenin bugünkü birimiyle yazılır.

## Ara sayım ve açık kalan kasa

Çok kasa sözleşmesinin 1. ve 2. dilimi. Tek kasalı şubede gün sonu, kapanış ve para hesabı değişmez. Göç: `20270301186000_pos_acik_kasa_uyarisi`.

### Ara sayım

`POST /pos/drawers/:id/spot-counts`, gövde `{"clientRequestId":"uuid","sessionId":"uuid","cash":152000,"note":"Öğlen sayımı"}`. `cash` yerine `denominations` gönderilebilir, ikisi birden gönderilemez.

- Kasayı açık kasanın kasiyeri ya da onay yetkisi olan kişi sayar. Başkası `403 SPOT_COUNT_NOT_ALLOWED`, açık kasa yoksa `409 DRAWER_REQUIRED` alır.
- `sessionId`, ekranda görünen `session.id` değeridir ve zorunludur. Kasa bu arada kapanıp yeniden açıldıysa sayım yazılmaz: `409 SPOT_COUNT_SESSION_CHANGED`. Daha önce kaydedilmiş isteğin tekrarı yine ilk kaydı döndürür.
- `GET /pos/day-end` içindeki `canSpotCount`, açık kasayı bu kişinin sayıp sayamayacağını söyler. Kasa açık değilse `false` olur.
- Beklenen tutar gün sonuyla aynı hesaptan çıkar. Vardiyası süren kuryenin teslimat nakdi beklenenden düşülür ve `courierOutside` alanında verilir.
- Kayıt `pos_cash_movements` tablosunda `COUNT` türüyle durur. Beklenen parayı ve gün sonunu değiştirmez. Aynı `clientRequestId` ilk kaydı döndürür.
- `expected`, `diff` ve `courierOutside` yalnız rapor yetkisi (`POS_REPORTS_VIEW`) olana verilir. Yetkisi olmayan `{"id","createdAt","cash","recorded":true}` alır; kasa durumundaki `spotCounts` satırlarında da bu alanlar yoktur, `timeline` boş kalır.
- İsteğe bağlı `counts` öteki ödeme türlerini de sayar (`CARD`, `MOBILE`, `MEAL_CARD`, `ONLINE`, `OTHER`). Beklenen, gün sonunun tür hesabıdır (bahşiş ve cari tahsilat dahil, iade düşülür). Satırlar `detail.counts` içinde `kind`, `expected`, `counted`, `diff` olarak saklanır; para beklenip sayılmayan tür `counted: null` kalır. Yetkisi olmayana yalnız kendi yazdığı sayılar döner, sayılmayan türün adı bile dönmez.
- Onay ayrı tablodadır: `pos_spot_count_decisions`, birincil anahtarı sayımın kimliğidir, bir sayıma tek karar yazılır. Karar `POS_APPROVE` ile `POS_REPORTS_VIEW` ister; sayan kişi ve sayım anındaki kasiyer karar veremez. Karar hiçbir tutarı ve gün sonunu değiştirmez. Ekran sözleşmesi: `docs/sozlesme/ara-sayim-turleri.md`.
- Panelde her vardiyanın `spotCounts` dizisi vardır. Geçmişte `COUNT` satırı sayılan parayı `amount`, farkı `diff` alanında taşır.

### Açık kalan kasa

- `overdue`: kasa önceki bir iş gününden açık. `GET /pos/drawers/status`, `GET /pos/day-end` (`session.overdue`, `session.openedMinutes`) ve panel vardiyalarında bulunur. Mobil yönetici bildirimi değişmedi; 6. dilimdedir.
- `GET /pos-admin/drawers` her şubeye `tills` ve `openTooLong` ekler. Kasa iş günü bitince ya da `drawer.maxOpenHours` dolunca hemen `alerts` içine `POS_TILL_OPEN` girer. Ana sayfanın dikkat satırı aynı türdedir (`data`: `count`, `names`, `hours`).
- `PUT /pos-admin/drawers/:branchId/rules` isteğe bağlı `maxOpenHours` alır (1–48, `null` kapatır). Gönderilmezse kayıtlı değer kalır. Başlangıçta kapalıdır.
- Bildirim, iş gününün bitişinden 60 dakika sonra ya da seçilen süre dolunca şubenin satış ekranı yöneticilerine bir kez gider. `pos_drawer_sessions.open_warned_at` ikinci bildirimi ve iki sunucunun aynı anda göndermesini engeller.
- Bildirim "Gider ve kasa" kategorisindedir. Kategori, finans modülü kapalı olsa da satış ekranı yöneticisinin (`POS_MANAGE`) bildirim ayarlarında görünür; kişi oradan kapatabilir.
- Zamanlayıcı `POS_TILL_WARN_INTERVAL_MINUTES` ile çalışır (kurulumda 5; 0 ya da boş kapatır). Kapalıyken yalnız bildirim gitmez, uyarı ekranda kalır.
- Kasa adı şimdilik her yerde "Ana kasa"dır. Kasa adları ve birden çok kasa sonraki dilimlerdedir.

## Günü yeniden açmak

Gün sonu erken alındıysa yönetici aynı iş günü içinde günü yeniden açar. Alınmış Z değişmez; sonraki satış ikinci bölüme yazılır ve ikinci gün sonu ayrı bir Z kaydı olur. Kod: `drawer/day-parts.ts`. Göç: `20270301278900_gun_sonu_bolumu`.

- `POST /pos/day-end/reopen`, gövde `{"reason","approval":{"membershipId","pin"}}`. `approval` yalnız isteyenin `POS_MANAGE` yetkisi yoksa gerekir; onaylayan kişide hem `POS_APPROVE` hem `POS_MANAGE` aranır. `expected: {"day","part"}` isteğe bağlıdır, ekranda görülen kapanışı taşır; arada iş günü değiştiyse ya da gün başka terminalden açılıp yeniden kapandıysa 409 `DAY_CHANGED` gelir ve hiçbir şey açılmaz. Yanıt `{"day","part":2,"reopenedAt"}`. Kasa sonra olağan `open` isteğiyle açılır.
- Ret: 422 `REASON_REQUIRED`; 403 `DAY_REOPEN_NOT_ALLOWED`, `POS_APPROVER_INVALID`, `POS_APPROVER_PIN_INVALID`; 423 `POS_PIN_LOCKED`; 409 `DAY_NOT_CLOSED`, `CLOSING_APPROVED`, `NEXT_DAY_STARTED`. Maliyet dönemi kapanmış ayda dönem kilidinin 409 yanıtı gelir. Aynı anda iki istekten biri geçer, öteki `DAY_NOT_CLOSED` alır.
- `GET /pos/day-end`: `canReopenDay`; yalnız o doğruyken `dayReopen: { day, part, needsApproval, approvers: [{ membershipId, name }] }` (varlığı `expected` desteğini gösterir, `day` ve `part` aynen `expected` olarak geri yollanır; `approvers` yalnız `needsApproval` doğruyken doludur); `reopened` (`part`, `at`, `by`, `reason`); `part`, açık kasanın, kapalı günde son gün sonunun, yeniden açılmış günde sıradaki bölümün numarasıdır. Panelde `days` bölüm başına bir satır verir. Kasa geçmişinde yeni tür: `DAY_REOPEN`.
- **Yeni bölümün tutarı** saat aralığından değil, bütün günün fişlerinden önceki bölümlerin Z tutarı düşülerek bulunur. Kesintide alınıp geç gelen satış kendi saatiyle ilk bölümün aralığına düşse de ikinci bölümde sayılır. `PosDayClose` satırlarının toplamı günün satışına eşittir. İlk bölümün fişi sonradan iade edilirse ikinci bölüm eksiye düşebilir.
- **Cihaz Z'si.** İkinci bölümün aralığı ilk gün sonunun anında başlar. İlk Z alınamadıysa aralığı o anda biter: sonradan yeniden denenince ikinci bölümün fişlerini almaz.
- **Finans kapanışı** gün açılınca `REOPENED` olur, ikinci gün sonunda bütün sayımlardan yeniden kurulur. Panelde elle yapılan düzeltme silinir; eski sayım ve beyanlar işlem kaydında (`pos.day_reopened`) durur. Ekran bunu önceden söylemelidir.
- **Kasa merkezi mutabakatı**: yeniden açılan gün ikinci gün sonuna kadar uyuşmazlık sayılmaz ve bildirim gitmez; `GET /pos-hub/day-closes` satırında `reopened: true` gelir. Ekran "sürüyor" göstermelidir.
- Yeniden açılan günün bölüm Z'leri panelden elle değiştirilemez ve silinemez (409 `DAY_CLOSE_PART`): sonraki bölüm öncekilerden düşülerek bulunur. Başka Z numarasıyla girilen rapor ayrı kayıttır.
- Kasa açılmadan da ikinci gün sonu alınabilir (yanlışlıkla açılan gün); o bölümün Z'si sıfırdır.
- **Denenmedi:** gerçek yazar kasanın aynı gün ikinci Z'yi nasıl karşıladığı.

## Nakit sınırı

İki ayrı sınır vardır, ikisi de işletme ya da şube için belirlenir ve başlangıçta kapalıdır. Kayıt yoksa hiçbir yanıt ve davranış değişmez. Ekran sözleşmesi: `docs/sozlesme/nakit-siniri.md`. Göç: `20270301200000_nakit_siniri`.

**Tek işlem sınırı** (`src/pos/cash-limit.ts`): kapalı, uyar ya da engelle.

- Adisyonda duran bütün nakit toplanır; ödemeyi bölmek sınırdan kaçırmaz. Sınıra eşit tutar geçer. Bahşiş, silinen ve geri verilen ödeme sayılmaz.
- Aynı kural nakit alan her yoldadır: satış ekranı, panel ödemesi, ödeme yönteminin nakde çevrilmesi ve cari tahsilat. Cari tahsilatta carinin o iş günündeki nakit tahsilatları toplanır.
- Bağlantı yokken ya da kuryenin kapıda aldığı para "engelle" seçiliyken de reddedilmez; `pos_cash_limit_breaches` tablosunda işaretlenir.
- Denetim adisyon ya da cari satırı kilitliyken yapılır: iki kasa sınırı birlikte aşamaz.

**Kasa sınırı** (`src/pos/drawer/till-cash.ts`): çekmecede olması gereken para, ara sayımın gösterdiği tutardır (kuryedeki nakit düşülür).

- Sınır aşılınca kasada, panelde ve ana sayfada uyarı görünür. Zamanlayıcı (açık kasa uyarısıyla aynı, `POS_TILL_WARN_INTERVAL_MINUTES`) şubenin `POS_MANAGE` yetkililerine bir bildirim yollar.
- `pos_till_cash_alerts` satırı sınırın aşıldığı dönemdir. Para çıkışı ya da gider parayı sınıra indirince satır aynı işlemde kapanır; sınır yeniden aşılırsa yeni satır açılır ve yeni bildirim gider.
- Kasiyer yalnız uyarıyı görür. Tutarlar `POS_REPORTS_VIEW` ister, bildirimde tutar yazmaz.

## Aynı isteğin tekrarı

`POST /pos/drawers/:id/open`, `POST /pos/drawers/:id/movements` ve `POST /pos/drawers/:id/expenses` isteğe bağlı `clientRequestId` (UUID) alır. Yanıtı kaybolan istek aynı kimlikle yeniden gönderilir; para ikinci kez yazılmaz. Göç yoktur.

- Eski sunucu bilmediği alanı `400` ile reddeder. Bu yüzden ekran `clientRequestId` alanını yalnız `GET /pos/day-end` (ve `GET /pos/drawers`) yanıtında `acceptsRequestId: true` gördüyse gönderir. Alan yoksa istek kimliksiz gider ve yanıtı kaybolursa kendiliğinden yinelenmez.
- `GET /pos/drawers/requests/:clientRequestId` isteğin sonucunu yalnız okur: `{"recorded":false}` ya da `{"recorded":true,"kind","amount","createdAt","sessionId"}`. `sessionId` kaydın yazıldığı kasa oturumudur, oturumsuz kayıtta `null` olur; açık kasanınkinden farklıysa ekran kaydın önceki kasaya yazıldığını söyler. Kasalar arası aktarımda `transfer: {drawerId, name, sessionId}` paranın gittiği kasayı söyler. Kasa kilidini bekler, yani o anda yazılan isteğin sonunu görür. Yalnız bu şubenin kaydını söyler; ödeme alamayan kişi ya da cihaz `403` alır. Ağda hâlâ bekleyen bir istek sonradan ulaşabilir: `false` gördükten sonra yeniden göndermek gerekiyorsa aynı kimlik kullanılır.
- Kimlik, `pos_cash_movements` satırının birincil anahtarı (`id`) olur. Aynı şubenin istekleri kasa kilidiyle sıraya girer; başka şube ya da hesap aynı kimliği kullanırsa birincil anahtar yazmayı reddeder ve giderle birlikte bütün işlem geri alınır. İsteğin içeriği satırın `detail.request` alanında durur, hiçbir yanıta girmez. Ara sayım da aynı kimlik alanını kullanır.
- İlk yanıt değişmedi: açılış kasa oturumu, hareket `{"ok":true}`, gider `{"id"}`. Hareket ve gider tekrarı aynı yanıta `"duplicate":true` ekler. Açılış tekrarı yalnız açılışta yazılan alanları verir: `{"id","drawerId","businessDate","opening","openedAt","duplicate":true}`; kasa bu arada sayılmışsa sayım ve fark yanıta girmez.
- Karşılaştırılan içerik: açılışın kasası ve tutarı; hareketin türü, kasası, tutarı (devirde yeni kasiyeri) ve nedeni; giderin işlemi (ekleme, düzeltme, silme), kasası, kimliği, tutarı, açıklaması, kategorisi ve düzeltmede gerekçesi. Metnin başındaki ve sonundaki boşluk sayılmaz. Onay kodu, `sessionId` ve sunucunun kullanmadığı alanlar (yeni giderde `reason`, silmede tutar ve kategori) karşılaştırılmaz.
- Aynı kimlik başka içerikle, başka türle, başka şubede ya da hesapta gelirse `409 REQUEST_ID_REUSED` döner. Yanıt eski kayda ait hiçbir bilgi taşımaz.
- Reddedilen istek (ör. `422 REASON_REQUIRED`, `409 DRAWER_REQUIRED`) kimliği tüketmez; düzeltilip aynı kimlikle gönderilebilir.
- Kimlik gönderilmezse her istek eskisi gibi ayrı kayıttır. Kimliksiz açılışın tekrarı `409 ALREADY_OPEN` alır; kasa bu arada sayılıp kapandıysa ve gün sürüyorsa kasayı yeniden açar.

Tekrarın geldiği anda durum değişmişse:

- Kasa ya da gün kapanmış, kasa yeniden açılmış: ilk yanıt döner. Kapanan sayıma da yeni açılan kasaya da bir şey yazılmaz. Açılışın tekrarı sayılmış kasayı eski tutarla yeniden açmaz; istemci kasa durumunu yeniler.
- Gider düzeltilmiş ya da silinmiş, para ters bir hareketle geri konmuş: ilk yanıt döner. Düzeltme geri alınmaz, silinen gider geri gelmez.
- Kasa devredilmiş ya da başka personel girmiş: bu şubede ve bu cihazda ödeme alabilen kişi ilk yanıtı alır; kayıt ilk gönderenin adıyla kalır. Kasanın kasiyeri olması gerekmez, çünkü devrin kendi tekrarı kasayı bırakan kişiden gelir. Ödeme yetkisi olmayan kişi olağan reddi alır, kimliğin kullanıldığını öğrenmez. Biten personel oturumuyla gelen istek `401` alır; yeniden girişten sonra aynı kimlikle gönderilir.
- Yan etki yinelenmez: ikinci onay kaydı, finans gideri ya da hareket satırı oluşmaz. Düzeltme ve silmenin tekrarında onay kodu yeniden denetlenmez. Bu uçlar çekmece açmaz ve fiş basmaz. Çekmece komutu (`POST /pos/drawer/open`) ayrı bir istektir ve kendi `clientRequestId` alanıyla yinelenir.
- Fiş fotoğrafı (`POST /pos/drawer-expenses/:id/photo`) tekrardan dönen `id` ile yüklenir. Kuralları değişmedi: aynı iş gününün açık kasası gerekir, silinmiş gidere yüklenmez. Gün kapandıysa fotoğrafı finans yetkisi olan kişi panelde gidere ekler. Fotoğraf yüklemenin kendisi kimlik almaz; yinelenirse aynı belge iki kez eklenir, para değişmez.

Ekran, kimliği taslak başına bir kez üretir ve kesin yanıt gelene kadar saklar. Başarıda ve taslak değişince yeni kimlik üretir. Yanıtı belirsiz kalan taslak değiştirilecekse önce kasa durumu yenilenmelidir.

Yayın: önceki sürüm bilinmeyen alanı `400` ile reddeder. Web `clientRequestId` göndermeye bütün API sunucuları bu sürüme geçtikten sonra başlamalıdır.

### İşlemin kasa oturumu

Eski ekrandan ya da geç gelen istek, o anda açık olan başka kasaya yazılmasın diye `POST /pos/drawers/:id/movements` (`IN`, `OUT`, `DROP`, `HANDOVER`) ve `POST /pos/drawers/:id/expenses` (ekleme, düzeltme, silme) isteğe bağlı `sessionId` (UUID) alır. Değer, işlemin girildiği ekranda görünen `session.id` alanıdır. Göç yoktur.

- Ekran alanı yalnız `GET /pos/day-end` (ve `GET /pos/drawers`) yanıtında `acceptsSessionId: true` gördüyse gönderir; eski sunucu bilmediği alanı `400` ile reddeder. Alan gönderilmezse ya da `null` ise denetim yapılmaz, istek eskisi gibi açık kasaya yazılır.
- Açık kasanın oturumu başkaysa `409 POS_DRAWER_SESSION_CHANGED` döner ve hiçbir şey yazılmaz. Denetim kasa kilidi altındadır. Kasa hiç açık değilse `409 DRAWER_REQUIRED` sürer.
- Sıra: kaydedilmiş isteğin tekrarı, açık kasa, ödeme yetkisi, kasa oturumu, kasiyerlik ("Önce kasayı devralın"), öteki kurallar. Ödeme yetkisi olmayan kişi kasanın değiştiğini öğrenmez. `sessionId` gönderen düzeltme ve silmede kasiyerliğe kadarki bütün denetimler onay kodundan önce yapılır; kasa kapanmış, değişmiş ya da başkasındaysa istek kod denemesi sayılmaz.
- Kaydedilmiş isteğin tekrarı, kasa sonradan değişmiş olsa da `duplicate: true` ile ilk yanıtı alır. `sessionId` bu yüzden "başka içerik" sayılmaz: yanıtı kaybolan isteği ekran yenilendikten sonra yeni oturumla (ya da oturumsuz) yinelerse yine aynı istektir. `REQUEST_ID_REUSED` dönseydi kaydedilmiş işlem elle ikinci kez girilebilirdi. Kayıt ilk yazıldığı kasada kalır.
- Reddedilen istek kimliği tüketmez. Kişi işlemi yeni kasa için onaylarsa aynı kimlik yeni `sessionId` ile gönderilebilir. Ekran bunu kendiliğinden yapmaz: para, kapanan kasanın sayımına girmiş olabilir.
- Devir kasa oturumunu değiştirmez; yalnız kasiyer değiştiyse bu hata dönmez.

`sessionId` almayan ve çekmecedeki parayı etkileyen öteki istekler, yazıldıkları anda açık olan kasaya girer:

- Adisyon komutları `PAY` ve `REFUND`: `clientOpId` ve adisyon sürümü ikinci kaydı engeller, kasa oturumuna bakılmaz. Geç gelen nakit ödeme ya da iade yeni kasaya yazılır.
- Panelden ve sabit giderden "kasadan nakit" gider: iş gününe yazılır, kasaya sayım sırasında bağlanır.

Kimlik almayan öteki kasa istekleri:

- `POST /pos/day-end`, `/pos/drawers/:id/close`, `/pos/day-end/finish`: `sessionId` ve gün denetimi ikinci sayımı ya da kapanışı engeller.

### Cari tahsilatın tekrarı

`POST /pos/accounts/:id/collect` aynı sözleşmeyle isteğe bağlı `clientRequestId` ve `sessionId` alır. Göç yoktur; alan göndermeyen istemcide hiçbir şey değişmez.

- `GET /pos/accounts` ve `GET /pos/accounts/:id` en üst düzeyde `acceptsRequestId`, `acceptsSessionId`, `branchId` (cihazın şubesi; yarım kalan isteği saklayan ekran kimliği şubeyle birlikte tutar) ve `drawerSessionId` (açık kasa oturumu, yoksa `null`) verir. Ekran alanları yalnız bunları gördüyse gönderir; `sessionId` değeri `drawerSessionId` alanından alınır.
- Kimlik, `pos_account_entries` tahsilat satırının birincil anahtarı olur. Kimlik `null` gelirse gönderilmemiş sayılır. İndirim ikinci bir satırdır ve aynı işlemde yazılır; tekrarda o da yinelenmez.
- Sıra: cari yönetme yetkisi (`POS_ACCOUNT_MANAGE`), kaydedilmiş isteğin tekrarı, cari hesabın açık olması, indirim yetkisi, carinin durumu, kasa oturumu, öteki kurallar. Tekrar; cari arşivlenmiş, borç kapanmış, indirim yetkisi alınmış ya da kasa kapanmış olsa da ilk sonucu `"duplicate":true` ile alır. `entry`, `discount` ve `net` ilk kayıttır (`entry.balanceAfter` o andaki bakiye); `account` carinin şimdiki durumudur.
- Karşılaştırılan içerik: cari, brüt tutar, indirim, yöntem ve not. Biri farklıysa ya da kimlik başka cari, şube, hesap ya da başka tür kayıtta kullanılmışsa `409 REQUEST_ID_REUSED` döner. `sessionId` içerik değildir.
- Açık kasa ekrandakinden farklıysa yöntem ne olursa olsun `409 POS_DRAWER_SESSION_CHANGED` döner. Kasa hiç açık değilse nakitte `409 DRAWER_REQUIRED` ya da `DAY_CLOSED`; nakit dışı yöntemde `sessionId` gönderildiyse `409 POS_DRAWER_SESSION_CHANGED`, gönderilmediyse tahsilat eskisi gibi kasasız yazılır. Kasa kapalı görünen ekran `sessionId` göndermez ya da `null` gönderir.
- `expectedBalance` (isteğe bağlı): ekranda görünen `account.balance`, borçta eksi. Cari satırı kilitliyken karşılaştırılır; bakiye bu arada değiştiyse hiçbir şey yazılmaz, `409 ACCOUNT_BALANCE_CHANGED` ve `expectedBalance`, `balance` döner. İki kasanın aynı borcu iki kez tahsil etmesini adisyon seçilmediğinde, açık borcu olmayan avansta ve eşleşmemiş eski harekette de önler. Ekran yeni bakiyeyi gösterip yeniden onay ister, kendiliğinden yinelemez. Reddedilen kimlik tükenmez; alan içerik sayılmaz, yazılmış isteğin tekrarı her durumda ilk sonucu alır. Yalnız kökte `acceptsExpectedBalance: true` görülürse gönderilir. Alanı göndermeyen eski istemci korunmaz.
- `GET /pos/accounts/requests/:clientRequestId` sonucu yalnız okur: `{"recorded":false}` ya da `{"recorded":true,"kind":"COLLECTION","partyId","amount","discount","net","method","createdAt","sessionId"}`. `amount` borçtan düşülen brüt tutardır, kasaya giren `net` alanıdır. Süren isteğin sonunu bekler. Başka şubenin kaydı `recorded:false` görünür. Kasa hareketlerinin uç noktasından ayrıdır, çünkü yetkisi başkadır.
- Kilit sırası: istek kimliği, cari satırı, paylaşılan kasa kilidi. Cariye yazılan adisyon ödemesi de cari satırından sonra kasa kilidini alır; sayım ve kasa açılışı cari satırına dokunmaz.

### Panelden ödemenin tekrarı

`POST /pos-admin/tickets/:id/payments` isteğe bağlı `clientRequestId` alır; değer ödeme komutunun `clientOpId` alanına yazılır. Önceden parça ödemenin tekrarı ikinci ödeme oluşturuyordu.

- Panel alanı yalnız adisyon yanıtında `panel.acceptsRequestId: true` gördüyse gönderir.
- Tekrar güncel adisyonu `{"ticket","duplicate":true}` ile alır; adisyon bu arada kapanmış ya da günün kasa kapanışı onaylanmış olsa da. Yöntem, tutar (tutarsız istek "kalanın tamamı" sayılır), not ya da adisyon farklıysa `409 REQUEST_ID_REUSED` döner.
- Sonradan silinen ödemenin tekrarı onu yeniden yazmaz.

## Kasa ve gün

Çok kasa sözleşmesinin 3. dilimi. Birden çok kasa ve kasalar arası aktarım: `sozlesme/cok-kasa.md`. "Kasayı kapat" bir açılışı sayar, "gün sonu" iş gününü kapatır; ikisi artık ayrı yapılabilir. Göçler: `20270301187000_pos_kasa_ve_gun` ve `20270301193000_pos_kasa_gun_birlesimi`.

Tek adımlı gün sonu değişmez: `endDay` gönderilmezse kasa sayılır, gün kapanır, hesap eskisi gibi gün aralığından yapılır. `pos-tek-kasa-altin` testi bu günün finans kapanışını, kalemlerini, Z kaydını ve yanıtını önceki kodda üretilmiş değerlerle karşılaştırır. O dosyadaki beklenen değerler ayrım öncesi koddan (`c97d978d`) gelir, yeni kodla yeniden üretilmez.

### Kayıtlar

- `pos_drawer_sessions`: aynı kasa aynı gün birden çok kez açılabilir, aynı anda tek açılışı olur.
- `pos_drawer_days`: kapanmış iş gününün satırı. `part` günün kaçıncı gün sonu olduğudur; `reopened_*` günü yeniden açanı tutar.
- `pos_ticket_payments`, `pos_refunds`, `pos_account_entries` ve `expenses` paranın sayıldığı açılışı `drawer_session_id` ile taşır. Açılış silinirse yalnız bu alan boşalır. Tamamlanmış iadenin öteki alanları değiştirilemez.

### Satış kapısı (`pos_check_drawer`)

Her adisyon, ödeme, iade ve cari tahsilatta sırayla:

1. Süren gün (para alabilen açık kasanın günü, yoksa takvim günü), kapanmış adisyonun kendi günü ya da paranın sayıldığı anın günü kapalıysa `DAY_CLOSED`. Açık adisyonun eski günü sayılmaz: gün bittikten sonra da ödenebilir. Gün satırı olmayan ama gün sonu kaydı taşıyan kapalı açılış da kapanmış gündür: yayın sırasında çalışan önceki sürüm gün satırı yazmaz. Eksik satırlar sunucu her açıldığında `pos_drawer_days_backfill()` ile tamamlanır.
2. Ödemenin türü, durumu ya da tutarı değişiyorsa ve açılışı sayılmışsa `TILL_CLOSED`.
3. Nakit için parayı alan cihazın kasası (cihaz yoksa Ana kasa) dün ya da bugün açılmış ve süresi dolmamış değilse `DRAWER_REQUIRED` (`NOT_OPENED` ya da `EXPIRED`).
4. Para kesinleşince (`SUCCESS`) açık olan açılışa yazılır. Kasa kapalıyken alınan kart boş kalır, aynı günün sonraki sayımı onu üstlenir. Böyle bir ödeme ertesi gün karttan mobile (ya da tersine) çevrilirse yine kendi gününde kalır; nakde çevrilirse o an açık olan kasaya yazılır.

Çok kasa göçü (279300) işlevi cihazın kasasına göre yeniden yazar. İşlevi 187000 ve 192000 göçleri de baştan yazar. Sunucu 192000'i önce almış olabilir; birleşik gövde bu yüzden en sondaki 193000 göçündedir. İki sırada da aynı şema ve aynı işlevler oluşur, yalnız `pos_drawer_sessions` sütunlarının fiziksel sırası farklıdır.

Cihaz iadesi banka onaylayınca yazılır. Gün o sırada kapalıysa iade durdurulmaz; sonraki sayıma girer ve `lateRefunds` alanında görünür.

Cihazsız alınan nakit dışı ödeme (panel, müşteri uygulaması) ve sağlayıcının tahsil ettiği çevrimiçi paket hiçbir kasaya girmez. Tek adımlı gün sonunda eskisi gibi o sayımın içindedir. Kasa ayrıca sayıldıysa `noTill` satırında gün toplamına katılır, beyanı sistem tutarına eşittir, kapanış kaleminde `undeclared` olarak görünür ve kasanın yeniden sayılmasını istemez. Böyle bir ödemenin kasadaki cihazdan yapılan iadesi de kasadan düşmez. İade birden çok ödemeye bölündüyse her parça parayı alan yerden düşer. Panelden alınan nakit sonradan karta çevrilirse o kasada aranmaz.

### Uçlar

- `POST /pos/day-end` ve `POST /pos/drawers/:id/close` isteğe bağlı `endDay` alır. `false` yalnız kasayı sayar: açık adisyon ve bekleyen onay durdurmaz; bekleyen ödeme, kuryedeki nakit ve gönderilmemiş çevrimdışı ödeme durdurur. Finans kapanışı ve Z oluşmaz.
- `POST /pos/day-end/finish`, gövde `{"businessDate":"2026-12-21","print":false,"offlineQueueAck":false,"offlineQueueSeen":[]}`; bütün alanlar isteğe bağlıdır. Kasa yeniden sayılmaz; günün sayımları birleşir. `businessDate` yalnız unutulan gün için gerekir. Bugünün günü bitince bu cihazdaki personel girişleri biter, tek adımlı gün sonundaki gibi yeniden giriş istenir. Unutulan gün bitince girişler sürer, bugünün kasası çalışmaya devam eder. Hatalar: `DAY_CLOSED`, `TILLS_OPEN` (`tills`), `NO_SESSION`, `UNCOUNTED_PAYMENTS` (`tills`: `count`, `amount`, `currencyTotals`) ve gün sonunun bilinen hataları.
- Gün sonu yanıtına `dayEnded`, `part`, `tills`, `unassignedExpenses`, `noTill`, `dayDifference`, `carriedTickets` ve `paymentBreakdown` eklenir; geç iade varsa `lateRefunds`. Yalnız kasa sayımının yanıtında `carriedTickets` yoktur; `paymentBreakdown` aynı biçimdedir ve yalnız sayılan kasanın parasını gösterir (açılışın `snapshot` kaydındaki değer).
- `tills` satırında ve `GET /pos/day-end` `session` içinde `previousCarryOver` (aynı kasada son sayımda bırakılan) ve `openingDifference` (açılış eksi bırakılan) vardır; önceki sayım yoksa ikisi de null. Fark yalnız gösterilir, hiçbir toplama girmez.
- Aynı iki alan `GET /pos-admin/drawers/:id` yanıtının `sessions` satırlarında da vardır. Finans kapanışının formu ve liste satırları `openingDifferences: [{ sessionId, name, openedBy, openedAt, previousCarryOver, opening, openingDifference }] | null` taşır: o gün bırakılandan farklı tutarla açılan kasalar, yoksa boş dizi; sistem tutarını göremeyen kişiye null. Kayda yazılmaz, `totalDiff` ve `dayDifference` değişmez.
- Gün sonu yanıtında sayılan tutar ve fark yalnız `POS_REPORTS_VIEW` yetkisi olana, kasanın kasiyerine ve o kasayı bu istekle sayana gider. Görülmeyen `tills` satırında yalnız `drawerId`, `name`, `sessionId`, `cashier` ve `share` kalır. Böyle bir satır varsa `countHidden: true` gelir ve günün `cash`, `banks`, `card`, `mobile`, `denominations`, `diff`, `totalDiff`, `note` ve `system` alanları gelmez, `z.note` boş gelir. Kayıt ve basılan Z fişi değişmez.
- Kasa geçmişinde `COUNT`, `TILL_CLOSE` ve `Z` satırları toplam farkı `diff` alanında taşır. Geçmiş yalnız rapor yetkisi olana gider.
- Unutulan günün gün sonu yanıtı kaybolursa ekran durumu yeniler: gün `unfinishedDays` içinde değilse ve o günün kasası yeniden açılmadıysa "<tarih> · Gün sonu alındı." yazar, değilse raporu kontrol ettirir.
- `GET /pos/day-end` şunları ekler: `drawer`, `part`, `tills`, `canFinishDay`, `finishBlock`, `unfinishedDays`, `carryOpenTicketDays`, `carriesOpenTickets`, `tillControl`. `tillControl.lateOffline`, cihaz saati bu açılıştan önce olan çevrimdışı ödemelerdir.
- `canCloseTill` ve `canFinalizeDay` yetkiyi söyler. `canCloseTill`: bu kişi bu cihazda açık kasayı kapatabilir; açık kasa yoksa `false`. `canFinalizeDay`: bu kişi bu cihazda gün sonu alabilir (ödeme yetkisi ve ödeme alan cihaz); açık kasa ya da engel olsa da değişmez, günün hazır olup olmadığını `canFinishDay` ve `finishBlock` söyler. Unutulan gün için de geçerlidir.
- `GET /pos-admin/mobile/notices` yanıtına, kasası sayılmış ama gün sonu alınmamış gün varsa `unfinishedDays` eklenir.

### Açık adisyonda ödeme iadesi

Kasası sayılmış ya da günü kapanmış ödeme silinemez ve düzeltilemez (`TILL_CLOSED`). Adisyon hâlâ açıksa ödeme `PAYMENT_RETURN` komutuyla iade edilir: `{"type":"PAYMENT_RETURN","paymentId":"…","reason":"Müşteri iade etti"}`. Panelde `POST /pos-admin/tickets/:id/payments/:paymentId/return`, gövde `{reason, reasonNote, approval?: {membershipId, pin}}`.

- Yetki, sebep listesi ve ikinci onay iadenin kuralıdır (`POS_REFUND`, `REFUND`); uzaktan onay da çalışır. Sınır, aynı satışın bugünkü iadeleri ve silinen alınmış ödemeleriyle birlikte tartılır (`docs/pos-4.md`, "Büyük iadede ikinci onay"). Uygulama ödemesinin iadesinde onay bir kez istenir ve iade belgesine yazılır. Aynı komut kimliği ya da aynı anda gelen iki istek parayı bir kez çıkarır.
- Ödeme `RETURNED` olur ve alındığı kasada kalır. Sayım, Z, kapanış toplamları ve o günün onaylı finans kapanışı değişmez; onaylı kapanış panelden iadeyi durdurmaz.
- Para bugünün iade belgesiyle (`pos_refunds.kind = 'OPEN_RETURN'`, `sale_id` boş, `lines` boş) o an açık olan kasadan çıkar. Adisyonun kalanı, kalem payları ve bölmesi düzelir; adisyon yeniden ödenebilir ya da iptal edilebilir. Fişin iade toplamına, ciroya ve muhasebe iade fişine girmez, mutfağa ve stoğa dokunmaz.
- Açık kasa yoksa `DRAWER_REQUIRED` ve "Önce kasayı başlatın"; açık kasanın süresi dolduysa aynı kod `EXPIRED` nedeni ve günüyle; bugünün günü kapandıysa `DAY_CLOSED`.
- Nakit ve elle onaylanan kart açık kasadan çıkar. Cihazdan alınan kart ya da QR önce cihazda iade edilir; yanıt gelene kadar ödeme `SUCCESS` kalır, adisyonda ödeme alınmaz (`POS_REFUND_PENDING`), cihaz reddederse hiçbir şey değişmez. Cari harcama hesaptan geri alınır, kasa istemez. Ödenmez, sadakat ve personel puanında kasadan para çıkmaz ve iade belgesi oluşmaz; puan geri verilir. Panelden iade edilen kart ve mobil ödeme hiçbir kasaya yazılmaz.
- Bahşiş iade edilmez; dağıtılmış sayılır ve sayıldığı günde kalır.
- İade raporunda satır, paranın çıktığı kasanın iş günündedir (`pos_business_day`); gece yarısından sonra süren kasada bu dünkü gündür. Panelde adisyonun iadeleri arasında da görünür. Sonradan kesilen fişin iptalini engellemez.
- Kasası sayılmamış ödeme iade edilmez, silinir (`POS_PAYMENT_VOIDABLE`). Adisyon yanıtında iade edilebilen ödeme `returnable: true` taşır.
- Finans kapanışında: önceki gün alınıp bugün iade edilen ödeme alındığı gün `open`, iade edildiği gün `earlier` satırındadır. Aynı gün alınıp iade edilen ödeme iz bırakmaz. İki günde de fark çıkmaz.
- Göç `20270301194000_pos_acik_adisyon_iadesi` yalnız `pos_cash_gate` tetikleyicisini değiştirir: iade edilen ödemenin durum değişikliği eski kasanın kapısından geçmez, para çıkışını `pos_refund_gate` denetler. 187000 gibi kısa kilit bekler.

### Açık adisyonun devri

Açık adisyon, o günün süresi dolana kadar gün sonunu durdurur (`OPEN_TICKETS`). Süre sonraki iş gününün sonudur ve günün bütün kasaları için aynıdır; kasanın ne zaman sayıldığına bakmaz.

- `carryOpenTicketDays`: `unfinishedDays` içinden süresi dolmuş günler, `["2026-12-20"]`. O gün için `finish` açık adisyonu beklemez. Açık adisyon olup olmadığını söylemez.
- `carriesOpenTickets`: yanıttaki `day` gününün süresi dolduysa `true`. Süresi dolan kasa hâlâ açıkken tek adımlı gün sonu adisyonları devreder. O gün için `finishBlock` artık `OPEN_TICKETS` olmaz. Öteki engeller (açık kasa, sonucu belirsiz ödeme, kurye nakdi, onay, sayılmamış ödeme) süre dolunca da sürer.
- Başarılı gün sonu `carriedTickets` ile devredilen adisyon sayısını döndürür. Adisyonlar açık kalır; kimlikleri Z hareketinin ayrıntısına yazılır.
- `overdue` yalnız uyarıdır, hiçbir işlemi durdurmaz.
- Karar kayıt anında, şube kasa kilidi altında yeniden verilir. Ekranın okuduğu durum değiştiyse 409 döner ve hiçbir şey yazılmaz.

### Görülen kuyruk

`offlineQueueAck` ile birlikte ekranda görünen liste de gönderilebilir (`POST /pos/day-end`, `/pos/drawers/:id/close`, `/pos/day-end/finish`):

`"offlineQueueSeen": [{ "terminalId": "…", "payments": 2, "amount": 5000 }]`

Değerler `control.offline.queues` ya da `tillControl.offline.queues` satırlarından gelir; satırdaki `name` ve `reportedAt` gönderilmez, fazla alan 400 alır. Kayıt anında listede olmayan cihaz ya da farklı sayı veya tutar varsa 409 `POS_OFFLINE_QUEUE_CHANGED` ve güncel `queues` döner, hiçbir şey yazılmaz. Kuyruğu boşalan cihaz engel olmaz. Liste onay yerine geçmez: kuyruk doluyken `offlineQueueAck` yoksa yine `POS_OFFLINE_QUEUE` döner. Alan gönderilmezse yalnız onaya bakılır.

### Günün toplamı

- Aynı kasa ikinci kez açılınca bir önceki sayımda bırakılan para iki kez toplanmaz: finans kapanışında açılış ve sayılan nakitten düşülür. `countedCash − openingFloat` bütün sayımların `sayılan − açılış` toplamına eşittir. Bırakılan para açılıştan fazlaysa en çok açılış kadar düşülür, çünkü finans kapanışında açılış eksi olamaz.
- `share` açılışın Z payıdır: adisyon ödemeleri, bahşiş ve cari tahsilat hariç, iadeler düşülmüş. Paylar ve `noTill` toplamı, fiş toplamı ile günler arası tahsilatın (`carriedCollections.total`) toplamına eşittir. Fişi başka günde kalan geç ödeme ya da geç iade varsa fark `dayDifference` satırındadır; kısmi ödenmiş adisyonun devri fark sayılmaz.
- Farklı para birimleri toplanmaz: `share`, `noTill` ve `lateRefunds` içinde birimler karışıksa tutarlar null gelir, birim başına toplam `currencyTotals` içindedir. Tek birim işletmenin birimi değilse tutar yazılır, birimi yine `currencyTotals` içindedir. `currencyTotals` boşsa tutar işletmenin birimindedir. Payların ve fişlerin birimi aynı değilse `dayDifference` null gelir. Çekmecedeki nakit bugünkü kuralla sayılır.
- Panelden sonradan girilen kasa gideri, sayım yapılmışsa hiçbir kasaya yazılmaz; `unassignedExpenses` olarak gün toplamından düşer ve günün nakit farkında görünür.
- Birden çok sayımda kapanışın banknot dökümü boştur. Sayımların ayrıntısı `systemSnapshot.tills` içindedir.

### Gün sonu alınmadan kalan gün

Kasa sayılmış, gün sonu alınmamışsa şube arşivlenemez, satış ekranı modülü kapatılamaz, aynı günün finans kapanışı panelden kaydedilemez.

Sayılmış kasanın gideri gün sonuna kadar değiştirilemez ve silinemez (`TILL_CLOSED`); sabit maliyet ödemesini, banka eşlemesini ya da faturayı geri almak da buna girer. Kural `expenses` tablosunun `pos_expense_till_gate` tetikleyicisindedir, yeni bir yazma yolu onu atlayamaz. Günü, şubesi ya da ödeme biçimi değişen gider eski açılışından ayrılır.

Unutulan gün yeni günün satışını durdurmaz: bugünün kasası açılır, dünün gün sonu `businessDate` ile ayrıca alınır. Geçmiş günün kasası yeniden açılamaz. O gün kasa kapalıyken alınmış kart ödemesi bu yüzden `noTill` satırına girer.

### Yayın

- 187000 göçü altı tabloyu tek seferde, 194000 göçü ödeme tablosunu kısa bekleyerek kilitler. 186000 ve 192000 göçlerinde bu sınır yoktur; dosyaları yayına çıktığı için değiştirilmez, uzun süren rapor ya da yedek yokken uygulanır. Kilit alınamazsa 187000 ve 194000 hepsini bırakıp yeniden dener; satış o anda bekler, hata almaz. Süren gün sonu ve rapor işlemleri biter, sonra göç başlar.
- Uzun süren bir işlem ya da yedek yüzünden bir iki dakika içinde kilit alınamazsa göç "kilitlenemedi" hatasıyla durur ve veritabanında hiçbir şey değişmemiş olur. Yedeğin bittiğini doğrulayın, `migrate` konteynerinde `npx prisma migrate resolve --rolled-back <göçün adı>` (`20270301187000_pos_kasa_ve_gun` ya da `20270301194000_pos_acik_adisyon_iadesi`; hata iletisinde yazar) çalıştırın ve yayını yeniden başlatın. Yine alınamazsa API'yi kısa süre durdurup deneyin.
- `pos_drawer_days_backfill()` bütün hesapların satırlarını görmelidir: tabloların sahibi süper kullanıcı ya da `BYPASSRLS` yetkili olmalıdır (kurulumdaki rol böyledir). Değilse işlev sessizce boş dönmez, `POS8_BACKFILL_ROLE` hatası verir ve sunucu günlüğüne yazılır. Eksik günler o durumda da kapalı sayılır.
- Önceki sürüm göçten sonra da satış yapar ve gün kapatır. Kasayı yalnız sayan `endDay=false` çağrısını bütün sunucular yeni sürüme geçtikten sonra kullanın; önceki sürüm sayılmış kasayı kapanmış gün sanar.
