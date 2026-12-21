# Son tur: kalan açıklar, panel dili, ikinci denetim

İkinci turun 18 ekibi `kardo/ustunluk` dalında birleşti (baş `b72fb95e` ve sonrası). Bu dosya son turun görev dağıtımıdır. Kurallar `00-ekip-kurallari.md` ve `03-ikinci-tur.md` ile aynıdır; özeti:

- Kardo'ya tarayıcıyla GİRİLMEZ. Kaynak: `00-rea-harita.md`, `denetim-*.md`, `t-*.md`.
- Dal: `kardo/s-<ad>`, `origin/kardo/ustunluk` ucundan; çalışma kopyası `~/Projects/isletmekontrol-wt/s-<ad>` (`git worktree add`). Bitince dalı gönder; PR açma, birleştirme yapma. Rapor: `docs/kardo-ustunluk/s-<ad>.md` (kapanan, açık kalan, test sonuçları sayılarla, riskler).
- Commit: küçük, Türkçe; commit, PR ve kodda araç, model ya da yapay zekâ adı ve imza satırı YOK.
- Yeni tablo: RLS + FORCE + `tenant_isolation` politikası ve `apps/api/src/db/tenant-filter.ts` kaydı; `test/rls-coverage.e2e-spec.ts` geçmeli. Göç adı kendi aralığından. `prisma format` kullanma.
- Menüye en çok tek satır; grupları yeniden düzenleme. Yeni sayfa eklersen `apps/web/src/lib/tours/` altına turunu da yaz (bkz. `t-rehber.md`); `src/lib/rehber.test.tsx` geçmeli.
- Ağır komutlar yalnız `~/Projects/isletmekontrol-wt/agir.sh <komut>` ile (Node 22: `source ~/.nvm/nvm.sh; nvm use 22`). Sunucu tip denetimi `NODE_OPTIONS=--max-old-space-size=8192` ister. Veritabanı testi: kökten `TZ=UTC LC_ALL=en_US.UTF-8 NODE_OPTIONS=--max-old-space-size=4096 PG_BIN="$(brew --prefix postgresql@16)/bin" PG_PORT=<kapın> npm run test:local -w apps/api -- --selectProjects db --runTestsByPath test/<dosya>` (`--maxWorkers` verme).
- Gerçek dış hesap gerektiren adım sahte sağlayıcıyla yapılır ve raporda "kodla kapanmaz" diye yazılır. Para harcanmaz, dış hesap açılmaz, yazılım indirilmez.
- Soru sorma; karar ver, raporda gerekçesini yaz. Yapamadığını "Yapılmayanlar"da nedeniyle yaz. Abartma: sınamadığın şeyi "çalışıyor" diye yazma.
- Alt ekip kurabilirsin. Bir araç çağrısı reddedilirse başka yoldan deneme; işi kendin yap ya da raporla.

## Onarım ekipleri

| Ekip | Göç aralığı | PG kapısı | İş |
|---|---|---|---|
| s-stok | 20270301141000–141999 | 54452 | (1) Seçenek (opsiyon) reçetesindeki malzemenin kullanılabilir stoğu kalmayınca seçenek satış ekranında kapansın. (2) Stok girişi, karantina ya da geri çağırmadan doğan "tükendi" değişikliği terminale anında gitsin (mevcut canlı bildirim yolu). (3) Dış API kritik seviyeyi şube eşiğiyle versin. (4) Toplu düzenlemede miktar alış birimiyle de girilebilsin. (5) Satın alma: eşleme kaldırılıp fatura yeniden onaylanınca mal ikinci kez stoğa girmesin; kaldırırken uyarı. (6) Yalnız stok girişi izni olan kişi satın almada kendi işine yarayan sekmeleri görsün. (7) Sevkiyat: kısmi sevk; talep onayı ve sevkiyat için bildirim; bekleyen talepten satın alma siparişi açma. |
| s-uretim | 20270301142000–142999 | 54453 | Reçeteye adım adım rota (adım, hat, süre, sıra); kapasite hesabı adımlardan; iş emrinde adım ilerletme. `t-uretim.md` "Yapılmayanlar" bölümünü kapat. |
| s-satis | 20270301143000–143999 | 54454 | (1) Satış ekranında izni olmayana "Adisyon iptal" ve "Yeniden yazdır" düğmeleri görünmesin. (2) Anlaşmalı şirket çalışanının kodunu satış ekranında girme alanı (API hazır, `t-paket.md`). (3) "Kalan adet" panelden de girilebilsin (`t-menu2.md` açık madde). (4) Misafir menüsünde arama çevrilmiş ürün ve kategori adıyla da eşleşsin (`MobileMenu.tsx`, `menuSections`). (5) QR menü Excel içe aktarmada açıklama sütunu. (6) Şikâyet devri bildirimi e-postayla da gitsin (mevcut posta altyapısı; testte sahte). (7) Derin kategori ağacı taraması: `parentId`'yi kök sayan kodu bul (`grep -rn "parentId" apps/api/src apps/web/src`), yanlış çalışanı düzelt, test ekle. |
| s-finans | 20270301144000–144999 | 54455 | (1) Finans sayfasındaki gelir-gider grafiği gelir kaynağına göre bölünsün (`t-rapor2.md` C9). (2) Cari ekstre ekranında "İskonto" sütunu. (3) Banka: MT940 ekstre dosyası okuma; dinî bayram kaydırması (yıllara göre tablo, 2026–2030); döviz hesabı (kur elle; bakiye iki para biriminde); çek görüntüsü eki. (4) Kalan tabloların dar ekranda karta dönmesi: sabit maliyetler, KDV, sayım, parti ve bu turda eklenen finans sayfaları (`ResponsiveTable`). (5) Luca, Logo, Mikro aktarım düzenleri için örnek dosya üreten test ve ekranda "denenmedi" notunun korunması. |
| s-rapor | 20270301145000–145999 | 54456 | (1) Rapor aboneliği e-postasında dosya eki (posta tipine ek desteği; testte sahte sağlayıcı). (2) Stok nabzı maliyeti hareketin günündeki maliyetle. (3) Royalty oranı tarihli (geçerlilik başlangıcı). (4) "Ortalama sepet" ayarı anasayfa panosundaki ortalamaya da uygulansın (`pano.service.ts`). (5) Eski "Faturalar" pano kartı ile yeni muhasebe kartının örtüşmesini gider. (6) Kanal payları raporunda komisyon tahmini ile gerçekleşen hakediş ayrımı (hakediş elle girilebilir). (7) `src/design/design.test.tsx` düşüyor: kaynakta kalan sabit `#rrggbb` renkleri `design/tokens.ts`'e taşı. |
| s-ai | 20270301146000–146999 | 54457 | (1) Asistan sohbetine fotoğraf ya da PDF yükleyip faturadan taslak çıkarma (mevcut belge okuma yolu; hesabın kendi anahtarı varsa onunla). (2) Asistanda konu sekmeleri (konuşmaları konuya göre ayırma, yeniden adlandırma, arşivleme). (3) API erişiminde kullanım özeti: anahtar başına istek sayısı ve son kullanım. |
| s-personel | 20270301147000–147999 | 54458 | (1) Sadakat üyesi priminde şube toplamı (üyeliğin açıldığı şube kaydedilsin). (2) Vardiya planı gün görünümünde doğrudan düzenleme. (3) Ay görünümü taslakları da saysın. (4) Kişisi atanmamış şablon satırı taslağa "atanmamış" olarak yazılabilsin. |
| s-rehber | göç yok | 54459 | `src/lib/rehber.test.tsx` düşüyor: ikinci turda eklenen sayfaların elle yazılmış turu yok. Sahibin menüsündeki turu olmayan her sayfaya tur yaz (çapalarıyla). Sayfa listesi testin çıktısında; `t-rehber.md` yöntemi anlatır. Ayrıca bu turdaki diğer ekiplerin ekleyeceği sayfalar için tanıtım turunun (menü kaydından türeyen) çalıştığını test et. |

## Dil ekibi

| Ekip | Göç aralığı | PG kapısı | İş |
|---|---|---|---|
| s-dil | 20270301140000–140999 | 54451 | Panel 7 dilde (denetim C satır 26). **Birinci aşama (şimdi):** (a) Satış ekranının mevcut çok dilli altyapısını incele ve panel için aynı yaklaşımı kur: kaynak metin Türkçe kalır, `t('Kaydet')` biçiminde sarılır, sözlükler dil başına ayrı dosyada ve yalnız seçilen dil yüklenir; çevirisi olmayan metin Türkçe görünür. (b) İşletme ayarı: varsayılan dil ve etkin diller (şema alanı, API, ayar ekranı); kişi kendi dilini üst çubuktan seçer, seçim sunucuda saklanır. (c) Diller: Türkçe, İngilizce, Almanca, Fransızca, İspanyolca, Rusça, Arapça (Arapçada sağdan sola yön). (d) Kabuk, menü, ⌘K açıklamaları, ortak bileşenler (`components/`), giriş ve kayıt sayfaları, hata ve boş durum metinleri yedi dilde. (e) Sarılmamış metni bulan bir denetim betiği ve çevirisi eksik anahtarı sayan bir test. **İkinci aşama (yönetici haber verince):** sayfa içerikleri alan alan; diğer ekiplerle çakışmamak için birinci aşamada `pages/panel/` altındaki sayfa gövdelerine DOKUNMA. Birinci aşama bitince dalı gönder ve raporla; aynı ajan ikinci aşama için yeniden çağrılacak. |

## İkinci denetim

Üç denetçi, ilk denetimdeki kendi kapsamını yeniden denetler. Kod yazmaz. Dal `kardo/d2-<a|b|c>`, tek dosya: `docs/kardo-ustunluk/denetim2-<a|b|c>.md`.

- Kaynak: `00-rea-harita.md` (Kardo tarafı) ve `origin/kardo/ustunluk` ucundaki kod (bizim taraf). İlk denetim `denetim-<a|b|c>.md`.
- Haritadaki kapsamındaki HER sayfa ve özellik için bir satır: Kardo'da ne var, bizde ne var (dosya:satır kanıtı), hüküm **Biz / Eşit / Kardo**. "Biz" demek için bizde Kardo'da olmayan somut bir fazlalık göster; yalnız "var" olması "Eşit"tir.
- Ekip raporlarındaki (`t-*.md`) beyana güvenme; kodu aç, uç ve ekran gerçekten bağlı mı bak. Yanlış ya da abartılı beyanı ayrı bölümde yaz.
- Bu dosyadaki onarım ve dil işleri "işte" sayılır; onları açık diye yeniden yazma, ama eksik bıraktığımız bir şey varsa ekle.
- Sonuç bölümleri: (1) hâlâ "Kardo" olan satırlar, öncelik sırasıyla ve tahmini büyüklükle; (2) "Eşit" olup küçük bir işle "Biz" olacaklar; (3) kodla kapanmayanlar (dış hesap, gerçek cihaz, içerik); (4) abartılı beyanlar; (5) alan alan özet tablo.
