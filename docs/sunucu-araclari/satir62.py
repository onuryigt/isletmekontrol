"""Eskimiş satırlar: ekranı canlıdaki kodda olan özellikler. Kanıttaki test adları verilen sürümde aranır."""
import re,collections,subprocess,sys,os
S='/tmp/claude-0/s/973493848732/scratchpad'; p=os.environ.get('TABLO') or S+'/kanal/docs/ustunluk.md'; s=open(p).read().split('\n'); SUR=sys.argv[1]
def oku(f): return subprocess.run(['git','-C','/home/user/isletmekontrol','show',f'{SUR}:{f}'],capture_output=True,text=True,check=True).stdout
T=lambda f,*n:'; '.join(f'{f} "{a}"' for a in n)
W='apps/web/src/pages/panel/'; E='apps/api/test/'; A='apps/web/src/components/assistant/'; K='apps/web/src/pages/pos/delivery/KioskMember.test.tsx'
SN=' · gerçek tarayıcı ve sunucuda denendi (docs/sunucu-araclari/senaryo/'
X='apps/web/src/pages/pos/'
Y={
'asistan-25':('eşit','Fatura formunda belge seçilir, okuma düğmeye basınca başlar ve sayfadan çıkınca da sürer; bitince bildirim gelir, belge formda kaldığı yerden açılır. Model seçilir, yaklaşık kredisi yazar, başka modelle yeniden okutulur. Kontrol edilmesi gereken alanlar tek tek yazılır. Elle yazılan taslağın üstüne sormadan yazılmaz.','Kardo okumanın tamamı için tek bir güven yüzdesi verir, bizde hangi alanın kontrol edileceği yazılır. Gerçek sağlayıcıyla denenmedi.',T(W+'finance/ebelge.test.tsx','sayfadan çıkılabileceğini söyler, bitince formu doldurur; aynı belge başka modelle yeniden okunur ve faturaya bağlanır','taslak geri yüklenirse belge üstüne yazmaz, listede bekler; listeden almadan önce sorulur')+'; '+T(E+'k-fatura.e2e-spec.ts','formdan başlatılan okuma arkada sürer: form almazsa bildirim gider, kaydedilen faturaya bağlanır')+SN+'zyx155)'),
'bildirim-mobil-10':(None,'Parti bitince başlatan kişiye okunan, okunamayan ve atlanan belge sayısıyla bildirim gider; kredi bittiği için duran okuma da yazar. Basınca o parti açılır. Okuma yarıda durdurulur, kalanlar sonra okunur.','Kardo ile aynı düzeyde.',T(E+'k-fatura.e2e-spec.ts','okuma durdurulunca sıradakiler okunmaz, kalanlar sonra okunur; partiye 50 belgeye kadar eklenir')),
'simpra-rapor-personel-14':(None,'Kasadaki adisyon ayrıntısında ve panelin fiş ayrıntısında her kalemi giren kişi, saat ve kaçıncı sipariş olduğu yazar.','Simpra ile aynı düzeyde.',T(W+'receipts.test.tsx','kalemin altında giren, giriş saati ve kaçıncı sipariş yazar; eski sunucuda yalnız giren')),
'isletme-123':(None,'Kasa kapanışındaki giderler açıklamaya ve kategoriye göre toplanır; tek tek giderler ve toplamlar Excel\'e alınır.','Kardo ile aynı düzeyde. Bizde ek olarak kategori kırılımı var.',T(E+'finance.e2e-spec.ts','kasa giderleri kategoriye ve açıklamaya göre toplanır; 366 gün açılır; Excel satırları taşır')),
}
Kx=['ileri','eşit','eksik','bilinmiyor'];yon=None;say=collections.defaultdict(collections.Counter);hz=ks=0;done=set()
for i,l in enumerate(s):
    if l.startswith('## '):
        m=re.match(r'## (\d+)\. ',l); yon=int(m[1]) if m else None
    m=re.match(r'\| ([a-z][a-z-]*-\d+) \|',l)
    if not(m and yon): continue
    k=m[1]; c=re.split(r'(?<!\\)\|',l); assert len(c)==10
    if k in Y:
        st,b,f,ev=Y[k]; assert c[6].strip()==('eksik' if k=='asistan-25' else 'eşit'),k; done.add(k)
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
