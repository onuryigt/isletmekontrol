import re,collections,subprocess
S='/tmp/claude-0/s/973493848732/scratchpad'
p=__import__('os').environ.get('TABLO') or S+'/kanal/docs/ustunluk.md'; s=open(p).read().split('\n'); SUR=__import__('sys').argv[1]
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
TKT=lambda *n:T(W+'pos/posTopluKatalog.test.tsx',*n); SF=lambda *n:T(W+'pos/posSecenekFiyat.test.tsx',*n); MD=lambda *n:T(P+'delivery/MenuDraft.test.tsx',*n)
BY=lambda m:f'Bir bölümünün sunucusu hazır, ekranı bekliyor (docs/sozlesme/{m}.md).'
KF=lambda *n:T(P+'delivery/KioskFlow.test.tsx',*n); KS=lambda *n:T(P+'delivery/KioskSettings.test.tsx',*n); KM=lambda *n:T(P+'delivery/KioskMember.test.tsx',*n)
PS=lambda *n:T(P+'payment/PaymentScreen.test.tsx',*n); FS=lambda *n:T(W+'firstSteps.test.tsx',*n); AC=lambda *n:T(P+'payment/AccountCollection.test.tsx',*n)
GK=' Gerçek kiosk cihazında denenmedi.'
DA=lambda *n:T(W+'ai/disAsistan.test.tsx',*n)
Y={
'simpra-musteri-baglanti-59':('eşit','Adisyon ve teslimat olayları panelde eklenen dış adrese imzalı gider. Gönderilemeyen olay aralıklarla yinelenir; nedeni ve içeriği görünür, elle yeniden gönderilir.',SD+' Gönderenin imzayla doğrulanması bizde var. Gerçek bir dış alıcıyla denenmedi.',T(W+'api-access/webhooks.test.tsx','adres eklenir; imza anahtarı bir kez gösterilir','gönderimler: neden, içerik ve yeniden gönderme; durdurulmuş adreste kapalı')),
'simpra-musteri-baglanti-60':(None,'Anahtar şubeyle, son tarihle ve günlük istekle sınırlanır; izinler konu konu seçilir. İptal, arşiv, kullanım ve her isteğin kaydı görünür.','Simpra engellemeden önce yalnız izleyen bir kip sunuyor; bizde yok.',T(W+'api-access/webhooks.test.tsx','ödeme izni adisyon iznini de seçer; izin seçilmeden anahtar açılmaz')),
'simpra-rapor-personel-69':(None,'Anahtar konu izinleri, şube kapsamı, bitiş tarihi ve istek sınırıyla açılır. Yenilenince eskisi seçilen saate kadar çalışır. Kullanım, istek günlüğü, iptal ve arşiv var.','Engellemeden önce yalnız izleme kipi yazılmadı.',T(W+'api-access/webhooks.test.tsx','anahtar yenilenir, eskisinin kapanacağı an görünür; yenilenmiş anahtar yeniden yenilenmez')),
'isletme-110':('eşit','Zamanında teslim, karşılama, eksik teslim, fiyat sapması, ortalama süre ve harf notu ile geri çevirme oranı, tutarı, nedenleri ve son teslimatlar görünür; siparişe gidilir.',ID,T(W+'purchasing/purchasing.test.tsx','karneden açılır; geri çevrilen mal, neden ve teslimat görünür, siparişe gidilir')),
'isletme-44':('eşit','Açılış, oturum, tıklama, bakıp alma oranı, kategori payı, en çok tıklanan 20 ürün ve saatlik yoğunluk görünür; CSV ve Excel dosyası iner.',KD+' Oturum sayısı, bakıp alma oranı ve kategori payı bizde fazladan var.',T(P+'delivery/QrReportFilter.test.tsx','en çok tıklanan 20 ürün sırayla görünür','dosya ekrandaki tarih ve ürünlerle iner')),
'kurulum-rapor-77':(None,'Menü açılışı, ürün ve kategori tıklaması ile saatlik trafik görünür. Tarih ve ürün süzgeci, ilk 20 ürün ve dosya indirme var. Bakıp almayan oranı, masa doluluğu, misafir görüşü ve tavsiye oranı da var.','Menüye göre süzme yok.',T(P+'delivery/QrReportFilter.test.tsx','ürün seçilince yalnız o ürünün tıklamaları gelir; seçim listesi, açılış ve görüşler tam kalır')),
'kurulum-rapor-64':(None,'Etkin üye, kurulum, bildirim açılma, uygulama siparişi, hediye, ortalama puan, ödeme ile iade özeti ve personelin ilk satışları serbest tarihle görünür; dosya iner.','Sunucu en çok 366 gün açar, Kardo 731 gün. Abonelik raporu ve uygulama bahşişleri henüz yok.',T(W+'loyalty/appReport.test.tsx','net satışı, tahsilatı, bekleyen iadeyi ve ilk satışı yapan personeli gösterir')),
'bildirim-mobil-87':(None,'Ziyaret ya da siparişe 1-5 yıldız ve yorum, ortalama; tarih, şube ve yıldız süzgeci, sayfalama ve fiş bağlantısı var. İşletme yanıt yazar, müşteriye bildirim gider.','Ürün ve servis için ayrı puan, bahşiş ve satırda ürünler henüz yok. Yanıt yazma yalnız bizde.',T(W+'loyalty/appReport.test.tsx','yıldız ve şube süzgecini sunucuya gönderir, sayfayı başa alır, fişe bağlar')),
'isletme-35':('eşit','Çekmeceyi kimin, ne zaman, hangi cihazda ve neden açtığı listelenir. Tarih, sebep, sonuç, kişi ve terminale göre süzülür; bağlı adisyon açılır, bütün şubeler birlikte görülür.',ID,T(W+'pos/printers/PosDrawerLogPage.test.tsx','her neden, sonuç, personel ve terminal seçimi kendi sorgusunu gönderir; Tümü alanı sorgudan çıkarır','süzgeçler birlikte gider; temizle hepsini birden kaldırır')),
'simpra-musteri-baglanti-31':(None,'Kurye başına en çok paket sınırı ayarlanır; sınıra ulaşan kuryeye atanamaz. Otomatik atama en az paketi olan kuryeyi seçer.','Atama süresi ve gecikme uyarısı ayarı henüz yazılmadı.',T(E+'pos-teslimat-bolgesi.e2e-spec.ts','otomatik atama en az paketi olanı seçer, dolu kuryeyi atlar, hepsi doluysa açıkça durur')),
'simpra-musteri-baglanti-10':(None,'Panelde kart grubu açılır, numara üretilir ya da dosyadan alınır, bakiye yüklenir, kayıp kartın numarası değişir ve hareketler süzülür. Bir bölümünün sunucusu hazır, ekranı bekliyor (docs/sozlesme/hediye-karti.md).','Kasada kartla ödeme ve yükleme penceresi birleşmedi.',T(W+'finance/giftCards.test.tsx','kart üretir; yanıt kaybolursa aynı kimlikle yeniden dener','dosyadaki hatayı göndermeden, sunucunun reddettiği satırı dosya sırasıyla gösterir')),
'simpra-musteri-baglanti-4':('eşit','İşletme kendi müşteri türlerini ekler, sıralar ve karta bağlar.',SD,T(W+'pos/customers/customerCard.test.tsx','ekler, eski adı türe çevirir, sıralar')),
'simpra-musteri-baglanti-15':('eşit','Doğum günü, uzun süredir gelmeyen, puanı bitecek ve yeni üye için kendiliğinden mesaj kuralı açılır.','Rakipte bu mesajların çalıştığı kanıtlanmadı. Gerçek telefon bildirimiyle denenmedi.',T(E+'uygulama-icerigi.e2e-spec.ts','hoş geldin: kural açılmadan önceki üyeye gitmez; yeni üyeye bildirimi açınca, iki süreçte de bir kez gider')),
'bildirim-mobil-69':('eşit','Hikâyede 10 kareye kadar yazılı görsel, kapak, sıralama, yayın tarihleri, bağlantı ve görüntülenme sayısı var.',KD,T(W+'loyalty/mobileContent.test.tsx','sıralama bütün listeyi gönderir; düzenleme sıraya ve değişmeyen tarihin saniyesine dokunmaz')+' · '+T(E+'uygulama-icerigi.e2e-spec.ts','hikâye kapağı boşsa ilk kare gösterilir; sıralama görülme kaydını bozmaz, eksik listeyle yapılmaz')),
'bildirim-mobil-72':('eşit','Şube uygulamada gösterilir ya da gizlenir; uygulamaya özel ad, adres, görsel ve yorum bağlantısı verilir. Gün gün saat, açık/kapalı durumu ve yol tarifi görünür.',KD,T(P+'MemberAppPage.test.tsx','şubeler: açık/kapalı, kapanışa kalan dakika ve yol tarifi')+' · '+T(E+'uygulama-icerigi.e2e-spec.ts','şubenin uygulama adı, adresi, görseli ve yorum bağlantısı döner; boşsa şube bilgisi kullanılır')),
'bildirim-mobil-48':('eşit','İzin ekranında bağlantıya ad verilir, veri grubu seçmeden onaylanmaz, yazma araçları tek tek ve kapalı gelir, geçerlilik günü seçilir. Bağlantılar yapay zekâ ayarından kesilir.',KD+' Süre seçimi bizde var. Gerçek dış asistanla denenmedi.',DA('onay ekranı grup seçilmeden onaylamaz, adı ve araçları gönderir, yerel uygulamayı bildirir')),
'asistan-64':('eşit','Uygulama adı, dönüş adresi, bağlantı adı, veri grupları, tek tek yazma araçları, süre, onay ve ret görünür. Grup seçilmeden onaylanmaz; yerel uygulama uyarılır.',KD+' Gerçek dış asistanla denenmedi.',DA('onay ekranı grup seçilmeden onaylamaz, adı ve araçları gönderir, yerel uygulamayı bildirir')),
'asistan-65':(None,'4 okuma grubu (satış, finans, personel, operasyon) ve tek tek seçilen yazma araçları var.','Okuma izni dört grupta kalır, on bir ayrı seçim yok.',DA('yeni bağlantıda veri grubu seçilmeden anahtar oluşmaz; araçlar tek tek gönderilir')),
'asistan-67':(None,'Ad, tür, durum, veri grupları, yazma, bağlanma günü, onaylayan, son kullanım, çağrı sayısı ve kalan gün görünür; ad değişir, iptal, tek ve toplu arşiv var.','Yeniden bağlan uyarısı yok.',DA('bağlantının adı ve yazma araçları değişir; bağlanma günü ve onaylayan görünür')),
'asistan-71':(None,'Zaman, kaynak, işlem, özet, durum ve onaylayan görünür; tür, kişi ve güne göre süzülür. Onay, ret, geri alma, kayda gitme, CSV ve Excel var.','Hedef işletme ve merkezden etiketi yok.',DA('yazma kaydı tür, kişi ve güne göre süzülür; öneri ayrıntısı okunur')),
'asistan-72':(None,'Çağrılar gün gün, sonuç ve süreyle görünür; tarih, bağlantı ve hataya göre süzülür.','Harcanan ve kalan kontör bu kayıtta yer almaz.',DA('çağrı kaydı gün gün ve hatasıyla görünür, sonuca göre süzülür')),
'simpra-satis-63':('eşit','Kasa kapanmadan nakit, kart, mobil, yemek kartı ve öteki türler sayılır. Farkı yalnız rapor yetkisi olan görür; ayrı yetkili sayımı onaylar ya da gerekçeyle reddeder.',SD+' Kardo incelemesinde ara sayım görülmedi.',T(P+'drawer/AraSayim.test.tsx','kör sayımda sayılmayan türü, farkı, karar notunu ve düğmeleri göstermez','ret gerekçesi zorunludur ve karar sonrası düğmeler kapanır')),
'simpra-rapor-personel-9':('eşit','Cari sayfasında o carinin aldığı ürünler seçilen dönemle ve toplamıyla listelenir.',SD,T(W+'finance/ledger.test.tsx','ürünler, ürünü bilinmeyen satış ve toplam; tarih değişince yeniden sorulur')),
'simpra-urun-stok-21':('eşit','Türkçe dışında on dilde ad ve açıklama yazılır; Almanca, Fransızca ve Arapça da var.',ID,T('apps/web/src/lib/posCatalog.test.ts','dil adları: değişmediyse null, boşaltılan dil')),
'simpra-urun-stok-51':('eşit','Ürüne kasada geçerli satış saati ve günleri konur. Şube ve haftanın gününe göre satış sınırı ile QR menüde saat aralığı da var.',SD,T(W+'pos/posPanel.test.tsx','ürüne satış saati ve günü konur; yarım saat kaydedilmez, kapatınca kısıt kalkar')),
'simpra-urun-stok-117':('eşit','Hedef marj yazılınca reçete maliyetinden önerilen satış fiyatı ve bugünkü fiyatla farkı görünür.','Rakipte önerinin çalıştığı kanıtlanmadı.',T(W+'stock/fiyat-onerisi.test.tsx','hedef marj yazılınca önerilen fiyat ve farkı gelir; ayrıntıda da aynı hedef kullanılır')),
'isletme-129':(None,'Maliyetin kaynağı, önceki değeri ve elle girilen kayıtlar görünür. Yanlış girilen maliyet gerekçeyle iptal edilir ve önceki maliyete dönülür.','Seçilen iki kaydın farkını gösterme yok.',T(W+'stock/fiyat-onerisi.test.tsx','elle girilen maliyet nedeniyle iptal edilir; belgeden gelen kayıtta düğme yoktur')),
'isletme-62':('eşit','Yetkili yönetici paneli seçtiği personelin yetkisiyle 15 dakika, yalnız okuyarak görür; şeritte kişinin adı yazar.',KD,T(W+'person/memberSignIn.test.tsx','jeton yalnız yeni sekmeye yazılır; sekme engellenirse görüntüleme başlatılmaz','şerit kişinin adını yazar; bitirme kendi ucuna gider')),
'simpra-satis-7':('eşit','Ayar açıkken kasiyer adı, fiyatı, vergisi ve adediyle menüde olmayan ürün satar. Kesintide de adisyonda kalır ve bir kez eşitlenir.',SD,T(P+'PosD1a.test.tsx','menü dışı ürün KDV ve satır sınırıyla bir kez gönderilir')+' · '+T(P+'customOffline.test.tsx','kesintide menü dışı kalem adisyonu korur ve dönüşte satış anıyla bir kez eşitlenir')),
'isletme-37':('eşit','QR menü satış kataloğundan hazır gelir; sektöre göre örnek menü ya da Excel ile başlanır, birden çok menü görünümü var.',KD,T(W+'pos/sampleMenu.test.tsx','işletmenin türü önerilir; çıkarılan ürün gitmez, yalnız fiyatı yazılan satışa açılır')),
'simpra-satis-13':('eşit','Kasada adisyon açmadan zayi girilir; ürün satılmadan stoktan düşer. Gerekirse yetkili PIN sorulur.',ID,T(P+'PosD1a.test.tsx','kasa menüsünden zayi kaydı açar, satış adisyonu oluşturmaz (oturum kesildi: %s)')),
'simpra-rapor-personel-68':('eşit','Kişi, eylem, kayıt türü, şube, tarih ve metin süzgeci ile dosya var; ayrıntıda eski ve yeni değer alan alan görünür.',ID,T(W+'phase54.test.tsx','değişen alanların eski ve yeni değerini türüne göre yazar; uzun listeyi kapalı tutar')),
'simpra-satis-50':('eşit','İşletme kendi sipariş türlerini panelden ekler ve sıralar. Kasada, masada ve telefon siparişinde seçilir, fiyatı değişir, zorunluysa seçilmeden ödeme alınmaz.',ID,T(W+'pos/posSettings.test.tsx','işletme sipariş türlerini temizler, Türkçe tekrarı reddeder ve zorunluluğu kaydeder')),
'simpra-urun-stok-59':('eşit','Kendi sipariş türü panelden açılır ve ayrı fiyat listesi bağlanır; kasada o fiyat geçer. Hazır kanallar için ayrı fiyat girilir; kanal payları raporu vardır.',ID,T(W+'pos/posFiyatListeleri.test.tsx','şube, bölüm ve kendi sipariş türü birlikte bağlanır; hazır olmayan kasa adıyla söylenir')),
'simpra-satis-56':('eşit','Her terminale açılışta gösterilecek salon seçilir; terminal masalarla ya da hızlı satışla açılır.',ID,T(W+'pos/posSettings.test.tsx','terminal açılış salonu yalnız bu şubenin etkin bölümlerinden kaydedilir')+' · '+T(P+'FloorScreen.search.test.tsx','terminal açılış bölümü son salondan önce gelir, yenileme elle seçilen salonu bozmaz')),
'isletme-39':('eşit','Kare ve geniş görsel, alerjen, kalori, etiket, açıklama, hazırlama süresi ve satış saatleri girilir.',ID,MD('geniş görsel taslağa yazılır ve kaldırılır; sunucu bilmiyorsa alan çıkmaz')),
'simpra-musteri-baglanti-25':('eşit','Rezervasyon açılır, düzeltilir, bekleme listesine alınır, istek onaylanır ya da reddedilir ve misafir kasada masasına oturtulur.',SD,T(W+'pos/reservations/reservations.test.tsx','yeni rezervasyonda uygun masa kendiliğinden seçilir; engelli misafir ancak onayla alınır','bekleme listesine alınan misafirden gün, saat ve masa istenmez')),
'simpra-satis-97':('eşit','Fişteki karekod 30 gün açılan dijital fişi gösterir: ürün, KDV, indirim ve ödeme görünür, sayfa yazdırılır.',ID,T(P+'OrderTrackingPage.test.tsx','ödenen fişi kişisel alanlar olmadan açar, iade için yeniler ve kodsuz yazdırır')),
'simpra-urun-stok-7':('eşit','Liste arama, kategori, vergi, tür, satış durumu ve reçeteye göre süzülür; görünen sütunlar seçilir ve hatırlanır.',SD,T(W+'pos/katalogListesi.test.tsx','KDV, tür, satış durumu ve reçeteye göre süzer; süzgeç adreste kalır, temizlenir','sütun gizlenir ve eklenir; seçim sonraki açılışta hatırlanır')),
'simpra-urun-stok-41':('eşit','Seçilen ürünlere yüzde ya da tutar uygulanır, yuvarlanır, istisna ürün çıkarılır; sebep ve ileri tarih girilir. Son 7 günde zam görmüş ürün uyarılır.',SD,T(W+'pos/katalogListesi.test.tsx','listelenenlerin hepsi seçilir, istisna çıkarılır, tutar uygulanır; sıfıra inecek ürün değişmez ve söylenir')),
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
yeni=sum(1 for v in Y.values() if v[0]=='eşit'); t,n0=re.subn(r'Son güncelleme: 28 Aralık 2026\. 29\. güncellemede [^\n]*?eşit oldu\.',f'Son güncelleme: {__import__('os').environ['TARIH']}. 30. güncellemede panel, rezervasyon, uygulama içeriği, dış bağlantı ve kasa ekranları işlendi; {yeni} satır eşit oldu.',t); assert n0==1
t,n=re.subn(r'\*\*\d+\*\* "eksik" satırın sunucusu hazır ve testli, yalnız ekranı bekliyor; \d+ satırda',f'**{len(hz)}** "eksik" satırın sunucusu hazır ve testli, yalnız ekranı bekliyor; {len(ks)} satırda',t); assert n==1

if len(__import__('sys').argv)>2: open(p,'w').write(t)
print(yeni,q,sum(q.values()),len(hz),len(ks))
