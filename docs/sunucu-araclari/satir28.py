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
TKT=lambda *n:T(W+'pos/posTopluKatalog.test.tsx',*n); SF=lambda *n:T(W+'pos/posSecenekFiyat.test.tsx',*n); MD=lambda *n:T(P+'delivery/MenuDraft.test.tsx',*n)
BY=lambda m:f'Bir bölümünün sunucusu hazır, ekranı bekliyor (docs/sozlesme/{m}.md).'
Y={
'simpra-satis-28':('eşit','En çok beş oran ve serbest tutar var, ödeme yöntemine göre açılır. Yöntem başına bahşiş tavanı konur; tavanı aşan öneri tavana iner ve nedeni yazılır.',SD,T(W+'pos/posPayments.test.tsx','kayıtlı bahşiş tavanını gösterir ve boşaltınca kaldırır')),
'simpra-kasa-5':('eşit','Kasada şubenin son 30 günde en çok satan, o an satılabilen ürünleri ayrı sekmede sırayla görünür. Elle seçilen Favoriler sekmesi de var.',SD+' Bizde arama penceresinde değil, ürün sekmelerinde durur.',T(P+'BestSellers.test.tsx','çok satanlarda sunucu sırası korunur, tekrar ve bilinmeyen ürün atlanır, güncel fiyatla eklenir')),
'simpra-urun-stok-12':('eşit','Seçilen ürünlerde yazıcı, seçim grubu, açıklama, favori, servis sırası ve satış durumu birlikte değişir; kaç ürünün değişeceği önce gösterilir. Taşıma, arşiv, fiyat, KDV, ad ve barkod da topludur.',SD,TKT('yalnız seçilen alanlar önce ön izlenir, sonra aynı sayıyla kaydedilir','katalog arada değiştiyse kaydetmez, sayıları yenileyip yeniden onay ister')),
'simpra-urun-stok-15':('eşit','Seçilen ürünlerin şube fiyatı ve satış durumu tek işlemle merkezdekine döner. Önce şube şube sayısı gösterilir, son işlem geri alınır.',SD,TKT('ön izleme şubeleri sayar; kayıt aynı sayıyla gider ve sonuç yazılır','son dönüş onayla geri alınır; dokunulmayan ürünler adlarıyla yazılır')),
'simpra-urun-stok-29':('eşit','Zorunluluk, en az, en çok ve tekrar seçme grupta belirlenir; aynı grubun en az ve en çok sayısı ürüne göre değiştirilir.',SD,SF('ürün penceresinde yazılan sınır tam listeyle gider; boy grubunda sınır sorulmaz','kayıtlı sınır görünür, silinince grubun sınırına döner')),
'simpra-urun-stok-32':('eşit','Porsiyon grubu var; her boyun fiyat farkı ya da çarpanı (1,5 porsiyon) yazılır, şubede ayrı fiyat verilir. Her boya ayrı barkod ve stok bağı verilir.',SD,SF('boya çarpan yazılır; aralık denetlenir, stok bağı varken uyarılır','yalnız değişen seçenek gider; boş kutu merkez fiyatına döndürür, 0 ücretsizdir')),
'simpra-urun-stok-31':('eşit','Birden çok seçim grubu birlikte düzenlenir, arşivlenir ve ada göre sıralanır; grup içindeki seçenekler tek pencerede değişir.',SD,TKT('yalnız değiştirilen alanlar ve ada göre sıra gönderilir','arşivlemeden önce kaç ürünün etkileneceğini söyler; engelleyen grubun adı hatada görünür')),
'isletme-170':('eşit','Şubeler yan yana: ciro, fiş, kişi, indirim, ikram, servis, zayi, iptal, ödeme türleri, her paket platformu ayrı sütunda ve önceki dönem. Şubenin son satış saati ve geciken şube işareti görünür; şubeden gün defterine geçilir.',KD,T(W+'sales-reports/reportNetwork.test.tsx','ciroda aynı adlı şubeleri kimlikle eşler, eksik şubeyi güncel saymaz ve raporla yeniler')),
'kurulum-rapor-62':('eşit','Şube başına ciro, fiş, kişi, indirim, ikram, zayi, ödeme tipleri ve önceki dönem değişimi tek tabloda. Her şubenin son satış saati ve gecikip gecikmediği yazar. Satır gün defterine bağlanır, Excel iner. Farklı para birimleri toplanmaz.',KD,T(W+'sales-reports/reportNetwork.test.tsx','ciroda aynı adlı şubeleri kimlikle eşler, eksik şubeyi güncel saymaz ve raporla yeniler','101 şubeyi işletme süzgeciyle iki grupta getirir ve kaynağın durumunu korur')),
'isletme-171':('eşit','Şubeler raporundan tek dosyada özet ve şube başına gün gün ciro sayfası iner; istenen şube dışarıda bırakılır.',KD+' Düğmenin ayrı ekran testi yok; tarayıcıdan gerçek sunucuda denendi.',T(E+'rapor-suzgec-sutun.e2e-spec.ts','Excel her şube için gün gün ciro sayfası yazar; sayfa toplamı şube raporuna eşittir')),
'isletme-48':('eşit','Kanal başına oran başlangıç tarihiyle yazılır, geçmişi görünür ve yalnız o günden sonrasını etkiler. Oranı girilmemiş kanalda net ciro ve kâr yazılmaz, eksik olduğu söylenir. Hakediş ve kesinti kaydedilip karşılaştırılır.',ID,T(E+'pos-kanal-komisyon.e2e-spec.ts','oran değişince eski satış kendi oranını korur; ileri tarihli oran bugünü etkilemez')+' · '+T(P+'delivery/ServerWatch.test.tsx','boş ve geçersiz değerleri sıfıra çevirmez, yalnız açık seçimle oranı kaldırır')+' · '+T(W+'sales-reports/reportIntegrity.test.tsx','kanal satırında ve toplamda eksik oranı sıfır komisyondan ayırır')),
'simpra-rapor-personel-7':('eşit','Ürün satış raporunda istenince maliyet, brüt kâr ve marj sütunları açılır. Maliyeti bilinmeyen ürün çizgiyle yazılır ve reçetesine geçilir; Excel ve CSV aynı sütunları taşır. Maliyeti yalnız yetkili görür.',SD,T(W+'sales-reports/urunKari.test.tsx','bilinmeyen maliyet çizgiyle yazılır, sıfır olmaz; toplamın eksik olduğu uyarıda söylenir','sayfa açıkken yetki alınırsa yenileyince maliyet kalkar, geri verilince gelir')),
'kurulum-rapor-33':('eşit','Tümü, kasa ve paket sekmeleri, platform süzgeci, 731 gün, pay, ortalama fiyat ve rapor grubu var. İstenince maliyet, kâr ve marj da görünür. Excel ve CSV iner.',ID,T(W+'sales-reports/urunKari.test.tsx','CSV, Excel ve arka plan dosyası ekrandaki süzgeç ve maliyetle istenir; maliyet kapalıysa istenmez')),
'isletme-38':('eşit','İçerik taslakta düzenlenir, ön izlenir, tek düğmeyle yayına çıkar ve son yayın geri alınır. Ürünler sürüklenerek, kategoriler okla sıralanır. Menü 8 dilde PDF basılır.',KD+' Kategori sürüklenmez, okla taşınır.',MD('kaydedilmemiş değişiklik önce taslağa yazılır, sonra yayımlanır; menü arada değiştiyse yeniden sorulur','klavyeyle sıralanan ürün ve taşınan kategori sıra numarasını değiştirir','son yayın geri alınır, taslak silinir, ön izleme sipariş göndermez')),
'bildirim-mobil-82':('eşit','Kategori ve ürün için QR menüde ve uygulamada ayrı göster anahtarları var. Ürün aranır, görseli, açıklaması, etiketi, alerjeni ve kalorisi düzenlenir.',KD,MD('görünürlük, uygulama seçimi ve kanal adı taslağa yazılır; misafire geçmez')),
'simpra-satis-71':(None,'Terazinin bastığı barkod okunur. Kilogramla satılan ürünlerin kod, ad ve fiyat dosyası şube ve önek seçilerek iner.','Dosyayı e-postayla gönderme yok; gerçek teraziyle denenmedi.',TKT('dosyaya girecek ve giremeyen ürünleri gösterir; seçilen şube ve önekle indirir')),
'simpra-urun-stok-30':(None,'Seçenekte ek fiyat, şube fiyatı, ayrı KDV, varsayılan, barkod, tükendi bilgisi, stok bağı ve maliyet var. Kanal fiyatı seçenek için de girilir.','Seçenek görseli ve yazdırma tercihi yok.',SF('seçeneğe KDV grubundaki oran verilir; şubede ayrı fiyatı olan seçenek işaretlenir')),
'simpra-urun-stok-41':(None,'Yüzde değişiklik ve yuvarlama herkese açıktır; sebep ve ileri tarih girilir. Son 7 günde zam görmüş ürünler eski ve yeni fiyatıyla uyarılır.','Sabit tutar ekleme ve istisna ürün seçme yazılmadı.',TKT('toplu fiyatta eski ve yeni fiyatıyla uyarır, kaydı engellemez')),
'isletme-131':(None,'Stok kartından birden çok ürüne seçenek, ek fiyat ve reçete satırı eklenir; aynı işlemde seçilen ürünlerden kaldırılır. Malzemenin kullanıldığı reçeteler satış payıyla görünür.','Fiyat boş bırakılınca seçeneğin eski fiyatı sıfırlanıyordu; düzeltmesi sıradaki pakette (#447). Yayına çıkınca satır yeniden bakılacak.',TKT('yalnız kaldırmada miktar istemez; grubun ürünleri arasından seçilir')),
'simpra-urun-stok-13':(None,'Toplu fiyat ve fiyat versiyonunda merkez, şube veya kanal seçilir. Satış durumu tek şubede topluca değişir, öteki şubelere dokunulmaz.','Yazıcı, KDV ve seçim grubu bütün şubelerde ortaktır, şubeye göre toplu değişmez.',TKT('kapsam tek şube olunca yalnız o şubedeki satış durumu değişir')),
'isletme-172':(None,'Ürünün şubedeki fiyatı ve satışta olup olmadığı değişir; şube fiyat tablosu genel fiyattan sapanı gösterir. Bir kategori tek şubede topluca açılır ya da kapanır.','Favori bütün şubelerde ortak; şubeye ayrı favori yok.',TKT('kategoriyi tek şubede kapatma kategori kimliğiyle gönderilir')),
'simpra-musteri-baglanti-21':(None,'QR menü, uygulama ve kiosk için ayrı ad, çeviri ve görsel verilir. Ürün gizleme, etiket, açıklama, görünen gün ve saat ile kanala özel fiyat da var.','Sıra bütün kanallarda aynıdır, kanala göre değişmez.',MD('görünürlük, uygulama seçimi ve kanal adı taslağa yazılır; misafire geçmez')),
'isletme-36':(None,'Ürün ve kategori QR menüde ve uygulamada ayrı gösterilir ya da gizlenir; favori, saat, gün, sıra, etiket ve çeviri var.','Geniş görsel kırpma aracı yok.',MD('görünürlük, uygulama seçimi ve kanal adı taslağa yazılır; misafire geçmez')),
'isletme-39':(None,'Alerjen, kalori, etiket, açıklama, hazırlama süresi ve satış saatleri girilir.','Ayrı geniş görsel yok.',T(P+'delivery/Guest.test.tsx','tutar biçimindeki bahşiş önerisi ve hazırlama süresi görünür, sepet toplamı değişmez')),
'isletme-40':(None,'Beş tema, vurgu rengi, logo, kapak görseli ve fiyat kaynağı seçimi var.','Gün başlangıcı bu ekranda seçilmez, QR menüde afiş yok.',None),
'isletme-12':(None,'Misafire bahşiş oranı ya da tutarı ve varsayılanı, para puan oranı, gel-al anahtarı, görsel gizleme ve cari hesaba karekodla yükleme var.','Hazır yükleme tutarları yok.',MD('hemen geçen ayarlar taslağı değil yayındaki içeriği gönderir; uygulama ayarı ayrı yazılır')),
'bildirim-mobil-81':(None,'Bahşiş seçenekleri, gel-al, görsel gizleme ve uygulama fiyat kaynağı ayarlanır. Puan oranı, QR yükleme isteği ve kart görünümü sadakat programındadır.','Hazır yükleme tutarları ve yükleme bonusu yok; ayarlar tek sayfada değil.',T(W+'pos/posSettings.test.tsx','misafire bahşiş tutarları ve önceden seçili değer kaydedilir; listeden çıkan seçim düşer')),
'simpra-satis-50':(None,'Kasada, masada ve telefon siparişinde işletmenin kendi türü seçilir, fiyatı değişir ve zorunluysa seçilmeden ödeme alınmaz. '+BY('kendi-siparis-turleri'),'Panelde tür adını ekleyip silecek alan yok; bu yüzden işletme özelliği kendisi açamaz.',T(P+'PosTables.test.tsx','sipariş türü seçimi ve standart tarifeye dönüş (%s)')),
'simpra-urun-stok-59':(None,'Kendi sipariş türüne ayrı fiyat listesi bağlanır ve kasada o fiyat geçer. Hazır kanallar için ayrı fiyat girilir; kanal payları raporu vardır. '+BY('kendi-siparis-turleri'),'Kendi türünü panelden tanımlama alanı yok (bkz. simpra-satis-50).',T(W+'pos/posFiyatListeleri.test.tsx','şube, bölüm ve kendi sipariş türü birlikte bağlanır; hazır olmayan kasa adıyla söylenir')),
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
yeni=sum(1 for v in Y.values() if v[0]=='eşit'); t,n0=re.subn(r'Son güncelleme: 28 Aralık 2026\. 27\. güncellemede [^\n]*?eşit oldu\.',f'Son güncelleme: 28 Aralık 2026. 28. güncellemede toplu katalog düzenleme, seçenek fiyatları, QR menü taslağı, şube güncelliği, tarihli komisyon ve ürün kârı işlendi; {yeni} satır eşit oldu.',t); assert n0==1
t,n=re.subn(r'\*\*\d+\*\* "eksik" satırın sunucusu hazır ve testli, yalnız ekranı bekliyor; \d+ satırda',f'**{len(hz)}** "eksik" satırın sunucusu hazır ve testli, yalnız ekranı bekliyor; {len(ks)} satırda',t); assert n==1

if len(__import__('sys').argv)>2: open(p,'w').write(t)
print(yeni,q,sum(q.values()),len(hz),len(ks))
