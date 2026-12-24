# 37. aşama: fişler, şüpheli işlem bildirimi ve incelemesi, indirim raporu

Yönetici artık kasadan gelen her fişi tek tek açıp bakabilir, bakması
gereken işlemleri (iptal, kapandıktan sonra iptal, iade, yüksek indirim)
ayrı bir listede görür, olduğu anda bildirim alır ve her birini "sorun yok"
ya da "sorunlu" diye işaretler. İndirimler ayrı bir raporda oran, personel,
şube ve gün kırılımıyla izlenir. Önceden fişler yalnızca toplam olarak
(Satışlar sayfası) görünüyordu; tek fişin kalemlerine, ödemesine ya da bir
iptalin kimin kasasından çıktığına bakmanın yolu yoktu.

## Şüpheli işlem nedir

Dört tür vardır:

- **İptal:** fiş iptal edilmiş olarak geldi.
- **Kapandıktan sonra iptal:** fiş önce tamamlanmış olarak geldi, sonra
  aynı fiş iptal olarak yeniden gönderildi. En çok bakılması gereken tür
  budur; listede ve fiş ayrıntısında ayrıca vurgulanır.
- **İade:** iade fişi.
- **Yüksek indirim:** indirim, indirimsiz tutarın belirli bir yüzdesine
  ulaşıyor (varsayılan %20).

Kurallar şube bazındadır. Her tür ayrı ayrı açılıp kapatılabilir ve her
birine alt tutar sınırı konabilir (örneğin 50 TL altındaki iptalleri
sayma). Yüksek indirimde hem oran hem en az indirim tutarı ayarlanır. Şube
ayar girmemişse varsayılan kurallar geçerlidir: dört tür de açık, alt
sınırlar 0, indirim eşiği %20, bildirim açık.

İptal edilmiş bir fiş yalnızca iptal türüyle sayılır (indirimi yüksek olsa
da ayrıca "yüksek indirim" sayılmaz). Özetteki iptal sayısı sonradan
iptalleri de içerir; sonradan iptaller ayrıca kendi kutusunda gösterilir.

## Sayfa: Fişler (`/panel/fisler`)

Menüde "Satış ve kasa" grubunda, Satışlar'ın hemen altındadır. İzin:
`SALES_VIEW`. Satışlar modülü kapalıysa sayfa "modül kapalı" ekranını
gösterir.

Sayfanın üstündeki süzgeçler üç sekmede ortaktır: tarih aralığı (hazır
seçenekler: Bugün, Dün, Son 7 gün, Son 30 gün, Bu ay, Geçen ay; ya da elle
iki tarih), işletme (birden fazla işletme varsa), şube ve personel.
"Süzgeçleri temizle" hepsini başa döndürür. Bütün süzgeçler ve açık sekme
adres çubuğunda tutulur; bağlantı kopyalanıp paylaşıldığında aynı görünüm
açılır, tarayıcının geri tuşu sekmeler arasında çalışır.

### Fişler sekmesi

- Süzgeçler: tür (tümü, satış, iptal, iade, indirimli), ödeme yöntemi
  (nakit, kart, yemek kartı, online, diğer) ve fiş numarasıyla arama.
- Sütunlar: fiş no, zaman, şube, personel, kalem sayısı, toplam, indirim
  (tutar ve oran), ödenen, durum. Ödenen tutar fiş toplamından farklıysa
  hücrede "toplamdan farklı" notu çıkar.
- Durum rozetleri: İptal, Kapandıktan sonra iptal, İade, Yüksek indirim ve
  varsa inceleme sonucu (Sorun yok, Sorunlu) ya da "İnceleme bekliyor".
- Alt satır: süzgece uyan bütün fişlerin toplamı ve indirim toplamı (sayfaya
  göre değil, sonucun tamamına göre). İptal ve iade fişleri de bu toplamın
  içindedir; satırın altında bu not yazar.
- Sayfalama: sayfa başına 50 fiş.
- Bir satıra tıklanınca **fiş ayrıntısı** açılır: şube, kaynak (kasa
  bağlantısının adı ve türü), satış zamanı, bize ulaştığı zaman, personel,
  toplam, indirim tutarı ve oranı, KDV, ödenen; kalemler (ürün, kategori,
  adet, birim fiyat, tutar, KDV oranı); ödemeler (yöntem, tutar); şüpheli
  işlem rozetleri; inceleme durumu ve, yetkisi olan için, inceleme formu.
- Boş durum: hiç fiş yoksa neden olabileceği yazılır; satış kaynağı
  yönetebilen kişiye "Satış kaynakları" bağlantısı gösterilir. Süzgeç
  sonuç vermiyorsa ayrı bir "süzgece uyan fiş yok" mesajı çıkar.

### Şüpheli işlemler sekmesi

- Sekme başlığında bekleyen inceleme sayısı yazar: "Şüpheli işlemler (4)".
- Özet kutuları: toplam şüpheli işlem, iptal, kapandıktan sonra iptal,
  iade, yüksek indirim (her biri adet ve tutar), inceleme bekleyen, sorun
  yok, sorunlu.
- Süzgeçler: işlem türü ve inceleme durumu (bekleyen, sorun yok, sorunlu).
- **Personele göre** ve **Şubeye göre** kırılım tabloları: her satır
  kişinin ya da şubenin iptal, iade, yüksek indirim sayısını ve bekleyen
  incelemesini gösterir; satıra tıklanınca liste o kişiye ya da şubeye
  süzülür. Personeli belli olmayan fişler "Belirtilmemiş" satırında toplanır.
- Liste: zaman, fiş no, şube, personel, tür, tutar, indirim, inceleme
  durumu ve **İncele** düğmesi (incelenmişse **Değiştir**).
- **İnceleme penceresi:** "Sorun yok" ya da "Sorunlu" seçilir. Sorunlu
  işaretlenirken not zorunludur (en çok 500 karakter); sorun yok için not
  isteğe bağlıdır. Daha önce yapılmış inceleme "İncelemeyi geri al" ile
  silinir. Pencereden fişin ayrıntısına geçilebilir.
- **Kurallar penceresi:** şube seçilir, her tür için açık/kapalı ve alt
  sınırlar, yüksek indirim için oran, ayrıca "bu şube için bildirim gönder"
  anahtarı düzenlenir. "Varsayılana döndür" şubenin kendi ayarını siler.
  `SALES_MANAGE` izni olmayan kişi aynı pencereyi salt okunur görür.
- **CSV indir:** süzgece uyan şüpheli işlemler dosya olarak iner.
- Adresteki `fis=<fiş kimliği>` o fişin ayrıntısını doğrudan açar
  (bildirimler bu bağlantıyı kullanır). Fiş bulunamazsa pencerede açık bir
  hata mesajı çıkar.

### İndirim raporu sekmesi

- Özet kutuları: toplam indirim ve indirimsiz ciroya oranı, indirimli fiş
  sayısı ve bütün fişlere oranı, indirimli fişlerde ortalama indirim oranı,
  eşiği aşan (yüksek indirimli) fiş sayısı.
- **Günlere göre indirim** grafiği ve tablosu.
- **İndirim oranına göre:** dört bant (%10 altı, %10 – %20, %20 – %50,
  %50 ve üzeri); her bantta fiş sayısı, indirim tutarı ve payı.
- **Personele göre** ve **Şubeye göre:** indirimli fiş sayısı, indirim
  tutarı, ortalama oran ve toplam indirim içindeki pay.
- Personel, şube ve gün satırları Fişler sekmesini o süzgeçle ve "indirimli"
  türüyle açar; yüksek indirim kutusu Şüpheli işlemler sekmesini "yüksek
  indirim" süzgeciyle açar.
- Personel ve gün tabloları CSV olarak iner.

## Bildirimler

Şüpheli bir işlem geldiğinde o şubeyi kapsayan ve `SALES_VIEW` izni olan
yöneticilere bildirim gider (tür: `SALES_SUSPICIOUS`, kategori: satış).

- Tek işlemde bildirim o fişe bağlanır ve tıklanınca fiş ayrıntısı açılır
  (`/panel/fisler?sekme=supheli&sube=<şube>&fis=<fiş>`). Aynı gönderimde
  birden fazla işlem varsa şube başına **tek** toplu bildirim gider ve
  şubenin şüpheli işlem listesini açar.
- Tek işlemde fişi kesen kişinin kendisine bildirim gitmez.
- Şubenin kurallarında bildirim kapalıysa ya da kişi satış bildirimlerini
  kapattıysa bildirim gitmez; işlem listede yine görünür.
- Web panelde bildirim zili bu bağlantıyı açar. Bağlantı eksikse zil,
  bildirimin bağlı olduğu fişe ya da şubeye göre aynı sayfaya yönlendirir.
- Telefon uygulamasında fiş inceleme ekranı yoktur. Bu bildirime
  dokunulduğunda bildirim listesi açılır; inceleme web panelden yapılır.

## İkram, ödenmez ve alıcı

- **Yeni iki kural, ikisi de kapalı başlar:** ikram (`TREAT`) ve ödenmez
  (`UNPAID`). Şube açıp en az tutar verince liste, özet, dosya ve bildirim
  bu fişleri de sayar.
- **İkram tanımı tektir** (`treat-sql.ts`): ikram satırının liste değeri ve
  ücretsiz ürün kuponunda bedava verilen bir adet. İkram raporu, olağandışı
  ikram raporu ve bu kural aynı tanımı okur. Tamamı ödenmezle kapanan kalem
  de ikramdır; böyle bir fiş listede iki türü birden taşır, bildirimde bir
  iş sayılır.
- **Alıcı seçimi:** şube kişi seçerse bildirim yalnız onlara gider, seçmezse
  satışları gören herkese. Yetki gönderim anında, kişiye özel izin
  değişikliğiyle birlikte yeniden bakılır; şubeyi artık göremeyen seçili kişi
  almaz ve yerine başkasına gönderilmez.
- **Bir kez:** indirim, ödenmez ve ikram bir fiş için bir kez haber verilir
  (`sale_alert_notices`). Yeniden açılıp kapanan, tekrar gönderilen ya da iki
  istekte aynı anda gelen fiş ikinci kez haber vermez. Alıcı bulunamadıysa
  haber verilmiş sayılmaz. İptal ve iade her olduğunda haber verir.
- **Satış ekranı:** adisyon satış kaydına önce açık yazılır. Kapandığı ya da
  iptal edildiği an kurallara bakılır.

## Kişinin geçmişine göre sapma

`GET /sales-alerts/deviations` kişinin iptal, iade ve indirim oranını, seçilen
dönemin öncesindeki 90 günde kendi oranıyla ve şubenin oranıyla karşılaştırır.

- İptal: iptal edilen / kapanan ve iptal edilen fiş. İade: iade fişi /
  tamamlanan satış. İndirim: indirim / indirimsiz tutar.
- Sapma, oranın **iki geçmişin de** en az 2 katı ve en az 2 puan üstünde
  olması ve en az 3 olay bulunmasıdır. Puan 0-100'dür, 50 ve üstü sapmadır.
- Dönemde 20, kişinin geçmişinde 50, şubenin geçmişinde 100 fiş yoksa puan
  verilmez, hangi verinin az olduğu sayısıyla yazılır.
- Yapay zekâ kullanılmaz; puan gösterilen üç orandan (dönem, kendi, şube) hesaplanır.
- İptal, fişin personeline yazılır; iptali onaylayan kişiye değil.

## API

Hepsi hesap başlığı ister, satışlar modülü kapalıysa `403 MODULE_DISABLED`
döner. Tutarlar yanıtlarda kuruştur.

| Uç | İzin | Açıklama |
| --- | --- | --- |
| `GET /sales` | `SALES_VIEW` | Fiş listesi. `from`, `to`, `businessId`, `branchId`, `staffId`, `kind` (`ALL`, `SALE`, `CANCELLED`, `RETURN`, `DISCOUNTED`), `method` (`CASH`, `CARD`, `MEAL_CARD`, `ONLINE`, `OTHER`), `q` (fiş no), `limit`, `offset`. Yanıt: `period`, `total`, `sums`, `rows` (her satırda `flags` ve `reviewStatus`). |
| `GET /sales/:id` | `SALES_VIEW` | Fiş ayrıntısı: kalemler, ödemeler, kaynak, `discountPct`, `flags`, `canReview`, `review`. |
| `GET /sales-alerts` | `SALES_VIEW` | Şüpheli işlem listesi. `kind` (`ALL`, `CANCELLED`, `CANCELLED_AFTER_CLOSE`, `RETURN`, `HIGH_DISCOUNT`, `UNPAID`, `TREAT`), `review` (`ALL`, `PENDING`, `OK`, `ISSUE`), `staffId`, tarih, şube, sayfalama. |
| `GET /sales-alerts/summary` | `SALES_VIEW` | Toplamlar, şubeye ve personele göre kırılım. |
| `GET /sales-alerts/discounts` | `SALES_VIEW` | İndirim raporu: toplamlar, oran bantları, personel, şube, gün. |
| `GET /sales-alerts/export` | `SALES_VIEW` | CSV. `table`: `suspicious`, `discount-staff`, `discount-days`. |
| `GET /sales-alerts/settings` | `SALES_VIEW` | Varsayılan kurallar ve görülebilen her şubenin kuralları (`custom`, `canManage`). |
| `GET /sales-alerts/deviations` | `SALES_VIEW` | Kişinin geçmişine göre sapma. `historyDays` (28-366, varsayılan 90), `staffId`, tarih, şube, sayfalama. |
| `GET /sales-alerts/settings/:branchId/recipients` | `SALES_MANAGE` | Bildirim alıcısı seçilebilecek kişiler. |
| `PUT /sales-alerts/settings/:branchId` | `SALES_MANAGE` | Şubenin kurallarını yazar (tutarlar TL). |
| `DELETE /sales-alerts/settings/:branchId` | `SALES_MANAGE` | Şubeyi varsayılan kurallara döndürür. |
| `PUT /sales-alerts/:saleId/review` | `SALES_VIEW` | İnceleme: `status` (`OK`, `ISSUE`), `note`. Sorunlu için not zorunlu. |
| `DELETE /sales-alerts/:saleId/review` | `SALES_VIEW` | İncelemeyi geri alır. |

## Veri

- `sales.cancelled_after_close`: fiş tamamlanmış olarak kayıtlıyken iptal
  olarak yeniden geldiğinde işaretlenir.
- `sale_alert_settings`: şube başına bir satır (kurallar ve bildirim
  anahtarı). Satır yoksa varsayılanlar geçerlidir.
- `sale_alert_notices`: fiş ve tür başına "haber verildi" kaydı.
- `sale_reviews`: fiş başına bir inceleme (sonuç, not, inceleyen, zaman).
- Hepsi hesap ayrımına (satır düzeyi güvenlik) dahildir. Haber verildi
  kaydı dışındakiler kişisel veri dışa aktarımında da yer alır.
- Denetim kaydı: `sales.reviewed`, `sales.review_cleared`,
  `sales.alert_settings_set`, `sales.alert_settings_reset`; CSV indirme
  `report.exported` olarak kaydedilir.

## Yetkiler

- Fişleri, şüpheli işlemleri ve indirim raporunu görmek ve inceleme yapmak
  için `SALES_VIEW` yeter. Hazır rollerde hesap sahibi, işletme yöneticisi
  ve şube müdüründe vardır.
- Kuralları değiştirmek için `SALES_MANAGE` gerekir. Hazır rollerde hesap
  sahibi ve işletme yöneticisinde vardır; şube müdürü kuralları görür ama
  değiştiremez.
- Kişi yalnızca kapsamındaki şubelerin fişlerini görür.
- Kimse kendi kestiği fişi inceleyemez (sunucu 403 döner; ekranda form
  yerine açıklama çıkar).
- Şüpheli olmayan bir fişe inceleme yazılamaz (400).

## Kararlar ve varsayımlar

- **Şüpheli durumu okuma anında hesaplanır.** Fişin şüpheli olup olmadığı
  kaydedilmez; her sorguda şubenin o anki kurallarına göre belirlenir.
  Kural değişince geçmiş dönemin listesi de yeni kurala göre görünür.
  Kaydedilen iki şey vardır: "kapandıktan sonra iptal" işareti (sonradan
  hesaplanamaz, çünkü fişin önceki hali üzerine yazılır) ve incelemeler.
  Kural sıkılaştırıldığı için listeden düşen bir fişin incelemesi silinmez;
  fiş yeniden şüpheli sayılırsa incelemesiyle birlikte geri gelir.
- **Bildirim yalnızca canlı veri akışında gider:** kasanın gönderdiği
  (push) ve bizim çektiğimiz (pull) fişlerde. Dosyadan içe aktarmada
  bildirim gitmez; geçmiş bir ayın dosyası yüklendiğinde yüzlerce bildirim
  üretmek istenmez. Bu fişler listede ve raporda yine görünür.
- **Yakınlık pencereleri:** yeni gelen şüpheli fiş için satış zamanı son
  48 saat içindeyse, sonradan iptal için son 14 gün içindeyse bildirim
  gider. Daha eski kayıtlar (geç eşitleme, geçmişi yeniden gönderme)
  bildirim üretmez.
- **Şube başına tek toplu bildirim:** bir gönderimdeki bütün şüpheli
  işlemler şube başına tek bildirimde toplanır.
- **İnceleme için `SALES_VIEW` yeter, kendi fişi hariç.** İnceleme şube
  müdürünün günlük işidir; ayrı bir izin açılmadı. Kişinin kendi fişini
  aklaması engellenir.
- **Kurallar için `SALES_MANAGE` gerekir.** Eşiği gevşetmek denetimi
  zayıflatır; bu yüzden yalnızca satış ayarlarını yöneten kişi değiştirir.
- **İndirim "türü adı" ve kalem düzeyinde indirim sayıları 38. aşamada
  (S5) gelecek.** Kasalar bugün fiş başına tek indirim tutarı gönderiyor.
  Bu yüzden indirim raporu oran bandına, personele, şubeye ve güne göre
  kırılır; "hangi kampanya" kırılımı henüz yoktur.
- **İndirim raporu yalnızca tamamlanmış satış fişlerini sayar.** Fişler
  sekmesindeki "indirimli" türü ise indirimi olan her fişi (iade dahil)
  listeler; rapordan listeye geçildiğinde sayı bu yüzden birkaç fiş fazla
  çıkabilir.
- **Varsayılan tarih aralığı son 7 gündür.** Varsayılan aralık adrese
  yazılmaz; adres kısa kalır.
- **Adres parametreleri Türkçedir:** `sekme` (`supheli`, `indirim`),
  `bas`, `bit`, `isletme`, `sube`, `personel`, `tur`, `odeme`, `ara`,
  `islem`, `inceleme`, `sayfa`, `fis`. Bir sekmeye özgü süzgeç (örneğin
  ödeme yöntemi) yalnızca o sekmede adrese yazılır; sekme değişince
  düşer. Tarih, işletme, şube ve personel sekmeler arasında korunur.
- **Sekme değişimi tarayıcı geçmişine yazılır, süzgeç değişimi yazılmaz.**
  Geri tuşu sekmeler arasında dolaşır; her süzgeç değişikliği için ayrı
  bir geri adımı oluşmaz.
- **Personel süzgecinin kaynağı:** personeli görme izni (`MEMBER_VIEW`)
  olan kişide hesap üyeleri; olmayan kişide yalnızca seçili dönemde
  şüpheli işlemi olan personel listelenir.
- **Fiş listesinin toplam satırı iptal ve iadeleri de içerir.** Bu satır
  "listede ne varsa onun toplamı"dır, ciro değildir; ciro için Satışlar
  sayfası kullanılır. Satırın altında bu açıkça yazar.
- **Düz fiş listesinin CSV dışa aktarımı yok.** Sunucuda şüpheli işlemler
  ve indirim tabloları için dışa aktarım var; fiş listesinin tamamı için
  ayrı bir uç bu aşamada eklenmedi.
- **Satışlar sayfasındaki "Fişler" sekmesi yerinde kaldı.** O sekme satış
  raporunun içinden hızlı bakış içindir (hepsi, iptaller, iadeler, fiş no
  araması, yan panelde ayrıntı). Personel ve ödeme süzgeci, şüpheli işlem
  rozetleri, inceleme, kurallar ve indirim raporu Fişler sayfasındadır.
  İkisi aynı sunucu ucunu kullanır; bir inceleme kaydedilince ikisi de
  yenilenir.
- **Fiş araması boş gönderilirse süzgeç yok sayılır.** `GET /sales` ucunda
  `q` boş dizeyle gelirse hata dönmez, arama uygulanmaz (ana daldaki
  Satışlar sekmesiyle aynı davranış).
- **Menüde sayı rozeti yok.** Bekleyen inceleme sayısı sekme başlığında
  ve bildirimlerde görünür; menüye ayrı bir sayaç eklenmedi.
- **Telefonda inceleme ekranı yok.** Bildirim telefonda bildirim listesini
  açar. Telefonda fiş incelemesi ayrı bir iş olarak ele alınabilir.
- **Demo verisi değiştirilmedi.** Demo hesapta iptal, iade ve küçük
  indirimler var; yüksek indirimli fiş, kapandıktan sonra iptal ve yapılmış
  inceleme yok. Sayfanın demo hesapta dolu görünmesi için şunlar eklenebilir:
  birkaç %20 üzeri indirimli fiş, tamamlandıktan sonra iptal edilmiş bir iki
  fiş, biri "sorun yok" biri "sorunlu" notlu iki üç inceleme ve bir şubede
  özel kural.

## Bu aşamada düzeltilen hata

Testler çalışırken kasa bağlantı merkezinin (34. aşama) eşleme adımında bir
yavaşlama bulundu ve düzeltildi. Kasadan fiş geldiğinde çalışan keşif ve
çözüm sorguları (`apps/api/src/pos-hub/resolve.ts`) fişleri kalemlerle
birleştirirken, veritabanı istatistikleri gönderen hesabı henüz tanımıyorsa
(yeni hesap, ilk toplu gönderim) kötü bir sorgu planı seçiliyordu: gönderim
hesap büyüdükçe karesel yavaşlıyor, birkaç bin fişte dakikalarca sürüyordu.
Artık gönderilen fişler önce küçük bir küme olarak ayrılıyor ve kalemler bu
kümeyle birleştiriliyor; süre gönderilen fiş sayısıyla sınırlı. Sonuç
(eşlemeler, görülme sayıları, satırlara yazılan değerler) değişmedi.
Kaynağın tamamını yeniden tarayan yol (elle "yeniden tara") olduğu gibi
bırakıldı. Sınama: `apps/api/test/ingest-stale-stats.e2e-spec.ts`.

## Kapsam dışı

- İndirim türü adı, kampanya ve kalem düzeyinde indirim (38. aşama, S5).
- Telefon uygulamasında fiş listesi ve inceleme.
- Fiş listesinin tamamının dışa aktarımı.
- İncelemeye ek dosya ya da yorum zinciri; bir fişte tek inceleme tutulur,
  yeni inceleme öncekinin yerine geçer.

## Testler

- `apps/api/src/sales/suspicious.spec.ts`: kuralların saf mantığı (türler,
  alt sınırlar, indirim eşiği, varsayılanlar).
- `apps/api/test/sale-alerts.e2e-spec.ts`: uçtan uca liste, özet, indirim
  raporu, dışa aktarım, kurallar, inceleme, bildirimler (push ve pull,
  pencereler, toplu bildirim), yetki, modül ve hesap ayrımı.
- `apps/web/src/pages/panel/receipts.test.tsx`: adres ve süzgeç yardımcıları,
  menü ve izin, üç sekme, süzgeçlerin doğru sorguya gitmesi, sayfalama, boş
  ve hata durumları, fiş ayrıntısı, inceleme akışı (zorunlu not, geri alma,
  kendi fişi), kurallar penceresi (düzenleme, varsayılana dönme, salt okunur),
  indirim raporu, bildirimden sayfaya geçiş.
- `apps/web/src/components/notifications.test.tsx`: şüpheli işlem
  bildiriminin Fişler sayfasını açması.
- `apps/mobile/__tests__/manager.test.tsx`: telefonda bu bildirimin bildirim
  listesine düşmesi.
