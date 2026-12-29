"""Eskimiş satırlar: ekranı canlıdaki kodda olan özellikler. Kanıttaki test adları verilen sürümde aranır."""
import re,collections,subprocess,sys,os
S='/tmp/claude-0/s/973493848732/scratchpad'; p=os.environ.get('TABLO') or S+'/kanal/docs/ustunluk.md'; s=open(p).read().split('\n'); SUR=sys.argv[1]
def oku(f): return subprocess.run(['git','-C','/home/user/isletmekontrol','show',f'{SUR}:{f}'],capture_output=True,text=True,check=True).stdout
T=lambda f,*n:'; '.join(f'{f} "{a}"' for a in n)
W='apps/web/src/pages/panel/'; E='apps/api/test/'; A='apps/web/src/components/assistant/'; K='apps/web/src/pages/pos/delivery/KioskMember.test.tsx'
SN=' · gerçek tarayıcı ve sunucuda denendi (docs/sunucu-araclari/senaryo/'
Y={
'simpra-urun-stok-35':('eşit','Adlı fiyat listesi açılır, kopyalanır, toplu doldurulur; şubeye, salon bölümüne ya da işletmenin kendi sipariş türüne bağlanır. Kasa masada, hızlı satışta ve internet kesilince doğru listeyi uygular.','Simpra ile aynı düzeyde.','test: '+T(E+'pos-fiyat-listeleri.e2e-spec.ts','bölüme bağlı liste yalnız o bölümün masasında geçer; satış paketi aynı fiyatı taşır')+SN+'zyx36)'),
'simpra-urun-stok-30':('eşit','Seçeneğin görseli, ek fiyatı, şube fiyatı, ayrı KDV oranı, barkodu, stok bağı ve maliyeti vardır. Hesap ve mutfak fişinde yazıp yazmayacağı ayrı seçilir; ücretli seçenek hesapta hep yazılır.','Simpra ile aynı düzeyde.','test: '+T(E+'pos-secenek-gorsel.e2e-spec.ts','yüklenen görsel panelde ve misafirin üç yüzünde görünür; seçenek listesi kaydı görseli silmez')+'; '+T(E+'pos-secenek-fis.e2e-spec.ts','hesap ve mutfak fişi tercihe uyar; mutfak kaydında seçeneklerin hepsi durur')+SN+'zyx6, zyx37)'),
'simpra-urun-stok-2':('eşit','Ürün formu bölümlüdür; kaç değişikliğin kaydedilmediğini yazar, kapatırken sorar. Hatalı kayıtta ilk hatalı alana kendisi gider, kapalı bölümü açar.','Simpra ile aynı düzeyde. Onlarda bu form varsayılan olarak kapalı geliyor.','test: '+T(W+'pos/posUrunFormu.test.tsx','değişen alan sayısını söyler; kapatırken sorar, geri alınca sormaz','hatalı kayıtta ilk hatalı alana gider; kapalı bölümdeyse açar')+SN+'zyx6)'),
'simpra-musteri-baglanti-40':('eşit','İşletme kendi satış kanalını (ör. Wolt) panelden ekler, ona ayrı fiyat listesi bağlar. Kasada seçilince o fiyat geçer, kasa özetinde kendi adıyla ayrı satırdır. Yedi hazır kanal ve kurye kanalları da vardır.','Simpra ile aynı düzeyde. Eklenen kanaldan sipariş kendiliğinden gelmez, elle girilir; komisyonu da hesaplanmaz.','test: '+T(E+'pos-fiyat-listeleri.e2e-spec.ts','işletmenin kendi satış kanalı: sipariş türüne bağlı liste o türdeki adisyonda geçer, her şeyin önündedir')+SN+'zyx37)'),
'simpra-urun-stok-14':(None,'Merkez, şube, satış kanalı ve salon bölümü düzeyinde ayrı fiyat vardır; alt düzey boşsa üstteki geçer.','Şubeye özel KDV ve gelir merkezine özel yazıcı yok.','docs/sozlesme/fiyat-listeleri.md'+SN+'zyx36)'),
'simpra-urun-stok-57':(None,'Şube içinde bar, bahçe gibi gelir merkezleri panelden açılır; satış, masanın bölümüne ya da cihaza göre merkeze yazılır. Bölüme özel fiyat listesi kasada çalışır.','Merkeze özel menü, servis ücreti ve çek kuralı yok.','docs/sozlesme/gelir-merkezi.md'+SN+'zyx36)'),
'asistan-30':(None,'Mikrofon durdurulana kadar dinler, konuşurken yazılanı gösterir, metni kutuya ekler; göndermeden düzeltilir. Tarayıcı desteklemiyorsa düğme çıkmaz. 7 dil var.','Dinlerken eski metne dönen iptal düğmesi yok. Özbekçe, Lehçe, Romence, Sırpça ve Flemenkçe yok.','test: '+T(A+'AssistantDock.test.tsx','durdurana kadar dinler, kesinleşen sözleri ekler, konuşurken yazılanı gösterir')),
'asistan-57':(None,'Bağlantı sekmesi doğrudan kurulum adımları, etkin bağlantı sayısı, örnek sorular ve notlarla açılır.','Kendi yapay zekâ anahtarını kullanan yetkili kişide sayfa ayarlarla değil, sohbetle açılıyor.','apps/web/src/pages/panel/ai/AiConnectionsTab.tsx; apps/web/src/pages/panel/ai/AiPage.tsx'),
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
