# Final hedef listesi: Kardo + JustGıda → yeni ürün

Hazırlanış: 13 Aralık 2026 (gece). Bu dosya, "Kardo'da ne varsa bizde de olsun, üstüne
JustGıda'dan alınacakları ekle" hedefinin tek çalışma listesidir. Uygulama bu listeye göre
faz faz ilerler; her faz kapanınca ilgili satırların durumu burada güncellenir.

## Kaynaklar

- **K** = Kardo yönetici paneli canlı envanteri: `canli-envanter/00-dizin.md` ve `01`–`06`
  dosyaları (87 menü sayfasının 85'i, yaklaşık 60 alt sayfa/form, 14 pencere; yalnızca yapı).
- **JG** = JustGıda kod incelemesi (salt okuma): `../justgida-inceleme/01-personel-ik.md`,
  `02-satis-stok-finans.md`, `03-ekran-duzeni-pano.md`.
- **Biz** = `onuryigt/isletmekontrol` ana dalı (f688d68; 36 faz + cila + demo verisi).
- Kardo'dan ve JustGıda'dan kod ya da ekran kopyalanmadı; liste "hangi yetenek, hangi alan,
  hangi kural" düzeyindedir. JustGıda'da işletmeye özel sabitler alınmaz (bkz. bölüm 9).

Durum: **VAR** = bizde çalışıyor · **KISMEN** = temeli var, eksiği yazıldı · **YOK** = hiç yok.
Faz sütunu aşağıdaki "Faz planı"na (bölüm 8) bakar. Ayrıntı alan/sütun listeleri kaynak
dosyalarda duruyor; burada yalnızca yapılacak iş ve eksik olan somut parça yazılı.

---

## 0. Durum ve omurga (güncelleme: 13 Aralık 03:30 UTC)

**Omurga artık Kardo'nun yeni panel site şemasıdır.** Şemanın 222 satırı (106 menü sayfası,
menü dışı sayfalar, pencereler) bizim ekranlarla tek tek eşlendi: `site-semasi-eslesme.md`
(30 var · 49 kısmi · 140 eksik · 3 kapsam dışı). Her faz, o dosyada kendi payına düşen
satırları "var"a çevirene kadar bitmiş sayılmaz. Alan, süzgeç ve pencere ayrıntısı:
`canli-envanter/yeni-panel/` (önce `00-site-semasi.md`, `11-iliskiler-dogrulama.md`).

Biten fazlar (ana dalda): 36 vardiya çakışma · 37 fişler, şüpheli işlem, indirim raporu ·
39 personel kartı ve özlük · 45 belge ve sözleşme onayı · 47 gider, sabit maliyet, kasa kapanışı.
Bu fazların maddeleri (S1–S3, P1–P10, P46, M1–M9, S21) aşağıdaki tablolarda eski durumlarıyla
duruyor; güncel durum için eşleşme dosyasına bakın.

Yürüyen dalga (beş kol birden): 38 satış derinliği · 41 mola ve fazla mesai · 43 görev
derinliği · 48 cari ve fatura · 49 stok 1. Sıradaki dalga: 40, 42, 44, 46, 50; ardından
POS-1 (menü ve ürün tanımları), 52, 53, 54 ve N maddeleri.

Şemadan çıkan yeni maddeler (ayrıntı eşleşme dosyasının sonunda): N1 sadakat programı ·
N2 dış yapay zekâ asistanı bağlantısı · N3 asistan kotası ve ayarları · N4 e-belge entegrasyonu
ve gelen faturalar (48 sonrası) · N5 fatura satır eşleşmeleri (50) · N6 belgeden fatura kalemi
okuma · N7 etiketler (48) · N8 numaratör ve mutfak ekranı (POS-7) · N9 planlama ayarları (41) ·
N10 rehber turları (51) · N11 yenilikler (54) · N12 API kullanım ve yazma kayıtları (52) ·
N13 hesap: profil ve güvenlik (54, öncelik yüksek) · N14 arayüz dili · N15 menü yönetimi ekleri
(POS-1) · N16 gün karşılaştırma raporları (38).

Kardo'dan doğrulanan ve bizde de uyulacak kurallar: taslak fatura stok ve maliyete dokunmaz
(etki onayda); elle stok düzeltmesi ayrı hareket açar; sayım eşitlenene kadar stoğu değiştirmez;
ürün maliyeti = reçete + zorunlu seçim. Kardo'nun zayıf yanı: onaysız tek tıkla silme ve
oluşturma; bizde her yıkıcı işlem onay ister, tanımlar arşivlenir ve geri alınır.

---

## 1. Modüller arası ilişkiler (bizde de kurulacak zincirler)

| # | Zincir | Kaynak | Bizde |
|---|---|---|---|
| R1 | Personel kartı → rol (yetki) → vardiya planı → QR giriş-çıkış/mola → takip → puantaj/çalışma saati raporu → personel ödemesi (maaş, avans, prim) | K + JG | KISMEN: kart ince, ödeme kaydı yok; zincirin ortası (vardiya, QR, puantaj) VAR |
| R2 | İzin talebi/ataması → vardiya planı (çakışma) → puantaj (ücretli/ücretsiz gün) → izin bakiyesi → maaş | JG | KISMEN: talep, çakışma ve puantaj VAR; bakiye, atama, ücretli/ücretsiz ayarı YOK |
| R3 | Fazla çalışma → fazla mesai kaydı → yönetici onayı → puantaj → ödeme | JG | KISMEN: hesaplanıyor, kayıt/onay YOK |
| R4 | Görev (şablon, tekrar) → personel tamamlar (fotoğraf, not) → yönetici değerlendirir → görev raporu → pano "günün görevleri" | K + JG | KISMEN: görev, tekrar, fotoğraf VAR; değerlendirme, şablon, rapor eksik |
| R5 | Denetim sorusu (ağırlıklı) → tarihli denetim formu → puan → şube karşılaştırması | K | YOK |
| R6 | Satış (kasa) → gün defteri → fiş → kalem + ödeme → satış raporları → pano ciro kartları | K | KISMEN: satış, kalem, ödeme, raporlar VAR; fiş listesi/detay ekranı, gün defteri, kalem dökümü YOK |
| R7 | Kasada indirim/ikram/iptal/iade → şüpheli işlem bildirimi → yönetici incelemesi → indirim/iptal raporları | K | YOK (Faz 37) |
| R8 | Kasada indirim/ikram/iptal → onay ayarı (tür + eşik) → onay talebi → telefonda onay → uygulanır; adisyon kapanınca kilit | K | YOK (kendi POS'a bağlı) |
| R9 | Personel ↔ garson eşlemesi → kişi satışları → hedef (ürün/kategori/ödeme tipi, kademeli) → prim → personel ödemesi | K | KISMEN: eşleme, kademeli prim, hakediş VAR; ürün/kategori/ödeme tipi hedef türleri ve ödeme kaydı eksik |
| R10 | Gün sonu: kasa sayımı (banknot) + beyan kalemleri + giderler → sistem tutarıyla karşılaştırma → onay → gider raporu | K + JG | KISMEN: kör nakit sayımı ve Z mutabakatı VAR; çok kalemli form, gider, onay YOK |
| R11 | Gider + sabit maliyet + personel ödemesi + diğer ödeme → gider grafiği → günlük/aylık kâr-zarar görünümü | K + JG | YOK |
| R12 | Alış faturası → tedarikçi carisi + fatura kalemi → stok girişi → birim maliyet | K | YOK |
| R13 | Menü/kasa ürünü → reçete (hammadde + miktar) → satışta stok düşer → stok durumu → tüketim raporu → birim maliyet ve kâr marjı | K + JG | YOK (ürün/kategori eşlemesi VAR, üzerine kurulur) |
| R14 | Sayım kartı → onay → düzeltme hareketi → fark tutarı; atık/zayi → stok düşer → rapor | K + JG | KISMEN: kör sayım VAR, stok düzeltmiyor |
| R15 | Depo transferi (şubeler arası) → otomatik irsaliye + fatura → iki şubenin stok ve carisi | K | YOK |
| R16 | Kasa bağlantısı (çek/gönder/dosya/yerel ajan) → satış kaynağı → eşlemeler → rapor ve bildirim | JG + Biz | KISMEN: çek/gönder/dosya VAR; yerel ajan, olay günlüğü YOK |
| R17 | Personel puanı (günlük hak) → ürün puan değeri → QR menüden personel alımı → personel hesap hareketleri → rapor | K | YOK (kendi POS + QR menüye bağlı) |

---

## 2. Personel ve İnsan Kaynakları

| # | Madde | Kaynak | Bizde | Eksik olan / yapılacak | Faz |
|---|---|---|---|---|---|
| P1 | Kişi listesi: hızlı arama + rol süzgeci, arşiv | K | KISMEN | Arama ve rol süzgeci, ayrılanlar/arşiv sekmesi | 39 |
| P2 | Personel kartı, hesap bölümü: işe giriş tarihi, kişiye özel toplam mola süresi, satış ekranı PIN'i, "mesai aktif" anahtarı, parola | K | KISMEN | İşe giriş tarihi, kıdem, mesai aktif anahtarı; PIN kendi POS ile | 39 |
| P3 | Personel kartı, kişisel bilgiler (fotoğraf, doğum tarihi, uyruk, kimlik no, medeni durum, eğitim vb.) | K + JG | YOK | Ayrı model, ayrı izin, şifreli saklama; hassas alanlar isteğe bağlı | 39 |
| P4 | Personel kartı, diğer bilgiler: adres, banka (maaş günü, IBAN), acil durum kişisi | K + JG | YOK | Üç bölüm, ayrı izin | 39 |
| P5 | Personel detay sayfası (sekmeli): genel görünüm (haftanın vardiya özeti, hedefler), vardiyalar, hedefler, ödemeler, hesap hareketleri, kişisel raporlar | K | YOK | Kişi başına tek profil sayfası; mevcut veriler sekmelere bağlanır | 39 |
| P6 | Uyarı / ikaz / teşekkür kaydı | K | YOK | Kişi dosyasına tarihli not türü | 39 |
| P7 | İşten çıkış (tarih, neden, ayrılanlar listesi, geri alma) | JG | YOK | Ayrılış kaydı; pasif yerine arşiv | 39 |
| P8 | Belge/sertifika bitiş takibi ve uyarısı (işletmenin tanımladığı belge türü) | JG | YOK | Belge türü, bitiş, uyarı günü | 39 |
| P9 | Davette çalışan kendi bilgilerini girer, yönetici onaylar | JG | KISMEN | Özlük formu ve onay adımı | 39 |
| P10 | "İşletme sahibi olarak ata" (sahiplik devri) | K | doğrulanmadı | Bizde sahip devri akışı var mı bakılacak | 39 |
| P11 | Roller: sayfa bazında menü erişimi + işlem yetkileri (Kardo'da 107 satır) | K | VAR | Bizde izin + kapsam modeli; yeni özelliklerle yeni izin anahtarları eklenir | sürekli |
| P12 | Kişiye özel izin (rolden bağımsız istisna) | JG | YOK | Tek kişilik ver/al | 54 |
| P13 | Haftalık vardiya planı, toplu giriş ızgarası (kişi × gün, toplam saat) | K + JG | VAR | Hücreye klavyeyle saat yazma, tek vardiyayı haftaya kopyalama | 41 |
| P14 | Vardiya listesi indirme: haftalık, aylık, aylık rapor | K | KISMEN | Vardiya planı için haftalık/aylık liste indirme (Excel + PDF) | 41 |
| P15 | Çalışma saati raporu: tanımlı mesai, mesaide geçen, mola, aktif çalışma, mesaiyle sınırlı süre | K | KISMEN | Puantajda var olan verinin bu altı sütunla kişi bazında karşılaştırma raporu | 41 |
| P16 | Vardiya çakışma ve uyarı diyaloğu | K | VAR | Faz 36 | bitti |
| P17 | Vardiya hatırlatmaları (akşamdan, başlamadan önce); "onaylanmamış vardiyalar için de hatırlat" ayarı | K + JG | YOK | Zamanlanmış iki hatırlatma + ayar | 42 |
| P18 | Giriş-çıkış QR (dönen kod), kiosk ekranı | K + JG | VAR | Kiosk ekranında mod düğmesi: "giriş/çıkış" ve "mola başlat/bitir" (mola QR) | 41 |
| P19 | Dönen dört haneli sayısal kod (kamerasız telefon), hatalı deneme kilidi | JG | YOK | QR ile aynı altyapı | 41 |
| P20 | Elle giriş-çıkış kaydı ekleme (yönetici), aylık takip tablosu, rol süzgeci | K | VAR | Aylık görünüm ve rol süzgeci doğrulanacak | 41 |
| P21 | Mola hakkı kuralı: vardiya uzunluğu aralığına göre mola süresi + mola sayısı | K | YOK | Kural tablosu (alt sınır, üst sınır, dakika, adet) | 41 |
| P22 | Günlük toplam mola hakkı (kişi > rol > işletme önceliği), aşımda çalışana ve yöneticiye bildirim, unutulan mola uyarısı | JG | YOK | Üç düzeyli tanım, kademeli bildirim | 41 |
| P23 | Erken giriş / geç çıkış / erken çıkış ikinci onayı; geç çıkışın fazla mesai beyanına dönmesi | JG | YOK | Eşikler ayar; fazla mesai kaydına bağlanır | 41 |
| P24 | Fazla mesai kaydı ve onayı (onay, ret, düzelt-onayla, toplu) | JG | YOK | Kayıt modeli, durumlar, yönetici ekranı | 41 |
| P25 | Birleşik onay kutusu (izin, vardiya talebi, açık vardiya, fazla mesai, düzeltme tek sayfa; sayaç; toplu yanıt) | JG | YOK | Sekmeli tek sayfa + menü rozetleri | 41 |
| P26 | Operasyonel talepler (mola uzatma, ek mola, erken çıkış, geç mazereti) | JG | YOK | Kısa ömürlü talep türleri | 41 |
| P27 | Düzeltme geçmişi (eski/yeni değer, zorunlu sebep) | JG | KISMEN | Eski-yeni değerin saklanması | 41 |
| P28 | Geç kalma / mesaiye başlamama bildirimi, çıkışı unutma (çalışana), bugün geç kalanlar ekranı | JG | KISMEN | Zamanlanmış denetim + canlı liste (dönemlik rapor VAR) | 42 |
| P29 | Yıllık izin bakiyesi (hak ediş, devir, kullanılan, kalan), talepte iş günü sayısı, ekip bakiye listesi | JG | YOK | İşe giriş tarihine bağlı | 40 |
| P30 | Yöneticinin doğrudan izin ataması / iptali, vardiya hücresinden izin | JG | YOK | Onaylı doğan izin | 40 |
| P31 | İzin türünde ücretli/ücretsiz niteliği; değişken hafta tatili işareti | JG | KISMEN | Tür ayarı; haftadan haftaya değişen tatil günü | 40 |
| P32 | Çalışma koşulları (haftalık gün, günlük saat, ücretli hafta tatili, yıllık izin günü, kişiye özel çarpan) | JG | KISMEN | Tarihli ücret VAR; koşullar eklenir | 40 |
| P33 | Personel ödemeleri: borç (hak ediş) ve ödeme kaydı; türler (maaş, prim, bireysel emeklilik, fazla mesai, avans, yol, diğer); ödeme şekli, banka, belge; kişi ve tür süzgeci | K | YOK | Yeni kayıt + personel detayında sekme; prim hakedişi buraya bağlanır | 46 |
| P34 | Kişi bazında tahmini maaş (taban, devamsızlık kesintisi, fazla mesai, ücretli tatil, günlük detay) | JG | YOK | "Tahmini ödeme" olarak; resmi bordro değil | 46 |
| P35 | PDF çıktıları: puantaj cetveli, maaş özeti, İK raporu | JG | YOK | PDF üretimi (Excel/CSV VAR) | 46 |
| P36 | Hedefler: ürün, kategori ve ödeme tipi satış hedefi; tarih aralığı; kişiler; kademeli ödül; aktif/geçmiş/silinmiş sekmeleri | K | KISMEN | Kademeli prim VAR (Faz 35); ürün/kategori/ödeme tipi hedef türleri ve sekmeler eksik | 38 |
| P37 | Personel ürün puanları (ürün başına puan, kategori satırından toplu değer, "personel alabilir mi") | K | KISMEN | Prim puanı VAR; "ücretsiz alım puanı" kendi POS + QR menü ile | POS |
| P38 | Yönetici duyurusu / mobil bildirim: üç hedef kitle (herkes, seçili kişiler, o gün vardiyası olanlar), başlık, içerik, görsel, şablon olarak sakla, okundu bilgisi | K + JG | YOK | Duyuru modeli + telefon ve web'de gösterim | 42 |
| P39 | Görev planlama tipleri: tek seferlik, her gün, haftanın günleri, ayın günleri, günlük çoklu (günde 1–24 kez, her biri ayrı saat) | K | KISMEN | Tek seferlik, her gün, hafta içi, haftalık VAR; ayın günleri ve günlük çoklu YOK | 43 |
| P40 | Görev atama: ekip görevi, bireysel (kişi başına bildirim seçimi), rol tabanlı | K | KISMEN | Kişiye ve şubeye atama VAR; rol tabanlı atama ve bildirim seçimi eksik | 43 |
| P41 | Görevde "açıklama zorunlu", "resim zorunlu", "acil bildirim"; "yeni acil görev" kısayolu | K | KISMEN | Fotoğraf zorunlu VAR; açıklama zorunlu ve acil görev YOK | 43 |
| P42 | Genel görev raporu (kişi, tamamlanan görev, başarı oranı); pano "günün görevleri" (gün, tip, rol süzgeci) | K | KISMEN | Kişi bazlı başarı oranı tablosu, pano kartı | 43 |
| P43 | Kontrol listesi şablon kitaplığı ve madde havuzu; madde düzeyinde fotoğraf ve not | JG | YOK | Bizde fotoğraf görev düzeyinde | 43 |
| P44 | Yönetici değerlendirmesi (yorum + 1–5 puan), "değerlendirme bekleyen" kuyruğu, performans raporu, gecikme hatırlatması | JG | YOK | — | 43 |
| P45 | Operasyon denetimi: soru bankası (soru + ağırlık, arşiv), tarihli denetim formu, puanlama | K | YOK | Soru, form, yanıt, puan; şube karşılaştırması | 44 |
| P46 | Belge ve sözleşme onayı (personel belgeyi telefonda/webde okur, onaylar; kayıt altına alınır) | K (uygulama) | YOK | Belge, hedef kitle, onay kaydı | 45 |
| P47 | İK analizi / performans karnesi (0–5 puan, dönemin en iyisi) | JG | YOK | Formül ayarlanabilir | 54 |
| P48 | Personel alımı raporu (personelin kendi tükettikleri) | K | YOK | Kendi POS + personel puanına bağlı | POS |
| P49 | Telefonda yönetici: canlı mesai durumu, onaylar, düzeltme, vardiya yazma, personel | JG + K (patron uygulaması) | KISMEN | Bizde izin onayı, görev, vardiya görüntüleme var | 53 |
| P50 | Uygulama kilidi (biyometrik), profil fotoğrafı, haftalık kişisel özet | JG | YOK | — | 53 |

---

## 3. Satış denetimi ve raporlar (müşterinin kasasından gelen veriyle)

| # | Madde | Kaynak | Bizde | Eksik olan / yapılacak | Faz |
|---|---|---|---|---|---|
| S1 | Adisyon (fiş) listesi: numara, masa, kişi sayısı, açılış/kapanış saati, toplam, indirim, ödenen; fiş detayı (kalemler: durum, ekleyen, silen, cihaz; ödemeler) | K | KISMEN | Fiş listesi ekranı + detay; masa/kişi/silen alanları S5 ile | 37 |
| S2 | Şüpheli işlem bildirimi: iptal, kapandıktan sonra iptal, iade, yüksek indirim; şube ayarı; yönetici incelemesi (tamam / sorunlu + not) | K (uygulama) | YOK | Kural, ayar, bildirim, inceleme kaydı | 37 |
| S3 | İndirim raporu: tür, tutar, kalem sayısı, oran; satırdan kalem dökümüne geçiş | K | YOK | Önce toplam ve kişi bazında; indirim türü adı S5 ile | 37 |
| S4 | Tutarı hatalı adisyonlar (fazla/eksik ödenmiş, inceleme bekleyen, uzlaştırılmış) | K | VAR | Faz 34 | bitti |
| S5 | Satış alımında ek alanlar: masa, kişi sayısı, satış kanalı/türü, ikram, bahşiş, servis ücreti, indirim adı ve sebebi, iptal notu, silen kişi, cihaz, açık adisyon durumu, iş günü | K + JG | YOK | Alanlar isteğe bağlı; gönderen ve çeken kaynaklarda aynı | 38 |
| S6 | Satılan ürünler dökümü (kalem bazında): ürün, masa, adet, tutar, durum, not, indirim sebebi, personel; süzgeçler: ikram, silindi, indirimli, atık | K | KISMEN | Kalem verisi VAR; süzgeçli döküm ekranı YOK | 38 |
| S7 | Ödemeler listesi: yöntem, personel, kaynak, durum, banka künyesi (yetki kodu vb.) | K | KISMEN | Ödeme türleri VAR; liste ekranı ve banka künyesi alanları YOK | 38 |
| S8 | Hesaplar (gün defteri): gün, toplam, KDV, KDV hariç, silinen tutar, atık tutar; Excel + PDF; güne inme | K | KISMEN | Günlük toplam VAR; KDV ayrımı ve silinen/atık sütunları, PDF | 38 |
| S9 | Şube ciroları tablosu: ciro, servis ücreti, ikram, iptal, atık | K | KISMEN | Şube kartları VAR; ikram/iptal/atık sütunları | 38 |
| S10 | Kasa özeti kırılımları: ödeme aracı, kanal, tür, adlı indirimler, servis, bahşiş, ödenmez, iptal satırları, açık adisyonlar, kişi başı | JG | KISMEN | S5'e bağlı | 38 |
| S11 | Satış sayıları: özet kartları (KDV hariç, KDV, atık maliyeti, ikram maliyeti), ürün tablosu (menü içinde, ikram adedi, atık adedi), süzgeçler (personel, kategori, ürün, cihaz, asgari satış) | K | KISMEN | Ürün satışları VAR; ikram/atık sütunları ve ek süzgeçler | 38 |
| S12 | Saatlik satış, satış grafikleri (günlük/aylık, ürün/kategori) | K | VAR | Ürün bazında grafik doğrulanacak | 38 |
| S13 | Kategori satışları: iki tarih aralığını yan yana karşılaştırma | K | KISMEN | Dönem karşılaştırma VAR; serbest iki aralık | 38 |
| S14 | Kuver (müşteri sayısı) raporu: günlük/haftalık/aylık/yıllık | K | YOK | S5'teki kişi sayısına bağlı | 38 |
| S15 | Masa raporu ve masa geçmişi | K | YOK | S5'teki masa alanına bağlı | 38 |
| S16 | Silinen ürün raporu (kişi × gün), fiyat değişiklikleri raporu (eski/yeni fiyat, sebep, kişi) | K | YOK | Kasa bu olayları veriyorsa (S5); yoksa kendi POS ile | 38 |
| S17 | Personel kategori / ürün satış raporu | K | KISMEN | Garson eşlemesi VAR; rapor ekranı YOK | 38 |
| S18 | Ürün rapor grupları (özel ürün kümesi, muhasebe grup kodu) | K | YOK | — | 38 |
| S19 | Opsiyonel ürün ve zorunlu seçim raporları | K | YOK | Kendi POS ile | POS |
| S20 | İş günü kuralı ("ertesi sabah" sınırı), açık adisyon uyarıları, sabah gün özeti | JG | KISMEN | Şube ayarı; raporlar iş gününe göre | 38 |
| S21 | Kasası olmayan işletme cirosunu elle girer | JG | YOK | Günlük elle ciro kaydı | 47 |
| S22 | Gelir grafiği (günlük/haftalık/aylık/yıllık), ödeme tipi grafiği | K | VAR | Yıllık görünüm doğrulanacak | 38 |

---

## 4. Muhasebe, gider ve gün sonu

| # | Madde | Kaynak | Bizde | Eksik olan / yapılacak | Faz |
|---|---|---|---|---|---|
| M1 | Kasa kapanışı formu: açılış tutarı, banknot/madeni para sayımı, nakit ve kart tutarı, gider satırları; listede sistem tutarıyla yan yana; onay/silme/düzenleme ayrı yetki | K | KISMEN | Kör nakit sayımı VAR; banknot sayımı, kart beyanı, giderler, onay YOK | 47 |
| M2 | Çok kalemli gün sonu beyanı (işletmenin kendi ödeme kalemleri), toplam açık/fazla, devreden kasa, "say ve onayla", bayat veri engeli | JG | KISMEN | Kalem listesi işletmeye göre tanımlanır | 47 |
| M3 | Gider kaydı (kategori, açıklama, tutar, belge), gün sonuna ön doldurma, ciroya oran | JG + K | YOK | Kategoriler düzenlenebilir | 47 |
| M4 | Sabit maliyetler: tedarikçi, açıklama, tutar, değişken/sabit, düzen (günlük, aylık günleri, yıllık ay+gün), belge | K | YOK | Tekrarlayan gider tanımı | 47 |
| M5 | Diğer ödemeler / tahsilatlar listesi (onay durumu) | K | YOK | — | 47 |
| M6 | Gider grafiği, kasa kapanış giderleri raporu | K | YOK | — | 47 |
| M7 | Günlük operasyon özeti (ciro, harcama, zayi, fark; gün ayrıntısı; Excel), çok şube karşılaştırması | JG | KISMEN | Harcama ve zayi sütunları | 47 |
| M8 | Eksik gün sonu takibi ve hatırlatması; gün sonu e-posta özeti | JG | YOK | — | 47 |
| M9 | Kalem kalem kasa sağlaması, "girilmemiş gün" durumu | JG | KISMEN | Toplamda karşılaştırma VAR | 47 |
| M10 | Tedarikçiler (iletişim, vergi bilgisi, etiket, güncel borç), Excel, arşiv | K | YOK | Cari kart | 48 |
| M11 | Müşteri işletmeler (kurumsal alıcı carisi) | K | YOK | Cari kart | 48 |
| M12 | Faturalar: beş tür (gelir, gider, ödeme, irsaliye, tahsilat), alıcı tipi (müşteri/şube), vade, dosya, toplamlar (ÖTV, iskonto, KDV, kargo), onay kuyruğu ve yetkileri | K | YOK | — | 48 |
| M13 | Fatura kalemleri listesi (ürün, miktar, birim, KDV, birim fiyat, toplamlar) | K | YOK | — | 48 |
| M14 | Tedarikçi ve müşteri KDV raporları | K | YOK | — | 48 |
| M15 | Ürün KDV grupları (ad, sıra, oran) | K | KISMEN | Kasa eşlemesinde KDV VAR; tanım ekranı kendi POS ile | 48 |
| M16 | Birim maliyetler: satış fiyatı, maliyet, opsiyona göre maliyet aralığı, brüt kâr, marj; yeniden hesapla | K | YOK | Stok + reçeteye bağlı | 50 |

---

## 5. Stok

| # | Madde | Kaynak | Bizde | Eksik olan / yapılacak | Faz |
|---|---|---|---|---|---|
| T1 | Depolar ("satış deposu" işareti) | K | YOK | Şube başına bir ya da çok depo | 49 |
| T2 | Stok birimleri (ad, kısaltma, çevrim oranı, birim ailesi) | K | YOK | Hazır 10 birim + özel | 49 |
| T3 | Stoklu ürün kategorileri ve ürün kartı (tip: hammadde / yarı mamul / mamul; kritik seviye; liste fiyatı; gösterim birimi; barkod) | K + JG | YOK | — | 49 |
| T4 | Stok girişi (ürün, marka, miktar, birim, depo, tedarikçi, fatura no) | K | YOK | Faturayla bağ (M12) | 49 |
| T5 | Stok durumu (kritik seviyenin altındakiler, satır içi düzeltme, Excel) | K | YOK | Sıfırlama gibi tehlikeli işlem ayrı onayla | 49 |
| T6 | Hareket defteri (alış, satış, zayi, sayım düzeltmesi, elle; tek yazım noktası) | JG | YOK | — | 49 |
| T7 | Atık / zayi kaydı (ürün, miktar, birim, depo, neden; gruplama) | K + JG | YOK | — | 49 |
| T8 | Kritik stok bildirimi (yalnız seviyenin altına geçişte) | JG + K | YOK | Bildirim tercihine yeni kategori | 49 |
| T9 | Barkod okutma (kamera + okuyucu), Excel içe/dışa aktarma | JG | YOK | — | 49 |
| T10 | Reçete: kasa/menü ürünü → hammadde + miktar + birim; opsiyon başına stok; yarı mamul reçetesi | K + JG | YOK | Mevcut ürün eşlemesi üzerine | 50 |
| T11 | Satıştan stok düşme (ayar: açık/kapalı; stok olmadan satışa izin), geriye dönük düşme, yok say | K + JG | YOK | — | 50 |
| T12 | Stok tüketim raporu (hareket türüne göre giriş, çıkış, maliyet; depo süzgeci) | K | YOK | — | 50 |
| T13 | Sayım kartı: aç, kaydet, gönder, onayla, yeniden aç; onayda düzeltme hareketi; fark tutarı | K + JG | KISMEN | Kör sayım VAR; envanter sayımı ayrı tür olur | 50 |
| T14 | Depo transferi (kaynak, hedef, ürün satırları, birim fiyat, indirim; otomatik irsaliye + fatura; gruplama) | K | YOK | — | 50 |

---

## 6. Kendi satış ekranımız (POS) — ayrı, büyük iş kolu

Kardo'nun 21 POS ayar sayfası ve satış ekranı bu başlıkta. Hepsi bizde **YOK**; modül olarak
ayrı satılır, varsayılan kapalı kalır, Faz 34'teki "kasanı değiştirmeden gel" yolunu bozmaz.

| # | Madde | Kaynak | Faz |
|---|---|---|---|
| K1 | Menü yönetimi: iki seviyeli kategori (yazıcı, tip, etiket), ürün (tip: adetli/ağırlıklı/konaklama; fiyat; paket fiyatı; KDV; fotoğraf; favori; stok kodu), kopyala, arşiv, toplu fiyat düzenleme, fiyat geçmişi, barkod etiketi, Excel | K | POS-1 |
| K2 | Ödeme yöntemleri (para üstü, çekmece, çıktı, tip), indirim türleri (yüzde/tutar), ön tanımlı notlar, ürün KDV grupları | K | POS-1 |
| K3 | Bölümler ve masalar (toplu masa, sıralama, arşiv), kroki tasarımı (ızgara boyutu, masa biçimi, sandalye) | K | POS-2 |
| K4 | Satış ekranı: masalı ve hızlı satış, adisyon, kalem, not, ödeme (bölme dahil), masa taşıma/birleştirme, ürün taşıma, tükendi yönetimi | K (ekran gezilemedi) | POS-2 |
| K5 | POS ayarları (60 anahtar): satış akışı, yazdırma, ödeme/cihaz, denetim zorunlulukları (ikram/atık/iptal/indirim/fiyat değişiminde not), cari/paket, stok/mutfak, rapor; servis ücreti (sabit/yüzde/kişi başı) | K | POS-3 |
| K6 | POS onayları: 7 işlem türü (kalem iptali, adisyon iptali, ikram, fiyat değişikliği, ödeme silme, zayi, indirim), türe göre "onay iste" + eşik tutarı, onaycılar ve hangi uygulamadan onaylayacağı, yanıtsız kalırsa SMS gecikmesi, 8 durum (bekliyor, onaylandı, reddedildi, geri çekildi, iptal, uygulandı, uygulanamadı), süzgeçli liste; kapanan adisyonun kilitlenmesi | K | POS-4 |
| K7 | Opsiyonel ürünler (kategori, ek fiyat, stok bağı), zorunlu seçim grupları (tekli/çoklu, asgari/azami), menü slotları (set menü) | K | POS-5 |
| K8 | Kampanyalar (tarih + günlük saat), happy hour (gün gün saat tablosu, ürün/kategori), süreli indirimler | K | POS-6 |
| K9 | Tanımlı cihazlar (aktivasyon kodu, 5 terminal türü, görünüm), terminaller, yazıcılar (tip, bağlantı, etiket ölçüleri), fiş şablonları (adisyon/mutfak/rapor), arka ekran görselleri, masa renkleri (bekleme süresine göre) | K | POS-7 |
| K10 | Müşteriler (veresiye carisi, eksiye düşebilir, bakiye), paket servis adresleri, telefonla sipariş, kurye atama | K | POS-8 |
| K11 | QR menü (yayın, geri bildirim, ayarlar, tıklama raporu) ve personel indirimleri (günlük puan cüzdanı, ürün puanı, personel alımı raporu) | K (içerik gezilemedi) | POS-9 |
| K12 | Çok dilli adlar (ürün, kategori, opsiyon, ödeme yöntemi; 7 dil) | K | POS-9 |
| K13 | Yazarkasa / banka POS cihazı bağlantısı, tartı | K | POS-10 (cihaz sağlayıcısı kararı gerekir) |

---

## 7. Pano, kabuk, bağlantılar ve genel

| # | Madde | Kaynak | Bizde | Eksik olan / yapılacak | Faz |
|---|---|---|---|---|---|
| G1 | Pano: satış verisi yokken de dolu görünüm; isimli "şu an içeride" kartı; "bugün geç kalanlar"; bugünün vardiyaları; haftalık personel özeti; bekleyen onaylar (satır içi onay/ret); bugünün görevleri | JG + K | KISMEN | "Bomboş" izleniminin ana kaynağı; ayrıntı `03-ekran-duzeni-pano.md` bölüm 8.1 | 51 (tasarım koluyla) |
| G2 | Pano: durum akışı (son olaylar, tür ve tarih süzgeçli tam sayfa), son faturalar kartı | K | YOK | İşlem kaydından beslenen akış | 51 |
| G3 | Pano: haftalık satış eğilimi + özet cümlesi, şube bazlı haftalık personel maliyeti, kasa verisi tazeliği, yeni dikkat türleri | JG | KISMEN | — | 51 |
| G4 | Kabuk: üst çubukta sayfa adı/kırıntı, komut paleti ve "ara veya git", kayıt araması, menü rozetleri, canlı nabız şeridi, yardım sayfası, kabuk içinde 404 | JG | KISMEN | Ayrıntı aynı dosya bölüm 8.2 | 51 |
| G5 | Ortak desenler: "dışa aktar" menüsü (Excel, CSV, PDF, yazdır), tarih ön ayarları, süzgeçlerin adreste tutulması, ortak tablo | JG + K | KISMEN | Kardo'da hemen her listede Excel, bazısında PDF var | 51 |
| G6 | Arşiv deseni: silmek yerine pasifleştir, arşivden geri al (bütün tanım listelerinde) | K | KISMEN | Bazı tanımlarda arşiv VAR; ortak hale getirilecek | sürekli |
| G7 | İşlem geçmişi ekranı (hesap yöneticisine; süzgeç, dışa aktarma) | JG + K | KISMEN | Kayıt tutuluyor, panelde ekranı yok | 54 |
| G8 | Destek talebi (tür, telefon, açıklama, dosya; talep listesi) | K | YOK | Platform paneline düşen talep | 54 |
| G9 | İşletme/fatura bilgileri (şirket tipi, vergi bilgisi, açılış-kapanış saati, logo), merkezi ayarlar ekranı | K + JG | KISMEN | Fatura profili VAR; çalışma saatleri, logo, tek ayar ekranı | 54 |
| G10 | Bildirim merkezi sayfası ("tümünü gör") | K | VAR | — | bitti |
| G11 | Telefon: yönetici ana ekranı (canlı ciro, şu an, bugün dikkat, beni bekleyenler), "durum" sekmesi | JG + K (patron uygulaması) | YOK | — | 53 |
| G12 | Yapay zekâ asistanı (izin kapsamlı soru-yanıt), kural tabanlı vardiya önerisi | JG | YOK | Ayrı ücretli modül adayı; en sonda, Onur'un kararıyla | sonra |
| B1 | Yerel kasa ajanı (kasa bilgisayarında çalışan, salt okuyan program; tek tıkla kurulum, sınama, keşif, geçmiş aktarma) | JG | YOK | Marka adaptörlü; mevcut gönderme ucuna yazar | 52 |
| B2 | Bağlantı olay günlüğü (istek/ret geçmişi), arıza kılavuzu, kuru deneme, kartta günlük kabul/ret sayacı, "koptu" ikinci eşiği, duraklatma | JG | KISMEN | "Bağlantıyı dene" VAR | 52 |
| B3 | Salt okuma anahtarları (dış programlara veri) | JG | YOK | Genel salt okuma ucu | 52 |

---

## 8. Faz planı (sıra)

Her faz: kendi dalı ve birleştirme isteği, yerel testler, modül kilidine uyum, hesaplar arası
yalıtım, `docs/asama-XX.md` + README satırı.

| Faz | Kapsam | Modül | Maddeler |
|---|---|---|---|
| 36 | Vardiya çakışma ve uyarı diyaloğu | çekirdek | P16 — **bitti** |
| 37 | Fişler: adisyon listesi + detay, şüpheli işlem bildirimi ve incelemesi, indirim raporu | Satış | S1–S3, R7 — **bitti** |
| 38 | Satış verisini derinleştirme: ek fiş alanları, kalem dökümü, ödemeler, gün defteri, şube tablosu, kuver/masa, silinen ürün, fiyat değişikliği, personel satış raporları, ürün grupları, hedef türleri, iş günü | Satış | S5–S18, S20, S22, P36 |
| 39 | Personel kartı: profil sayfası, işe giriş/çıkış, kişisel, adres, banka, acil durum, belgeler, uyarı-ikaz-teşekkür, arama | çekirdek | P1–P10 — **bitti** |
| 40 | İzin bakiyesi, izin atama, çalışma koşulları | çekirdek | P29–P32, R2 |
| 41 | Mola kuralları, fazla mesai onayı, birleşik onay kutusu, çalışma saati raporu, kod ile giriş, mola QR | çekirdek | P13–P15, P18–P27, R3 |
| 42 | Zamanlanmış bildirimler ve yönetici duyuruları | çekirdek | P17, P28, P38 |
| 43 | Görevleri derinleştirme: planlama tipleri, rol ataması, acil görev, şablonlar, madde fotoğrafı, değerlendirme, raporlar | çekirdek | P39–P44, R4 |
| 44 | Operasyon denetimi | çekirdek | P45, R5 |
| 45 | Belge ve sözleşme onayı (web + telefon) | çekirdek | P46 — **bitti** |
| 46 | Personel ödemeleri, tahmini maaş, PDF çıktıları | çekirdek (ücret izni) | P33–P35, R1 |
| 47 | Gider ve kasa kapanışı: gider, sabit maliyet, diğer ödeme, çok kalemli gün sonu, grafik ve raporlar, elle ciro | yeni: Gider ve Muhasebe | M1–M9, S21, R10, R11 — **bitti** |
| 48 | Cari ve fatura: tedarikçi, müşteri işletme, fatura, kalem, KDV raporları | Gider ve Muhasebe | M10–M15, R12 |
| 49 | Stok 1: depo, birim, ürün kartı, giriş, durum, hareket, atık, kritik stok, barkod, Excel | yeni: Stok | T1–T9 |
| 50 | Stok 2: reçete, satıştan düşme, tüketim, birim maliyet, onaylı sayım, depo transferi | Stok | T10–T14, M16, R13–R15 |
| 51 | Pano ve kabuk derinliği (tasarım koluyla ortak; o kol yürütüyorsa burada yalnızca veri uçları) | çekirdek | G1–G6 |
| 52 | Yerel kasa ajanı, bağlantı günlüğü, arıza kılavuzu | Kasa bağlantı merkezi | B1–B3, R16 |
| 53 | Telefonda yönetici ekranları | çekirdek | P49, P50, G11 |
| 54 | Kişiye özel izin, işlem geçmişi, destek talebi, ayarlar ekranı, İK karnesi | çekirdek | P12, P47, G7–G9 |
| POS-1…10 | Kendi satış ekranı (bölüm 6'daki sırayla) | yeni: Satış Ekranı | K1–K13, R8, R17, P37, P48, S19 |

Sıranın gerekçesi: 37–38 mevcut satış modülünü Kardo'nun muhasebe ve rapor derinliğine
getirir (kendi POS gerektirmez). 39–46 insan kaynakları çekirdeğini hem Kardo'nun personel
kartı düzeyine hem JustGıda'nın izin, fazla mesai ve onay derinliğine çıkarır. 47–50 iki yeni
modülü (gider-muhasebe, stok) kurar. Kendi POS en büyük iş olduğu için ayrı kolda en sona
kalır; POS onayları ve adisyon kilidi (ilk dört hedeften biri) POS-4'te gelir.

---

## 9. Alınmayacaklar (JustGıda'ya özel) ve nedenleri

- Tek paket platformu ve belirli yemek kartı markaları için sabit sütunlar → yerine işletmenin
  tanımladığı ödeme kalemleri ve kanal eşlemesi.
- Sabit işletme adı süzgeçleri, koda gömülü varsayılanlar (ücretli izin türü, 6 gün / 9 saat),
  marka varsayılanları, sabit saat dilimi → bizde ayar.
- Dış QR menü ve rezervasyon sistemine köprüler (tek işletmeye sabitli) → QR menü kendi POS
  kolunda sıfırdan; rezervasyon listede yok (Kardo'da da yok).
- Ham tablo düzenleyici ("veri yöneticisi"), ölçüm ucu, sunucu betikleri → ürün özelliği değil.
- Dosya tabanlı işletme politikası, bütün işletmelere ortak roller ve çapraz "hepsini gör" izni →
  bizde hesap bazlı rol ve kapsam.
- Belirli kasa markasının tablo/kolon adları → yerel ajan marka adaptörlü yazılır.
- Gıdaya sabit alanlar (hijyen belgesi, sabit yaş sınırı) → genel "belge türü" olarak alınır.

---

## 10. Canlıda bakılması gerekenler (kaynaklarda görünmeyen; tahmin edilmedi)

Kardo paneli:
1. Satış ekranı (masalar, adisyon, ödeme, bölme, taşıma): bağlantı oturum açtığı için açılmadı.
   Kendi POS koluna başlamadan önce Onur'un bir demo/boş hesapta göstermesi gerekir.
2. QR Menü'nün dört alt sayfası: modül o hesapta kapalı.
3. Kardo'nun "yeni panel"i: geçiş düğmesine basılmadı; envanter mevcut panelin kaydıdır.
4. Kayda bağlı ekranlar: cari detayları, fatura detayı ve onay penceresi, fatura kalemi ekleme
   adımı, kasa kapanışı detayı, stoklu ürün detayı, sayım kartı doldurma, stok durumu düzenleme
   modu, kampanya kural adımı, fiş şablonu düzenleyicisi, POS onay talebi satırı, set menü
   bileşenleri, hedef/görev/denetim sonuç ekranları, personel hareket detayı.
5. Kaydet/Sil/Onayla sonrası davranışlar (doğrulama kuralları, hata iletileri).
6. Personel kartındaki "Kişisel Raporlar" ve "Uyarı - İkaz - Teşekkür" sekmelerinin içeriği.

Kardo telefon uygulamaları (personel ve patron): bu gezinti yalnızca web panelini kapsıyor.
Uygulama incelemesinin raporu Onur'un bilgisayarında; ortak klasörde yok. Belge imzası (P46),
şüpheli işlem bildirimi (S2) ve telefondan POS onayı (K6) o rapordaki yetenek adlarına
dayanıyor; ekran ayrıntıları için rapor ortak klasöre konursa bu liste güncellenir.

JustGıda: yalnızca kod okundu, canlı sistem açılmadı. Tasarım çizimleri (`.design`), bazı mobil
ekran içleri ve hava durumu kartı okunmadı; liste bunlara dayanmıyor.

---

## 11. Not: JustGıda deposunda düz metin gizli bilgi

İnceleme sırasında değerleri kopyalanmadan şu dosyalarda gerçek görünen anahtarlar görüldü:
`backend/.env.production` (sürüm denetiminde), `mobile/google-services.json`,
`frontend/.env.production`. Depo özel olsa da bu anahtarların yenilenmesi ve dosyanın sürüm
denetiminden çıkarılması Onur'a önerilir (eski sisteme dokunulmadı).
