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
'isletme-13':('eşit','En az sepet tutarı, kiosk fişinin altındaki yazı ve "Bugün 37 adet satıldı" sayacı ekranıyla çalışır. Eve servis ücreti ve en az tutar bütün adreslere tek kayıtla ya da mahalle mahalle girilir.','Kardo ile aynı düzeyde; mahalleye göre ücret bizde var. Sayaç gerçek satıştan hesaplanır, elle yazılamaz.',T(P+'delivery/DeliveryZones.test.tsx','mahalle yazmadan bütün adreslere tek ücret kaydedilir ve listede okunur')+' · '+T(E+'pos-teslimat-bolgesi.e2e-spec.ts','mahalle yazmadan bütün adreslere tek ücret: şubede bir tanedir, mahallesi yazılı bölge önce gelir')),
'asistan-23':('eşit','Fotoğraf (JPEG, PNG, WebP, GIF), PDF, e-Fatura XML, CSV, JSON, HTML ve düz metin eklenir; alış ya da satış ve şube seçilir. CSV, JSON, HTML ve metin dışarı gitmeden sunucuda okunur. Fatura oluşturma yetkisi ister.','Kardo ile aynı düzeyde. Gerçek yapay zekâ sağlayıcısıyla fotoğraf okuma denenmedi.',T(PN,'CSV faturayı okutur, okunan belgenin özetini kartta gösterir')+' · '+T(E+'metin-fatura.e2e-spec.ts','JSON ve HTML fatura dışarı gitmeden taslağa döner','GIF, belge okuyucuya PNG olarak gider; bozuk GIF nedeniyle reddedilir')),
'isletme-105':(None,'PDF, görsel, XML, CSV, JSON, HTML ve düz metin okunur; toplu okuma, tekrar eden belge ve toplam farkı uyarısı var. Farklı para birimindeki belge, kur ya da onay istenmeden aktarılmaz. Bir bölümünün sunucusu hazır, ekranı bekliyor (docs/sozlesme/okunan-belge-para-birimi-ve-guven.md).','Güvenle okunamayan alanların işareti ve kur sorusu sunucuda hazır; ekranda yok.',T(E+'metin-fatura.e2e-spec.ts','JSON ve HTML fatura dışarı gitmeden taslağa döner')),
'simpra-rapor-personel-44':('eşit','Çalışan e-posta daveti ve parolayla ya da süreli QR okutarak girer. Yönetici cihazı, son etkinliği ve uygulama sürümünü görür, oturumu kapatır.','Simpra ile aynı düzeyde. SMS ile giriş yok. Gerçek telefonda denenmedi.',T('apps/mobile/__tests__/app-version.test.ts','her istek kurulu uygulamanın sürümünü taşır')),
'simpra-rapor-personel-30':('eşit','Kasada tarih ve saat aralığı, personel, terminal, kendi vardiyam, salon ve adisyon durumu (açık, kapalı, hepsi) seçilip rapor görülür. Yazıcı seçilir; süzgecin adı fişte yazar. Fişe istenen bölümler ve kategoriler basılır. 92 güne kadar açılır.','Simpra ile aynı düzeyde. Gerçek yazıcıda denenmedi.',T(P+'drawer/UrunSatis.test.tsx','salon, kapalı adisyon ve yazıcı aynı fişe gider','açık adisyonları satıştan ayırır, bekleyen fiş son uygulanan durumu korur')),
'simpra-musteri-baglanti-1':(None,'Ad, müşteri kodu, tür, cinsiyet, e-posta, telefon, etiketli birden çok adres, fatura bilgisi, bağlı cari, üye ve en çok 10 ek alan girilir. E-posta, cinsiyet ve ek alanlar şifreli saklanır.','Karta birden çok fatura kaydı ve müşteriye bağlı indirim yok.',T(W+'pos/customers/customerCard.test.tsx','ek bilgiler görünür, düzenlenir ve yalnız değişen gönderilir')+' · '+T(E+'pos-musteri-ayrintilari.e2e-spec.ts','kod aranır; şubede tekildir, başka işletmede yeniden kullanılır')),
}
Kx=['ileri','eşit','eksik','bilinmiyor'];yon=None;say=collections.defaultdict(collections.Counter);hz=[];ks=[];done=set(); ERTELE=set((__import__('os').environ.get('ERTELE') or '').split(',')); dus=[]
for i,l in enumerate(s):
    if l.startswith('## '):
        m=re.match(r'## (\d+)\. ',l); yon=int(m[1]) if m else None
    m=re.match(r'\| ([a-z][a-z-]*-\d+) \|',l)
    if not(m and yon): continue
    k=m[1]; c=re.split(r'(?<!\\)\|',l); assert len(c)==10
    if k in Y and __import__('os').environ.get('AYIR'):
        for g,ns in re.findall(r'(apps/\S+?\.(?:e2e-spec|spec|test)\.tsx?) ("[^·]*)',Y[k][3] or ''):
            o=oku(g) or ''
            if not all(n in o for n in re.findall(r'"([^"]+)"',ns)): ERTELE.add(k)
    if k in Y and k in ERTELE: dus.append(k); done.add(k)
    elif k in Y:
        st,b,f,ev=Y[k]; assert c[6].strip()=='eksik',k; done.add(k)
        for q in re.findall(r'docs/sozlesme/[\w-]+\.md',b or ''): assert oku(q),q
        for g,ns in re.findall(r'(apps/\S+?\.(?:e2e-spec|spec|test)\.tsx?) ("[^·]*)',ev or ''):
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
yeni=sum(1 for k,v in Y.items() if v[0]=='eşit' and k not in ERTELE); t,n0=re.subn(r'Son güncelleme: [^\n]*? 32\. güncellemede [^\n]*?eşit oldu\.',f'Son güncelleme: {__import__('os').environ['TARIH']}. 33. güncellemede tek teslimat ücreti, JSON ve HTML fatura, müşteri kartı ve kasa raporu süzgeci işlendi; {yeni} satır eşit oldu.',t); assert n0==1
t,n=re.subn(r'\*\*\d+\*\* "eksik" satırın sunucusu hazır ve testli, yalnız ekranı bekliyor; \d+ satırda',f'**{len(hz)}** "eksik" satırın sunucusu hazır ve testli, yalnız ekranı bekliyor; {len(ks)} satırda',t); assert n==1

if len(__import__('sys').argv)>2: open(p,'w').write(t)
print(yeni,q,sum(q.values()),len(hz),len(ks))

print('ERTELENEN',','.join(dus))
