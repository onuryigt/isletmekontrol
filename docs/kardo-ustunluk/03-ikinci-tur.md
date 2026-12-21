# İkinci tur: denetimde çıkan açıkları kapatma

İlk tur bitti; bağımsız denetim Kardo'nun hâlâ önde olduğu maddeleri çıkardı. Bu turun işi o maddeleri kapatmak. Hedef cümlesi değişmedi: "bizim sistemimiz Kardo'dan her konuda daha iyi".

## Kurallar (ilk turdan farklı olanlar)

`00-ekip-kurallari.md` aynen geçerli; şu farklarla:

- **Kardo'ya tarayıcıyla girme.** Bu turda Kardo incelemesi yok. Kaynağın: `00-rea-harita.md` (sayfa, alan ve uç adları), `denetim-*.md` (açık listesi) ve ilk tur raporları. Kardo'nun bir ekranı haritada yalnız uç adıyla geçiyorsa işi kendi aklınla, işletmenin gerçek ihtiyacına göre tasarla; Kardo'yu taklit etmek zorunda değilsin, ondan iyi olmak zorundasın (denetim kaydı, dört göz onayı, şube kapsamı, satır güvenliği, Excel dışa aktarma, boş/yükleniyor/hata durumları, dar ekran).
- **Dal ve çalışma kopyası:** `git -C ~/Projects/isletmekontrol fetch origin kardo/ustunluk` sonra `git -C ~/Projects/isletmekontrol worktree add -b kardo/t-<ad> ~/Projects/isletmekontrol-wt/t-<ad> origin/kardo/ustunluk`. node_modules ve prisma adımları ilk turdaki gibi (kaynak kopya: `~/Projects/isletmekontrol-wt/ustun`).
- **Rapor:** `docs/kardo-ustunluk/t-<ad>.md`; aynı tablo biçimi. Her denetim maddesi için tek satır: kapandı / açık (nedeniyle).
- **Menü:** `apps/web/src/pages/panel/PanelLayout.tsx` artık gruplu. Yeni sayfan için ilgili grubun (`id`: `genel`, `satis`, `satis-ekrani`, `qr`, `personel`, `gider`, `cari`, `stok`, `sadakat`, `operasyon`, `raporlar`, `entegrasyon`, `yonetim`, `yardim`) içine tek satır ekle; varsa `section` alt başlığını kullan. Grupları yeniden düzenleme; onu yalnız "kabuk2" ekibi yapar.
- **Yeni tablo:** RLS + FORCE + `tenant_isolation` politikası, `apps/api/src/db/tenant-filter.ts` kaydı, `rls-coverage` testini koştur. Denetim eylemleri `apps/api/src/audit/audit.ts` içine. İzinler mevcut izin adlarıyla; yeni izin gerekiyorsa mevcut izin kataloğunun desenine uy ve rol şablonlarına ekle.
- **Tek şubeli işletme:** `businessModel` SINGLE olan hesapta genel merkez/şubeler arası ekranlar gizlenir (mevcut `NavItem.models` deseni).
- **Dış hesap gerektiren adımlar** (banka bağlantısı, gerçek e-belge gönderimi, muhasebe programına canlı bağlantı) sahte sağlayıcıyla ya da dosya içe/dışa aktarmayla yapılır; "Yapılmayanlar"a gerçeği yaz.
- İş büyükse alt ekip kur (model opus). Alt ekip kuramazsan işi kendin yap.
- Soru sorma; bitir, sına, raporu yaz, dalı gönder.

## Ekipler

| Kısa ad | Göç aralığı | PG_PORT |
|---|---|---|
| satinalma | 20270301120000–120999 | 54421 |
| sevkiyat | 20270301121000–121999 | 54422 |
| stok2 | 20270301122000–122999 | 54423 |
| banka | 20270301123000–123999 | 54424 |
| uretim | 20270301124000–124999 | 54425 |
| kapanis | 20270301125000–125999 | 54426 |
| cari2 | 20270301126000–126999 | 54427 |
| adisyon2 | 20270301127000–127999 | 54428 |

Numaralar `denetim-b.md` 1. bölümündeki madde numaralarıdır.

### satinalma
Madde 1, 5 ve 13'ün "satın alma siparişiyle eşleme" kısmı. Satın alma talebi → sipariş (talepten sipariş üretme) → siparişe karşı kısmi/tam teslim alma (stok girişine bağlanır) → alış faturasıyla eşleme adayları (miktar ve fiyat farkı uyarısı) → tedarikçi özeti ve karnesi (zamanında teslim, eksik teslim, fiyat sapması). Sipariş önerisi: kritik/azami seviye, ortalama tüketim ve tedarikçi teslim takviminden öneri; her önerinin "neden" açıklaması; öneriden siparişe tek tık. Sipariş PDF'i ve e-postayla gönderilecek metin (gerçek gönderim yok).

### sevkiyat
Madde 2, 3, 23. Şubenin merkezden/depodan ürün talebi (talep edilebilir ürün işareti, onay, geri alma, talepleri birleştirme, bekleyen talepler, dışa aktarma) → sevkiyat → şubede satır satır teslim alma: alınan miktar, eksik/fazla/hasarlı farkı, fotoğraf eki, fark raporu. Mevcut depo transferi akışını bozma; üstüne kur. Transfer formuna barkodla ürün ekleme.

### stok2
Madde 16, 18, 21, 24 ve ilk turdan açık: geri çağrılan ya da karantinadaki partinin satış ekranında satışını engelleme (satış ekranı stok düşümünde ve ürün seçiminde uyarı; POS dosyalarında yalnız gerekli en küçük değişiklik). Parti karantinası (geri çağırmadan bağımsız), geri çağırmaya belge eki, şubede gelen geri çağırmanın sayılıp onaylanması; şube × ürün stok matrisi, şubeler genelinde kritik liste, şubeye özel kritik seviye; ürün ayrıntısında zamana göre tüketim/zayi/giriş grafiği; stok durumu tablosunda toplu düzenleme modu (tek gerekçeyle tek toplu düzeltme).

### banka
Madde 4, 8, 9, 11. Banka hesabı kartları; ekstre içe aktarma (CSV/XLSX, yaygın banka sütunlarını eşleyen sihirbaz), satırları cari/fatura/gider ile eşleme önerileri (IBAN, tutar, tarih, açıklama), toplu onay, bilinen IBAN eşlemesi. Çek/senet portföyü ve durum geçişleri (portföyde, ciro, tahsil, karşılıksız, iade) ile cari bakiyeye etkisi ve vade takvimi. Hazine: kasa + banka + çek toplu görünümü ve haftalık nakit akışı projeksiyonu (vadesi gelen alacak/borç, sabit maliyetler). Vergi takvimi: dönemsel KDV, muhtasar, SGK tarihlerini üreten takvim ve hatırlatma.

### uretim
Madde 6 ve ilk turdan açık "sürümlü reçete". Merkez mutfak üretimi: reçete kategorileri, reçete sürümü ve onay/ret, iş emri (başlat, kaydet, durdur, tamamla, geri al, iptal; tamamlanınca hammadde düşer, yarı mamul/mamul girer; parti takibiyle uyumlu), üretim planı (kapasite, malzeme ihtiyacı, kilitleme), üretim hattı. Mevcut yarı mamul reçetesini bozma.

### kapanis
Madde 7, 10, 15. Ay sonu maliyet kapanışı: dönem stok değeri, satılan malın maliyeti ve zayiyi dondurur, kapanmış döneme yazmayı engeller (yetkiyle geri açma, denetim kaydı), yevmiye özeti. Muhasebe hesap planı eşlemesi (gelir/gider etiketi, ödeme yöntemi, KDV oranı → hesap kodu) ve muhasebeciye aktarım dosyası (XLSX/CSV; yaygın muhasebe programlarının içe aktarma düzenine uygun sütunlar, biçim seçilebilir). Demirbaş kartı: alış faturasından oluşturma, amortisman tablosu, zimmet.

### cari2
Madde 12, 13 (şubeye taşıma ve irsaliye PDF'i), 14, 19. Taksitli ödeme planı, ödeme sözü, cari mutabakat mektubu turları (PDF ve e-posta metni, cevap takibi), fatura itirazı durumu. Taslak/onaysız belgede şube değiştirme (denetim kaydıyla), irsaliye PDF'i. Gelen e-faturaya kabul/ret/geri alma (sağlayıcı arayüzüne ekle, sahte sağlayıcıyla uçtan uca sına). Cari tahsilatta iskonto: borcu kapatan ile kasaya giren tutar farkı iskonto gideri olarak yazılır.

### adisyon2
Madde 17, 20, 22, 26. Adisyon düzeltmede satılmış kalemin ürününü değiştirme (fiyat farkı, stok etkisi, denetim kaydı, yetki). Tutar hatalı adisyonda "incelendi/uzlaştırıldı" işareti ve not; işaretlenenleri gizleyen süzgeç. Günlük hesap tablosuna PDF. Muhasebe ve stok listelerinde dar ekranda kart görünümü (ortak bir tablo bileşeni varsa orada çöz; yoksa en çok kullanılan listelerde).

## İkinci dalga ekipleri (denetim A ve C + ilk turun açık maddeleri)

Kurallar yukarıdakiyle aynı. Kaynak: `denetim-a.md` ve `denetim-c.md` 1. bölüm (C'de satır numarası var; A'da satırlar Kardo sayfa adıyla anılır) ve kendi alanının ilk tur raporu ("açık / yapılmayan" maddeleri). Denetimin 4. bölümünde alanınla ilgili "yanlış ya da abartılı hüküm" varsa onu da kapat.

| Kısa ad | Göç aralığı | PG_PORT |
|---|---|---|
| ai2 | 20270301128000–128999 | 54429 |
| qr2 | 20270301129000–129999 | 54430 |
| paket | 20270301130000–130999 | 54431 |
| rapor2 | 20270301131000–131999 | 54432 |
| rapor3 | 20270301132000–132999 | 54433 |
| loyalty2 | 20270301133000–133999 | 54434 |
| kabuk2 | 20270301134000–134999 | 54435 |
| rehber | 20270301135000–135999 | 54436 |
| personel2 | 20270301136000–136999 | 54437 |
| menu2 | 20270301137000–137999 | 54438 |

### ai2
Denetim A: "Yapay Zekâ Bağlantısı / AI - MCP", "Kardo Asistan", "AI Ayarları", "Ayarlar ▸ API" satırları; ilk tur `ai.md` açıkları. Dış asistan bağlantısına yazma araçları (fatura taslağı, cari kart aç/güncelle, tahsilat kaydı, vardiya taslağı): her biri izin denetimli, taslak ya da onay adımlı, denetim kaydına ve "son yazma işlemleri" günlüğüne yazar; bağlantı başına "yalnız okuma / yazma açık" anahtarı. Dış asistanlar için yetki onay ekranı (kapsam seçimi, iptal). Panel asistanında: sesle soru (tarayıcı konuşma tanıma, yoksa gizle), grafikli cevap, mesaj puanlama, çaba seçici, faturadan taslak. Görev başına model sırası (fatura okuma, asistan, menü içe aktarma ayrı). Herkese açık API'de yazma olayları günlüğü ve değişiklik günlüğü sayfası. Ayrıca: `apps/api/src/pos/onboarding/ai.ts` zorunlu araç seçimi (`tool_choice`) gönderiyor; kullanılan modelin bunu kabul ettiğini sağlayıcının güncel belgesinden doğrula; doğrulayamazsan dokunma, rapora yaz. Gerçek sağlayıcıya canlı çağrı yapma.

### qr2
Denetim A: "Şikâyetler", "QR Menü ▸ Geri Bildirimler", "QR Menü ▸ QR Ayarları / Menüler" satırları; ilk tur `qr.md` açıkları. Şikâyette yanıt şablonları, ayar sayfası, fotoğraf/PDF eki, süre aşımında genel merkeze devir. Birden çok özel geri bildirim formu (sıralı sorular, etkin/pasif, soru bazlı rapor). Siparişte ad zorunluluğu, özel menü adresi, ürün başına saat aralığı, basılı menü PDF'i, çoklu QR menü, menü Excel içe aktarma, misafir sayfasında seçim grubu soru çevirisinin gösterimi.

### paket
Denetim A: "Paket Siparişler", "WEGS Ayarları", "anlaşmalı şirketler", "İşletme Ayarları ▸ Ödeme", "İşletme Ayarları ▸ Genel", "İşletme Bilgileri", "Abonelik" satırları. Süzgeçli geçmiş paket sipariş listesi (tüm zamanlar, kaynak, durum, kurye durumu; istatistik; ödeme atama). Ödeme yöntemi → muhasebe aktarım tipi → kasa/banka eşleme tablosu ve zamanlanmış aktarım (sahte sağlayıcıyla). Anlaşmalı şirket / kurumsal yemek hesabı (şirket, çalışan kartı, aylık kullanım ve limit; cari hesap üstüne). İşletme ayarı anahtarları (ortalamadan hariç tutma, ücretsiz ekstra yasağı, satışta stok düşümü, mutfak ekranında ayrı gösterim; var olanı yeniden yazma, önce ara). Vergi levhası dosyası. Abonelik önizlemesinde taksit seçenekleri (sağlayıcı test kipi).

### rapor2
Denetim C satır 4–17. Mevcut rapor sayfalarının derinleştirilmesi: ikramda reçete maliyeti ve kapsama göstergesi, personel satışında ortalama adisyon/ikram/zayi, silinenlerde personel × gün matrisi, saatlik eksenin iş gününe göre başlaması ve pay sütunu, çoklu seçimli süzgeçler + etkin süzgeç çipleri + tümünü temizle, KDV göstergesi ve gelir kaynağı ayrımı, kanal payları, günlük satışta adet+tutar ve iki Excel çıktısı, zorunlu/opsiyonel sekmeleri, masa raporunda bugün sütunu, elle indirim satırı, açıklamaya göre dağılım, puanla satışlar, toplamlı lejant ve her grafikte görsel indirme.

### rapor3
Denetim C satır 2, 3, 18, 19, 32, 33. Arka planda üretilen rapor dosyaları listesi ve e-postayla rapor aboneliği (alıcılar, önizleme, teslim kaydı; gönderim mevcut posta altyapısıyla, testte sahte). Anasayfa stok nabzı ayrımı ve maliyet kapsaması; izinler kartı, doğum günleri, tazelik rozeti, son muhasebe kayıtları. Şube gelir raporu sayfası. Personel demografisi, şube satış adetleri, genel merkez ağı raporları (royalty, olağandışı ikram, personel-saat başı satış). Kişinin kendi rapor kısayolları.

### loyalty2
Denetim C satır 1, 20–23 ve 4. bölümdeki sadakat hükümleri; ilk tur `loyalty.md` açıkları (gerçek cüzdan kartı hariç; o dış hesap ister). E-posta doğrulamasının gerçekten uygulanması ve `verifiedAt`; 12 tema ve barkod sembolojisi; hesap dondurma, onaylı bakiye düzeltmesi, sahtecilik işaretleri ve incelemesi, seviye dağılımı, içgörüler; kurulum boş durumu, program özeti, sunucuda kurulumu sıfırlama; gerçek XLSX dışa aktarma (kartlar, adisyonlar, hareketler).

### kabuk2
Denetim C satır 24, 27–31; Denetim B madde 25; ilk tur `kabuk.md` açıkları. `NAV_GROUPS` öğelerine tek satır açıklama ve ⌘K'da gösterimi, sonuçların grup başlıklı olması; gider + cari → tek "Muhasebe" grubu ve ayrı menü satırları (Adisyonlar, Hesaplar, Satılan Ürünler, Ödemeler, Tutar Hatalı, Satış/Alış Faturaları); raporların tek grupta toplanması; sağ altta bağlama göre yardım balonu; bildirimler sayfası (toplu okundu, toplu silme); destek talebinde iptal ve sayaç; yenilikler tablo görünümü; ek paket mağazasında kategori çipleri. Grupları yeniden düzenleyen tek ekip sensin; diğer ekipler kendi satırını ekler.

### rehber
Denetim C satır 25 ve Denetim A "Her sayfa (Rehber)" satırı. Etkileşimli turu menüdeki her sayfaya yay (`apps/web/src/lib/guides.ts`, `data-tour` çapaları): Başlangıç, Anasayfa, Menü, Stok, Salon, POS ayarları, Sadakat, Abonelik, Muhasebe, Personel, Raporlar. Turu olmayan sayfada da çip görünsün (en azından kısa sayfa tanıtımı). Bitmemiş rehber uyarısı ve tamamlanma izleme. Yalnız çapa ekle; sayfa davranışını değiştirme.

### personel2
İlk tur `personel.md` açıkları: vardiya takviminde ay/gün görünümü, "Plan öner" ve şablonun taslağa yazması, taslak hücresinde uyarı rozeti, personel kartında etkin hedefler, çoklu rol süzgeci, satış ekranı izinlerinin ayrıntılandırılması, abonelik satış hedefi.

### menu2
İlk tur `menu.md` ve `menu-fark.md` açıkları: derin kategori ağacı, kategori düzeyinde QR/kiosk görünürlüğü, servis sırası, konaklama tipi, katalogda alerjen, favori, kiosk görseli, demo veri silme, seçim grubunu kategoriden doldurma, versiyon kaleminde paket servis fiyatı. (Sürümlü reçete "uretim" ekibinde.)
