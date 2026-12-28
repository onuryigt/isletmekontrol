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
'isletme-125':('eşit','Tür, kritik ve en çok miktar, otomatik kod, birden çok barkod, liste fiyatı ve reçete var. Kartta şube fiyatı ve indirimi girilir, transfere kendiliğinden öneri olur.',KD,T(W+'stock/transfer-stages.test.tsx','gram kartında küsuratlı kuruş yazılır; kilogram karşılığı görünür','dokunulmayan fiyat gönderilmez, elle yazılan gönderilir; öneriye dönülebilir')),
'isletme-147':('eşit','Hazırlanıyor, yolda, gecikti, teslim alındı ve iptal durumları; planlanan teslim, araç ve rota görünür. Satırda fark nedeni, not ve fotoğraf yazılır, farkın kararını gönderen verir.',KD,T(W+'stock/transfer-stages.test.tsx','hazırlanan sevkiyat planıyla gider; teslim ve fatura gönderirken sorulur','eksik varsa karar seçilir; öneri seçili gelir','geciken işaretli gelir; süzgeç tarih sınırı göndermez')),
'simpra-urun-stok-88':('eşit','Kaynak ve hedef depo için maliyete yüzde ekleyen kural yazılır; transferde fiyat buna göre önerilir. Kural yoksa karttaki şube fiyatı, o da yoksa maliyet gelir.',SD,T(W+'stock/transfer-stages.test.tsx','oran yüzdeyle yazılır, kuralı olan hedef uyarılır, kural silinir')),
'simpra-urun-stok-112':('eşit','Başka işletmenin deposuna giden mala yüzdeyle kâr eklenir; alan işletmenin maliyeti bu fiyat olur, alan oranı görmez. Kural panelden yazılır.',SD,T(E+'transfer-franchise-fiyati.e2e-spec.ts','alan işletmenin maliyeti kural fiyatı olur; gönderenin maliyeti değişmez, alan oranı görmez')+' · '+T(W+'stock/transfer-stages.test.tsx','oran yüzdeyle yazılır, kuralı olan hedef uyarılır, kural silinir')),
'simpra-urun-stok-19':('eşit','Merkez fiyatı ya da menüyü değiştirince etkilenen şubeye bildirim gider; dokununca katalog açılır. Fiyat geçmişi kim ve neden bilgisiyle durur.',SD,T(W+'pos/proposals/itemProposals.test.tsx','bildirim: değişiklik kataloğu, öneri kendi şubesinin önerilerini açar')),
'simpra-rapor-personel-73':('eşit','Bildirimler kategorilere ayrılır; "Fiyat ve menü değişiklikleri" ve "Rapor dosyaları" dahil her biri için kanal seçilir, sessiz saat verilir.',SD,T('apps/web/src/components/notifications.test.tsx','bildirim ayarlarını değiştirir')),
'simpra-rapor-personel-24':('eşit','Satış raporları CSV, Excel ve PDF olarak iner; büyük rapor arka planda hazırlanır.',SD+' PDF en çok 2.000 satırdır, büyüğü Excel ya da CSV iner.',T(W+'sales-reports/salesReports.test.tsx','rapor PDF desteği varsa süzülmüş dönemi dosyaya taşır')),
'simpra-rapor-personel-18':('eşit','Raporlar işletme, bölge, şube biçimi ve şubeye göre süzülür; istenen şube rapordan çıkarılır. Kişi yalnız yetkili olduğu şubeyi görür.',SD+' Ayrı ekran testi yok; şube çıkarma gerçek sunucuda tarayıcıdan denendi.','28 Aralık 2026 yerel gerçek sunucu denemesi: çıkarılan şube sorguya gitti, yanıt 200'),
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
yeni=sum(1 for v in Y.values() if v[0]=='eşit'); t,n0=re.subn(r'Son güncelleme: 28 Aralık 2026\. 26\. güncellemede [^\n]*?eşit oldu\.',f'Son güncelleme: 28 Aralık 2026. 27. güncellemede sevkiyat aşamaları, transfer fiyat kuralı, raporun PDF inmesi, şube çıkarma ile fiyat bildirimleri işlendi; {yeni} satır eşit oldu.',t); assert n0==1,n0
t,n=re.subn(r'\*\*\d+\*\* "eksik" satırın sunucusu hazır ve testli, yalnız ekranı bekliyor; \d+ satırda',f'**{len(hz)}** "eksik" satırın sunucusu hazır ve testli, yalnız ekranı bekliyor; {len(ks)} satırda',t); assert n==1

if len(__import__('sys').argv)>2: open(p,'w').write(t)
print(yeni,q,sum(q.values()),len(hz),len(ks))
