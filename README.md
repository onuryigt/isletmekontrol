# isletmekontrol (çalışma adı: isletme-saas)

[RoofPOS tasarım dili](DESIGN.md) · [Ekran uygulama ve test rehberi](docs/tasarim-dili.md)

[Karaali satışa geçiş durumu, ekip teslimleri ve açık işler](KARAALI-DURUM.md)

İnsanların üye olup kendi hesaplarını açtığı, bir hesap altında birden çok
işletme ve şube yönettiği genel bir işletme yönetim ürünü. Bu depo eski
`Justgida-yonetim-ap` sisteminden bağımsız, sıfırdan kurulmuştur; eski
verileri veya eski işletmelere özel kuralları içermez.

Yapılanlar:

- **1. aşama:** hesap, işletme, şube, kullanıcı, roller, hesaplar arası veri
  ayrımı ve kayıt akışı (API).
- **2. aşama:** web arayüzü. Kayıt, giriş ve davet ekranları; sahip ve
  yöneticiler için sol menülü **V2 yönetim paneli**; mobil uygulamayı
  indiremeyen personel için kart tabanlı **V1 mobil web** görünümü (ana ekrana
  eklenebilir, PWA).
- **3. aşama:** giriş-çıkış, vardiya, görev, izin ve parola sıfırlama.
- **4. aşama:** abonelik altyapısı (ayardan okunan fiyatlar, 14 gün deneme,
  şube sınırı, salt okunura geçiş, test ödeme sağlayıcısı, sahibe özel
  abonelik ekranı) ve taslak kullanım koşulları / KVKK aydınlatma metni.
  Ücretsiz deneme telefon, vergi numarası ve kişi başına bir kez verilir
  (`docs/deneme-siniri.md`).
- **5. aşama:** uygulama içi bildirimler (e-posta/SMS/web push için
  takılabilir sürücüler), yönetici raporları ve CSV, KVKK araçları (kişisel
  veri dökümü, kullanıcı silme, bekleme süreli hesap kapatma), değiştirilemez
  işlem kaydı, giriş uçlarında istek sınırı, yedekleme betiği
  (`docs/asama-5.md`, `docs/yedekleme.md`).
- **6. aşama:** personel için Expo telefon uygulaması (`apps/mobile`):
  giriş, işyeri seçimi, konumla giriş-çıkış, vardiya, görev, izin, bildirim
  listesi; sunucuda telefon kaydı ve Expo push kanalı (sağlayıcıya bağlı
  değil). Mağazaya yükleme için gerekenler `docs/asama-6.md` içinde.
- **7. aşama:** kasa satışları (markaya bağlı değil): CSV/Excel yükleme
  (sütun eşlemesi kaynakta saklanır, aynı fiş iki kez alınmaz, geri alma),
  şubeye özel kasa anahtarıyla satış gönderme ucu, satış raporları (şube,
  işletme, gün, saat, ödeme tipi, ürün, iptal/iade, dönem karşılaştırma, CSV)
  (`docs/asama-7.md`).
- **8. aşama:** genel bakışta günlük satış kartları (bugün, dün ve geçen
  haftanın aynı günü; bugün için aynı saate kadar karşılaştırma; şube
  kırılımı), personel ücreti (saatlik veya aylık, geçmişli, yalnızca izinli
  görür) ve personel maliyetinin ciroya oranı (`docs/asama-8.md`).
- **9–12. aşamalar:** personel maliyeti raporu ve şube ciro hedefleri, gün
  içi hedef takibi ve telefon bildirimi, sessiz saatler ve e-posta kanalı,
  ilk kurulum sihirbazı ve e-posta doğrulama (`docs/asama-9.md` … `docs/asama-12.md`).
- **13. aşama:** canlıya çıkış hazırlığı. Tek komutla Docker kurulumu
  (PostgreSQL, migration, API, Caddy ile otomatik HTTPS), sağlık uçları,
  günlük yedek servisi (şifreleme ve sunucu dışı kopya ayardan), geri yükleme
  denemesi ve CI'da uçtan uca kurulum + felaket provası. Sunucu ve alan adı
  adımları `docs/canliya-cikis.md` içinde (`docs/asama-13.md`).
- **14. aşama:** ana daldan sunucuya otomatik yayın (açılmazsa kendiliğinden
  geri dönüş), API/web/mobil hata takibi (Sentry biçimi), JSON günlük ve
  isteğe bağlı Loki'ye kayıt toplama (`docs/otomatik-yayin.md`, `docs/asama-14.md`).
- **15. aşama:** herkese açık tanıtım sayfası (`/`), fiyat sayfası ve
  hesaplayıcı (`/fiyatlar`, tutarlar API'deki fiyat ayarından), seçilen planın
  kayıttan abonelik ekranına taşınması, sayfa başlıkları, `robots.txt` ve site
  haritası; panel ekranları ayrı dosyalarda yükleniyor (`docs/asama-15.md`).
- **16. aşama:** iyzico ödeme sağlayıcısı (ödeme sayfası, kayıtlı karttan
  yenileme, imzalı bildirim, zaman aşımında sonucu sorma), kart değiştirme
  (1 TL doğrulama ve iade), ödeme alınamayınca elle tekrar deneme, fatura
  kancası, hesap silinince kayıtlı kartın silinmesi. Anahtarlar girilene
  kadar kapalı (`docs/asama-16.md`).
- **17. aşama:** abonelik e-postaları (makbuz, ödeme alınamadı, deneme
  bitiyor, salt okunur oldu, kart süresi) ve e-Arşiv/e-Fatura kaydı
  (`docs/asama-17.md`, `docs/e-arsiv-entegrator.md`).
- **18. aşama:** yönetici paneli (`/yonetim`): bütün hesaplar, abonelikler,
  başarısız ödemeler, elle bakılacak faturalar, gönderilemeyen e-postalar;
  deneme uzatma, askıya alma, yeniden deneme ve süreli, kayıtlı, salt okunur
  hesap görüntüleme. Yönetici yalnızca sunucuda betikle eklenir, iki adımlı
  doğrulama zorunlu (`docs/asama-18.md`).
- **19. aşama:** SMS ile telefon doğrulaması: kayıtta, yeni hesapta ve
  telefon değişince tek kullanımlık kod; süre, deneme ve kötüye kullanım
  sınırları; doğrulanmamış telefonla deneme başlamaz. Sağlayıcı arayüzün
  arkasında (Netgsm hazır); sağlayıcı seçilene kadar kapalı
  (`docs/asama-19.md`).
- **20. aşama:** telefon uygulamasında (Expo) telefon doğrulaması: ilk
  girişte bir kez "telefonunu doğrula" ekranı, Telefonum ekranı (kodla
  numara değiştirme), yeniden gönderme sayacı ve hata mesajları. Doğrulama
  kapalıyken uygulama eskisi gibi (`docs/asama-20.md`).
- **21. aşama:** telefon uygulamasında yönetici ekranları: izin onayı,
  ekip görevleri ve görev verme, şube bazlı günlük satış ve hedef özeti;
  ilgili bildirime dokununca doğrudan bu ekranlar açılır. Personel bu
  ekranları görmez (`docs/asama-21.md`).
- **22. aşama:** telefonda vardiya talepleri: personel kendi vardiyası için
  saat değişikliği, takas ya da devir ister; takas ve devirde önce iş
  arkadaşı kabul eder, sonra yönetici onaylar ve plan kendiliğinden değişir.
  Yönetici telefonda şubenin haftalık planını görür, talepleri onaylar ya da
  reddeder (`docs/asama-22.md`).
- **23. aşama:** web'de vardiya talepleri: personel tarayıcıdan (V1) talep
  açar, teklif kabul eder; yönetici panelinde (V2) talepleri listeler,
  çakışma uyarısıyla onaylar ya da notla reddeder; web bildirimi doğrudan
  ilgili talebi açar (`docs/asama-23.md`).
- **27. aşama:** modüller: özellikler hesap bazında açılıp kapanır; satış ve
  kasa modülü yeni hesaplarda kapalı gelir, Ayarlar > Modüller'den açılır;
  kapalıyken menüler gizlenir, kasa gönderimi ve ciro uyarıları durur, veri
  silinmez (`docs/asama-27.md`).
- **29. aşama:** mola takibi: personel telefondan ya da web'den mola
  başlatır ve bitirir; işletmeye göre ücretli/ücretsiz mola türleri; ücretsiz
  molalar düşülerek net çalışma süresi raporlara ve personel maliyetine
  yansır; yönetici günün molalarını görür, uzun molalar işaretlenir
  (`docs/asama-29.md`).
- **30. aşama:** puantaj ve fazla mesai: ay ay kişi × gün net çalışma,
  izin, devamsızlık, hafta tatili ve resmi tatil; işletmeye göre günlük ve/veya
  haftalık sınırla fazla mesai, tatil çalışması ayrı; bordro özeti; Excel ve
  CSV indirme (`docs/asama-30.md`).
- **32. aşama:** vardiya şablonları: şube için haftalık şablonlar ("Normal
  hafta", "Yoğun hafta"); şablon bir haftaya uygulanınca kişili satırlar
  vardiya, kişisizler açık vardiya olur; "üzerine ekle" ya da "temizleyip
  yeniden kur", başlamış/açık vardiyadan verilmiş/talepli vardiyalar korunur;
  planlanmış bir hafta şablon olarak kaydedilebilir (`docs/asama-32.md`).
- **33. aşama:** gün sonu kör sayım: işletme ya da şube için sayım
  şablonları (kasa ve ürünler); personel web ve telefondan saydığını girer,
  beklenen değeri ve farkı görmez; beklenen nakit = açılış + nakit satış −
  kasadan çıkan, ürünlerde önceki sayım + gelen (− satılan); payı aşan farkta
  yöneticiye bildirim; yönetici raporu ve iptal (`docs/asama-33.md`).
- **34. aşama:** kasa bağlantı merkezi (varsayılan kapalı): müşteri kasasını
  değiştirmeden satış alır; Kardo API'sinden düzenli çekme (anahtar şifreli),
  kasadaki kategori/ürün/KDV/ödeme/garson adlarını bizdeki karşılığına eşleme
  (garson eşlemesi prime yazılır), gün sonu Z raporuyla karşılaştırma ve
  tutarı hatalı fişler, veri gecikmesi ve bağlantı hatası bildirimleri
  (`docs/asama-34.md`).
- **35. aşama:** prim ve hedef modülü (varsayılan kapalı): kademeli hedef
  primi (ciro, ürün adedi ya da fiş; kişi, pozisyon ya da şube bazlı) ve
  puan-ödül planları; satış mesaidekilere bölünür ya da şube toplamı sayılır;
  bitmiş dönemde ödendi/verildi işareti; personel kendi primini web ve
  telefondan görür (`docs/asama-35.md`).
- **36. aşama:** vardiya çakışma ve uyarı diyaloğu: vardiya yazılırken
  çakışan vardiya ve onaylı izin ayrıntısıyla gösterilir, o saatte uygun
  kişiler önerilir; kısa dinlenme (11 saat), haftalık süre aşımı ve
  müsaitlik uyarıları kaydetmeden önce görünür (`docs/asama-36.md`).
- **37. aşama:** fişler sayfası (tek tek fiş, kalem ve ödeme ayrıntısı);
  şüpheli işlemler (iptal, kapandıktan sonra iptal, iade, yüksek indirim)
  şube bazlı kurallarla listelenir, yöneticiye bildirilir ve "sorun yok" ya
  da "sorunlu" diye incelenir; indirim raporu oran, personel, şube ve güne
  göre kırılır (`docs/asama-37.md`).
- **38. aşama:** satış verisini derinleştirme: fişte masa, kişi sayısı,
  kanal, ikram, bahşiş, servis bedeli, indirim adı, iptal notu, cihaz, açık
  adisyon ve iş günü (gönderim ucu, dosya ve çekme bağlantılarında aynı);
  şube bazlı iş günü kuralı; Satış raporları sayfası (kalem dökümü,
  ödemeler, gün defteri, şube ciroları, kasa özeti, satış sayıları, zaman
  kırılımı, kategori ve gün karşılaştırma, kuver, masa, silinen ürünler,
  fiyat değişiklikleri, ikram, indirim, personel satış tablosu; CSV, Excel,
  yazdır); ürün rapor grupları; ürün, kategori ve ödeme tipi hedefleri
  (`docs/asama-38.md`).
- **45. aşama:** belge ve sözleşme onayı: yönetici sözleşme, yönetmelik ya da
  talimatı hedef kitleye yayınlar; personel web ve telefondan sonuna kadar
  okuyup parolasını yeniden girerek okundu onayı verir; sürüm, hatırlatma,
  son gün, soru ve itiraz, kişi kişi durum, CSV ve yazdırılabilir onay kaydı.
  Uygulama içi onay kaydıdır, elektronik imza değildir (`docs/asama-45.md`).
- **39. aşama:** personel kartı ve özlük dosyası: kişiler listesinde arama,
  rol ve şube süzgeci, ayrılanlar arşivi; sekmeli personel kartı (vardiya,
  giriş-çıkış, izin, görev, prim, notlar, belgeler, özlük); işe giriş tarihi
  ve kıdem, "mesai aktif" anahtarı; şifreli saklanan kimlik numarası ve IBAN;
  uyarı ve teşekkür kayıtları; belge ve sertifika bitiş takibi; işten ayrılış
  ve yeniden işe alma; çalışanın kendi dosyası ve onaylı düzeltme; hesap
  sahipliğinin devri (`docs/asama-39.md`).
- **40. aşama:** izin bakiyesi, izin atama ve çalışma koşulları: işe giriş
  yıl dönümüne bağlı, kıdeme göre yıllık izin hakkı, devreden, kullanılan ve
  kalan gün, bakiye düzeltmeleri ve ekip bakiye listesi; iş günü sayımı;
  yöneticinin doğrudan izin ataması (vardiya planından da) ve onaylı izni
  iptali; ücretli / ücretsiz izin türleri, saatlik izin, değişken hafta tatili;
  kişiye özel tarihli çalışma koşulları (`docs/asama-40.md`).
- **41. aşama:** mola kuralları, fazla mesai ve onay kutusu: kioskta mola
  kipi ve dört haneli kod, vardiya uzunluğuna göre mola hakkı, kişi > rol >
  işletme önceliğiyle günlük mola hakkı ve aşım bildirimi; erken giriş, geç ve
  erken çıkışta ikinci onay, fazla mesai kaydı ve onayı, nedenli düzeltme
  geçmişi; izin, vardiya, fazla mesai, düzeltme ve gün içi talepler için tek
  onay kutusu; çalışma saatleri raporu, vardiya listesi indirme, planlama
  kuralları (uyar / engelle) (`docs/asama-41.md`).
- **47. aşama:** gider ve kasa modülü (varsayılan kapalı, ücretli): gider
  kayıtları ve kategorileri, takvimli sabit maliyetler ve ödeme takvimi,
  onaylı diğer ödeme ve tahsilatlar, gün sonu kasa kapanışı (banknot dökümü,
  ödeme kalemleri, kasa verisiyle fazla/eksik, gönder-onayla akışı, eksik gün
  takibi), kasası bağlı olmayan şube için elle günlük ciro, günlük özet ve
  tahmini kâr raporları (`docs/asama-47.md`).
- **46. aşama:** personel ödemeleri, tahmini maaş ve PDF çıktıları: kişi
  kişi hak ediş (maaş, prim, BES, fazla mesai, avans, yol, diğer) ve ödeme
  defteri, kalan bakiye, belge, silinenler ve geri alma; prim hak edişinin
  kendiliğinden yazılması; kişi kartında "Ödemeler" sekmesi; puantajdan gün
  gün tahmini maaş (resmi bordro değil) ve hak ediş olarak ekleme; puantaj
  cetveli, maaş özeti ve İK raporu PDF (`docs/asama-46.md`).
- **48. aşama:** cari hesaplar ve faturalar (gider ve kasa modülünde):
  tedarikçi ve müşteri işletme kartları, cari bakiye ve ekstre; gelir ve
  gider faturası, ödeme, tahsilat ve irsaliye; ayrı girme, onaylama ve silme
  izinleriyle onay akışı; ödemelerin faturalarla eşlenmesi, vadesi geçen ve
  yaklaşan faturalar; fatura kalemleri ve fiyat geçmişi; ortak etiketler;
  KDV raporları ve ürün KDV grupları (`docs/asama-48.md`).
- **43. aşama:** görev planlama, şablonlar ve değerlendirme: ayın günlerinde
  ve günde birkaç kez tekrarlanan görevler; ekip, kişi ve rol tabanlı atama,
  kişi başına bildirim seçimi; "açıklama zorunlu" ve acil görev, "yeni acil
  görev" kısayolu; kontrol listesi şablon kitaplığı ve madde havuzu, maddeye
  fotoğraf ve not; yönetici değerlendirmesi (1–5 puan ve yorum),
  değerlendirme bekleyenler sırası, gecikme hatırlatması; genel ve tek görev
  raporları (Excel, CSV), günün görevleri sayfası (`docs/asama-43.md`).
- **44. aşama:** operasyon denetimi: bölümlü soru bankası (evet / hayır,
  1–5 puan, ölçüm, metin; ağırlık, kritik soru, fotoğraf ve not kuralı,
  arşiv), sıralı denetim formları, şubeye tarihli denetim ve düzenli plan,
  telefonda ve panelde anlık puanlı doldurma, kritik maddede kalma,
  uygunsuz maddeler için düzeltici görev, Denetçi hazır rolü, şube
  karşılaştırmalı ve eğilimli rapor, CSV / Excel ve yazdırılabilir denetim
  raporu (`docs/asama-44.md`).
- **49. aşama:** stok modülü (varsayılan kapalı, ücretli): şube başına depolar
  ve satış deposu, stok birimleri ve birim çevirimi, kategoriler ve ürün
  kartı (tip, kritik seviye, liste fiyatı, barkod, arşiv, sekmeli detay), tek
  yazma noktası olan hareket defteri, çok satırlı stok girişi, depo bazında
  stok durumu ve gerekçeli düzeltme, zayi kayıtları, kritik stok bildirimi,
  barkod okuyucu ve kamera ile ürün seçimi, ürün kartı ve açılış miktarı için
  ön izlemeli içe aktarma, stok genel bakış sayfası (`docs/asama-49.md`).
- **42. aşama:** zamanlanmış bildirimler ve yönetici duyuruları: akşamdan ve
  başlamadan önce vardiya hatırlatması ("onaylanmamış vardiyalar için de
  hatırlat" ayarı, vardiya onayı), giriş yapmama, geç giriş ve çıkışı unutma
  bildirimleri, görev son zamanı, gecikme ve akşam özeti; işletme başına
  ayarlar, sessiz saatlere uyum ve otomatik bildirim günlüğü; canlı "bugün geç
  kalanlar" ekranı; herkese, seçili kişilere ya da o gün vardiyası olanlara
  görselli duyuru, zamanlama, şablon ve okundu bilgisi; web, personel ekranı
  ve telefon uygulamasında duyurular (`docs/asama-42.md`).
- **50. aşama:** stok 2: menü ürünü ve yarı mamul reçeteleri (opsiyon
  grupları), birim maliyet, maliyet aralığı ve marj, kasadan gelen satışı
  reçeteyle fiş başına uzlaştırarak düşme ve geriye dönük düşüm, onaylı
  envanter sayımı ve sayım düzeltmesi, depolar, şubeler ve işletmeler arası
  transfer (irsaliye ve fatura), tüketim raporu, alış faturasından stoğa
  giriş (`docs/asama-50.md`).
- **56. aşama:** yapay zekâ asistanı (AI modülü, varsayılan kapalı): panelin
  sağından açılan asistan, kredisiz hazır sorular ve kaynak bağlantıları,
  model seçimi, belge ekleme, konuşma geçmişi; yapay zekâ ayarları, aylık
  kredi ve kullanım geçmişi; ChatGPT ve Claude için salt okunur dış asistan
  bağlantısı (MCP); kişi ve rol planlama sınırları, kural tabanlı "Plan öner",
  hazır vardiya şeridi ve haftalık hedef (`docs/asama-56.md`,
  `docs/yapay-zeka-saglayici.md`).
- **53. aşama:** telefonda yönetici ekranları: "Durum" (ciro, içeride,
  molada ve geç kalanlar, dikkat isteyenler, beni bekleyenler), canlı mesai
  durumu, birleşik onay kutusu (tekli ve toplu), gerekçeli giriş-çıkış
  düzeltmesi, çakışma uyarılı vardiya yazma, personel listesi ve kişi kartı;
  uygulama kilidi (yüz tanıma, parmak izi ya da PIN), profil fotoğrafı
  (`/me/avatar`), pazartesi bildirimli haftalık kişisel özet (telefon ve
  `/m`) (`docs/asama-53.md`).
- **54. aşama:** Hesabım (profil, parola ve e-posta değişikliği, açık
  oturumlar ve cihazlar, güvenlik olayları), tek ayar ekranı (arama, düzey,
  şube çalışma saatleri), işletme logosu ve iletişim bilgileri, kişiye özel
  izin istisnaları, işlem geçmişi (süzgeç, Excel, CSV), destek talepleri ve
  yönetici destek kutusu, İK karnesi (0-5 puan, ağırlıklar, Excel, PDF)
  (`docs/asama-54.md`).
- **57. aşama:** cila 5: gider raporlarının günlük özetinde fire maliyeti,
  fiş listesinde masa, kişi, açılış-kapanış sütunları, sıralama ve dışa
  aktarma, günler yan yana raporunda kategori ve ürün satırları, masasız
  satışlar sekmesi, çoklu ürün süzgeci, personel kartında vardiya takvimi ve
  "Yeni mesai", sabit gider ayrıntı sayfası, ek paketlerde kategori süzgeci,
  gider ayarlarında adreste duran arşiv görünümü (`docs/asama-57.md`).
- **52. aşama:** yerel kasa ajanı (`apps/kasa-ajani`, `docs/kasa-ajani.md`):
  kasanın dışa verdiği dosyaları okuyup gönderen, kuyruklu ve kalp atışlı
  program; kasa bağlantıları için olay günlüğü, günlük kabul/ret sayacı,
  "koptu" eşiği, duraklatma, kuru deneme ve arıza kılavuzu; hesap düzeyinde
  veri API'si anahtarları, `/v1` uçları, kullanım ve yazma kayıtları
  (`docs/asama-52.md`).
- **51. aşama:** pano dönem görünümü (hazır dönemler, en fazla 92 günlük
  özel aralık, önceki dönem farkı, haftalık eğilim, kasa verisi tazeliği,
  stok ve fatura kartları, durum akışı, kısayollar), komut paleti ve kayıt
  araması, konum satırı, canlı durum şeridi, yardım sayfası, kabuk içinde 404,
  sayfa turları ve rehberler, yönetim panelinden yazılan yenilikler (uyumsuz
  API değişikliği duyurusu dahil), ortak dışa aktarma, tarih aralığı, adreste
  süzgeç ve arşiv desenleri (`docs/asama-51.md`, `docs/ortak-desenler.md`).
- **55. aşama:** gelen e-Faturalar (entegratör ayarı, UBL-TR XML yükleme,
  taslak alış faturasına aktarma, ödeme eşlemesi), fatura satırı
  eşleşmeleri (barkod, kod ya da satır adı, çarpan), tam sayfa fatura formu,
  XML'den aktarma ve belgeden okuma arayüzü; yeni Sadakat modülü (damga,
  para puan ya da yüzde indirim, rızalı üye kaydı, SMS ya da kart koduyla
  ödül, satıştan puan, rapor) (`docs/asama-55.md`).
- **POS-1:** kendi satış ekranımızın temeli (`/satis`, yeni Satış ekranı
  modülü): terminal eşleme ve personel PIN'i, şubeye göre fiyatlı satış
  kataloğu (reçete maliyeti ve marj, fiyat değişikliği kaydı, kasadan içe
  alma), ödeme yöntemleri ve kasa kapanış karşılığı, masasız hızlı satış
  (nakit/kart/yemek kartı, para üstü, barkod, bekletme). Her satış var olan
  satış yolundan yazılır (`docs/pos-plan.md`, `docs/pos-1.md`).
- **POS-2:** seçenekler, porsiyon ve set menü: seçim grupları (zorunlu ya da
  isteğe bağlı, tekli/çoklu, en az/en çok, tekrar, varsayılan, ek fiyat,
  stok reçetesi opsiyonuna bağ ve maliyet), boy (porsiyon), set menü
  bölümleri (alternatif grup, fiyat farkı, kaynak kategori; fiyat
  bileşenlere paylaştırılır, KDV ve stok bileşenlerden), hazır kalem
  notları, satış ekranında seçim ve menü pencereleri, kalem düzenleme;
  dört seçenek raporu (`docs/pos-2.md`).
- **POS-3:** salon ve masalar: bölümler, sürükle-bırak kroki tasarımcısı
  (ızgara, şekil, döndürme, sandalye, aksesuarlar), masa planı ve liste,
  altı masa durumu ve renk zamanlayıcısı, "Benim masalarım", kişi sayısı ve
  müşteri adı, çoklu adisyon, garson; personel bazlı düzenleme kirası ve
  yetkiyle devralma; canlı güncelleme (SSE, kopunca yoklama); terminal
  profilleri ve altı rol (sipariş terminali ödeme alamaz), ayar kalıtımı
  (işletme → profil → terminal); ürün ve seçenekte "tükendi"; masa raporu
  gerçek masa listesiyle (`docs/pos-3.md`).
- **POS-4:** adisyon işlemleri ve yerinde onay: ikram, iptal ve zayi (kısmi
  adet, stokta zayi hareketi), kalem ve adisyon indirimi (tanımlı türler,
  izinli oranlar, kaldırılabilir), servis ücreti (sabit/yüzde/kişi başı,
  otomatik), fiyat değiştirme ve açık fiyat, adisyon iptali, masa taşıma,
  birleştirme (geri alınabilir) ve ürün taşıma; sebep listeleri ve açıklama
  zorunluluğu, ayrıntılı yetkiler, rol limitleri, onay kuralları ve
  yöneticinin yerinde PIN'i; değiştirilemez olay günlüğü ve şüpheli işlem
  günlüğü (`docs/pos-4.md`).
- **POS-5:** ödeme, hesap bölme ve iade: parçalı ödeme (tam, tutar, kalem,
  1/n 2–999 kişi; kuruş son kişide), kişiye/kaleme göre bölme, bahşiş ve
  para üstü kaydı, tutar eşitliği olmadan kapanmaz, ödenmiş kalem koruması;
  kart terminali arayüzü (sahte sürücü, bekleyen ödeme 10/90 sn, banka QR
  60 sn), ödeme silme, düzeltme, yeniden açma ve iade (onay kurallı); cari
  hesap (limit, tahsilat), sadakatle ödeme, personel puanıyla ürün (QR ve
  `/m/puanim`), ödenmez; panelden adisyon düzeltme ve ödeme raporları
  (`docs/pos-5.md`).

## Yapı

```
apps/api          NestJS 11 + Prisma 6 + PostgreSQL 16 API
  prisma/         şema ve göçler (RLS politikaları dahil)
  src/db          hesap bağlamı, Prisma hesap filtresi, RLS bağlantısı
  src/access      izin listesi, hazır roller, kapsam kontrolü
  src/auth        kayıt, giriş, ikinci hesap açma, davet kabulü
  src/businesses  işletme ve şube
  src/roles       hesaba özel roller
  src/members     üyeler ve davetler
  src/billing     fiyat, deneme, şube sınırı, abonelik, ödeme sağlayıcısı
  src/legal       yasal metin sürümleri ve onay kaydı
  src/notifications uygulama içi bildirimler ve gönderim kanalları
  src/reports     yönetici raporları ve CSV
  src/privacy     veri dökümü, kullanıcı silme, hesap kapatma
  src/audit       değiştirilemez işlem kaydı
  test/           gerçek veritabanıyla çalışan uçtan uca testler
apps/web          React 19 + Vite + MUI 7 web arayüzü
  src/pages/auth  giriş, kayıt, davet kabulü, hesap seçimi
  src/pages/panel V2 yönetim paneli (/panel)
  src/pages/staff V1 personel mobil görünümü (/m)
  src/pages/legal taslak yasal metinler ve kayıt onay kutuları
  src/pages/privacy verilerim, hesap kapatma, işlem kayıtları
  public/         PWA dosyaları: manifest, simgeler, hizmet çalışanı
apps/mobile       Expo (React Native) personel uygulaması, ayrı kurulum
  app/            ekranların yolları (Expo Router)
  src/screens     giriş, işyeri seçimi, ana ekran, giriş-çıkış, vardiya,
                  görevler, izin, bildirimler
  src/lib         oturum, sorgular, konum, push kaydı
deploy/           üretim kurulumu: docker-compose, Caddyfile, imajlar, yedek
                  servisi, uçtan uca deneme (bkz. docs/canliya-cikis.md)
docs/             tasarım notları
scripts/backup.sh veritabanı yedeği (pg_dump), bkz. docs/yedekleme.md
scripts/restore-test.sh yedeği geçici veritabanında açıp denetler
```

## Çalıştırma

```bash
docker compose up -d                       # yerel PostgreSQL 16
cp apps/api/.env.example apps/api/.env     # değerleri doldurun
npm install
npm run prisma:generate -w apps/api
# Uygulama rolünü bir kez oluşturun (bkz. .env.example), sonra:
npm run db:migrate -w apps/api
npm run start:dev -w apps/api
npm run dev -w apps/web                    # http://localhost:5173
```

Web arayüzü API'ye `/api` yolundan gider. Geliştirmede Vite bu yolu
`API_URL` adresine (varsayılan `http://localhost:3000`) aktarır; üretimde de
aynı işi ters vekil (ör. Nginx `location /api/`) yapar. Böylece tarayıcı ile
API aynı adreste olur ve CORS gerekmez. Web arayüzü başka bir adresten
sunulacaksa API'de `CORS_ORIGINS=https://panel.ornek.com` ayarlanır ve web
derlemesine `VITE_API_URL` verilir.

## Sunucuya kurulum

```bash
cd deploy
cp .env.example .env && cp api.env.example api.env   # değerleri doldurun
docker compose up -d --build
```

Alan adı, DNS kayıtları, yedek ve geri dönüş adımları: `docs/canliya-cikis.md`.
Kurulumun tamamı yerelde `deploy/smoke-test.sh` ile denenir.

## Testler

```bash
# Herhangi bir PostgreSQL 16'ya süper kullanıcı bağlantısıyla:
TEST_ADMIN_URL=postgresql://postgres:postgres@localhost:5432/postgres npm test

# Yalnızca web arayüzü (veritabanı gerekmez):
npm test -w apps/web

# Telefon uygulaması (ayrı kurulum):
cd apps/mobile && npm ci && npm run typecheck && npm test
```

Testler `isletme_test` adlı veritabanını her seferinde sıfırdan kurar ve
uygulamayı kısıtlı rolle (`NOBYPASSRLS`) çalıştırır. Kapsam:

- birim: hesap filtresi, kapsam hesapları, hazır roller, parola, davet jetonu
- veritabanı: RLS'nin her tabloda açık ve zorunlu olduğu, hesap seçilmeden
  hiçbir satırın görünmediği, başka hesaba yazma/taşımanın reddedildiği
- API: kayıt, giriş, ikinci hesap, A'nın B'nin hiçbir kaydına ulaşamaması,
  roller, yetki yükseltme engeli, şube müdürü ve personel kapsamı, davet,
  salt okunur ve askıdaki hesap
- abonelik: fiyat hesabı, deneme sonu, şube sınırı ve arşiv, başarılı ve
  başarısız ödeme, şube artırma/azaltma, yenileme, ödeme toleransı, iptal,
  yönlendirmeli ödeme ve webhook, yalnızca sahibin erişimi, yasal onay kaydı
- deneme sınırı: aynı telefonun farklı yazımları, aynı kişinin ikinci hesabı,
  kullanılmış vergi numarası, denemesiz hesabın abone olunca açılması
- bildirim, rapor ve gizlilik: alıcıların doğru seçilmesi, rapor kapsamı ve
  CSV, işlem kaydının değiştirilemezliği, hesap kapatma ve silme sonrasında
  hesaba ait satır kalmaması, kullanıcı silme, istek sınırı

## API

İstekler `Authorization: Bearer <jeton>` ve hesap seçimi için
`X-Account-Id: <hesap kimliği>` başlığıyla gelir.

| Yol | Ne yapar |
| --- | --- |
| `POST /auth/signup` | Kişi + hesap + ilk işletme + işletmenin adını taşıyan ilk şube + hazır roller; cep telefonu, kullanım koşulları ve KVKK onayı zorunlu. 14 gün deneme, telefon daha önce deneme kullandıysa hesap denemesiz açılır |
| `POST /auth/login` | Jeton ve üye olunan hesapların listesi |
| `GET /me` | Kişi ve hesapları (hesap seçme ekranı) |
| `POST /accounts` | Giriş yapmış kişi yeni bir hesap açar (telefonu kayıtlı değilse `phone` ister; kişi daha önce deneme aldıysa denemesiz) |
| `GET/POST/PATCH /businesses` | İşletmeler |
| `GET/POST/PATCH /branches` | Şubeler |
| `GET /permissions` | Sistemdeki izinler ve izin verilen kapsamlar |
| `GET/POST/PATCH/DELETE /roles` | Hesaba özel roller |
| `GET/PATCH/DELETE /members` | Hesaptaki kişiler, rol ve birim atama |
| `GET/POST/DELETE /invitations` | Davet (jeton bir kez gösterilir) |
| `POST /invitations/accept` | Daveti yeni kullanıcı olarak veya giriş yapmış kişi olarak kabul |
| `GET /me/access` | Seçili hesaptaki rol, izinler ve atanan birimler (arayüz menüleri için) |
| `GET /invitations/preview?token=` | Davet ekranı için hesap adı, e-posta ve rol (oturum gerekmez) |
| `POST /auth/password/forgot` | Parola yenileme bağlantısı ister (her zaman aynı yanıt) |
| `POST /auth/password/reset` | Bağlantıdaki anahtarla yeni parola; eski oturumlar kapanır |
| `GET/POST/PATCH/DELETE /shifts` | Vardiya planı (çakışma ve onaylı izin kontrolüyle) |
| `GET /attendance/me`, `POST /attendance/clock-in`, `POST /attendance/clock-out` | Personelin kendi giriş-çıkışı (şube konum çemberi) |
| `GET/POST/PATCH/DELETE /attendance` | Yöneticinin giriş-çıkış listesi ve düzeltmeleri |
| `GET/POST/PATCH/DELETE /tasks`, `POST /tasks/:id/complete`, `POST /tasks/:id/checklist/:i` | Görevler ve kontrol listeleri |
| `GET /leaves/mine`, `POST /leaves`, `POST /leaves/:id/cancel` | Personelin izin talepleri |
| `GET /leaves`, `POST /leaves/:id/decide` | İzin onayı ve reddi |
| `GET /branches/:id/staff` | Şubede çalışan kişiler (vardiya ve görev atamak için) |
| `GET /branches?archived=true`, `POST /branches/:id/archive`, `POST /branches/:id/restore` | Şube arşivi (geri açarken şube sınırına bakılır) |
| `GET /billing/plans`, `GET /billing/quote?branches=&period=` | Fiyatlar ve KDV'li tutar (oturum gerekmez) |
| `GET /legal` | Yasal metinlerin güncel sürümleri (oturum gerekmez) |
| `GET /billing` | Abonelik durumu, şube sınırı, fatura bilgisi, ödemeler (yalnızca sahip) |
| `PUT /billing/profile`, `POST /billing/checkout` | Fatura bilgisi ve abone olma (sahip; salt okunurda da açık) |
| `POST /billing/branches`, `POST /billing/period`, `POST /billing/cancel`, `POST /billing/resume` | Şube sayısı, dönem, iptal (sahip) |
| `POST /billing/webhooks/:provider` | Ödeme sağlayıcısının imzalı bildirimi |
| `GET /notifications`, `GET /notifications/unread-count`, `POST /notifications/:id/read`, `POST /notifications/read-all` | Kişinin kendi bildirimleri |
| `POST /notifications/devices`, `POST /notifications/devices/unregister` | Telefonun push adresini seçili hesapta kaydetme ve silme |
| `GET /reports/attendance`, `/punctuality`, `/leaves`, `/tasks` | Yönetici raporları (`format=csv` ile indirme) |
| `GET /me/export`, `POST /me/delete` | Kişisel veri dökümü, kullanıcı hesabını silme |
| `GET /account/export`, `GET/POST /account/closure`, `POST /account/closure/cancel`, `GET /account/audit-logs` | Sahip: hesap verisi, kapatma talebi, işlem kayıtları |

Tasarım kararları için `docs/asama-1.md` … `docs/asama-8.md` dosyalarına bakın.
