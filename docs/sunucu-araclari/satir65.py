"""Eskimiş satırlar: ekranı canlıdaki kodda olan özellikler. Kanıttaki test adları verilen sürümde aranır."""
import re,collections,subprocess,sys,os
S='/tmp/claude-0/s/973493848732/scratchpad'; p=os.environ.get('TABLO') or S+'/kanal/docs/ustunluk.md'; s=open(p).read().split('\n'); SUR=sys.argv[1]
def oku(f): return subprocess.run(['git','-C','/home/user/isletmekontrol','show',f'{SUR}:{f}'],capture_output=True,text=True,check=True).stdout
T=lambda f,*n:'; '.join(f'{f} "{a}"' for a in n)
W='apps/web/src/pages/panel/'; E='apps/api/test/'; A='apps/web/src/components/assistant/'; K='apps/web/src/pages/pos/delivery/KioskMember.test.tsx'
SN=' · gerçek tarayıcı ve sunucuda denendi (docs/sunucu-araclari/senaryo/'
X='apps/web/src/pages/pos/'
Y={
'simpra-satis-100':(None,'Nakit satış, yerel mutfak ve hesap fişi, boş masaya taşıma, garson değiştirme, indirim, ikram, iptal ve zayi çalışır; izinleri panelden açılır. Kart sonradan eşlenir (kapalı gelir). Servis ücreti, indirim ve sınırsız kampanya kesintide de sunucuyla kuruşu kuruşuna aynı hesaplanır.','Bölme, birleştirme ve kasa kapama internet ister. Mutfak ekranı yeni sipariş almaz, fiş basılır.',T(E+'pos-kesintide-garson.e2e-spec.ts','dönüşte bir kez uygulanır, ardından nakit işlenir')+'; '+T(X+'PosOfflineWaiter.test.tsx','garson kesintide seçilir, hemen görünür, bağlantı gelince bir kez gönderilir')+SN+'zyx162)'),
'simpra-urun-stok-14':('eşit','Merkez, şube, satış kanalı ve salon bölümü düzeyinde ayrı fiyat vardır. KDV oranı merkezde, şubede ve gelir merkezinde kategoriye göre ayrılır; alt düzey boşsa üstteki geçer. Şubenin ve gelir merkezinin kendi hazırlık yeri ve yazıcısı seçilir.','Simpra ile aynı düzeyde. Gelir merkezinde oran ürüne değil kategoriye verilir.',T(E+'gelir-merkezi-kdv.e2e-spec.ts','merkezin masasında kategori ve altındakiler merkezin oranıyla satılır; salon, öteki ürün ve tutar aynı kalır')+'; '+T(W+'pos/centers/revenueCenters.test.tsx','merkezin kendi KDV oranı seçilir; yalnız değişen liste gider, tabloda yazar')+SN+'zyx162)'),
'simpra-satis-42':('eşit','Yetkili kişi kapanmış adisyonu fişten tek adımda, sebep seçerek iptal eder. Ödemesi silinir, satış cirodan düşer, stok geri gelir; masanın yeni adisyonuna dokunulmaz. Bütün adımlar kayıtta kalır.','Simpra ile aynı düzeyde. Bizde kayıt silinmez, iptal olarak durur. Mali belgesi kesilmiş, iadesi yapılmış ya da kasası sayılmış adisyon iptal edilmez.',T(E+'pos-kapali-adisyon-iptal.e2e-spec.ts','masası yeniden dolmuş olsa da iptal edilir; yeni adisyona dokunulmaz','ödemeleri silinir, adisyon iptal olur, satış cirodan düşer; bütün adımlar günlükte kalır')+SN+'zyx162)'),
'simpra-urun-stok-81':(None,'Telefon uygulamasında depo sayımı, gelen transferi ve satın almayı teslim alma var; barkod kamerayla okunur. Aynı sayım telefon tarayıcısında da yapılır.','Uygulama henüz mağazada değil, gerçek telefonda denenmedi.',T('apps/mobile/__tests__/stock.test.tsx','eksik gelen ve geri çevrilen yazılır; geri çevrilende neden istenir','yanıtı kaybolan eksik teslimde yeniden dokunmak malı ikinci kez yazmaz')),
'simpra-urun-stok-13':('eşit','Toplu fiyat ve fiyat versiyonunda merkez, şube veya kanal seçilir. Satış durumu, KDV oranı, yazıcı ve sorulan seçim grupları tek şubede topluca değişir, öteki şubelere dokunulmaz; kaydetmeden önce ön izleme çıkar.','Simpra\'da kapsam gelir merkezi de olur; onun formu kapalı gelir. Bizde gelir merkezinin menüsü, KDV\'si ve hazırlık yeri kendi penceresinde kategoriye göre topluca ayarlanır.',T(E+'sube-toplu-yazici-secim.e2e-spec.ts','yazıcı yalnız o şubede değişir; öteki şubenin yazıcısı ve ürünün istasyonu kalır','seçim grubu yalnız o şubede sorulmaz; satış o grup olmadan yapılır, geri açılınca yeniden sorulur')+SN+'zyx162)'),
'simpra-urun-stok-120':(None,'Kritik stok, eldeki stok, stok tüketimi ve sayım farkı zamanlı e-postaya eklenir; stoğu görmeyen alıcıya yazılmaz.',None,T(E+'rapor-aboneligi.e2e-spec.ts','tüketim ve sayım farkı dönemin hareketlerinden gelir; stoğu görmeyen alıcıya yazılmaz')),
'kurulum-rapor-72':(None,'Satış fiyatı, maliyet aralığı, brüt kâr, marj, maliyet üzerine kâr; tek ürün ya da tümü yeniden hesaplama; şube, arşiv ve tür süzgeci, Excel. Ayrıntıda şubenin kendi maliyeti ve malzeme fiyatı görünür.','Kardo ile aynı düzeyde.',T(W+'stock/maliyet-yontemi.test.tsx','ayrıntıda şubenin maliyeti ve satır satır fiyatı görünür; şubenin almadığı malzemede işletmenin fiyatı yazar')),
'bildirim-mobil-42':('eşit','Telefon zorunlu, isteğe bağlı SMS kodu, en az 8 karakter şifre, koşul ve KVKK onayı, işletme adı, sektör, şube, il ve ilçe sorulur. Kaydın geldiği kampanya yönetimde görünür. İstek sayısı sınırlı, otomatik doldurulan kayıt reddedilir.','Kardo ile aynı düzeyde. Bizde şifre en az 8 karakterdir.',T(E+'tanitim-izni.e2e-spec.ts','kayıtta verilen izin ve kampanya adı yönetimde görünür; kişi izni geri alır ve yeniden verir')),
'bildirim-mobil-61':(None,'Üye listesi aranır, sıralanır, süzülür, dosyaya iner; dondurma, arşiv ve düzenleme var. Telefonu doğrulanan üye günüyle görünür ve süzülür. Ayrıntıda gün, hafta ve ay dökümü, isteğe bağlı doğum yılı ve cinsiyet görünür.','Kardo ile aynı düzeyde. Kimlik no bilerek istenmez.',T(W+'loyalty/loyalty.test.tsx','listede ve ayrıntıda yazar, süzgeçle ayrılır; süzgeç eski sunucuda çıkmaz')),
}
Kx=['ileri','eşit','eksik','bilinmiyor'];yon=None;say=collections.defaultdict(collections.Counter);hz=ks=0;done=set()
for i,l in enumerate(s):
    if l.startswith('## '):
        m=re.match(r'## (\d+)\. ',l); yon=int(m[1]) if m else None
    m=re.match(r'\| ([a-z][a-z-]*-\d+) \|',l)
    if not(m and yon): continue
    k=m[1]; c=re.split(r'(?<!\\)\|',l); assert len(c)==10
    if k in Y:
        st,b,f,ev=Y[k]; assert c[6].strip()=={'kurulum-rapor-72':'eşit','bildirim-mobil-61':'eşit','simpra-urun-stok-120':'bilinmiyor'}.get(k,'eksik'),k; done.add(k)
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
