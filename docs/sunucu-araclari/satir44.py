"""Eskimiş satırlar: ekranı canlıdaki kodda olan özellikler. Kanıttaki test adları verilen sürümde aranır."""
import re,collections,subprocess,sys,os
S='/tmp/claude-0/s/973493848732/scratchpad'; p=os.environ.get('TABLO') or S+'/kanal/docs/ustunluk.md'; s=open(p).read().split('\n'); SUR=sys.argv[1]
def oku(f): return subprocess.run(['git','-C','/home/user/isletmekontrol','show',f'{SUR}:{f}'],capture_output=True,text=True,check=True).stdout
T=lambda f,*n:'; '.join(f'{f} "{a}"' for a in n)
W='apps/web/src/pages/panel/'; E='apps/api/test/'; A='apps/web/src/components/assistant/'; K='apps/web/src/pages/pos/delivery/KioskMember.test.tsx'
SN=' · gerçek tarayıcı ve sunucuda denendi (docs/sunucu-araclari/senaryo/'
X='apps/web/src/pages/pos/'
Y={
'isletme-12':('eşit','Misafire bahşiş oranı ya da tutarı ve varsayılanı, para puan oranı, gel-al anahtarı, görsel gizleme, hazır yükleme tutarları ve önceden seçili tutar ayarlanır. Cari hesaba karekodla yükleme kasada bu tutarlarla açılır.','Kardo ile aynı düzeyde.','test: '+T(W+'pos/posSettings.test.tsx','hazır yükleme tutarları ve önceden seçili tutar kaydedilir; varsayılana dönünce kayıt kaldırılır')+'; '+T(W+'pos/posLoyalty.test.tsx','cari detayındaki hazır tutarı kuruşla seçer, QR talebi yalnız onayla gider')+'; '+T(E+'pos-e13.e2e-spec.ts','hazır yükleme tutarları ve varsayılanı cari kartında döner; bilmeyen ekran silmez')),
'bildirim-mobil-81':(None,'Bahşiş seçenekleri, hazır yükleme tutarları, gel-al, görsel gizleme ve uygulama fiyat kaynağı ayarlanır. Puan oranı, QR yükleme isteği ve kart görünümü sadakat programındadır.','Yükleme bonusu yok; ayarlar tek sayfada değil.','test: '+T(W+'pos/posSettings.test.tsx','hazır yükleme tutarları ve önceden seçili tutar kaydedilir; varsayılana dönünce kayıt kaldırılır')),
'simpra-rapor-personel-20':('eşit','Bugün, dün, bu ve geçen hafta, son 7 ve 30 gün, bu ve geçen ay, son 2, 3 ve 6 ay, son 1 ve 2 yıl, bu ve geçen yıl.','Simpra ile en az aynı düzeyde; son 7 ve 30 gün ile son aylar da hazır.','test: '+T(W+'sales-reports/salesReports.test.tsx','sorgu metni yalnızca bilinen süzgeçleri taşır; hazır aralıklar; iş günü kuralı metni')),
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
