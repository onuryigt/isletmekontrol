"""Eskimiş satırlar: ekranı canlıdaki kodda olan özellikler. Kanıttaki test adları verilen sürümde aranır."""
import re,collections,subprocess,sys,os
S='/tmp/claude-0/s/973493848732/scratchpad'; p=os.environ.get('TABLO') or S+'/kanal/docs/ustunluk.md'; s=open(p).read().split('\n'); SUR=sys.argv[1]
def oku(f): return subprocess.run(['git','-C','/home/user/isletmekontrol','show',f'{SUR}:{f}'],capture_output=True,text=True,check=True).stdout
T=lambda f,*n:'; '.join(f'{f} "{a}"' for a in n)
W='apps/web/src/pages/panel/'; E='apps/api/test/'; A='apps/web/src/components/assistant/'; K='apps/web/src/pages/pos/delivery/KioskMember.test.tsx'
SN=' · gerçek tarayıcı ve sunucuda denendi (docs/sunucu-araclari/senaryo/'
X='apps/web/src/pages/pos/'
Y={
'bildirim-mobil-65':('eşit','Üyenin puanı nedenle artırılır ya da azaltılır. Bonus bakiye üyenin hediye kartına bedelsiz verilir, yanlışsa aynı yerden düşülür; kartı yoksa üye kartından tek dokunuşla açılır. Puan ve bonus ayrı listelenir, türe göre süzülür.','Kardo ile aynı düzeyde. Bizde düşme de kayıtta kalır, büyük puan düzeltmesi ikinci onay bekler. Bonus için Finans modülü ve bir kart grubu gerekir.',T(W+'loyalty/memberReport.test.tsx','kartı olan üyeye nedenini yazarak bakiye verilir; başkasının kartı gösterilmez','kartı olmayan üyeye kart kodu ve telefonuyla kart açılır; bakiye yazılmaz')+SN+'zyx164)'),
'bildirim-mobil-63':(None,'Puan hareketleri ile paket ve hediye kartı hareketleri (paket satışı, hak kullanımı, yükleme, bonus, harcama, iade) iki sekmede; tür, durum, şube ve tarih süzgeci, giren kişi, satışa bağlantı ve kalan bakiye var. Üye kartından tek üyenin hareketleri açılır.','Paket ve kart listesinde ada göre arama yok, üye kartından açılır. Uygulamadan bahşiş ve depozito hareketi yok.',T(E+'pos-urun-paketi.e2e-spec.ts','paket satışı, hak kullanımı ve kart hareketleri tek listede; süzgeçler sayıya da uyar','yükleme ile bonusu aynı anda yazılır; listede son hareket kartın bakiyesini gösterir')+SN+'zyx164)'),
'simpra-satis-77':(None,'Satış ekranında on iki dil seçilir; Arapçada kasa sağdan sola döner. Sepet, masa, taşıma, indirim, kampanya, ürün seçenekleri, sebep, not, cari hesap ile bekleyen ve önceki adisyonlar terminalin dilinde açılır; dil değişince sepet kalır.','Simpra\'da 20 dile kadar yazılır. Bizde iade, sadakat, bağlantı ve çakışma pencereleri ile gün sonunun bir bölümü Türkçe kalıyor.',T(X+'SaleDialogLanguage.test.tsx','ürün seçenekleri penceresi, kuralı ve eksik seçim uyarısıyla terminalin dilinde açılır','önceki adisyonlar, süzgeçleri ve adisyon ayrıntısı terminalin dilinde açılır')+'; '+T(X+'PromoDialogs.test.tsx','kampanya ve fiyat penceresi ile geri alma bildirimi terminalin dilinde açılır')),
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
        c[5]=f' {b} ' if b else c[5]; c[7]=f' {f} ' if f else c[7]; c[8]=f' {c[8].strip()} · {SUR}: {ev} '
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
