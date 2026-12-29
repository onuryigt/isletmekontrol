"""Eskimiş satırlar: ekranı canlıdaki kodda olan özellikler. Kanıttaki test adları verilen sürümde aranır."""
import re,collections,subprocess,sys,os
S='/tmp/claude-0/s/973493848732/scratchpad'; p=os.environ.get('TABLO') or S+'/kanal/docs/ustunluk.md'; s=open(p).read().split('\n'); SUR=sys.argv[1]
def oku(f): return subprocess.run(['git','-C','/home/user/isletmekontrol','show',f'{SUR}:{f}'],capture_output=True,text=True,check=True).stdout
T=lambda f,*n:'; '.join(f'{f} "{a}"' for a in n)
W='apps/web/src/pages/panel/'; E='apps/api/test/'; A='apps/web/src/components/assistant/'; K='apps/web/src/pages/pos/delivery/KioskMember.test.tsx'
SN=' · gerçek tarayıcı ve sunucuda denendi (docs/sunucu-araclari/senaryo/'
X='apps/web/src/pages/pos/'
Y={
'isletme-177':('eşit','Ana sayfada önümüzdeki 30 günün doğum günleri, onay bekleyen ve vadesi geçmiş fatura sayısı, türe göre sekmeli son fatura, ödeme ve giderler var. Doğum günü kutlaması tek düğmeyle gider.','Kardo ile aynı düzeyde.','test: '+T(W+'pano/panoPeopleCards.test.tsx','son muhasebe kayıtları türe göre sekmelenir; süzgeci sunucu yapar, sekmeler boş türde de durur')+'; '+T(E+'pano-home.e2e-spec.ts','tür seçilince son kayıtlar o türden gelir; listeye sığmayan eski fatura da bulunur')),
'simpra-urun-stok-77':('eşit','Raf ömrü, besin bilgisi, ürüne özel fiyat sapma sınırı ve fazla teslim sınırı stok kartından girilir. Sınırı aşan teslimde ürün, miktar ve sınır yazılır, onay istenir.','Simpra ile aynı düzeyde. Eksik teslim için ayrı sınır yok; eksik kalan siparişte açık kalır.','test: '+T(W+'stock/recall-followup.test.tsx','fazla teslim sınırı doğrulanır; 0 olduğu gibi gider')+'; '+T(E+'stok-besin-sapma.e2e-spec.ts','siparişten sınırı aşan fazla teslim sorulur; onaylanınca alınır ve kayda geçer')+'; tarayıcı: docs/sunucu-araclari/senaryo/zyx69'),
'simpra-musteri-baglanti-65':('eşit','Ürün, seçenek ve soru adları Türkçe dışında 10 dilde yazılır (Almanca, Arapça ve Fransızca dahil). Misafir QR menüde ve kioskta çevirisi olan dillerden birini seçer; çevirisi olmayan ad Türkçe kalır.','Ürün adında Simpra ile aynı düzeyde. Misafir menüsünün düğme yazıları Arapça ve Almanca seçilince Türkçe kalıyor.','test: '+T(X+'delivery/GuestMenu2.test.tsx','dil adları kendi dilinde yazar; Arapça ad o dille işaretlenir, çevirisi olmayan Türkçe kalır')+'; '+T(E+'pos-urun-adi-dilleri.e2e-spec.ts','üç dil kaydolur; panel, kasa paketi, QR menü ve kiosk döndürür, çevirisi olmayan Türkçe kalır')+'; tarayıcı: docs/sunucu-araclari/senaryo/zyx69'),
'simpra-satis-85':('eşit','Kart görünümü ve aynı ürünleri toplayan hazırlık listesi var. Garson, sipariş kanalı ve istasyon bilgisi işletme, profil ya da cihaz için gizlenir. Uyarı ve hedef süresi, zil, gecikenler, kanal süzgeci, hazırı geri alma ve geri çağırma var.','Simpra ile aynı düzeyde. Gerçek mutfak ekranı cihazında denenmedi.','test: '+T(X+'kds/KdsPage.test.tsx','hazırlık listesi yalnız etkinleri toplar, iptali dışlar, yazmadan karta gider')+'; '+T(W+'pos/posSettings.test.tsx','mutfak profili işletmenin kapattığı kanalı kendi ekranlarında açabilir')+'; '+T(E+'pos-kds.e2e-spec.ts','kart alanları ayrı ayrı gizlenir: işletme ayarı bütün ekranlara, cihaz ayarı o ekrana geçer')),
'isletme-154':('eşit','Tüketim gün, hafta, ay ve yıla göre tabloda ve grafikte görünür, kategoriye göre süzülür; grafiğin ölçüsü değişir. Dönem sütunlu Excel ve CSV iner; gerçek tüketim, satıştan düşen, zayi ya da sayım farkı seçilir.','Kardo ile en az aynı düzeyde; Excel dosyasında ürün sayısı sınırı yok.','test: '+T(W+'stock/stock2.test.tsx','isletme-154: grafik bütün dönemleri gösterir, ölçüyle değişir, sayım fazlası sıfırın altındadır; tutar yoksa çizilmez')),
'simpra-rapor-personel-36':('eşit','Şube ve kapanmış ay seçilir; satış, zayi, iade ve iptal sayılarıyla öneri hazırlanır ve sohbet olarak açılır. İstenirse her ay kendiliğinden gelir; yapay zekâ yorumu ayrıca seçilir.','Simpra ile aynı düzeyde. Gerçek yapay zekâ hizmetiyle denenmedi.','test: '+T(W+'ai/AiNotificationsTab.test.tsx','seçilen kapanmış ay yalnız istenince hazırlanır ve sohbet olarak açılır','ay sonu önerisi kredi harcamadan açılır; yorum istenirse kredi yazar, durdurulur')+'; '+T(E+'aylik-oneri.e2e-spec.ts','eşzamanlı iki zamanlayıcı tek öneri yazar; sayılar ay raporuyla aynıdır, kredi bir kez düşer')),
'asistan-41':(None,'Otomatik ya da sağlayıcıya göre liste; model ya da sağlayıcı adı yazılarak aranır, önerilen model işaretli. Kendi anahtar ayarında elle model adı yazma var.','Kendi anahtarda sohbette tek model var; platformda aynı anda tek sağlayıcı çalışır.','test: '+T(A+'AssistantPanel.test.tsx','model yazarak aranır; seçilen model soruyla gider, Otomatik modeli göndermez')),
'simpra-rapor-personel-34':(None,'Hareket, giriş, zayi, sayım, tüketim, maliyet ve parçalama sayfaları süzülür, çoğu CSV ve Excel verir; şube matrisi ve tedarikçi fiyat listesi var. Bir bölümünün sunucusu hazır, ekranı bekliyor (docs/sozlesme/tedarikci-fiyat-ve-siparis-postasi.md).','Tedarikçi ve gruba göre 12 aylık alış özetinin ekranı yok. Stok raporları tek listede toplanmıyor.','apps/web/src/pages/panel/production/Cuttings.tsx'),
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
