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
'kurulum-rapor-59':('ileri','Bütün şubelerin kritik ürünleri tek listede; miktar, depolara dağılımı, seviye, eksik, önerilen sipariş ve tahmini tutar görünür. Seviyenin kendisi de denetlenir: son dört haftanın kullanımına ve malın geliş süresine göre az kalan, çok olan ya da hiç yazılmamış seviye, nedeni ve önerilen miktarla söylenir; seçilenler tek seferde yazılır. Şube seçilir, dosya iner.','Fazlamız seviyenin kullanıma göre doğru olup olmadığını söylemesi ve topluca düzeltmesi. Kardo’da ve Simpra yardımında seviye elle yazılır; öneri arandı, bulunmadı, yokluk kanıtı değildir.',T(E+'kritik-seviye-onerisi.e2e-spec.ts','az, yazılmamış ve çok olanı söyler; seyrek ve yeni ürüne karışmaz','seçilenleri şubeye yazar; azami verilmezse korunur, kritikten küçük kalırsa hiçbiri yazılmaz')+'; '+T(W+'stock/levelAdvice.test.tsx','nedenleri söyler; seçilenler değiştirilen miktarla yazılır')+SN+'zyx230)'),
'isletme-141':(None,'Fotoğraf, parti ve neden yazılır; nedene, ürüne ya da güne göre toplanır, iptal edilince stoğa döner. "Neden değişti?" zayi tutarını önceki dönemle kıyaslar ve farkı ürüne, nedene, şubeye, miktara ve fiyata ayırır. Her hafta aynı gün atılan ürün, günü ve genelde atılan miktarıyla ayrıca yazılır; görev oradan verilir. Şubeye cironun yüzdesi olarak zayi sınırı yazılır; aşan şube, aşan tutar ve en çok atılan ürünler söylenir.',None,T(E+'zayi-siniri.e2e-spec.ts','oran, aşan tutar ve ürün; sınır değişince ve kalkınca')+'; '+T(W+'stock/wasteLimits.test.tsx','aşan şubeyi, tutarı ve ürünü söyler; yalnız değişen sınırlar gönderilir')+SN+'zyx230)'),
'simpra-satis-73':(None,'Kalan adet dışında sebep, seçilen saatte kendiliğinden yeniden açılma ve günlük satış sınırı da var. Ürün tükendi diye kapalıyken kaç satışın ve ne kadar paranın kaçtığı, aynı gün ve saatlerdeki olağan satışa göre söylenir.',None,T(E+'kacan-satis.e2e-spec.ts','kapalı saatlerdeki olağan satış, tutarı ve günü; bilerek kaldırılan yazılmaz')+'; '+T(W+'pos/lostSales.test.tsx','toplamı, ürünleri, eksik adedi ve bittiği saati yazar; gerisi istenince açılır')+SN+'zyx230)'),
'simpra-urun-stok-115':(None,'Kira ve elektrik gibi giderler girilir, ödendi ya da atlandı diye işaretlenir; istenirse dönemi gelince faturası kendiliğinden açılır. Her kaleme aylık bütçe yazılır; aşan, günü gelecek ödemeyle kesin aşacak ve bu gidişle aşacak kalem tutarıyla söylenir, ayda bir kez bildirilir. Hem faturadan hem elle, ya da iki kez elle yazılmış olabilecek gider yan yana gösterilir; fazlası silinir ya da ikisinin de doğru olduğu söylenir.',None,T(E+'cift-gider.e2e-spec.ts','faturası da elle yazılanı da olan gider çıkar; fazlası silinince düşer; her günkü gider sorulmaz')+'; '+T(W+'finance/doubleExpenses.test.tsx','iki kaydı yan yana yazar; faturadan doğan faturaya götürür, elle yazılan onayla silinir')),
}
Kx=['ileri','eşit','eksik','bilinmiyor'];yon=None;say=collections.defaultdict(collections.Counter);hz=ks=0;done=set()
for i,l in enumerate(s):
    if l.startswith('## '):
        m=re.match(r'## (\d+)\. ',l); yon=int(m[1]) if m else None
    m=re.match(r'\| ([a-z][a-z-]*-\d+) \|',l)
    if not(m and yon): continue
    k=m[1]; c=re.split(r'(?<!\\)\|',l); assert len(c)==10
    if k in Y:
        st,b,f,ev=Y[k]; assert c[6].strip()==('eşit' if st else 'ileri'),k; done.add(k)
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
