# 51. aşama: pano, kabuk, rehberler ve yenilikler

Panelin girişi dönem seçen bir panoya, üst çubuk "ara veya git" komut
paletine, yardım menüsüne ve canlı duruma kavuşur. Her ekran için kısa bir
tur, bütün turların ve kurulum adımlarının toplandığı rehberler sayfası,
yönetim panelinden yazılan yenilik notları ve bu notların okunduğu yenilikler
sayfası eklenir. Listelerde kullanılacak ortak dışa aktarma, tarih aralığı,
adreste süzgeç ve arşiv desenleri `docs/ortak-desenler.md` içinde anlatılır.

Yeni modül yoktur; hepsi çekirdektir. Göç: `20270127000000_guides_release_notes`.

## Eşleme satırları

| Satır | Ne yapıldı |
| --- | --- |
| 26 Anasayfa dönem görünümü | Genel bakışın başında dönem bölümü: Bugün, Dün, Bu hafta, Geçen hafta, Bu ay, Geçen ay ve en fazla 92 günlük özel aralık; seçim adreste (`?donem=&bas=&bit=&sube=`) tutulur, bütün kartlara uygulanır ve önceki eşit uzunluktaki dönemle karşılaştırılır. |
| 38 Rehberler | `/panel/rehberler`: önce kurulum adımları (hesap sahibine), sonra bölümlere göre sayfa turları ve durumları; Başlat, Devam et (kalınan adımdan), Yeniden izle; "Sayfalarda tur öner" anahtarı; ilerlemeyi sıfırlama. |
| 41 Yenilikler | `/panel/yenilikler`: arama, tür, kapsam (panel ya da API), modül ve "yalnız okunmamış" süzgeçleri adreste; okunmamış işareti; hesabın açık modüllerine ve izinlerine uyan notlar öne çıkar; "Dene" bağlantısı; tümünü okundu say. Menüde "N yeni" rozeti. |
| 42 Yenilik detayı | `/panel/yenilikler/:slug`: açılınca okundu sayılır; uyumsuz API değişikliğinde yürürlük tarihi açık cümleyle yazılır; önceki ve sonraki not bağlantıları. |
| 297 API yenilikleri | Aynı kayıt, kapsamı API: `GET /release-notes?scope=API`; "API ve dış bağlantılar" sayfasında (52. aşama) "Yenilikler" sekmesi. |

## Pano (G1-G3)

Kartlar `apps/web/src/pages/panel/pano/` altında yeni dosyalardadır;
`OverviewPage.tsx` dosyasına yalnızca bir içe aktarma ve tek satırlık
`<PanoSection />` bağı eklendi. Her kart kendi ucunu çağırır; uç yoksa (eski
sunucu, yetki yok, modül kapalı: 404/403) kart sessizce gizlenir.

- **Satış:** dönem net satışı (önceki döneme göre değişim; bugün içeren
  dönemde önceki dönemin aynı saatine kadarki satışla karşılaştırılır), fiş
  sayısı, sepet ortalaması, günlere göre çubuk grafik, birden çok şube varsa
  şube tablosu.
- **Personel maliyeti:** dönemin şube bazlı maliyeti, dakika, satışa oranı ve
  önceki dönem; ücreti girilmemiş kişiler uyarısı.
- **Haftalık eğilim:** son 8 hafta ve süren hafta, en iyi ve en kötü hafta,
  dört haftalık değişim, en çok yükselen ve düşen şube; tek cümlelik özet.
- **Kasa verisi tazeliği:** her satış kaynağının son veri zamanı ve durumu
  (güncel, gecikmeli, veri gelmiyor, hiç gelmedi, bağlantı hatası). Kaynağa
  uyarı süresi girilmemişse 24 saat kabul edilir.
- **Stok nabzı** (Stok modülü ve `STOCK_VIEW`) ve **son faturalar** (cari
  okuma yetkileri): kritik altı ürünler, onay bekleyen ve vadesi geçen
  faturalar. Var olan uçları kullanır.
- **Durum akışı:** son 8 işlem ve tam sayfa `/panel/akis` (tür, tarih
  aralığı, şube, "yalnız benim" süzgeçleri; "Daha eskileri yükle"; dışa
  aktarma). Ayrı tablo açılmaz, `AuditLog` okunur; her eylem türü bir izne ve
  varsa `meta.branchId` ile şube kapsamına bağlanır, yetkisi yetmeyen satır
  gösterilmez. Hesap sahibi her şeyi görür.
- **Kısayollar:** kişinin yetkisi ve açık modüllerine göre en fazla 8 sayfa.
- **Yeni dikkat türleri:** `STOCK_CRITICAL`, `INVOICE_OVERDUE`,
  `INVOICE_AWAITING`, `POS_STALE`. Ek kaynaklardan biri hata verirse diğer
  dikkat maddeleri yine gelir.

Uçlar: `GET /overview/period?preset=&from=&to=&branchId=`,
`GET /overview/freshness`, `GET /overview/pulse`, `GET /overview/activity`.

## Kabuk (G4)

- **Konum satırı:** geniş ekranda üst çubukta grup, sayfa ve (ayrıntı
  sayfalarında) kayıt türü.
- **Komut paleti:** Ctrl+K (Mac'te Cmd+K) ya da üst çubuktaki arama düğmesi.
  Sayfalar (Türkçe harf duyarsız, eş anlamlılarla: "pdks" giriş-çıkışı,
  "personel" kişileri bulur), ayarlar, kayıtlar ve eylemler (bu sayfanın
  turu, rehberler, yenilikler, yardım). Ok tuşları ve Enter ile kullanılır.
- **Kayıt araması:** `GET /search?q=` en az 2 harf; kişi, işletme, şube,
  görev, fiş no; modül açıksa cari, fatura ve stok kartı. Her sonuç izin ve
  şube kapsamıyla süzülür; tür başına en fazla 8 sonuç; kullanıcı başına
  dakikada 120 istek. Yazıldığı gibi bulunmayan ad, en az 4 harfte tek harf
  yanlışıyla (yanlış, eksik, fazla ya da yer değiştirmiş) bir kez daha
  aranır; 8 harften kısa yazım sözcüğün tamamını tutmalıdır.
- **Canlı durum şeridi:** içerideki kişi, bugünkü ciro, son satış ve bekleyen
  onaylar (sekme sekme, onay kutusuna bağlantılı). Dakikada bir yenilenir;
  hiçbir veri yoksa görünmez.
- **Menü rozetleri:** okunmamış yenilik sayısı ("N yeni").
- **Yardım menüsü:** bu sayfanın turu, rehberler, yenilikler, yardım ve
  klavye kısayolları.
- **Yardım sayfası** `/panel/yardim`: sık sorulan sorular (aranabilir,
  yetkiye göre bağlantılı), rehberler, yenilikler ve destek kartı.
- **Kabuk içinde 404:** panel altında bilinmeyen adres menü ve üst çubuk
  yerinde kalarak "Sayfa bulunamadı" gösterir.

## Rehber turları (N10)

- 15 tur: kabuk, genel bakış, kişiler, vardiya, giriş-çıkış, izinler,
  görevler, puantaj, onaylar, satışlar, fişler, faturalar, stok durumu,
  denetimler, roller. Yalnızca kişinin açabildiği sayfaların turu listelenir
  ve önerilir.
- Balon: "Adım x / n", Geri, İleri / Bitir, **Sonra hatırlat** (bir gün sonra
  yeniden önerilir), **Bir daha gösterme**, kapat (atlandı). Esc, sol ve sağ
  ok tuşları çalışır. İşaret edilen öğe bulunamazsa balon ortada çıkar.
- Bir sayfaya ilk gelişte sağ altta "Kısa bir tur ister misiniz?" kutusu
  çıkar; tamamlanan, atlanan ve "bir daha gösterme" denen tur önerilmez,
  ertelenen tur süresi dolunca yeniden önerilir.
- İlerleme kullanıcıya özeldir (`guide_progress`: hesap, kullanıcı, tur
  anahtarı, durum, adım, hatırlatma ve tamamlanma zamanı). `*` anahtarı bütün
  önerileri kapatır. Uçlar: `GET /guides/progress`,
  `PUT /guides/progress/:key`, `DELETE /guides/progress/:key`,
  `DELETE /guides/progress`.

## Yenilikler (N11)

- Notlar platforma aittir (`release_notes`, hesap kimliği yok); okundu
  işareti hesaba ve kullanıcıya aittir (`release_note_reads`, RLS ile).
  Uygulama rolü notları yalnızca okuyabilir ve yalnızca yayınlanmış, arşivde
  olmayan notları görür.
- Yönetim panelinde `/yonetim/yenilikler`: durum sekmeleri (taslak,
  zamanlandı, yayında, arşivde), arama, yazma ve düzenleme (başlık, özet,
  metin, adres parçası, ilgili sayfa, modül, gereken izin, kapsam, bildirim,
  uyumsuz değişiklik ve yürürlük tarihi). Destek rolü taslak yazar; yayınlama,
  taslağa alma, arşivleme ve silme yönetici rolündedir. Her işlem platform
  işlem kaydına yazılır.
- Yayın anı ileri tarihli olabilir; not o ana kadar hesaplara görünmez.
- **Bildirim:** "Yayınlanınca bildirim gönder" işaretli not, hemen
  yayınlandığında ilgili izni olan kişilere bir kez "Yenilikler"
  kategorisinde bildirim olarak gider; ileri tarihli yayında gönderilmez
  (menüdeki rozet yayın anında kendiliğinden çıkar). **Uyumsuz API
  değişikliği** yayın komutuyla hemen, yalnızca hesap sahiplerine, "Hesap"
  kategorisinde (kapatılamaz, e-posta dahil) bir kez gider. Bildirim gittikten
  sonra not taslağa alınamaz ve yürürlük tarihi öne çekilemez.
- Hesap uçları: `GET /release-notes`, `GET /release-notes/unread-count`,
  `GET /release-notes/:slug`, `POST /release-notes/:id/read`,
  `POST /release-notes/read-all`. Platform uçları
  `/platform/release-notes` altında.
- Göçle 8 örnek not yüklenir (bu aşamanın özellikleri).

## İkinci inen bağlar

- **52 ile (bağlandı):** `/panel/ayarlar/api?sekme=yenilikler` sekmesi API
  kapsamındaki notları ve yaklaşan uyumsuz değişikliği gösterir. Uyumsuz API
  değişikliği bildirimi (e-posta dahil) yalnızca geçerli (iptal edilmemiş,
  arşivde olmayan, süresi dolmamış) en az bir API anahtarı olan hesapların
  sahiplerine gider. Panel kapsamlı uyumsuz değişiklik bütün hesap
  sahiplerine gider.
- **54 ile (bağlandı, 54. aşamada):** komut paleti ayar sonuçlarını
  `settingsIndex.ts` dizininden okur; yardım sayfasındaki destek kartı ve
  yardım menüsü destek talebi açar (`docs/asama-54.md`).
- **56 ile (bekliyor):** asistan düğmesi üst çubukta arama ve yardım
  düğmelerinin yanına oturur (`PanelLayout.tsx` araç çubuğu).

## Kararlar ve varsayılanlar

- Dönem hazırları: bugün, dün, bu hafta, geçen hafta, bu ay, geçen ay ve
  özel aralık (en fazla 92 gün, bugünden ileri seçilemez). Hafta pazartesi
  başlar, saat dilimi işletmeninkidir.
- Bugünü içeren dönem, önceki dönemin aynı saatine kadarki verisiyle
  karşılaştırılır.
- Kasa tazeliğinde uyarı süresi girilmemiş kaynak için 24 saat.
- Tur ertelemesi varsayılan 1 gün, en fazla 30 gün.
- Tek bir turun ilerlemesi silinmek istendiğinde kayıt yoksa 404 döner (başka
  hesabın ya da kullanıcının kaydı hiçbir durumda değişmez).
- Kayıt araması `ILIKE` ile, en az 2 harf, tür başına 8 sonuç.
- Komut paleti ayarlar dizinini kendi küçük listesinden kurar; 54. aşamanın
  `settingsIndex.ts` dosyası gelince ona bağlanır.
- Yardım sayfasındaki destek kartı, 54. aşamanın destek talebi sayfası
  gelene kadar talep düğmesi yerine kısa bir yönlendirme cümlesi gösterir;
  sayfa gelince `HelpPage.tsx` içindeki `SUPPORT_PATH` sabitine adresi
  yazmak yeterlidir.
- Testlerde bilinmeyen uçlar 404 döndüğü için yeni kabuk parçaları 404/403'te
  sessizce gizlenir; konum satırı yalnızca geniş ekranda çizilir.
- Ortak desenler bu aşamada yeni sayfalarda (durum akışı, yenilikler, pano)
  kullanıldı. Var olan listelerin (kişiler, görevler, izinler, puantaj,
  roller ve diğerleri) bu desenlere taşınması sonraki işlerdendir; tasarım
  koluna ait sayfalara dokunulmadı.

## Kardo'da görülemedi

Kardo'da görülemedi: tur ilerlemesinin kullanıcı başına saklanması, "sonra
hatırlat" süresi, uyumsuz API değişikliğinin hesap sahiplerine önceden
duyurulması ve kasa verisi tazelik kartı. Bunlar bu projenin kararlarıdır.

## Demo verisi önerileri

Demo dosyaları tasarım koluna aittir; bu aşamada dokunulmadı. Önerilen ekler:

- Demo hesabında bir kullanıcı için `guide_progress`: kabuk turu tamam,
  kişiler turu 2. adımda yarım, vardiya turu ertelenmiş.
- İki okunmuş, bir okunmamış yenilik işareti.
- Durum akışında son 7 güne yayılmış 20-30 işlem kaydı (izin onayı, vardiya
  yayını, görev tamamlama, fatura onayı).
- Bir satış kaynağı için 3 saat önceki son veri ve 60 dakikalık uyarı süresi
  (kartta "Gecikmeli" görünsün).

## Testler

- API: `test/phase51.e2e-spec.ts` (pano dönemi, tazelik, nabız, durum akışı,
  arama ve kapsamı, rehber ilerlemesi, yenilikler, platform yetkileri, ileri
  tarihli yayın, uyumsuz değişiklik bildirimi, RLS ve hesaplar arası
  yalıtım), birim testleri `period-range.spec.ts`, `activity.spec.ts`,
  `attention.spec.ts`, `search.spec.ts`, `guides.spec.ts`,
  `release-notes.spec.ts`.
- Web: `src/pages/panel/phase51.test.tsx`, `src/lib/phase51.test.ts`,
  `src/components/table/table.test.tsx`,
  `src/pages/platform/releaseNotesAdmin.test.tsx`.
