import re,collections,subprocess
S='/tmp/claude-0/s/973493848732/scratchpad'
p=__import__('os').environ.get('TABLO') or S+'/kanal/docs/ustunluk.md'; s=open(p).read().split('\n'); SUR=__import__('sys').argv[1]
def oku(f):
    t=''
    for u in SUR.split(','):
        r=subprocess.run(['git','-C','/home/user/isletmekontrol','show',f'{u}:{f}'],capture_output=True,text=True)
        if r.returncode==0: t+=r.stdout
    return t or None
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
TKT=lambda *n:T(W+'pos/posTopluKatalog.test.tsx',*n); SF=lambda *n:T(W+'pos/posSecenekFiyat.test.tsx',*n); MD=lambda *n:T(P+'delivery/MenuDraft.test.tsx',*n)
BY=lambda m:f'Bir bölümünün sunucusu hazır, ekranı bekliyor (docs/sozlesme/{m}.md).'
KF=lambda *n:T(P+'delivery/KioskFlow.test.tsx',*n); KS=lambda *n:T(P+'delivery/KioskSettings.test.tsx',*n); KM=lambda *n:T(P+'delivery/KioskMember.test.tsx',*n)
PS=lambda *n:T(P+'payment/PaymentScreen.test.tsx',*n); FS=lambda *n:T(W+'firstSteps.test.tsx',*n); AC=lambda *n:T(P+'payment/AccountCollection.test.tsx',*n)
GK=' Gerçek kiosk cihazında denenmedi.'
DA=lambda *n:T(W+'ai/disAsistan.test.tsx',*n)
C='apps/web/src/components/'; L='apps/web/src/lib/'
Y={
'isletme-94':('eşit','Son 14 günün adisyonunda kalem silinir, geri alınır, ürün değişir; ödeme eklenir, silinir ve silinen ödeme kasada ya da panelde geri alınır. Yeni çekim ve para üstü oluşmaz.',KD+' Kartla cihazdan geçen ödeme ile puan geri alınmaz.',T(W+'receipts.test.tsx','silinen ödeme önce onay ister, çift tıklamada tek kayıt geri gelir ve fiş yenilenir')+' · '+T(P+'payment/PaymentRestore.test.tsx','çift basışta tek geri alma gönderir, kalan hesap açık kalır')),
'simpra-satis-37':('eşit','Bir düğmeye indirim, servis ücreti, onay, ödeme, fiş, çekmece ve gidilecek ekran sırayla bağlanır; en çok 12 düğme. Ödeme yönteminde not isteğe bağlı ya da zorunlu olur, hazır notlardan seçilir; düğmenin kendi notu da olabilir.',SD+' Gerçek çekmece ve yazıcıyla denenmedi.',T('apps/web/src/pages/panel/pos/posSettings.test.tsx','ödeme düğmesi adımları tek ödeme çevresinde sıralanır ve son ekran sonda kalır')+' · '+T(P+'payment/ButtonPayment.test.tsx','düğme açıklaması zorunlu ödeme notunu doldurur ve silinirse onay verilemez','kasiyer isteğe bağlı hazır notu silerse önceki metin geri gelmez')),
'simpra-satis-14':('eşit','Ödenmiş adisyon tam ya da kalem seçerek iade edilir. Adisyon bulunamazsa ürün, tutar, yöntem ve sebep seçilerek yetkili onayıyla iade yapılır; istenirse ürün stoğa döner. İşletme ayarından açılır.',SD+' Yazarkasa bağlıyken fişsiz iade yapılamaz.',T(P+'LooseRefund.test.tsx','yanıt kaybında aynı iade ile devam eder, ikinci kez para verdirmez','yerel onayı aynı işlemle ister, PIN saklamaz ve stoğa dönüşü doğrular')),
'simpra-musteri-baglanti-10':('eşit','Kart grubu, şube ve son gün seçilir; numara toplu üretilir ya da dosyadan alınır, bakiye topluca yüklenir. Kasada kart okutulur, yüklenir, yükleme geri alınır ve SMS onayıyla ödeme yapılır. Günlük yenilenen kart ve hareket dökümü var.',SD+' Gerçek SMS ve kart okuyucuyla denenmedi.',T(P+'payment/GiftDesk.test.tsx','çift onayda tek yükleme yapar ve açık kasayı gönderir','geri almada sebep ve ikinci onay gerekir, aynı satır tekrar kullanılamaz')+' · '+T(P+'payment/GiftCardPay.test.tsx','okuyucu iki kez Enter gönderse de tek sorgu yapar, kart değişince eski kodu unutur')),
'simpra-satis-32':('eşit','Kasada dövizle nakit alınır, para üstü işletme biriminde hesaplanır; son döviz ödemesi ikinci müşteri penceresinde görünür. Kasa sayımında her döviz ayrı sayılır. Kur panelden elle girilir.',SD+' Kur bir servisten kendiliğinden gelmez. Ayrı müşteri ekranı cihazıyla denenmedi.',T(P+'payment/ForeignCash.test.tsx','kapanış ekranı alınan dövizi ve işletme birimindeki para üstünü ayırır','sunucunun reddettiği kur yeni liste gelene dek tekrar gönderilmez')+' · '+T(W+'pos/CurrencyRates.test.tsx','eşzamanlı kayıtta eski taslak tekrar gönderilmez')),
'simpra-urun-stok-58':(None,'İşletmenin kabul ettiği dövizler ve kurları panelden girilir, kasada nakit ödemede kullanılır. %20’den büyük kur değişikliği kayıttan önce uyarılır.','Satış yerine (gelir merkezine) özel döviz seçimi yok.',T(W+'pos/CurrencyRates.test.tsx','kur ondalıklarını korur, yeni döviz ekler, değişmeyen kuru tutar ve çift onay tek kayıt olur')),
'kurulum-rapor-2':('eşit','6 haneli kod ya da bağlantıyla doğrulanır; yanlış yazılan adres aynı pencereden düzeltilir. Kod 60 dakika geçerlidir, yenisi 60 saniyede bir istenir. Doğrulamadan panel kullanılır.',KD,T(W+'onboarding.test.tsx','yanlış yazılan adres aynı pencereden düzeltilir; kod formu gönderilmez')),
'kurulum-rapor-4':(None,'Panelin üstünde uyarı bandı ve kod penceresi var. Pencere açılınca geçerli kod yoksa kod kendiliğinden gider.','Telefon doğrulaması kapalı olduğu için panelde görünmez.',T(W+'onboarding.test.tsx','pencere açılınca geçerli kod yoksa kod kendiliğinden bir kez gider','geçerli kod varken ya da bekleme sürerken kendiliğinden gitmez')),
'kurulum-rapor-13':('eşit','Rehberler bölümlere ayrılır ve aranır; ilerleme, yarıda kalanlar ve sıfırlama var. Ön koşulu eksik rehber kilitli durur, gereken sayfaya götürür. İşletme sahibi ekibin durumunu da görür.',KD,T(L+'rehberGelistirme.test.tsx','yalnız uyan rehberler ve bölümleri kalır; uyan yoksa söylenir, temizlenince hepsi döner','başlatılamaz; gereken kaydı ve açılacağı sayfayı gösterir')),
'kurulum-rapor-16':('eşit','Gerçek sayfada ilgili yeri vurgular, klavyeyle gezilir, sayfa değişse de sürer ve kaldığı adım sunucuda saklanır. Bitince sıradaki rehberi önerir.',KD,T(L+'rehberGelistirme.test.tsx','adım başka sayfadaysa oraya gider ve tur sürer; geri dönünce önceki sayfa açılır','tur bitince önerilir; başlatınca o sayfaya gider, kapatınca kaybolur')),
'kurulum-rapor-17':(None,'Başlıktaki düğme ve yardım balonu sayfanın bütün rehberlerini listeler. Balonda yardım, destek talebi, öneri ve arama var; WhatsApp ve telefon bağlantısı numara tanımlanınca çıkar.','Destek telefonu ve WhatsApp numarası henüz tanımlı değil; numara Onur’dan beklenir.',T(L+'rehberGelistirme.test.tsx','başlıktaki düğmede öbür rehber de listelenir ve başlar','yardım balonunda da listelenir')),
'simpra-musteri-baglanti-67':('eşit','Yardım balonunda sayfa açıklaması, sayfanın bütün rehberleri, yardım yazıları, destek talebi ve öneri var.',SD+' Kardo’daki WhatsApp ve telefon yolu numara tanımlanınca çıkar (kurulum-rapor-17).',T(L+'rehberGelistirme.test.tsx','yardım balonunda da listelenir')),
'kurulum-rapor-19':('eşit','Sayfa, ayar ve eylem arar; harf atlanınca ya da yanlış yazılınca da bulur. Kişi, fiş, fatura ve ürün kaydı da bulur (Kardo kayıt aramaz); son açılanları gösterir.','Kardo ile aynı düzeyde; kayıt araması bizde var.',T(L+'aramaYazim.test.ts','doğru yazılan varsa yalnız o gelir; benzeyenler karışmaz','dört harften kısa sözcükte ve rakamda tahmin yapılmaz')),
'kurulum-rapor-29':('eşit','Kapalı modül ve eksik yetki ayrı açıklanır. Kişi hesap sahibinden panel içinden notla erişim ister; başka işletmede kaydı varsa oraya geçmesi önerilir.',KD,T(W+'access/noAccess.test.tsx','başka işletmede de kaydı varsa oraya geçmeyi önerir; tek işletmede çıkmaz')),
'kurulum-rapor-27':('eşit','Merkezden bütün müşterilere süreli duyuru bandı yayınlanır; kişi kapatınca yalnız onda kalkar. Geciken abonelik ödemesi son tarihiyle panelin üstünde görünür ve ödeme sayfasına götürür.',KD,T(W+'duyuruBandi.test.tsx','duyuru her sayfada görünür, ayrıntıya götürür; kapatınca okundu sayılır ve kalkar')+' · '+T(W+'odemeUyarisi.test.tsx','panelde son tarihiyle görünür ve aboneliğe götürür')),
'bildirim-mobil-15':(None,'Geciken abonelik ödemesi panelin üstünde son tarihiyle görünür ve abonelik sayfasına götürür.','Eksik fatura bilgilerini sayan uyarı yok.',T(W+'odemeUyarisi.test.tsx','panelde son tarihiyle görünür ve aboneliğe götürür','abonelik sayfasında ve sahibi olmayana çıkmaz')),
'simpra-ek-9':('eşit','Yardım sayfasında internet ve şube içi adres ile kapı listesi var; ağ sorumlusuna verilecek metin kopyalanır.',SD,T(W+'help/NetworkAddresses.test.tsx','yardım sayfasında internet ve şube içi kapıları listeler; metni kopyalar','ana kasa kapıları Windows uygulamasının dinlediği kapılarla aynı')),
'isletme-85':('eşit','Ağırlıklı evet/hayır soruları, günde bir yanıt, isteğe bağlı gerekçe; gün, soru ve kişi özeti var.',KD,T('apps/web/src/pages/uPersonel.test.tsx','eski sunucuda gerekçe alanı çıkmaz; doldurulan ankette kendi gerekçesi görünür')),
'bildirim-mobil-32':('eşit','Şube görevi görür, not yazar, fotoğraf, görsel ve PDF ekler, tamamlar. Fotoğraf ya da not zorunlu tutulabilir; kontrol listesi, tekrar, gecikme işareti ve yönetici puanı var.',KD+' Not sınırı 1000 karakter (Kardo 2000); PDF gerçek telefonda denenmedi.',T('apps/web/src/pages/staff/taskFiles.test.tsx','dosya eklenir; sunucunun reddi ekranda yazılır','10 MB üstü dosya gönderilmez')),
'bildirim-mobil-4':('eşit','Panel açıkken gelen bildirim ekranda kısa mesaj olur; açmak ilgili sayfaya götürür, kapatmak okundu sayar. Bağlantı koparsa yeniden kurulur ve liste tazelenir.',KD,T(C+'liveNotices.test.tsx','okunan fatura, mesaiye gelmeyen ve açık adisyon kendi ekranını açar','en çok üç kısa mesaj durur; kapatılan okundu sayılır')),
'bildirim-mobil-3':('eşit','Menüde duran sayfa. Tümü, okunmamış, okunmuş ve tür süzgeci, okunmadıya çevirme, devamını getirme, toplu işlem ve bir türü 1, 7, 30 gün ya da süresiz susturma var.','Kardo ile aynı düzeyde; sayfalama ve toplu işlem bizde var.',T(W+'notifications/NotificationsPage.test.tsx','yeni sunucuda okunmuş ve tür süzgeci sunucuya gider; tür seçiliyken toplu düğmeler görünmez','okunmuş satır ve seçimdeki okunmuşlar yeniden okunmadı yapılır')),
'kurulum-rapor-24':('eşit','Ekip kartında çalışanlar, mola, izin ve görevler var. Molayı aşan yazıyla ayrılır ve öne gelir; biten görevde bitiren kişi ve notu görünür.',KD,T(W+'overview.test.tsx','molayı aşan yazıyla ayrılır ve öne gelir; biten görevler notuyla görünür')),
'kurulum-rapor-40':(None,'Masa başına ciro, oturma süresi, devir ve ürün adedi iki yıla kadar açılır. Adisyon açılmayan masalar ve masa geçmişi ayrı görünür.','Ayrıntıda bütün zamanlar seçeneği yok.',T(W+'sales-reports/reportIntegrity.test.tsx','kırılımı yazmayan eski sunucuda gün ve 92 gün sınırı kalır; masa raporu iki yıla açılır')),
'simpra-urun-stok-68':('eşit','Merkez bir modülü şubede izinli, yasak ya da zorunlu yapar; ödeyen taraf ve onay kuralı belirlenir. Zorunlu modül şubede kapatılamaz.',SD,T(W+'market/FranchisePage.test.tsx','sunucu tanıyorsa modülü zorunlu yapar; talep kapanınca zorunluluk da kalkar')),
'simpra-satis-4':(None,None,'Kasada kadın, erkek ve çocuk sayısı girilir; ama bunu açan işletme ayarı ve raporun ekranı yok.',T(P+'PosTables.test.tsx','kişi dağılımı açılış ve düzenlemede toplamla birlikte gider (%s)')),
'isletme-177':(None,None,'Son faturaları türe göre sekmeleme yok. Doğum günleri artık 30 gün önceden görünür.',''),
'kurulum-rapor-22':('eşit','Satış, kanal, ödeme, en çok satan ürün ve seçilen dönemin saatlere göre satışı aynı tarihlerle ilgili rapora bağlanır. Açık masa sayısı canlıdır, dönemden etkilenmez.',KD,T(W+'pano/panoCanliDagilim.test.tsx','dönemin saatleri ve dönemden bağımsız açık masa; rapor bağlantısı aynı tarihleri taşır')),
'kurulum-rapor-25':('eşit','Dikkat isteyen durumlar ilgili sayfaya bağlanır. Yüksek ikram ve iptal uyarısı açılınca fişi, masası, kişisi ve tutarı; reçete uyarısında birimi yanlış reçeteler görünür.',KD,T(W+'overview.test.tsx','uyarının dayandığı fişler ve reçeteler isteyince açılır; yapan bilinmiyorsa fişi açan yerine yazılmaz')),
'isletme-175':('eşit','Uzun açık adisyon, son dört haftaya göre yüksek ikram, satışsız çekmece açılışı, uzun açık kasa ve birimi yanlış reçete uyarır. Ayrıntıda fiş, masa, kişi ve tutar görünür.',KD,T(W+'overview.test.tsx','uyarının dayandığı fişler ve reçeteler isteyince açılır; yapan bilinmiyorsa fişi açan yerine yazılmaz')),
'kurulum-rapor-31':('eşit','Raporlar şubenin gün başlangıcına göre iş gününü kullanır. Kırılım uzunluğa göre gün, hafta ya da ay olarak kendiliğinden seçilir ve elle değişir.',KD+' Gün başlangıcı ve çalışma saati yoksa 00:00 alınır (Kardo 06:00).',T(W+'sales-reports/reportIntegrity.test.tsx','kırılım seçilmediyse sunucunun kullandığı görünür; gün seçilince adrese yazılır ve sınır daralır')),
'kurulum-rapor-52':('eşit','Banknot adetleri, kapalı sayım, giderler, sistemle fark, onay, yeniden açma ve silme var. Paket siparişlerinin kapıda nakit, kapıda kart ve çevrim içi tutarı ayrı yazar, farka katılmaz. Şube sütunu ve süzgeci var.',KD,T(W+'finance/closingDeliveries.test.tsx','kapıda alınan nakit ve kart ile ciroya giren tutar yalnız sunucu yazınca görünür')),
'isletme-90':('eşit','Şube açıklama, fotoğraf, görsel ve PDF ekler, görevi bitirir ve merkezin onayını bekler; merkez onaylar ya da nedeniyle geri gönderir. Puanlı değerlendirme ve hatırlatma var.',KD+' PDF gerçek telefonda denenmedi.',T('apps/web/src/pages/staff/taskFiles.test.tsx','dosya eklenir; sunucunun reddi ekranda yazılır','yalnız kaldırabileceği dosyada kaldırma çıkar ve onay ister; dolu görevde ekleme yok')),
'isletme-169':('eşit','Şube listesinde şehir, ilçe, son satış ve hesap sahibine sonraki ödeme görünür. Adres, konum, çalışma ve sessiz saatler, hazırlık durumu, arşiv, bölge, biçim ve belgeler var.',ID,T(W+'branchCopy.test.tsx','kartta son satışı, şehri ve bir kez sonraki ödemeyi gösterir','satış ya da abonelik görme yetkisi olmayana o satırlar çıkmaz')),
'simpra-rapor-personel-66':('eşit','Şube kopyalarken seçilen kişiler aynı rolle yeni şubeye eklenir, eski şubesinde de kalır. Eklenemeyen kişi nedeniyle yazılır.',SD,T(W+'branchCopy.test.tsx','seçilen bölümleri ve kişileri gönderir, sonucu ve atlananları gösterir')),
'simpra-urun-stok-63':(None,'Var olan şubeden yenisi açılır; salon ve masalar, istasyonlar, şube fiyatları ve seçilen kişiler taşınır.','Yazıcı, kasa, çalışma saati, fiş şablonu ve paket servis ayarı kopyalanmaz.',T(W+'branchCopy.test.tsx','seçilen bölümleri ve kişileri gönderir, sonucu ve atlananları gösterir')),
'bildirim-mobil-8':('eşit','Rapor dosyası hazır olunca kısa mesaj çıkar. Vardiya, izin, rapor dosyası ve toplu fatura okuma ekranları değişiklik olunca kendiliğinden tazelenir.',KD,T(C+'liveNotices.test.tsx','değişen konu yalnız ilgili sorguları tazeler, bilinmeyen konu atlanır')),
'bildirim-mobil-44':(None,'6 haneli kod ya da bağlantıyla doğrulama. Pencere açılınca kod kendiliğinden gider, yanlış adres aynı pencerede düzeltilir, 60 saniye sonra yenisi istenir.','Telefona SMS doğrulaması kapalı; SMS firması hesabı bekler.',T(W+'onboarding.test.tsx','pencere açılınca geçerli kod yoksa kod kendiliğinden bir kez gider','yanlış yazılan adres aynı pencereden düzeltilir; kod formu gönderilmez')),
'asistan-7':('eşit','Saate göre isimli selam, genel merkez için ayrı metin, öne çıkan sorular, son üç konuşma ve "Tümünü gör"; kurulum, rapor ve bildirim düğmeleri.',KD,T(A+'AssistantSuggestions.test.tsx','birden çok şubeyi gören kişiyi genel merkez metni karşılar; tek şubede çıkmaz')+' · '+T(PN,'boş sohbette son üç konuşma açılır, tümü geçmişte')),
'asistan-6':('eşit','Sağlayıcı yokken hazır sorular çalışmayı sürdürür; yönetici "Yapay zekâ ayarlarını aç" düğmesini görür, başkasına çıkmaz.',KD,T(R,'sağlayıcı yoksa yönetici ayarlara gider; başkasına düğme çıkmaz')),
'asistan-11':('ileri','Eski yanıt "Önceki yanıt" işaretiyle sohbette kalır; son iki yanıt tarih ve modeliyle tek düğmeyle yan yana da açılır.','Kardo yalnız alt alta gösterir. Yan yana pencere, sorular farklı olsa da son iki yanıtı alır.',T(R,'yeniden denenen sorunun eski yanıtı')+' · '+T(PN,'son iki yanıt tarih ve modeliyle yan yana açılır; tek yanıtta düğme yoktur')),
'asistan-9':(None,'Son soru kutuya gelir, en çok 8000 karakterle düzeltilip yeniden gönderilir; Esc vazgeçer, eski yanıt "Önceki yanıt" diye ayrılır.','Eski soruda düzenlendi etiketi yok; belgeli soruda ve serbest soru kapalıyken çalışmaz.',T(A+'AssistantSuggestions.test.tsx','uzun soru 8000 karaktere kadar yazılır')+' · '+T(PN,'soru düzenlenirken Esc düzenlemeden çıkar, asistan açık kalır')),
'isletme-157':('eşit','Damga eşiği 2-100 arası seçilir, dolunca bir ürün ücretsiz olur. Kazandıran ve ödül ürünleri program sayfasında ayrı seçilir.',KD,T(W+'loyalty/loyalty.test.tsx','seçilen kategori damga kapsamı olarak kaydedilir; dokunulmayan ödül kapsamı gönderilmez')),
'isletme-160':('eşit','Sadakatin geçerli olduğu ödeme yöntemleri, kazandıran ürünler ve indirimin geçtiği ürünler seçilir: tümü ya da seçilenler.',KD,T(W+'loyalty/loyalty.test.tsx','bütün ürünlere dönüş null gider; yüzde indirimde yalnız indirim alan ürünler sorulur')),
'simpra-musteri-baglanti-14':(None,'Puan, damga ve yüzde indirim kasada çalışır; kademeler düzenlenir, kazandıran ve ödül ürünleri seçilir.','Kioskta sadakat kullanan ekran yok.',T(W+'loyalty/loyalty.test.tsx','seçilen kategori damga kapsamı olarak kaydedilir; dokunulmayan ödül kapsamı gönderilmez')),
'simpra-satis-29':(None,'Ödeme alınmadan verilen hesap fişinde bahşiş oranları ve tutarları basılır; fiş şablonunda açılır.','Tek görünüm var; Simpra altı görünümden seçtiriyor.',T(W+'pos/pos6.test.tsx','hesap fişi bahşiş ve kişi başı tutar koşullarını açıklar ve iki seçimi birlikte saklar')),
'kurulum-rapor-1':(None,None,'Kayıtta il ve ilçe artık sorulur. Kampanya e-postası bilgisi ve reklam izi yok.',''),
'bildirim-mobil-42':(None,None,'İl ve ilçe artık sorulur. Reklam kaynağı bilgisi yok.',''),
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
        if k in ('bildirim-mobil-16','isletme-75','kurulum-rapor-59','bildirim-mobil-63'): c[5]=re.sub(r' (Sunucusu hazır ve testli, ekranı|Bir bölümünün sunucusu hazır, ekranı) bekliyor \([^)]*\)\.','',c[5])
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
yeni=sum(1 for v in Y.values() if v[0]=='eşit'); t,n0=re.subn(r'Son güncelleme: [^\n]*? 30\. güncellemede [^\n]*?eşit oldu\.',f'Son güncelleme: {__import__('os').environ['TARIH']}. 31. güncellemede hediye kartı, döviz, iade, yardım, bildirim, ana sayfa uyarıları, şube kopyalama ve duyuru işlendi; {yeni} satır eşit oldu.',t); assert n0==1
t,n=re.subn(r'\*\*\d+\*\* "eksik" satırın sunucusu hazır ve testli, yalnız ekranı bekliyor; \d+ satırda',f'**{len(hz)}** "eksik" satırın sunucusu hazır ve testli, yalnız ekranı bekliyor; {len(ks)} satırda',t); assert n==1

if len(__import__('sys').argv)>2: open(p,'w').write(t)
print(yeni,q,sum(q.values()),len(hz),len(ks))
