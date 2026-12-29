"""Eskimiş satırlar: ekranı canlıdaki kodda olan özellikler. Kanıttaki test adları verilen sürümde aranır."""
import re,collections,subprocess,sys,os
S='/tmp/claude-0/s/973493848732/scratchpad'; p=os.environ.get('TABLO') or S+'/kanal/docs/ustunluk.md'; s=open(p).read().split('\n'); SUR=sys.argv[1]
def oku(f): return subprocess.run(['git','-C','/home/user/isletmekontrol','show',f'{SUR}:{f}'],capture_output=True,text=True,check=True).stdout
T=lambda f,*n:'; '.join(f'{f} "{a}"' for a in n)
W='apps/web/src/pages/panel/'; E='apps/api/test/'; A='apps/web/src/components/assistant/'; K='apps/web/src/pages/pos/delivery/KioskMember.test.tsx'
SN=' · gerçek tarayıcı ve sunucuda denendi (docs/sunucu-araclari/senaryo/'
Y={
'asistan-58':('eşit','Yanıtın bilgi penceresinde modeli ve sağlayıcısı yazar; model seçerken modeller sağlayıcı adıyla gruplanır. Dış bağlantı sekmesinde ve onay ekranında verinin nereye gittiği yazar.','Kardo ile aynı düzeyde. Gerçek sağlayıcı anahtarıyla denenmedi.','test: '+T(A+'AssistantRuns.test.tsx','yanıtın süresi, bütün denemelerin kredisi, ayrıntısı ve okunan raporları görünür')+'; '+T(E+'asistan-yanit-ayrintisi.e2e-spec.ts','yanıt sağlayıcı, birim, derinlik ve süreyle döner; eski kayıtta alanlar null olur')),
'bildirim-mobil-10':(None,'Toplu fatura sayfasında onay bekleyen, aktarılan, okunamayan ve okunmakta olan sayıları kendiliğinden yenilenir. Parti bitince başlatan kişiye okunan ve okunamayan sayısıyla bildirim gider; basınca o parti açılır.','Kredinin bittiği bildirimde yazmaz; onay bekleyen ve atlanan sayısı yalnız sayfada görünür.','apps/web/src/components/NotificationBell.tsx; apps/api/src/finance/e-belge/invoice-batch.service.ts'),
'simpra-urun-stok-11':(None,'Ürün, kategori, seçim grubu, menü bölümü ve promosyon kopyalanır; yeni fiyat listesi var olan listenin fiyatlarıyla açılır.','Vergi grubunda kopyalama yok.','apps/web/src/pages/panel/pos/PosPriceListsPage.tsx'),
'simpra-urun-stok-16':(None,'Şube fiyat tablosu merkezden sapmayı gösterir ve tablodan düzenlenir; başkasının değiştirdiği fiyat ezilmez. Bölüm fiyatı ayrı fiyat listesinde düzenlenir.','Şube ve bölüm fiyatları aynı tabloda yan yana görünmez.','apps/web/src/pages/panel/pos/PosPriceListsPage.tsx'),
}
Kx=['ileri','eşit','eksik','bilinmiyor'];yon=None;say=collections.defaultdict(collections.Counter);hz=ks=0;done=set()
for i,l in enumerate(s):
    if l.startswith('## '):
        m=re.match(r'## (\d+)\. ',l); yon=int(m[1]) if m else None
    m=re.match(r'\| ([a-z][a-z-]*-\d+) \|',l)
    if not(m and yon): continue
    k=m[1]; c=re.split(r'(?<!\\)\|',l); assert len(c)==10
    if k in Y:
        st,b,f,ev=Y[k]; assert c[6].strip()=='eksik',k; done.add(k)
        for g,ns in re.findall(r'(apps/\S+?\.(?:e2e-spec|spec|test)\.tsx?) ("[^·]*?)(?=; apps/| ·|$)',ev):
            o=oku(g)
            for n in re.findall(r'"([^"]+)"',ns): assert n in o,(k,n)
        c[5]=f' {b} '; c[7]=f' {f} '; c[8]=f' {c[8].strip()} · {SUR}: {ev} '
        if st: c[6]=f' {st} '
        s[i]='|'.join(c)
    e=c[6].strip(); say[yon][e]+=1
    if e=='eksik': hz+='Sunucusu hazır ve testli, ekranı bekliyor' in c[5]; ks+='Bir bölümünün sunucusu hazır' in c[5]
assert done==set(Y),set(Y)-done
q={k:sum(v[k] for v in say.values()) for k in Kx}
for i,l in enumerate(s):
    m=re.match(r'\| (\d+)\. ([^|]+) \| *\d+ \|',l)
    if m: r=say[int(m[1])]; s[i]=f"| {m[1]}. {m[2]} | "+' | '.join(str(r[k]) for k in Kx)+f" | {sum(r.values())} |"
    elif l.startswith('| **Toplam**'): s[i]='| **Toplam** | '+' | '.join(f'**{q[k]}**' for k in Kx)+f" | **{sum(q.values())}** |"
t,n=re.subn(r'\*\*\d+\*\* "eksik" satırın sunucusu hazır ve testli, yalnız ekranı bekliyor; \d+ satırda',f'**{hz}** "eksik" satırın sunucusu hazır ve testli, yalnız ekranı bekliyor; {ks} satırda','\n'.join(s)); assert n==1
if len(sys.argv)>2: open(p,'w').write(t)
print(q,sum(q.values()),hz,ks)
