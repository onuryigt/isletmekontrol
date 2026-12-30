"""Eskimiş satırlar: ekranı canlıdaki kodda olan özellikler. Kanıttaki test adları verilen sürümde aranır."""
import re,collections,subprocess,sys,os
S='/tmp/claude-0/s/973493848732/scratchpad'; p=os.environ.get('TABLO') or S+'/kanal/docs/ustunluk.md'; s=open(p).read().split('\n'); SUR=sys.argv[1]
def oku(f): return subprocess.run(['git','-C','/home/user/isletmekontrol','show',f'{SUR}:{f}'],capture_output=True,text=True,check=True).stdout
T=lambda f,*n:'; '.join(f'{f} "{a}"' for a in n)
W='apps/web/src/pages/panel/'; E='apps/api/test/'; A='apps/web/src/components/assistant/'; K='apps/web/src/pages/pos/delivery/KioskMember.test.tsx'
SN=' · gerçek tarayıcı ve sunucuda denendi (docs/sunucu-araclari/senaryo/'
X='apps/web/src/pages/pos/'
Y={
'simpra-satis-77':(None,'Satış ekranında on iki dil seçilir: Türkçe, İngilizce, Felemenkçe, Rusça, Özbekçe, Lehçe, Rumence, Sırpça, Almanca, Fransızca, Arapça ve İspanyolca. Arapçada kasa sağdan sola döner. Ödeme, bölme, masa ve sepet yazıları bu dillerde tamam; dil değişince sepet kalır.','Simpra\'da 20 dile kadar yazılır. Bizde mutfak ve fiş içi, indirim, taşıma, paket servis ve gün sonu pencerelerinin bir bölümü ile PIN ekranındaki tarih Türkçe kalıyor.',T(X+'terminalDaily.test.tsx','günlük kasa ekranlarının metinleri eksiksiz, yer tutucular yerinde (%s)')+'; '+T(X+'TerminalDirection.test.tsx','Arapçada kasa sağdan sola döner; dil değişince ekrandaki iş kaybolmaz, kapanınca belge eskiye döner')+SN+'zyx161)'),
'simpra-satis-74':(None,'Ürün ve kategori sırası, kategori rengi, favoriler ve terminale göre yerleşim ayarlanır. Ödeme ekranındaki düğmeler panelde sıralanır; rengi, büyük boyu, hangi kasada ve hangi rolde görüneceği seçilir. Ayrılan düğmeyi başka kasa ya da rol sunucuda da kullanamaz.','Simpra\'da düğme satış, hesap bölme, indirim ve kapanmış çek ekranlarına da konur; bizde özel düğme yalnız ödeme ekranında.',T(E+'pos-odeme-yontemi-kurallari.e2e-spec.ts','düğmenin rengi ve boyu kasaya iner; başka kasaya ayrılan hiç gitmez, role kapalı olanın adı kişiye bildirilir')+'; '+T('apps/web/src/pages/panel/pos/posSettings.test.tsx','renk, boy, kasa ve rol seçilip kaydedilir')+SN+'zyx161)'),
'simpra-musteri-baglanti-64':(None,'Panel 7 dildir, Arapçada sağdan sola döner; kasa 12 dildir.','Panelde dil sayısı daha az: bizde 7, Simpra\'da 19.',T(X+'TerminalDirection.test.tsx','Almanca, Fransızca, Arapça ve İspanyolca kendi adıyla seçilir; ayar yapılmamış işletmenin listesi değişmez')),
'simpra-musteri-baglanti-38':(None,'Yönetici paket ekranından her kanalı açar ya da kapatır ve süresini değiştirir. "Yoğun" düğmesi 30, 60 ya da 120 dakikalığına hazırlama süresini uzatır ya da QR menü, uygulama ve kiosktan siparişi durdurur; süre dolunca kendiliğinden biter.','Yemek platformunun kendi "yoğun" düğmesine istek gitmez; canlı platforma etkisi kanıtlanmadı (platform bağlantısı bekliyor).',T(E+'pos-yogun.e2e-spec.ts','durdurulunca müşteri siparişi alınmaz, menü görünür; verilmiş siparişin yanıtı değişmez','süresi dolunca kendiliğinden biter')+SN+'zyx161)'),
'simpra-urun-stok-36':(None,None,'Fiyat listesine ayrı para birimi verilemez. QR menüde fiyatın yanında yaklaşık döviz karşılığı ayardan açılır; kasada ikinci birimle fiyat gösterilmez. Euro ya da dolar işletmesinde panel menü ve stok maliyeti ekranları tutarı hâlâ ₺ ile yazar.',T(E+'qr-doviz.e2e-spec.ts','kapalı gelir; açılınca yalnız QR menüye kurlar gider, fiyat değişmez')+SN+'zyx161)'),
'asistan-22':(None,'Bir soruya en çok üç dosya eklenir: üç fotoğraf ya da PDF birlikte, ya da üç metin, Excel ya da HTML belgesi. Harcanacak en yüksek kredi gönderilmeden önce onaylatılır.','Gönderilen belge sonradan açılamaz; dosya sunucuda bilerek saklanmaz. Fotoğrafla metin belgesi aynı soruya konamaz. Gerçek yapay zekâ sağlayıcısıyla uçtan uca denenmedi.',T(E+'asistan-dosya-sorusu.e2e-spec.ts','üç dosya tek soruda seçildiği sırayla gider; tutar hepsini sayar, dördüncü dosya alınmaz')+'; '+T(A+'AssistantFile.test.tsx','üç dosya tek soruda gider: eklenir, biri kaldırılır, tutar hepsi için sorulur')),
'asistan-43':('eşit','Sohbette modelin desteklediği düzeyler çıkar: düşünmeden, kısa, dengeli, ayrıntılı, derin ve en derin. Seçim sohbette saklanır. En derin iki düzey yalnız kendi anahtarda.','Kardo ile aynı düzeyde. Gerçek sağlayıcıyla denenmedi.',T(E+'asistan-derinlik.e2e-spec.ts','kendi anahtarda en derin düzey sorulur, sohbette saklanır; her görevin derinliği ayrı yazılır')+'; '+T(A+'AssistantFile.test.tsx','derinlik seçenekleri modelden gelir; yöneticinin seçtiği düzeyle başlar, modelde olmayan düzey en yakınına iner')),
'asistan-53':('eşit','Asistan, fatura ve vardiya için ayrı model sırası kurulur; satıra ad ve düşünme derinliği yazılır, önerilen sıra tek tıkla uygulanır. Model yanıt veremezse sıradaki dener.','Kardo ile aynı düzeyde.',T(E+'asistan-derinlik.e2e-spec.ts','satır adı ve derinliği sıraya yazılır; asistan ve fatura okuma onu kullanır, ayrılan kredi derinliği sayar')+'; '+T(W+'ai/ai2.test.tsx','sıradaki satıra ad ve düşünme derinliği yazılır; yalnız modelin düzeyleri sunulur')),
'asistan-54':('eşit','Tabloda modelin bu işletmede son 90 günde ölçülen yanıt ve fatura okuma süresi ile liste fiyatı durur; sıralanır, en hızlı ve en ucuz işaretlenir. Model buradan sohbete eklenip çıkarılır, kapanan model işaretlidir.','Kardo ile aynı düzeyde. Kardo\'da süreler hazır gelir; bizde işletme kullandıkça dolar.',T(E+'asistan-model-secimi.e2e-spec.ts','karşılaştırma bu işletmede ölçülen ortancayı, liste fiyatını ve kapanan modeli verir; başka işletmenin süresi girmez')+'; '+T(W+'ai/ModelComparison.test.tsx','ölçülen süre, fiyat ve rozetler görünür; süreye ve fiyata göre sıralanır')),
'asistan-41':(None,'Otomatik ya da sağlayıcıya göre liste; model ya da sağlayıcı adı yazılarak aranır, önerilen model işaretli. Kendi anahtarda sohbete en çok 8 model eklenir; her biri eklenmeden sınanır.','Aynı anda tek sağlayıcı çalışır; Kardo\'da dört sağlayıcının modelleri birlikte seçilir.',T(E+'asistan-model-secimi.e2e-spec.ts','yönetici sohbete model ekler: yalnız anahtarın açtığı model girer, kişi seçtiğiyle yanıt alır')),
'asistan-57':('eşit','Bağlantı sekmesi doğrudan kurulum adımları, etkin bağlantı sayısı, örnek sorular ve notlarla açılır. Kendi anahtarı duran yöneticide yapay zekâ sayfası ayarlarla açılır; anahtar çalışırken sohbet açılır.','Kardo ile aynı düzeyde. Kardo kendi anahtarda sayfayı hep ayarlarla açar.',T(W+'ai/ModelComparison.test.tsx','kendi anahtarı duran yöneticide sayfa ayarlarla açılır; sohbete geçilebilir, sohbet bağlantısı sohbeti açar')),
'asistan-30':('eşit','Mikrofon durdurulana kadar dinler, konuşurken yazılanı gösterir, metni kutuya ekler; göndermeden düzeltilir. İptal edilince önceki metin geri gelir. Tarayıcı desteklemiyorsa düğme çıkmaz. Konuşma dili panelden ayrı seçilir, 20 dil var.','Kardo\'da 9 dil var. Gerçek mikrofonla denenmediği için önde saymıyoruz.',T(A+'AssistantDock.test.tsx','konuşma dili panelden ayrı seçilir, hatırlanır ve panelin diline dönülür')),
'asistan-18':(None,'Uzun sohbet son 40 iletiyle açılır, eskiler düğmeyle eklenir; okunan yer kaymaz.','Kardo ile aynı düzeyde.',T(A+'AssistantDock.test.tsx','son mesajlarla açılır, eskiler okunan yeri kaydırmadan üste eklenir; harcanan birim hepsini sayar')),
'asistan-75':(None,None,'Kardo hizmetinin gerçekten çalıştığı kanıtlanmadı. Bizde gelmeyen uyarısı gün bitiminden sonra gider; Kardo 15 dakika vaat ediyor. Özet tek bildirimde birden çok şubeyi toplar.',T(E+'assistant-brief.e2e-spec.ts','birden çok şubeyi tek bildirimde toplar; şubelerden biri kapanınca metin gizlenir, bekleyen gönderim durur')+SN+'zyx160)'),
'isletme-59':('eşit','Kendi anahtarını ekleme, genel ve iş başına model sırası, satır ve görev başına düşünme derinliği, tek tıkla önerilen sıra ve aylık harcama sınırı var. Model yanıt veremezse sıradaki dener, kredi yalnız yanıt verenden düşer.','Kardo ile aynı düzeyde.',T(W+'ai/ai.test.tsx','kendi anahtarı: göreve düşünme derinliği seçilir; model değişmeden yalnız o gider')),
'isletme-25':('eşit','Cihaza fiş ve etiket yazıcısı, yazdırma köprüsü, arayan numara ve mutfak cihazının açılış ekranı bağlanır; zil, garson çağrısı, ürün görseli ve ekran klavyesi cihaz bazında ayarlanır. Tartının bağlantı noktası panelden seçilir, ağırlık okunarak denenir; köprü bilgisayarının sistemi, işlemcisi ve belleği görünür.','Kardo ile aynı düzeyde. Gerçek tartıyla denenmedi.',T(E+'pos-bridge.e2e-spec.ts','terazi panelden kurulur: bağlı köprüye hemen gider, okunur; kapalı köprü bağlanınca alır')+'; '+T(W+'pos/pos6.test.tsx','bağlantı noktası seçilir, köprüye uygulanır ve ağırlık okunarak denenir')),
}
Kx=['ileri','eşit','eksik','bilinmiyor'];yon=None;say=collections.defaultdict(collections.Counter);hz=ks=0;done=set()
for i,l in enumerate(s):
    if l.startswith('## '):
        m=re.match(r'## (\d+)\. ',l); yon=int(m[1]) if m else None
    m=re.match(r'\| ([a-z][a-z-]*-\d+) \|',l)
    if not(m and yon): continue
    k=m[1]; c=re.split(r'(?<!\\)\|',l); assert len(c)==10
    if k in Y:
        st,b,f,ev=Y[k]; assert c[6].strip()=={'asistan-18':'eşit','asistan-75':'bilinmiyor'}.get(k,'eksik'),k; done.add(k)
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
