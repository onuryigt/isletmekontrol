# Cila 3a: Genel bakış

Genel bakış, yöneticinin günü açtığında ilk baktığı ekran. Bu adımda
"Sakin operasyon" tasarım diliyle baştan kuruldu.

## Ekranda ne var

- **Ciro kartı:** günün net cirosu büyük rakamla, geçen haftanın aynı
  saatine göre fark, dün ve geçen hafta aynı saatteki tutarlar.
- **Hedef:** hedefe ilerleme çubuğu ve üzerinde "bu saatte olması gereken"
  çizgisi. Durum rozeti: Önde (beklenenin %5 üstü), Yolunda (±%5),
  Geride. Geçmiş günde: Hedef tuttu / Hedefin altında.
- **Saatlere göre ciro:** bugün çubuk, geçen hafta aynı gün ince çizgi.
  Üzerine gelince o saatin iki tutarı, "Tabloyu göster" ile tablo.
  Süren saat soluk çizilir, gelecek saatler boştur.
- **Dikkat isteyenler:** en fazla 8 satır, önce kritikler. Kasa sayım
  açığı, hedefin gerisinde kalan şube, satış gelmeyen kasa, kimseye
  verilmemiş açık vardiya (48 saat içinde), çıkış yapmamış kişi (14 saati
  geçen), mola sınırını aşan kişi, onay bekleyen vardiya talebi ve izinler.
  Her satır ne olduğunu, nerede olduğunu ve ne kadar olduğunu söyler ve
  ilgili sayfaya götürür. Liste boşsa "Şu an bakmanız gereken bir şey
  yok." Satış ve ücret göremeyen yönetici bu kartı tek başına görür.
- **Kutular:** fiş, ortalama sepet, personel maliyetinin ciroya oranı,
  şu an içeride olanlar ve moladakiler.
- **Şubeler:** 8 şubeye kadar ciroya göre sıralı kartlar (ciro, düne göre
  fark, hedef durumu, personel oranı); daha fazlasında sade tablo.

Geçmiş bir gün seçilince "şu an" bilgileri (dikkat listesi, içeridekiler)
gizlenir.

## Sunucu

- `GET /overview/daily` artık `sales.hourly` (24 saatlik bugün ve geçen
  hafta dizisi, süren saat) ve hedefte `expectedNow` (şubenin saatlik
  satış profiline göre bu saate kadar beklenen ciro) döndürür.
- Yeni `GET /overview/today?branchId=`: `presence` (içeride, molada) ve
  `attention` (yapılandırılmış satırlar). Cümleleri web kurar; para ve saat
  cihazın biçimiyle yazılır. Her bölüm kendi yetkisine bakar:
  ATTENDANCE_VIEW, SALES_VIEW, SHIFT_MANAGE, ATTENDANCE_MANAGE,
  COUNT_MANAGE, LEAVE_APPROVE. Kendi kaydını gören (OWN) kişi ve personel
  boş liste alır; başka hesabın şubesi 404.

## Testler

- API: `test/overview-today.e2e-spec.ts` (8), `src/overview/attention.spec.ts` (5).
  Bütün API: 785 test geçti.
- Web: `overview.test.tsx` 16 test (hedef durumu, grafik aralığı, dikkat
  cümleleri, tooltip ve tablo, boş liste, 9 şubede tablo, geçmiş gün,
  yetkisiz yönetici). Bütün web: 292 test geçti, derleme temiz.

## C3b — Personel ekranları

- **Giriş-çıkış:** üstte dört kutucuk (şu an içeride, molada, çıkış yapmamış, aralıktaki net çalışma). Durumlar renk değil rozet + metin: İçeride, Molada, Uzun mola, Çıkış yok. 14 saatten uzun açık kayıt "çıkış yapılmamış" sayılır (`isForgotten`).
- **Puantaj:** ay özeti dört kutucukta; hücre renkleri tasarım belirteçlerinden (kritik/vurgu/dikkat yumuşak tonları), MUI hazır renkleri yok.
- **Gün sonu sayım:** kutucuklar + rozetler (Tutarlı, N kalemde fark, Geçersiz); fark renkleri belirteçlerden.
- **Satışlar:** KPI'lar `StatTile`, değişim yönü iyi/kötü tonunda; birden fazla gün varsa "Günlere göre net ciro" çubuk grafiği (yeni `BarChart`, üzerine gelince tutar ve fiş sayısı).
- **Vardiya planı:** vardiyalar sol şeritli bloklar (müsaitlik uyarısı kritik şerit + simge, açık talep dikkat şeridi), bugünün sütunu işaretli (`aria-current="date"`), altta "Günlük toplam" satırı (kişi · saat).
- **Kişiler:** avatar renkleri belirteçlerden, "Pasif" rozeti.

## C3c — Boş, yükleniyor ve hata durumları; personel uygulamasında dokunma alanı

- **Yükleniyor:** dönen çember yerine içeriğin iskeleti (`Loading`, `rows`). İlk 300 ms görünmez, hızlı açılan ekranda yanıp sönme olmaz; hareket azaltma tercihinde animasyon yok. `role="status"` ve etiket korunur.
- **Hata:** `ErrorAlert` hata bir sorgudan geliyorsa (aynı hata nesnesini taşıyan etkin sorgu varsa) "Tekrar dene" düğmesi gösterir ve yalnızca o sorguyu yeniler. Kayıt/gönderme hatalarında düğme çıkmaz; yeniden denemek işi ikinci kez göndermek olurdu. İstenirse `onRetry` verilir.
- **Metinler:** sunucuya hiç ulaşılamazsa "Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edip tekrar deneyin." 500/502/503/504 için Türkçe açıklama; NestJS'in İngilizce "Internal server error" gibi metinleri artık ekrana çıkmaz. Sunucunun bilerek verdiği Türkçe 503 açıklamaları (ödeme, SMS sınırı) korunur.
- **Boş durum:** kesik çizgili kutu yerine sakin yüzey (`surface2`), isteğe bağlı simge, başlık + açıklama + ilk adım.
- **Personel uygulaması:** kökte `touchTargetsSx` (design/touch.ts): düğme, seçim düğmesi, liste satırı, sekme, simge düğmesi, onay kutusu en az 44 px. `&&` ile temanın küçük düğme yüksekliğinden (30 px) güçlü. Bağlantı koptuğunda üstte "İnternet bağlantısı yok…" şeridi (`OfflineBanner`).

## Görünüm düğmesi (tema seçici)

Açık / koyu / cihaz ayarı seçimi daha önce yalnızca kullanıcı menüsünün içindeydi
ve fark edilmiyordu. Artık üst çubukta her zaman görünen bir düğme var:
yönetici panelinde bildirim zilinin yanında, personel ana ekranında ve personelin
bütün alt ekranlarının üst çubuğunda. Simge seçili görünümü gösterir (güneş, ay,
otomatik); dokununca üç seçenekli menü açılır. Seçim cihazda saklanır, varsayılan
cihazın ayarıdır. Kullanıcı menüsündeki seçici de yerinde duruyor.
