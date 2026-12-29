"""Eskimiş satırlar: ekranı canlıdaki kodda olan özellikler. Kanıttaki test adları verilen sürümde aranır."""
import re,collections,subprocess,sys,os
S='/tmp/claude-0/s/973493848732/scratchpad'; p=os.environ.get('TABLO') or S+'/kanal/docs/ustunluk.md'; s=open(p).read().split('\n'); SUR=sys.argv[1]
def oku(f): return subprocess.run(['git','-C','/home/user/isletmekontrol','show',f'{SUR}:{f}'],capture_output=True,text=True,check=True).stdout
T=lambda f,*n:'; '.join(f'{f} "{a}"' for a in n)
W='apps/web/src/pages/panel/'; E='apps/api/test/'; A='apps/web/src/components/assistant/'; K='apps/web/src/pages/pos/delivery/KioskMember.test.tsx'
SN=' · gerçek tarayıcı ve sunucuda denendi (docs/sunucu-araclari/senaryo/'
Y={
'simpra-rapor-personel-21':('eşit','Raporun sütunları tek tek açılır ya da kapatılır. Seçim tabloda, inen dosyada ve raporun e-posta aboneliğinde geçerlidir; sayfa yenilenince kalır.','Simpra ile aynı düzeyde. Seçim sayfa adresinde durur; rapor yeniden menüden açılınca bütün sütunlar gelir.','test: '+T(W+'report-delivery/reportSubscription.test.tsx','seçilen sütun tabloya, dosyaya ve aboneliğe uygulanır; rapor yeniden istenmez')+SN+'zyx32-columns-order-mic.mjs)'),
'simpra-urun-stok-9':('eşit','Her şube bir kategorinin ürünlerini kendi sırasına sürükler; kasa, QR menü ve basılı menü bu sırayı izler. Öteki şubeler değişmez, tek düğmeyle işletmenin sırasına dönülür.','Simpra ile aynı düzeyde.','test: '+T(E+'pos-sube-sirasi.e2e-spec.ts','sıra yalnız o şubede ve o kategoride değişir','QR ve basılı menü şubenin sırasını izler')+SN+'zyx32-columns-order-mic.mjs)'),
'asistan-19':('eşit','Okunan her rapor adı, süresi ve bağlantısıyla listelenir. Bir bölümü okunduysa kaç satırın kaçı olduğu, okunamadıysa okunamadığı yazar. Yanıtta numaralı kaynaklar da var.','Kardo ile aynı düzeyde. Gerçek yapay zekâ sağlayıcısıyla uçtan uca denenmedi.','test: '+T(A+'AssistantRuns.test.tsx','yanıtın süresi, bütün denemelerin kredisi, ayrıntısı ve okunan raporları görünür')),
'simpra-musteri-baglanti-14':('eşit','Puan, damga ve yüzde indirim kasada çalışır; kademeler düzenlenir, kazandıran ve ödül ürünleri seçilir. Kioskta üye kartıyla ya da telefonuna gelen kodla girer, puan kazanır ve harcar.','İki rakiple aynı düzeyde. Gerçek SMS ve kiosk cihazıyla denenmedi.','test: '+T(K,'SMS ile giren üye puanını kullanır; kasada kalanı görür','kartla giren üye kazanır; harcamak için telefonunu doğrular')),
'asistan-31':(None,'Sesle sorma hata verince nedeni yazar (izin yok, mikrofon yok, ağ, desteklenmeyen dil, ses duyulmadı). Oradan açılan pencerede canlı ses seviyesi ve takılı mikrofonlar görünür, kullanılan işaretlidir.','Mikrofon denemesi yalnız hata çıkınca açılıyor; Kardo\'da menüden her an açılır.','test: '+T(A+'AssistantDock.test.tsx','durdurana kadar dinler, kesinleşen sözleri ekler, konuşurken yazılanı gösterir')+SN+'zyx33-mic-check.mjs)'),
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
        for g,ns in re.findall(r'(apps/\S+?\.(?:e2e-spec|spec|test)\.tsx?) ("[^·]*)',ev):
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
