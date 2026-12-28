import re,collections,subprocess
S='/tmp/claude-0/s/973493848732/scratchpad'
p=S+'/kanal/docs/ustunluk.md'; s=open(p).read().split('\n'); SUR=__import__('sys').argv[1]
def oku(f):
    r=subprocess.run(['git','-C','/home/user/isletmekontrol','show',f'{SUR}:{f}'],capture_output=True,text=True); return r.stdout if r.returncode==0 else None
H=lambda x:f'Sunucusu hazır ve testli, ekranı bekliyor (docs/sozlesme/{x}.md).'
B=lambda *x:f'Bir bölümünün sunucusu hazır, ekranı bekliyor (docs/sozlesme/{", docs/sozlesme/".join(a+".md" for a in x)}).'
T=lambda f,*n:'test: '+'; '.join(f'{f} "{a}"' for a in n)
E='apps/api/test/'
W='apps/web/src/pages/panel/'
P='apps/web/src/pages/pos/'
A='apps/web/src/components/assistant/'
R=A+'AssistantRuns.test.tsx'; PN=A+'AssistantPanel.test.tsx'
X=E+'asistan-arka-plan.e2e-spec.ts'; YA=E+'asistan-yanit-ayrintisi.e2e-spec.ts'; HS=E+'hazir-asistan-sorulari.e2e-spec.ts'; RP=E+'asistan-raporlari.e2e-spec.ts'
GR=' Gerçek yapay zekâ sağlayıcısıyla uçtan uca denenmedi.'
KD='Kardo ile aynı düzeyde.'
LIST=T(PN,'Şubeler sekmesinde yalnız sunucunun izin verdiği hazır sorular var','katalogdaki günlük öncelikleri başa alır, kurulum ve bildirim tercihlerine işlem yapmadan eriştirir')+' · '

ST=W+'stock/'; KD='Kardo ile aynı düzeyde.'; SD='Simpra ile aynı düzeyde.'; ID='İki rakiple aynı düzeyde.'
RF=T(ST+'recall-followup.test.tsx'
,'üretilen parti onayla çekilir; görülmeyen şube ve izsiz üretim söylenir','yalnız değişen bildirim alanı gider; iş eklenir ve tamamlanır')
IL=lambda *n:T(W+'iletisim/iletisim.test.tsx',*n)
TK=lambda *n:T(W+'taskFlow.test.tsx',*n)
PL=lambda *n:T(ST+'product-lists.test.tsx',*n)
NW=lambda *n:T(W+'sales-reports/networkReports.test.tsx',*n)
RS=lambda *n:T(W+'report-delivery/reportSubscription.test.tsx',*n)
DS=lambda *n:T(W+'finance/disputes.test.tsx',*n)
LP=lambda *n:T(W+'loyalty/loyaltyPrograms.test.tsx',*n)
MR=lambda *n:T(W+'loyalty/memberReport.test.tsx',*n)
UB=lambda *n:T(W+'pos/posUrunBilgileri.test.tsx',*n)
AP=lambda *n:T('apps/web/src/components/inspections/inspectionAppeals.test.tsx',*n)
RC=lambda *n:T(W+'pos/centers/revenueCenters.test.tsx',*n)
Y={
'simpra-urun-stok-83':('eşit','Sık kullanılan ürünler adlı listeye alınır; sayım, satın alma talebi, sipariş, şube talebi ve transfer listeden dolar.',SD,PL('listeden sayım seçilen depoda açılır ve karta gider','satın alma talebi listeden dolar; formdaki ürün yinelenmez, miktarsız ürün gönderilmez')),
'simpra-urun-stok-75':('eşit','Stok kategorileri iç içe açılır; üst grup süzgeci altındaki bütün ürünleri kapsar ve stok değeri gruba göre toplanır.',SD,PL('üst grup seçilip kaydedilir, sıralama kardeşlerle sınırlıdır','stok durumunda gruba göre değerler; fiyatı görülmeyen grup sıfır yazmaz')),
'isletme-127':('eşit','Kart başına açılır; raf ömründen son gün hesaplanır, sevkte en az kalan gün ve ürüne özel uyarı günü karttan girilir. Karantina, geri çağırma, transfer izi ve kasada satışa kapatma var.',KD,T(ST+'recall-followup.test.tsx','sınırlar doğrulanır; boş bırakılan alan boşaltılır')+' · '+T(ST+'product-requests.test.tsx','seçilen parti satırla gider; son kullanması yakınsa onay ister ve seçimi korur')),
'isletme-128':('eşit','Çıkış kendiliğinden en yakın son kullanma tarihli partiden düşer. Zayide, sevkte ve transferde parti elle seçilir, otomatiğe dönülür.',KD,T(ST+'recall-followup.test.tsx','parti seçimi satır miktarını aşamaz; başka hata kısa ömür sayılmaz')+' · '+T(ST+'product-requests.test.tsx','seçilen parti satırla gider; son kullanması yakınsa onay ister ve seçimi korur')),
'isletme-149':('eşit','Geri çağrılan partiden üretilenler zincir halinde bulunup birlikte çekilir. Yapılacaklar listesi, kuruma ve müşteriye bildirim günü yazılır; ikinci kişi kapatır, ürün kasada satışa kapanır.',KD,RF),
'isletme-148':('eşit','Depo depo sayım, ikinci kişi onayı ve yeniden sayım var. Kalan miktar imha ve iade arasında bölünür; fotoğraf ve tutanak numarası istenir.',KD,T(ST+'recall-followup.test.tsx','bölme: bir kutu yazılınca öbürü tamamlanır, tutmayan toplam gönderilmez','kapatırken bölme her parti için gider; açık iş ve eksik fotoğraf uyarılır')),
'simpra-urun-stok-105':('eşit','Bir üründen birçok parça çıkar; fire bulunur, maliyet parçalara paylaştırılır, kayıt gerekçeyle geri alınır. Verim görünümü oranları yazar.',SD+' 28 Aralık\'ta gerçek sunucuyla tarayıcıda denendi.',T(W+'production/cuttings.test.tsx','fire, farklı birimler çevrilerek bulunur; parçalar girenden ağır olamaz','geri alma gerekçe ister')),
'simpra-urun-stok-18':('eşit','Şube ürün önerir ve önerisini geri çekebilir. Merkez düzeltip onaylar ya da nedenini yazarak reddeder; onaylanan ürün yalnız öneren şubede açılır.',SD,T(W+'pos/proposals/itemProposals.test.tsx','merkez yalnız düzelttiği alanı gönderir; ürün varsayılan olarak yalnız öneren şubede açılır','şube önerir ve kendi önerisini geri çeker; karar düğmelerini görmez')),
'simpra-urun-stok-24':('eşit','Etiketler listeden seçilir, üründe birden çok etiket olur, topluca verilip kaldırılır. Ürün listesi etikete göre süzülür.',SD+' Etiket listesi işletme düzeyindedir.',UB('etiket ürünlere topluca verilir ve kaldırılır','ürün listesi etikete göre süzülür')),
'simpra-urun-stok-25':('eşit','İşletme kendi ürün alanını tanımlar: yazı, sayı ya da seçmeli. Alanlar ürün formunda doldurulur, ayrıntı sayfasında görünür.',SD,UB('seçmeli alan seçenekleriyle açılır','sayı alanına yazı girilirse gönderilmez ve neden söylenir','ayrıntı sayfası etiketleri ve dolu alanları gösterir')),
'simpra-urun-stok-38':('eşit','Merkez, şube, kanal ve adlı fiyat listesindeki fiyatlar yüzde ya da tutarla topluca değişir, yuvarlanır.',SD+' 28 Aralık\'ta gerçek sunucuyla tarayıcıda denendi: listeye yapılan zam kasaya hemen geçti.',T(W+'pos/posFiyatListeleri.test.tsx','listedeki fiyata yapılan toplu zam gördüğü sürümü bildirir','kaydedilmemiş fiyat varken toplu doldurma kapalıdır')),
'simpra-urun-stok-35':(None,'Adlı fiyat listesi açılır, kopyalanır, fiyatları yazılır ve şubelere bağlanır; kasa yeni fiyatı hemen alır.','Listeyi salon bölümüne bağlama, kasa bölüm fiyatını gösterene kadar kapalı; kasa ekranı ayrı taslakta denetlendi, birleşmedi.',T(W+'pos/posFiyatListeleri.test.tsx','yeni liste başka listeden kopyalanarak açılır','şube, bölüm ve kendi sipariş türü birlikte bağlanır; hazır olmayan kasa adıyla söylenir')),
'simpra-urun-stok-16':(None,'Şube fiyat tablosu merkezden sapmayı gösterir ve tablodan düzenlenir; başkasının değiştirdiği fiyat ezilmez.','Tabloda gelir merkezi ya da bölüm fiyatı düzenlenmez.',T(W+'pos/branchMatrixEdit.test.tsx','yalnız değişen hücreler görülen fiyatla gider; boş fiyat merkeze döner','başkası değiştirdiyse yazılan durur, yeni fiyat görünür ve ikinci kayıt onunla gider')),
'simpra-urun-stok-60':('eşit','Gelir merkezi cihaza bağlanır; o cihazın satışı merkeze yazılır.',SD+' 28 Aralık\'ta gerçek sunucuyla denendi.',RC('yalnız değişen bağlar gider; başka merkezdeki bölüm belirtilir')),
'simpra-urun-stok-107':('eşit','Kasa özeti ve günlük tablo gelir merkezine göre ayrılır; satırların toplamı dönemin cirosudur.',SD+' 28 Aralık\'ta kasadan satış yapılıp raporda merkezin altında görüldü. Ekran seçeneğinin ayrı testi yok.',T(E+'pos-gelir-merkezi.e2e-spec.ts','günlük gelir merkeze göre ayrılır; iade satışın merkezinden düşer, toplam gün defterini tutar')),
'simpra-satis-1':(None,'Masa salonu, hızlı satış, gel-al ve paket var; masalı ve hızlı satış terminale göre açılıp kapanır. Gelir merkezi panelden açılır, salon bölümüne ve cihaza bağlanır.','Merkeze göre ayrı satış kuralı yok; hızlı satıştan çıkarken iptal sorusu ayarlanamaz.',RC('yalnız değişen bağlar gider; başka merkezdeki bölüm belirtilir')),
'simpra-urun-stok-57':(None,'Şube içinde bar, bahçe gibi gelir merkezleri panelden açılır; satış, masanın bölümüne ya da cihaza göre merkeze yazılır.','Bölüme özel fiyat, kasa ekranı gösterene kadar kapalı. Merkeze özel menü, servis ücreti ve çek kuralı yok.',RC('yalnız değişen bağlar gider; başka merkezdeki bölüm belirtilir','yarıda kalan kayıt yeniden denenince merkez ikinci kez açılmaz')),
'simpra-satis-38':(None,'Bir adisyondaki toplam nakit için sınır panelden konur; kapalı, uyar ya da engelle seçilir. Aşan nakit listesi görünür.','Kasada uyarı penceresi yok.',T(W+'pos/cash/cashLimits.test.tsx','yalnız değişen alan gider; şube işletmenin sınırına dönebilir','yalnız rapor yetkisi olan ayarı görmez ve istemez; aşan nakit işaretleriyle görünür')),
'simpra-urun-stok-62':(None,None,'Kasada biriken nakde şube başına sınır panelden girilir, yöneticiye tek bildirim gider; kasada uyarı yok.',T(W+'pos/cash/cashLimits.test.tsx','yalnız değişen alan gider; şube işletmenin sınırına dönebilir')),
'isletme-126':(None,'Excel ile içe ve dışa aktarma var. Seçilen kartlar topluca talebe açılır ya da kapatılır.','Listeden fiyat düzenleme yok.',PL('seçilen kartları açar ve kaç kartın değiştiğini söyler')),
'simpra-urun-stok-77':(None,'Raf ömrü, besin bilgisi ve ürüne özel fiyat sapma sınırı stok kartından girilir.','Karttan miktar sapma sınırı girilmez.',T(ST+'nutrition.test.tsx','değişen değer gider, boşaltılan alan çıkar')+' · '+T(ST+'recall-followup.test.tsx','sınırlar doğrulanır; boş bırakılan alan boşaltılır')),
'simpra-rapor-personel-26':('eşit','Satış raporu süzgeçleriyle aboneliğe eklenir; günlük, haftalık ya da aylık, saatiyle, birden çok kişiye ve dış adrese gider.',SD+' Gerçek e-posta gönderimi deneme kurulumunda kapalı; test sahte gönderici kullanır.',RS('yalnız rapor eklenen aylık abonelik kurulur; bölüm zorunlu değildir','kayıtlı süzgeç çipte görünür ve kaldırılır; rapor değişmediyse gönderilmez')),
'simpra-rapor-personel-27':('eşit','Abonelikler açılıp kapatılır, düzenlenir, silinir, şimdi gönderilir. Teslim kaydından gönderilen dosya 35 gün indirilir.',SD,RS('teslim kaydından iner; belirsiz gönderim hata sayılmaz, hazırlanamayan gönderim adressizdir')),
'kurulum-rapor-42':('eşit','Seçim gruplarının türü, seçenek ve ürün sayısı ile dönem kullanımı listelenir, ayrıntısına gidilir. "Şubeler sütunda" seçilince seçenek satışları şube şube yan yana gelir.',KD+' Seçim aynı bileşenden çizilir; kendi ekran testi yok, 28 Aralık\'ta tarayıcıda satışsız denendi.',NW('sunucunun bildirmediği seçimi çizmez')+' · '+T(E+'ag-raporlari.e2e-spec.ts','şube sütunları tek şubeli raporların toplamıdır; satır kimlik ve ayrıntı bağlantısı taşır')),
'isletme-173':('eşit','Ürünler satırda, şubeler sütunda. İstenince menü içinde satılan adet ve menü ek ücreti ayrı sütunda gelir.',KD+' 28 Aralık\'ta gerçek sunucuyla tarayıcıda denendi.',NW('menü sütunları istenmeden gelmez; istenince adrese ve sorguya yazılır, kapatılınca kalkar')),
'kurulum-rapor-63':('eşit','31 güne kadar aralık, şehre göre gruplama ve Excel var. Şubeler önceki aynı uzunlukta dönemle kıyaslanır; satış yok, ciro düşük ve iptal çok uyarıları çıkar.',KD+' Dönem kıyası ve uyarılar bizde fazladan.',T(W+'franchise/dailyRange.test.tsx','aralığı tek istekte iki uçla ister, kıyası ve şehir toplamlarını yazar','tek günden aralığa geçer; Excel ekrandaki dönemi indirir')),
'kurulum-rapor-58':('eşit','Ürünler satırda, şubeler sütunda. Kategori, ad ve kritik süzgeci var; stoğu kalan arşivli ürünler istenince etiketiyle gelir ve dosyaya geçer.',KD+' Kritik hücreden sevk talebi açma bizde fazladan.',T(ST+'stock-levels2.test.tsx','stoğu kalan arşivli ürünler istenince gelir; etiketlenir, sevk talebi açılmaz, dosyaya da geçer')),
'kurulum-rapor-83':('eşit','Görev takvimi haftayı gün gün, planlanan ve gerçek süreyle gösterir; kişi ve şube seçilir. Göreve başlanır, başlama geri alınır, bitirilir.',KD,TK('takvim görevi gününde gösterir, haftayı değiştirir','göreve başlanır, başlama geri alınır')),
'isletme-65':('eşit','Görevler haftalık takvimde görünür, kişi seçilir; başlatılır, bitirilir, silinir.',KD,TK('takvim görevi gününde gösterir, haftayı değiştirir','göreve başlanır, başlama geri alınır')),
'bildirim-mobil-91':('eşit','Vardiya takvimden yazılır; haftalık sabit mesai vardiya ve görevi kendiliğinden açar. Görev takvimi planlı ve gerçek süreyi karşılaştırır, görev başlatılıp bitirilir.',KD,TK('takvim görevi gününde gösterir, haftayı değiştirir','göreve başlanır, başlama geri alınır')),
'bildirim-mobil-89':(None,None,'Kişinin görevleri görev takviminde kişi seçilerek görülür; kişi kartında takvim yok. Diğer yönlerde biz daha genişiz.',TK('takvim görevi gününde gösterir, haftayı değiştirir')),
'isletme-90':(None,'Fotoğraf ve açıklama kanıtı, puanlı değerlendirme ve hatırlatma var. Merkez onaylı görev şubede bitince merkezin onayını bekler; merkez onaylar ya da nedeniyle geri gönderir.','Göreve PDF ekleme sunucuda hazır; ekranı yok.',TK('merkez kuyruktan onaylar ya da nedeniyle geri gönderir','yeni görev merkez onayıyla açılır')),
'bildirim-mobil-29':('eşit','Hazır görünümler, arama, şube ve sorumlu süzgeci, sayfalama, sıranın kimde olduğu, gecikme ve okunmamış işareti var. Yalnız okuma izni ayrıdır.',KD,IL('liste şubeler arası yazışmayı, geciken sayısını ve sayfaları gösterir','yalnız okuyan yazamaz, kapatamaz, okundu yazmaz; yazışmaya şube adları geçer')),
'bildirim-mobil-30':('eşit','Merkeze ve başka şubeye yazılır; kategori, acil işareti, çözüm hedefi ve mesaj başına 5 dosya var. Merkez aynı anda 200 şubeye yazar.',KD,IL('şubeden şubeye yazılır; yetkilisi olmayan şube seçilemez','sorumlu atanır, çözüm hedefi konur, yanıta en çok beş dosya eklenir')),
'bildirim-mobil-31':('eşit','Yazışmada kimin ne zaman gördüğü, sorumlu, çözüm hedefi, kapatma ve yeniden açma, göreve ya da destek talebine çevirme var.',KD+' Merkez duyurusunu kabul etme belge onaylarındadır.',IL('sorumlu atanır, çözüm hedefi konur, yanıta en çok beş dosya eklenir')),
'isletme-91':('eşit','Şube merkezle ve başka şubeyle konu, numara, acil işareti, 5 dosya, yanıt hedefi ve okundu bilgisiyle yazışır; duyuru ve onaylanan belgeler ayrı ekranda.',KD,IL('şubeden şubeye yazılır; yetkilisi olmayan şube seçilemez','sorumlu atanır, çözüm hedefi konur, yanıta en çok beş dosya eklenir')),
'isletme-89':(None,'Sonuç, puan, fotoğraf, sayısal ölçüm, düzeltici görev ve PDF var. Şube maddeye notuyla itiraz eder; denetimi yapandan başkası karar verir.','İtiraz dışında bulguya şube notu ve imza yok.',AP('itiraz seçilen madde ve notuyla gider; karar verecek kimse yoksa uyarır','kabul için yanıt düzeltmek gerekir; sonuç, eski değer ve açık kalan görev yazılır')),
'bildirim-mobil-33':('eşit','Plan, soru bankası, ağırlıklı puan, geçme eşiği, kritik madde ve soru başına 10 fotoğraf var. Şube itiraz eder, başka kişi nedenini yazarak karar verir.',KD+' Düzeltici görev ve soru bankası bizde fazladan.',AP('itiraz seçilen madde ve notuyla gider; karar verecek kimse yoksa uyarır','ret yanıt göndermez; başkası karar vermişse neden yazılır ve denetim yenilenir')),
'simpra-rapor-personel-72':(None,'Form, puan, fotoğraf, düzeltici görev, zamanlama, şube karşılaştırması ve itiraz çalışır.','Kardo\'ya göre imza eksik. Simpra ile kıyas için denetim sayfasının ekranı ya da yardım yazısı gerekir.',AP('listede itiraz bekleyenler günden bağımsız süzülür')),
'isletme-117':('eşit','Şube fatura kalemini, miktar ya da tutarı ve hazır sebebi seçip kanıtla itiraz eder; kalanı aşamaz. Merkez bir kısmını kabul edebilir; iade ya da fark belgesi taslağı açılır, mesajlaşılır.',KD,DS('şube miktar ve tutar yazar; kalandan fazlası ve belirsiz miktar gitmez','merkez bir kısmını kabul eder; kanıt eksikken kabul kapalı')),
'isletme-118':('eşit','Şube dönem dökümünü onaylar ya da hatalı satırları, kendi bakiyesini ve dosyasını ekleyerek itiraz eder.',KD,DS('hatalı satır ve kendi bakiyesiyle itiraz eder','merkez itirazı görür; eski sunucuda yalnız not vardır')),
'isletme-104':('eşit','Fatura kalemi seçilen sipariş satırlarına, bir fatura birden çok siparişe bağlanır; önerilen dağıtım tek tıkla uygulanır, miktar ve fiyat farkı görünür.',KD,T(W+'finance/invoiceLinks.test.tsx','kalan miktar önce teslim alınan siparişe dağıtılır; sürümle birlikte bağların tamamı gider','fiyat farkında not istenir ve farklı kalem gösterilir')),
'isletme-159':('eşit','En çok 10 kademe; ad, harcama sınırı, oran, en az harcama, tavan ve sıfırlama dönemi düzenlenir. Üyelerin dağılımı görünür.',KD,LP('kademeler sınırı ve oranıyla kaydedilir; ilk kademe 0 TL’den başlar')),
'isletme-162':('eşit','Şube kendi programına ayrılır ya da ortak programda kalır. Taşınan kart ve bakiye gösterilip onaylanır; açık adisyon varken ayrılamaz.',KD,LP('ayırma, taşınan ve ortakta kalan kartları gösterip o sayılarla onaylanır; sayı değişirse yeniden sorulur','açık adisyon varken nedeni yazılır ve ayırma düğmesi kapalıdır')),
'simpra-musteri-baglanti-14':(None,'Puan, damga ve yüzde indirim kasada çalışır; müşteri kademeleri düzenlenir.','Kazandıran ve ödül ürününü seçme ekranı yok; kioskta sadakat kullanan ekran bulunmadı.',LP('kademeler sınırı ve oranıyla kaydedilir; ilk kademe 0 TL’den başlar')),
'simpra-rapor-personel-39':('eşit','İptal, kapandıktan sonra iptal, iade, indirim, ikram ve ödenmez için kural yazılır; uyarıyı alacak kişiler seçilir. İşlem sorunsuz ya da sorunlu işaretlenir, liste iner.',SD+' Uyarı uygulama bildirimiyle gelir, SMS gitmez.',T(W+'suspicious.test.tsx','ikram eşiği TL gider; alıcı değişmediyse gövdeye yazılmaz','kişi seçilir; seçim boşken kaydedilmez; herkese dönünce boş dizi gider')),
'simpra-rapor-personel-38':(None,'Kurala göre şüpheli işlem listesi, alışılmadık ikram raporu ve personelin iptal, iade, indirim oranını kendi ve şube geçmişiyle karşılaştıran görünüm var; nedeni sayıyla yazar.','Simpra gibi her adisyona ayrı puan verme yok.',T(W+'suspicious.test.tsx','fark, yetersiz veri ve kişinin fişlerine geçiş')),
'bildirim-mobil-61':('eşit','Üye listesi aranır, sıralanır, süzülür, dosyaya iner; dondurma, arşiv ve düzenleme var. Ayrıntıda gün, hafta ve ay dökümü, isteğe bağlı doğum yılı ve cinsiyet görünür.',KD+' Kimlik no bilerek istenmez; telefon doğrulandı rozeti yok.',MR('dönem dökümü raporun aralığını kullanır, boş dönemi tabloya yazmaz','doğum yılı ve cinsiyet isteğe bağlıdır; geçersiz yıl gönderilmez')),
'bildirim-mobil-62':('eşit','Üye başına harcama, ziyaret, kazanılan ve kullanılan sıralanır.',KD,MR('çok harcayan, çok gelen ve bir kez gelenleri sunucuda sıralar; süzgeç değişince ilk sayfaya döner')),
'simpra-rapor-personel-43':(None,'Yönetici kişinin açık oturumlarını, cihazını ve son hareketini görür; tek tek ya da hepsini kapatır.','Yalnız telefon erişimini durdurup yeniden açma yok: oturumu kapatılan kişi yeniden girebilir.',T(W+'person/memberSignIn.test.tsx','oturumlar listelenir; tek oturum ve hepsi onayla kapanır')),
'simpra-rapor-personel-47':(None,'Arama, rol, şube ve durum süzgeci, ayrılanlar arşivi, belge uyarısı ve düzeltme onayı var. En çok 100 kişiye birden rol verilir ya da pasife alınır.','Pasife alınanları toplu geri alma yok.',T(W+'peopleBulk.test.tsx','seçilenler sürümleriyle gider; atlanan kişi nedeniyle yazılır')),
'simpra-rapor-personel-12':('eşit','Üye raporu çok harcayanı, çok geleni ve bir kez geleni net tutarla sıralar; üye olmayanların cirosunu ayrı yazar, dosyaya iner.',SD+' Üye olmayanlar kişi olarak değil, tek toplam olarak görünür.',MR('çok harcayan, çok gelen ve bir kez gelenleri sunucuda sıralar; süzgeç değişince ilk sayfaya döner','satışları göremeyene üye olmayanların cirosunu ve payı göstermez')),
'isletme-161':('eşit','Ürün bazında sadakat indirimi adedi ve toplamı; şube, tarih ve kategoriye göre süzülür, dosyaya iner.',KD,MR('kaynak ve şubeye göre süzer, adisyonun dökümünü açar, ürünleri dosyaya aktarır')),
'isletme-166':('eşit','Hareketler tür, kaynak, durum ve şubeye birlikte süzülür. Adisyonun dökümünde sadakat indirimi ile puan hareketleri ayrı görünür.',KD,MR('kaynak ve şubeye göre süzer, adisyonun dökümünü açar, ürünleri dosyaya aktarır')),
'bildirim-mobil-63':(None,None,'Kaynak süzgeci ve satışın ürünleri ekranda var. Depozito ve abonelik gibi hareket türleri yok.',MR('kaynak ve şubeye göre süzer, adisyonun dökümünü açar, ürünleri dosyaya aktarır')),
'bildirim-mobil-6':('eşit','Rapor arka planda hazırlanır; bitince ya da hazırlanamayınca bildirim gelir. Bildirime dokununca dosya işaretli açılır ve indirilir; hazırlanamadıysa nedeni yazar.',KD,T(W+'report-delivery/reportNotice.test.tsx','Bildirimler sayfasından dosyaya gidilir','hazırlanamadıysa nedeni görünür, indirme kapalıdır')),
'bildirim-mobil-7':(None,'Bildirim doğrudan dosyasını açar; dosya oradan tek dokunuşla iner.','Bildirim satırının kendisinde indirme düğmesi yok; bir dokunuş fazla.',T(W+'report-delivery/reportNotice.test.tsx','Bildirimler sayfasından dosyaya gidilir')),
'simpra-rapor-personel-25':('eşit','Rapor arka planda hazırlanır; bitince bildirim, isteyene e-posta gider. Bildirim ayarlarında rapor dosyaları ayrı satırdır.',SD+' Gerçek e-posta gönderimi deneme kurulumunda kapalı.',T(W+'report-delivery/reportNotice.test.tsx','Türkçe gelen kategori ekranın dilinde yazılır; kaydedince öbür kategoriler aynen gider','hazırlanırken indirilemez, hazır olunca kendiliğinden indirilebilir')),
'kurulum-rapor-66':(None,'Dosya hazır olunca ya da hazırlanamayınca bildirim gelir; bildirim dosyayı açar.','Ekranda kapatılana kadar duran, İndir düğmeli ileti ve hata referans kodu yok.',T(W+'report-delivery/reportNotice.test.tsx','hazırlanırken indirilemez, hazır olunca kendiliğinden indirilebilir')),
'kurulum-rapor-59':(None,None,'Liste depo değil şube düzeyinde. Kaç üründe kritik seviye girilmediği artık yazıyor.',None),
'isletme-71':('eşit','İstasyonlar ve hazır vardiyalar tanımlanır, planda kullanılır. Son 8 haftanın sık saatleri önerilir, dokununca hazır vardiya olur.',KD,TK('sık kullanılan saat hazır vardiya olur')),
'isletme-80':('eşit','Günlük ve saatlik izin, izin türleri, takvim, kalan hak, onay ve ret var. Ret nedeni zorunlu yapılabilir, personel nedeni görür.',KD,T(E+'izin-ret-nedeni.e2e-spec.ts','ayar açıkken nedensiz ret 400 döner, talep bekler; onayda not isteğe bağlıdır')),
'isletme-70':(None,'Dinlenme, ardışık gün ve haftalık saat kuralı uyarır ya da engeller. İstasyon dışı vardiya, rol, kişi sınırı ve müsaitlik uyarır.','Günlük süre sınırı yalnız uyarır.',TK('haftalık sınır engele çevrilir')),
'isletme-75':(None,None,'Son 8 haftanın önerisini yeniden açma düğmesi var; ekran testi yok, denenmedi.',None),
'simpra-rapor-personel-56':(None,None,'Çalışma saatini bölüme göre ayırma sunucuda hazır; ekranı yok.',None),
'simpra-urun-stok-44':('eşit','Dosyada ana fiyat, KDV ve her şube için fiyat ile satış durumu sütunu vardır. Önce önizleme görülür, sonra yazılır. Geri alma hepsini döndürür; onayda sayılar, sonuçta atlanan satırların nedeni yazar.',SD,T(W+'pos/posCatalogD1b.test.tsx','Excel yalnız şubeleri değiştirmişse onayda ayrı adetler, sonuçta bir kez ve doğru gerekçeyle atlananlar görünür')),
'simpra-ek-1':('eşit','Ürüne gruplu etiket verilir, en çok üç hızlı süzgeç seçilir; QR menüde ve aynı menü ekranını kullanan kioskta düğmeler ürünleri süzer.',SD,T(P+'delivery/GuestMenu2.test.tsx','hızlı süzgeç düğmesi ürünleri süzer; iki etikette ikisini de taşıyan kalır')),
}
Kx=['ileri','eşit','eksik','bilinmiyor'];yon=None;say=collections.defaultdict(collections.Counter);hz=[];ks=[];done=set()
for i,l in enumerate(s):
    if l.startswith('## '):
        m=re.match(r'## (\d+)\. ',l); yon=int(m[1]) if m else None
    m=re.match(r'\| ([a-z][a-z-]*-\d+) \|',l)
    if not(m and yon): continue
    k=m[1]; c=re.split(r'(?<!\\)\|',l); assert len(c)==10
    if k in Y:
        st,b,f,ev=Y[k]; assert c[6].strip()=='eksik',k; done.add(k)
        for q in re.findall(r'docs/sozlesme/[\w-]+\.md',b or ''): assert oku(q),q
        for g,ns in re.findall(r'(apps/\S+?\.(?:e2e-spec|test)\.tsx?) ("[^·]*)',ev or ''):
            o=oku(g); assert o,g
            for n in re.findall(r'"([^"]+)"',ns): assert n in o,(k,n)
        c[5]=f' {b} ' if b else c[5]
        if k in ('isletme-75','kurulum-rapor-59','bildirim-mobil-63'): c[5]=re.sub(r' (Sunucusu hazır ve testli, ekranı|Bir bölümünün sunucusu hazır, ekranı) bekliyor \([^)]*\)\.','',c[5])
        c[7]=f' {f} '; c[8]=f" {c[8].strip()} · {SUR}: {ev} " if ev else c[8]
        if st: c[6]=f' {st} '
        s[i]='|'.join(c)
    e=c[6].strip(); say[yon][e]+=1
    if e=='eksik':
        if 'Sunucusu hazır ve testli, ekranı bekliyor' in c[5]: hz.append(k)
        elif 'Bir bölümünün sunucusu hazır' in c[5]: ks.append(k)
assert done==set(Y),set(Y)-done
q={k:sum(v[k] for v in say.values()) for k in Kx}
for i,l in enumerate(s):
    m=re.match(r'\| (\d+)\. ([^|]+) \| *\d+ \|',l)
    if m: r=say[int(m[1])]; s[i]=f"| {m[1]}. {m[2]} | "+' | '.join(str(r[k]) for k in Kx)+f" | {sum(r.values())} |"
    elif l.startswith('| **Toplam**'): s[i]='| **Toplam** | '+' | '.join(f'**{q[k]}**' for k in Kx)+f" | **{sum(q.values())}** |"
t='\n'.join(s)
yeni=sum(1 for v in Y.values() if v[0]=='eşit'); t,n0=re.subn(r'Son güncelleme: 28 Aralık 2026\. 25\. güncellemede [^\n]*?eşit oldu\.',f'Son güncelleme: 28 Aralık 2026. 26. güncellemede ana test dalına giren panel ekranları (parti ve geri çağırma, hazır listeler, parçalama, ağ raporları, görev takvimi, merkez yazışması, itirazlar, sadakat kademeleri, etiketler, fiyat listeleri) işlendi; {yeni} satır eşit oldu.',t); assert n0==1,n0
t,n=re.subn(r'\*\*\d+\*\* "eksik" satırın sunucusu hazır ve testli, yalnız ekranı bekliyor; \d+ satırda',f'**{len(hz)}** "eksik" satırın sunucusu hazır ve testli, yalnız ekranı bekliyor; {len(ks)} satırda',t); assert n==1

if len(__import__('sys').argv)>2: open(p,'w').write(t)
print(yeni,q,sum(q.values()),len(hz),len(ks))
