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
'simpra-musteri-baglanti-4':(None,'İşletme kendi müşteri türlerini ekler, sıralar ve karta bağlar. Her türün son ayı öncekiyle yazılır: kaç müşteri geldi, kaç sipariş verdi, ne harcadı; iade düşer, iki şubeye gelen kişi bir kez sayılır.','Tür başına sonucu yazmamız fazla. Simpra’nın ana ekranında bir müşteri raporu bölümü var, içeriği görülmedi; bu yüzden üstünlük denmiyor.',T(E+'pos-musteri-turu-sonucu.e2e-spec.ts','iki dönemin müşterisi, siparişi ve harcaması tür tür ayrılır; iade düşer, iptal ve eski satış sayılmaz')+'; '+T(W+'pos/customers/customerCard.test.tsx','türün son ayını öncekiyle yazar; eski sunucuda ve izinsizde sorulmaz')+SN+'zyx229)'),
'simpra-musteri-baglanti-34':(None,'Arama kasada görünür ve telefon siparişine geçilir. Yanıtlanmayan aramalar üst çubukta sayıyla listelenir; numaraya dönülünce ya da silinince düşer. Son aramaların kaçının siparişe döndüğü, dönmeyenlerin hangi gün ve saatte biriktiği istenince okunur. Ek cihaz gerekmez, Android telefon arayan numarayı kasaya yollar.',None,T(E+'pos-caller.e2e-spec.ts','24 saat sonra numara silinir, numarasız sonucu kalır; raporda siparişe dönen ve dönmeyen ayrılır')+'; '+T(X+'delivery/CallerDevices.test.tsx','siparişe dönmeyen aramalar istenince okunur; telefonun açılmadığı söylenmez')+SN+'zyx231)'),
'simpra-musteri-baglanti-10':(None,'Kart grubu, şube ve son gün seçilir; numara toplu üretilir ya da dosyadan alınır, bakiye topluca yüklenir. Kasada kart okutulur, yüklenir, yükleme geri alınır ve SMS onayıyla ödeme yapılır. Günlük yenilenen kart ve hareket dökümü var. Kartla gelenin üstüne ne kadar daha ödediği, uzun süredir duran ve süresi yakında dolacak para yazılır; düğme o kartları listeler.','Simpra’nın da hediye kartı raporu var, içeriği görülmedi; aynı düzeyde sayıldı. Gerçek SMS ve kart okuyucuyla denenmedi.',T(E+'pos-hediye-karti.e2e-spec.ts','kartların sonucu: kartın üstüne ödenen, uzun süredir duran ve süresi dolacak para; liste aynı kartları verir')+'; '+T(W+'finance/giftCards.test.tsx','kartların sonucu: kartın üstüne ödenen ve duran para; düğme listeyi süzer')+SN+'zyx229)'),
'simpra-musteri-baglanti-13':('ileri','Cari sayfasında alınan ürünler miktar, tutar ve son tarihle listelenir; CSV ve Excel olarak iner. Carinin her ay aldığı halde almayı bıraktığı ürünler listenin üstünde ayrıca yazılır; satıştan kalkan ürün ve alışverişi bütünüyle azalan cari buna karışmaz.','Fazlamız müşterinin sessizce bıraktığı ürünü söylemesi. Simpra’nın yardım yazısı alınan ürünleri raporlamayı anlatır.'+YK,T(E+'pos-cari-adisyon-secimi.e2e-spec.ts','carinin almayı bıraktığı ürün yazılır; satıştan kalkınca listeden düşer')+'; '+T(W+'finance/ledger.test.tsx','almayı bıraktığı ürünleri listenin üstünde yazar')+SN+'zyx231)'),
'bildirim-mobil-87':('ileri','Ziyaret ya da siparişe 1-5 yıldız ve yorum; ürün ve servis puanı ayrı, satırda alınan ürünler ve o fişin bahşişi yazar. Tarih, şube ve yıldız süzgeci, sayfalama ve fiş bağlantısı var. Düşük puanların fişlerinde öne çıkan ürün, saat ve mutfakta bekleme ayrıca söylenir; az puanda ya da rastlantıda söylenmez. İşletme yanıt yazar, müşteriye bildirim gider.','Kardo’da düşük puanlar süzgeçle elle bir araya getirilir; neden aranmaz, yanıt yazılmaz. Gerçek telefon ve gerçek ödemeyle denenmedi.',T(E+'uygulama-raporu.e2e-spec.ts','düşük puanlı fişlerde öne çıkan ürün, saat ve bekleme bulunur; az puanda neden yazılmaz')+'; '+T(W+'loyalty/appReport.test.tsx','düşük puanların fişlerinde öne çıkanı gösterir; az düşük puanda sormaz')),
'bildirim-mobil-77':(None,'Sözleşme tarihleri, aylık şirket ve çalışan limiti, günlük öğün sınırı, en çok çalışan, öğün başına en yüksek tutar, puan kazanma anahtarı ve limit aşma kuralı. Çalışanın kodu, e-postası, rolü ve uygulamaya kaydı görünür; aylık kullanım ve ekstre alınır. Son dört haftada yemeği azalan şirket, gelmeyi bırakan çalışanlar ve aranacak kişi yazılır; tatiller hesaba katılır.',None,T(E+'corporate-meals.e2e-spec.ts','son dört hafta: azalan şirket ve gelmeyi bırakan çalışan; geri alınan harcama ve bugün sayılmaz')+'; '+T(W+'finance/corporate.test.tsx','yemeği azalan şirketi, gelmeyi bırakanları ve aranacak kişiyi yazar')+SN+'zyx231)'),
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
