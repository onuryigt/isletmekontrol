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
| KP-37…39, D·E11, D·S5, A·S-14, Y-4 | Gider listeli tek kapanış akışı. Açık masa adları ve bekleyen işlem denetimi, 5 kuruştan 500 liraya kadar küpür veya toplam, ekran tuşları, banka satırları ve mobil beyan. Yöntem farkı gerekçesizse 422. Sayım kaydından sonra beklenen, sayılan ve fark gösterilir. Sunucuda oturum sona erer ve ekran en geç 10 saniyede PIN'e döner. | `rules.spec.ts`, `report.spec.ts`, `Drawer.test.tsx`, iki yeni e2e |
| KP-115, D·E13, D·S2, D·S7, D·A1 | Yetkili kasiyerde varsayılan X kendi vardiyasıdır. Şube saati, tarih, personel ve terminal süzgeçleri, 10 kart, açık listesine geçiş, kategori, ödeme yöntemi, paket platformu, kanal, saat ve personel dökümleri. Cari ve ikram için POS-5 ortalama ayarları uygulanır. Ödeme işlemleri CSV olarak indirilebilir. | `rules.spec.ts`, `report.spec.ts`, `Drawer.test.tsx`, `posPanel.test.tsx` |
| KP-115, D·R5…7 | Kişi başına servis ücreti, kuver ve saatlik kişi başı ciro, masa oturma ortalaması ve ilk renk eşiği, çalışan başına sepet, ürün, ikram, indirim ve zayi. İşlem türünden ikram maliyeti, fiyat değişikliği, iptal, kampanya ve kupon incelenir. Zayi ürün ve sebebe göre liste tutarından toplanır. Dönemsel ve ayrıntılı raporlar için mevcut satış raporları da geçerli. | `report.ts`, `report.spec.ts`, `Report.tsx` |
| KP-116, D·S4 | Fiş kalemi ve ödeme uyuşmazlıkları, şube sayaçları, eksik, fazla, inceleme bekleyen ve uzlaştırılan süzgeçleri, yetkili notu. POS kaynağında tolerans sıfır. Dış kasanın kendi eşiği geçerli. | `report.spec.ts`, `Panel.tsx` |
| D·E15 | X ve Z işletme raporları POS-6 REPORT şablonuna ve kuyruğuna gider. Satışsız açılış sayısı, tartılı ürün ve ödeme dökümü de fişte yer alır. Z ile satış günü kilitlenir. ÖKC Z yanıtı cihaz bazında, sayım farkından ayrı gösterilir. | `fiscal.ts`, `rules.spec.ts`, `pos-day-end.e2e-spec.ts` |
| C·P3-17, F·P-01, F·M-02, Y-6…9, Y-14, §7 maddeleri 21…25 | Panelde ve mobilde açık sayı, tutar, kalan ve en uzun açık adisyon. Panelde üç kanal, stok nabzında reçetesiz satırlar ve satış düşümüne bağlantı. Uzun açık, dört haftaya göre ikram oranı, sınırı geçen satışsız açılış ve kasa farkı dikkat listesinde. Mobilde Z, kasa farkı ve onay durumu. | `Drawer.test.tsx`, `drawer.test.tsx`, iki yeni e2e |

Kardo'nun POS kapanışında açık masa yalnızca uyarı verir, beklenen ile sayılan farkı gösterilmez ve küpürler 1–200 lira ile sınırlıdır (çizelge §6, K kod/B:152–160). D·E11–14 için yukarıdaki ilavelerle uygulama kapsamı bizde daha geniş. D·E15 için deneme cihazına komut gidiyor. Fiziksel cihazla sonuç karşılaştırılmadı. Canlı karşılaştırma, hız ölçümü ve mobil sonuç henüz doğrulanmadı.

## Kurallar ve varsayımlar

- Şube ve iş günü başına tek ortak kasa vardır. Yeniden açılış yerine devir kaydı tutulur. Ödeme alabilen terminalde `POS_TAKE_PAYMENT` ile kasa açılır. Hareketleri ve kapanışı sorumlu kasiyer veya ödeme yetkili POS yöneticisi yapar. Çekmeceyi elle açmak için `POS_CASH_DRAWER`, X ve panel için `POS_REPORTS_VIEW`, şube kuralları ve uzlaştırma için `POS_MANAGE` gerekir.
- Gün şubenin saat diliminde, kesim saati varsa o saatte, yoksa geceye taşan çalışma düzeninde kapanış saatinde, diğer durumlarda 00.00'da başlar. Başlangıç dahil, bitiş hariçtir. Başlık son dakikayı gösterir. Tutarlar tam kuruştur.
- Açık adisyon, bekleyen ödeme, iade, cihaz iptali, uzaktan karar veya uygulanacak onay, teslim edilmemiş kurye nakdi kapanışı durdurur. Açık adisyon ertesi güne devredilmez; tek istisna süresi dolmuş kasadır (aşağıda). Entegrasyonsuz ödeme ve hatalı fişler inceleme uyarısıdır. POS-10c kararları kendi akışında sonuçlanır. Gider düzeltmesi için yerel POS-4 onayı kullanılır.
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
- **Açık adisyon.** Süresi dolan kasanın gün sonu açık adisyonu beklemez; yoksa nakitle ödenecek masa ile gün sonu birbirini kilitlerdi. Adisyon açık kalır, kalanı sonraki kasada tahsil edilir, satış ödendiği güne yazılır. Önceden alınan kısım finans kapanışında ayrı görünür ("Günler arası adisyon tahsilatı"). Süre dolmadan açık adisyon gün sonunu eskisi gibi durdurur.
- **Ret yanıtı.** 409 `DRAWER_REQUIRED`: `reason` `NOT_OPENED` (kasa açılmamış) ya da `EXPIRED` (süresi dolmuş, `businessDate` gününün gün sonu alınmalı). 409 `DAY_CLOSED`: `businessDate`. 409 `ALREADY_OPEN`: `businessDate`, `acceptsUntil`, `expired`, `cashier`. Çevrimdışı kuyrukta ek alanlar `error.details` içindedir.
- **Geçiş.** Göç `20270301192000_pos_gece_yarisi_nakit`. Göç anında süresi dolmuş kasalar takvim günüyle kalır. Yayın aralığında önceki sürüm kasayı takvim gününe göre sayıp kapatırsa sonraki günün satışları kendi gününe döner (`pos_till_recount`).

Şubede birden çok kasa ve ayrı gün sonu işiyle birleştirirken korunacaklar:

1. `pos_check_drawer` içinde oturum `business_date = bugün` ile değil, dün ile bugün arasındaki açık oturumla bulunur. Çok kasada arama ek olarak kasaya göre daralır.
2. Kapalı gün denetimi üç güne bakar: süren gün, kapanmış adisyonun günü, paranın sayıldığı anın günü (`moment`). `closed_at IS NOT NULL` yerine `pos_day_closed` geçer.
3. `pos_business_day`, `sale_set_business_date` ve `dayWindow` birlikte değişir. Çok kasada bir gün, o günün son kasası kapanınca biter: `pos_previous_till` herhangi bir açık kasaya, `covers_until` günün en geç kapanışına bakar.
4. `covers_until` kapanışta yazılır; kasa ve gün aralıkları (`tillWindow`, `dayWindow`) `period` sonucundan türetilir.
5. Ret nedenleri ve `EXPIRED` durumunda açık adisyonun devri.
6. Göç sırası: `pos_check_drawer` işlevini iki göç de baştan yazar. Birleşik gövde en son çalışan göçte olmalı.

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
