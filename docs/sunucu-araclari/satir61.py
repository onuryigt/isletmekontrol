"""Eskimiş satırlar: ekranı canlıdaki kodda olan özellikler. Kanıttaki test adları verilen sürümde aranır."""
import re,collections,subprocess,sys,os
S='/tmp/claude-0/s/973493848732/scratchpad'; p=os.environ.get('TABLO') or S+'/kanal/docs/ustunluk.md'; s=open(p).read().split('\n'); SUR=sys.argv[1]
def oku(f): return subprocess.run(['git','-C','/home/user/isletmekontrol','show',f'{SUR}:{f}'],capture_output=True,text=True,check=True).stdout
T=lambda f,*n:'; '.join(f'{f} "{a}"' for a in n)
W='apps/web/src/pages/panel/'; E='apps/api/test/'; A='apps/web/src/components/assistant/'; K='apps/web/src/pages/pos/delivery/KioskMember.test.tsx'
SN=' · gerçek tarayıcı ve sunucuda denendi (docs/sunucu-araclari/senaryo/'
X='apps/web/src/pages/pos/'
Y={
'simpra-satis-99':('eşit','Ek kutu gerekmez. Panelden seçilen Windows kasa ana kasa olur; öteki terminaller aynı adisyonları görür. Nakit, mutfak fişi, masa taşıma, indirim, ikram, iptal ve zayi ondan geçer; iki kasa aynı tutarı gösterir.','Kutu almak gerekmez ama ana kasa bir Windows kasa olmak zorundadır. Kesintide bölme ve kart simpra-satis-100 satırındadır. Gerçek iki cihazda denenmedi.',T(X+'offline/hub/link.test.ts','ana kasanın indirimi ikinci kasada da görünür','karışık sırada ekleme, gönderme, iptal, ikram ve indirimde iki kasa hep aynı tutarı gösterir')+'; '+T(X+'HubTableOpen.test.tsx','ana kasada açılan masa ikinci kasada planından açılır, tutarı ve süresi doğru')+' · rastgele iki kasa denemesi: docs/sunucu-araclari/karisik-gun/iki-kasa-kesinti-indirim.txt'),
'simpra-satis-100':(None,'Nakit satış, yerel mutfak ve hesap fişi, boş masaya taşıma, indirim, ikram, iptal ve zayi çalışır; izinleri panelden açılır. Kart sonradan eşlenir (kapalı gelir). Servis ücreti, indirim ve sınırsız kampanya kesintide de sunucuyla kuruşu kuruşuna aynı hesaplanır.','Bölme, birleştirme, garson değiştirme ve kasa kapama internet ister. Mutfak ekranı yeni sipariş almaz, fiş basılır.',T(X+'PosOfflineMoney.test.tsx','ikram kuyruğa ekrandaki tutarla yazılır, toplam düşer, bağlantı gelince bir kez gönderilir','adisyon indirimi: tutar doğru yazılır, ödeme indirimli tutarı ister')+SN+'zyx152, zyx153)'),
'simpra-musteri-baglanti-43':('eşit','Kendi ödeme düğmesi kurulur: indirim, servis bedeli, ödeme, onay metni, para çekmecesi ve ekrana dönüş adımlarını sırayla yapar. Ayrıca en çok 6 düğme dış uygulama ya da site açar; adrese adisyon no, masa ve kalan tutar yazılır.','Dış uygulama ayrı düğmeyle açılır, ödeme düğmesinin bir adımı değildir. Windows kasa uygulaması dış adres açmaz. Gerçek dış uygulamayla denenmedi.',T(X+'TillLinks.test.tsx','bağlantı düğmesi adisyonun bilgisiyle açılır, menü kapanır','bağlantı yoksa ya da adres güvenli değilse hiçbir şey görünmez')+SN+'zyx154)'),
'asistan-75':(None,'Günlük şube özeti (uygulama, telefon, e-posta), uzun süredir açık adisyon, mesaiye gelmeyen ve vadesi yaklaşan fatura bildirimleri çalışıyor ve testli. Açık adisyon süresi panelden seçilir, 30 dakikaya kadar iner.','Kardo hizmetinin gerçekten çalıştığı kanıtlanmadı. Bizde gelmeyen uyarısı gün bitiminden sonra gider; Kardo 15 dakika vaat ediyor. Özet kişi başına tek şube.',T(E+'pos-acik-adisyon-bildirimi.e2e-spec.ts','süre işletmenin ayarından gelir; dolmadan gitmez, dolunca iki sunucudan bir kez gider')),
'bildirim-mobil-95':(None,'Sayfaların içeriği 30 Aralıkta tek tek okundu; hepsinin karşılığı var. Güne göre fark sayfası bizde Sayım kontrolüdür: önceki sayım, tüketim, fark, günün toplam fark tutarı, hata oranı ve dosya. Hızlı sayım, bekleyen talepler, görev raporu, API yenilikleri, ek modüller, abonelik ödemeleri ve vardiya saatleri de var.','Kalan fark: abonelik için birden çok kart saklanıp varsayılan seçilemez, tek kart değiştirilir.',W+'stock/CountsPage.tsx StockCountCheckPage (toplam fark tutarı)'+SN+'zyx150)'),
'simpra-rapor-personel-15':(None,'Mutfak raporu ekranında ürün ve istasyona göre ortalama, en uzun ve geciken süre var; en çok 92 günlük dönem seçilir, dosya iner.','Rakip raporun içeriği görülemedi. Gereken kanıt: raporun sütunları ya da yardım yazısı.',T(E+'pos-kds.e2e-spec.ts','hazırlama süresi raporu: ürün ve istasyon başına ortalama, hedefi aşan sayısı')+SN+'zyx150)'),
}
Kx=['ileri','eşit','eksik','bilinmiyor'];yon=None;say=collections.defaultdict(collections.Counter);hz=ks=0;done=set()
for i,l in enumerate(s):
    if l.startswith('## '):
        m=re.match(r'## (\d+)\. ',l); yon=int(m[1]) if m else None
    m=re.match(r'\| ([a-z][a-z-]*-\d+) \|',l)
    if not(m and yon): continue
    k=m[1]; c=re.split(r'(?<!\\)\|',l); assert len(c)==10
    if k in Y:
        st,b,f,ev=Y[k]; assert c[6].strip()==('bilinmiyor' if k in ('asistan-75','simpra-rapor-personel-15') else 'eksik'),k; done.add(k)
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
