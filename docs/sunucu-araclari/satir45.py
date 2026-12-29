"""Eskimiş satırlar: ekranı canlıdaki kodda olan özellikler. Kanıttaki test adları verilen sürümde aranır."""
import re,collections,subprocess,sys,os
S='/tmp/claude-0/s/973493848732/scratchpad'; p=os.environ.get('TABLO') or S+'/kanal/docs/ustunluk.md'; s=open(p).read().split('\n'); SUR=sys.argv[1]
def oku(f): return subprocess.run(['git','-C','/home/user/isletmekontrol','show',f'{SUR}:{f}'],capture_output=True,text=True,check=True).stdout
T=lambda f,*n:'; '.join(f'{f} "{a}"' for a in n)
W='apps/web/src/pages/panel/'; E='apps/api/test/'; A='apps/web/src/components/assistant/'; K='apps/web/src/pages/pos/delivery/KioskMember.test.tsx'
SN=' · gerçek tarayıcı ve sunucuda denendi (docs/sunucu-araclari/senaryo/'
X='apps/web/src/pages/pos/'
Y={
'simpra-satis-58':('eşit','Şubede 20 kasaya kadar açılır; her kasanın parası, sayımı ve farkı ayrıdır, cihaz panelden kasaya bağlanır, açık iki kasa arasında para aktarılır. Kasa gün sonu almadan sayılıp kapatılır; gün sonu bütün kasaları toplar. Kasiyer devri, kör sayım ve küpür sayımı vardır.','Simpra ile en az aynı düzeyde. Günü yeniden açma ekranı ve gerçek yazarkasa bu değerlendirmeye katılmadı.','test: '+T(E+'pos-cok-kasa.e2e-spec.ts','nakit için cihazın kendi kasası açık olmalıdır; öteki kasa satışı sürdürür','iki kasada ödenen adisyonun parası alındığı kasalara ayrılır; aktarım şube toplamını değiştirmez','bir kasa sayılır, öteki satışı sürdürür; hepsi kapanmadan gün bitmez')+'; '+T(W+'pos/tillsSection.test.tsx','cihazı başka kasaya bağlar; Ana kasa için null gider; sunucunun nedeni görünür')+'; '+T(X+'drawer/TillTransfer.test.tsx','iki açık kasa arasında aynı iş gününde seçilen oturuma bir kez aktarır')+SN+'zyx61, zyx66)'),
'simpra-satis-74':(None,'Ürün ve kategori sırası, kategori rengi, favoriler ve terminale göre yerleşim ayarlanır. Ödeme düğmeleri panelde klavye ve dokunmayla sıralanır.','Düğmenin boyutunu ve rengini seçme, istenen yere koyma ve düğmeyi cihaza ya da yetkiye göre gösterme yok.','test: '+T(W+'pos/posSettings.test.tsx','özel ödeme düğmelerini klavye ve dokunmayla taşırken adımlarını ve odağı korur')),
'bildirim-mobil-20':('eşit','Arama, şube, tarih ve sıralama; kaç kişinin okuduğu ve kişi kişi okuma listesi, dosyaya aktarma. Ekleme, düzenleme, silme ve gönderme ayrı izinlerdir.','Kardo ile en az aynı düzeyde; süzgeç ve kişi kişi okuma takibi bizde çalışıyor.','test: '+T(E+'duyuru-izinleri.e2e-spec.ts','yalnız hazırlayan kişi kendi taslağını değiştirir ve siler; gönderemez, zamanlayamaz','silme izni gönderilmişi arşivler, geri alır ve siler; değiştiremez')+'; '+T(W+'notices.test.tsx','gönderme izni olmayan taslak kaydeder; gönder, zamanla, hatırlat ve arşivle düğmelerini görmez')),
'bildirim-mobil-24':('eşit','6 tür (varsayılan teknik), konu ve açıklama, tek dosya (varsayılan 10 MB); bulunduğu sayfa ve tarayıcı bilgisi kendiliğinden eklenir. Bağlantı türü, konuyu ve açıklamayı doldurur, kişi göndermeden talep açılmaz.','Kardo ile aynı düzeyde. Bizde telefon zorunlu değildir.','test: '+T(W+'phase54.test.tsx','bağlantı türü, konuyu ve açıklamayı doldurur; kişi gönderene dek talep açılmaz, vazgeçince form boş açılır','bağlantıdaki bilinmeyen tür teknik destek sayılır, uzun metin sınırda kesilir')),
'bildirim-mobil-41':('eşit','E-posta ve şifre, 1 saat geçerli sıfırlama bağlantısı. Girişten sonra gidilmek istenen panel ya da personel sayfasına dönülür; dış adrese dönülmez, kişi değişince eski sayfa açılmaz. İki adımlı giriş ve cihazı 30 gün hatırlama vardır.','Kardo ile en az aynı düzeyde. Simpra farkları simpra-rapor-personel-44 satırında.','test: '+T('apps/web/src/pages/auth/girisDonusu.test.tsx','oturumsuz açılan panel bağlantısı girişten sonra aynı sayfayı açar; sorgu taşınmaz','kendi isteğiyle çıkan kişinin sayfası sonraki girişte açılmaz','dönüş yalnız kendi panel ve personel sayfalarına olur')),
'bildirim-mobil-88':('eşit','Wi-Fi bilgilerinin ayrı sayfası ve ayrı izni var: şubeye 30 ağa kadar eklenir, düzenlenir, silinir; şifre gizli gelir, istenince gösterilir ve kopyalanır. QR menüde karekodla, fişte ve müşteri ekranında ilk beş ağ gösterilir.','Kardo ile aynı düzeyde.','test: '+T(E+'wifi-izni.e2e-spec.ts','otuz ağ yazılır; fişe ve müşteri ekranına listenin ilk beşi girer')+'; '+T(W+'pos/receipts/PosWifiPage.test.tsx','fişe sığmayan ağlar varsa hangilerinin yazıldığı söylenir')),
'kurulum-rapor-12':('eşit','Kabuk turu arama, bildirim ve yardımın yanında menüdeki bölümleri de gezdirir: stok ya da muhasebe, sadakat ya da QR menü; en çok yedi durak, kapalı modülün durağı çıkmaz. Kaldığı yer sunucuda tutulur, yeniden başlatılır.','Kardo ile aynı düzeyde.','test: '+T('apps/web/src/components/shell/menuDuraklari.test.tsx','menüde olan bölümleri gezdirir; stok varsa muhasebe, sadakat varsa QR menü durağı eklenmez; en çok yedi durak','ikiden az durak kalıyorsa ve başka turlarda adımlar değişmez')),
'asistan-55':('eşit','Dört sağlayıcının kartında da "Anahtar nasıl alınır?" adımları, anahtar ve model listesi bağlantıları vardır; anahtar aynı kartta kaydedilip denenir.','Kardo yalnız Claude için ekran görüntülü rehber verir. Bizde adımlar yazılıdır, dört sağlayıcıda da vardır.','test: '+T(W+'ai/ai.test.tsx','Anahtar nasıl alınır?')),
'asistan-9':('eşit','Son soru kutuya gelir, en çok 8000 karakterle düzeltilip yeniden gönderilir; Esc vazgeçer. Belgeli soruda belge duruyorsa geri gelir, durmuyorsa yeniden eklenmesi istenir ve tutar yeniden onaylatılır. Yeni soruda "Düzenlendi" yazar.','Kardo ile aynı düzeyde. Gerçek sağlayıcıyla denenmedi.','test: '+T('apps/web/src/components/assistant/AssistantFile.test.tsx','dosyalı soru düzenlenir: dosya duruyorsa yeniden eklenir, tutar yeniden onaylanır','dosya bu ekranda durmuyorsa düzenlerken yeniden eklenmesi istenir')+'; '+T(E+'asistan-dosya-sorusu.e2e-spec.ts','düzenlenen dosyalı soru hangi sorudan geldiğini saklar; başka sohbetin sorusu saklanmaz')),
'isletme-129':('eşit','Maliyetin kaynağı, önceki değeri ve elle girilen kayıtlar görünür. Yanlış girilen maliyet gerekçeyle iptal edilir ve önceki maliyete dönülür. İşaretlenen iki kaydın farkı gösterilir.','Kardo ile aynı düzeyde. Kardo kaydı siler, bizde gerekçeyle iptal edilir ve izi kalır.','test: '+T(W+'stock/fiyat-onerisi.test.tsx','maliyet geçmişinde işaretlenen iki kaydın farkı eskiden yeniye yazılır; üçüncü seçim ilkini bırakır')),
'kurulum-rapor-68':('eşit','Gün başına satış, ödeme yöntemleri, KDV, KDV hariç, indirim, ikram, silinen ve atık görünür. Ödeme tutarı o günün ödemelerine, silinen ve atık tutarı o günün kalemlerine bağlanır. Aralık 366 güne çıkar; Excel ve PDF var.','Kardo ile en az aynı düzeyde; aralık Kardo\'da en çok 92 gündür.','test: '+T(W+'pos/adisyonReports.test.tsx','İptal edilen kalem ayrıntısı')+SN+'zyx63)'),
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
