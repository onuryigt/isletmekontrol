# Elle yeniden puanlama: python3 satir33.py <canlı sha> [yaz]
import re,sys,subprocess,collections
S='/tmp/claude-0/s/973493848732/scratchpad'; p=S+'/kanal/docs/ustunluk.md'; s=open(p).read().split('\n'); U=sys.argv[1]
PF='apps/web/src/pages/panel/pos/platforms/DeliveryPlatforms.test.tsx'; E='apps/api/test/'
T=lambda f,*n:'test: '+'; '.join(f'{f} "{a}"' for a in n)
G=' Gerçek platform bağlantısıyla denenmedi.'
Y={
'isletme-49':('eşit','Platform kodu ürüne ya da seçeneğe bağlanır; bir ürüne birden çok kod bağlanır. Yapıştırılan ya da dosyadan gelen listede adı aynı olanlar seçili gelir, aynı adlı öteki kodlara birlikte uygulanır. Kodu olan ve olmayan süzülür.','Kardo ile aynı düzeyde.'+G,T(PF,'yapıştırılan listede adı aynı olan seçili gelir, benzeyen onay bekler, bağlı olan yeniden gönderilmez')+' · '+T(E+'platform-eslemesi.e2e-spec.ts','platformun ürün listesinden adla önerir, aynı adlıları birlikte gösterir, kendisi kaydetmez')),
'isletme-50':('eşit','Platform istekleri gün, platform, tür, sonuç ve sipariş numarasıyla süzülür; hatanın nedeni ve kaç kez yinelendiği görünür. Deneme siparişi bağlantı sınama ekranında çalışır.','Kardo ile aynı düzeyde.'+G,T(PF,'satırdan istek kaydına geçilir; tekrar sayısı, neden ve süzgeç görünür')+' · '+T(E+'platform-istek-kaydi.e2e-spec.ts','gün, platform, tür, sonuç ve sipariş numarasıyla süzülür; sayfalanır')),
'simpra-musteri-baglanti-39':('eşit','Bütün şubelerin platformları tek listede; seçilenler birlikte açılır, kapatılır, hazırlama süresi değişir. Bugünün siparişi, tutarı ve onay bekleyeni görünür. Bağlantı bilgisi listeden açılan şube ayarında girilir.','Simpra ile aynı düzeyde.'+G,T(PF,'seçilen satırları kapatır, sonucu satır satır yazar ve yapılamayanı seçili bırakır')+' · '+T(E+'merkez-platformlar.e2e-spec.ts','seçilen şubelerde birlikte kapatır ve açar; yapılamayan satır nedenini söyler')),
'simpra-musteri-baglanti-37':(None,'Platformdaki ürün ve seçenek kodları bizim ürün ve seçeneklere bağlanır; dosyadan ya da yapıştırılan listeden adla eşlenir, kodu olmayanlar süzülür.','Platform menüsünü kendiliğinden çekme yok; platform anlaşması ister.',T(E+'platform-eslemesi.e2e-spec.ts','gönderilen kodlar eklenir, taşınır ve kaldırılır; ötekiler ve bağlantı ayarı yerinde kalır')),
}
K=['ileri','eşit','eksik','bilinmiyor']; say=collections.defaultdict(collections.Counter); y=None; done=set()
for i,l in enumerate(s):
    if l.startswith('## '): m=re.match(r'## (\d+)\. ',l); y=int(m[1]) if m else None
    m=re.match(r'\| ([a-z][a-z-]*-\d+) \|',l)
    if not(m and y): continue
    c=re.split(r'(?<!\\)\|',l); assert len(c)==10
    if m[1] in Y:
        st,b,f,ev=Y[m[1]]; assert c[6].strip()=='eksik'; done.add(m[1])
        for g,ns in re.findall(r'(apps/\S+?\.(?:e2e-spec|test)\.tsx?) ("[^·]*)',ev):
            o=subprocess.run(['git','-C','/home/user/isletmekontrol','show',f'{U}:{g}'],capture_output=True,text=True,check=True).stdout
            for n in re.findall(r'"([^"]+)"',ns): assert n in o,n
        c[5]=f' {b} '; c[7]=f' {f} '; c[8]=f' {c[8].strip()} · {U}: {ev} '
        if st: c[6]=f' {st} '
        s[i]='|'.join(c)
    say[y][c[6].strip()]+=1
assert done==set(Y); q={k:sum(v[k] for v in say.values()) for k in K}
for i,l in enumerate(s):
    m=re.match(r'\| (\d+)\. ([^|]+) \| *\d+ \|',l)
    if m: r=say[int(m[1])]; s[i]=f"| {m[1]}. {m[2]} | "+' | '.join(str(r[k]) for k in K)+f" | {sum(r.values())} |"
    elif l.startswith('| **Toplam**'): s[i]='| **Toplam** | '+' | '.join(f'**{q[k]}**' for k in K)+f" | **{sum(q.values())}** |"
if len(sys.argv)>2: open(p,'w').write('\n'.join(s))
print(q,sum(q.values()))
