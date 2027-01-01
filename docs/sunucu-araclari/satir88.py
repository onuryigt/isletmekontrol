"""Eskimiş satırlar: ekranı canlıdaki kodda olan özellikler. Kanıttaki test adları verilen sürümde aranır."""
import re,collections,subprocess,sys,os
S='/tmp/claude-0/s/973493848732/scratchpad'; p=os.environ.get('TABLO') or S+'/kanal/docs/ustunluk.md'; s=open(p).read().split('\n'); SUR=sys.argv[1]
def oku(f): return subprocess.run(['git','-C','/home/user/isletmekontrol','show',f'{SUR}:{f}'],capture_output=True,text=True,check=True).stdout
T=lambda f,*n:'; '.join(f'{f} "{a}"' for a in n)
W='apps/web/src/pages/panel/'; E='apps/api/test/'; A='apps/web/src/components/assistant/'; K='apps/web/src/pages/pos/delivery/KioskMember.test.tsx'
SN=' · gerçek tarayıcı ve sunucuda denendi (docs/sunucu-araclari/senaryo/'
X='apps/web/src/pages/pos/'
GS=['satılabilen ana ürünler önce, farklı kategorilerden ve bugün çok satandan başlar; yan ürün tek başına önerilmez']; GA=['hiçbir şey çıkmazsa yazım hatası hoş görülür ve yakın sonuç olduğu bilinir', 'kısa ya da ilgisiz sözcükte yakın sonuç uydurmaz']
L='apps/web/src/pages/pos/usualItems.test.tsx'
TG='adımların anından aşama sürelerini okur; ileri saatli sipariş sayılmaz, şube yetkisi aranır'
YK=' Kardo’nun panel metinlerinde arandı, bulunmadı; yokluk kanıtı değildir.'
Y={
'kurulum-rapor-40':('ileri','Masa başına ciro, oturma süresi, devir ve ürün adedi iki yıla kadar açılır. Tek masanın geçmişi bütün zamanlar için de açılır ve dosyaya iner. Adisyon açılmayan masalar ayrı görünür. "Masalar misafire uyuyor mu" bölümü, dolu saatlerde kaç sandalyenin boş kaldığını ve hangi masaları bölmenin kaç masa kazandıracağını yazar.','Fazlamız, masa boyunu gelen grupların büyüklüğüyle kıyaslayıp bölünecek masayı söylemek; öneri dolu günlerin dörtte üçünde tutmazsa yazılmaz. Kişi sayısı girilmeyen işletmede çalışmaz, nedeni yazılır. Simpra’nın incelenen metinlerinde de görülmedi.'+YK,T(E+'masa-uyumu.e2e-spec.ts','masalar doluyken boş sandalyeyi ve bölünecek masayı söyler')+'; '+T(W+'sales-reports/tableFit.test.tsx','bölünecek masayı, doluluğu ve hangi masaya kaç kişi oturduğunu yazar')+SN+'zyx240)'),
'kurulum-rapor-48':('ileri','Gelir ve gider gün, hafta, ay ve yıla göre birlikte çizilir ve tabloda yazılır. En çok 731 gün açılır; CSV ve Excel iner. Kaynak dağılımı, giderin ciroya oranı ve önceki dönem kıyası var. Giderler sayfası, her ay gelen bir fatura alışılandan belirgin yüksekse olağanını, farkını ve olası nedenini (fazladan sıfır, iki dönem birden) yazar.','Fazlamız, yüksek gelen faturayı kendiliğinden bulmak; geçen yıl aynı mevsimde de yükseldiyse sorulmaz, "tutar doğru" denen bir daha sorulmaz. Kardo’da Excel ve önceki dönem kıyası da bulunamadı.'+YK,T(E+'yuksek-fatura.e2e-spec.ts','yüksek geleni olağanıyla verir; bakılan tutar onaylanınca düşer, tutarı değişince yeniden sorulur')+'; '+T(W+'finance/billJumps.test.tsx','olağanı, farkı, nedeni ve öncekileri yazar; bakılınca görülen tutarla onaylanır')+SN+'zyx240)'),
'isletme-71':('ileri','İstasyonlar ve hazır vardiyalar tanımlanır, planda kullanılır. Son 8 haftanın sık saatleri önerilir, dokununca hazır vardiya olur. Bir istasyonu, açılışı ya da kapanışı hep aynı kişi yapıyorsa plan sayfası bunu, en çok yardım edeni ve o kişinin yaklaşan iznini yazar.','Fazlamız, tek kişiye bağlı kalan işi o kişi izne çıkmadan söylemek.'+YK,T(E+'yedegi-olmayan-isler.e2e-spec.ts','istasyonu ve açılışı hep yapan kişiyi, yedeğini ve yaklaşan iznini söyler')+'; '+T(W+'solePeople.test.tsx','yaklaşan izin varsa açık gelir, ötekiler istenince görünür')+SN+'zyx240)'),
'simpra-rapor-personel-43':('ileri','Yönetici kişinin açık oturumlarını, cihazını ve son hareketini görür; tek tek ya da hepsini kapatır. Kişinin yalnız telefon uygulamasına girişini durdurur ve yeniden açar; tarayıcıdaki işi sürer. 60 gündür hiçbir hareketi olmayan ama girişi açık kalan kişi ayrıca yazılır, yetkisi geniş olan önce gelir.','Simpra son cihazı ve hareketi listeler, kullanılmayanı yönetici kendi arar. Bizde unutulan erişim kendiliğinden çıkar; "erişimi kalsın" denince altı ay sorulmaz. Gerçek telefonda denenmedi.'+YK,T(E+'kullanilmayan-erisim.e2e-spec.ts','yeni üye ve yakında giren kişi sorulmaz; eskiyen, yetkisi geniş olan önce yazılır')+'; '+T(W+'person/idleAccess.test.tsx','son hareketi ve geniş yetkiyi yazar, kişinin hesabına götürür; "erişimi kalsın" yazılır'.split('; "')[0])+SN+'zyx240)'),
'kurulum-rapor-60':('ileri','Çalışma saatleri, geç kalma, izin ve görev raporları menüden açılır. Demografi yaş, cinsiyet, kıdem ve rolü gösterir; 3 kişiden küçük gruplar gizlenir. Personel dağılımı medeni durum ve eğitimle altı boyutlu. Giriş-çıkış sayfası, son dört haftada yazılı saatinden geç açılan ya da erken kapanan şubeyi, o saate vardiya yazılıp yazılmadığını ve kaçmış olabilecek satışı söyler.','Fazlamız, geç açılan şubeyi giriş kaydından bulup olası satış kaybıyla yazmak; kaydı eksik gün yargılanmaz. Giriş kaydı tutmayan işletmede çalışmaz.'+YK,T(E+'acilis-saati.e2e-spec.ts','saat girilmemiş şube söylenmez; geç açılan günü, vardiyasını ve kaçan satışı söyler')+'; '+T(W+'openingTimes.test.tsx','geç açılan şubenin gününü, vardiyasını ve kaçan satışını söyler; saat penceresini açar')+SN+'zyx240)'),
}
Kx=['ileri','eşit','eksik','bilinmiyor'];yon=None;say=collections.defaultdict(collections.Counter);hz=ks=0;done=set()
for i,l in enumerate(s):
    if l.startswith('## '):
        m=re.match(r'## (\d+)\. ',l); yon=int(m[1]) if m else None
    m=re.match(r'\| ([a-z][a-z-]*-\d+) \|',l)
    if not(m and yon): continue
    k=m[1]; c=re.split(r'(?<!\\)\|',l); assert len(c)==10
    if k in Y:
        st,b,f,ev=Y[k]; assert c[6].strip()=='eşit',k; done.add(k)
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
