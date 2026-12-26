# 54. aşama: hesap, kişiye özel izin, işlem geçmişi, destek, ayarlar, İK karnesi

Dördüncü dalganın en büyük paketi. Final listedeki N13, G9, P12, G7, G8 ve P47
maddelerini kapatır; site şeması eşleştirmesindeki şu satırlar "var" olur:

| Eşleşme satırı | Ne yapıldı |
| --- | --- |
| 44 Ayarlar | `/panel/ayarlar`: tek giriş, on sekme, arama, her ayarın yanında hangi düzeyi etkilediği, sayılar, son ayar değişiklikleri |
| 45 Hesap > Profil | `/panel/hesabim` (personelde `/m/hesabim`): ad soyad, telefon (var olan doğrulamayla), e-posta durumu, üyelikler |
| 46 Hesap > E-posta ve Şifre | Parola değiştirme (mevcut parolayla), e-posta değiştirme (yeni adrese onay bağlantısı, eski adrese bilgi), açık oturumlar ve cihazlar, güvenlik olayları |
| 283 İşletme Bilgileri | Şirket türü, adres, il, ilçe, telefon, iletişim e-postası; logo yükle ve kaldır; şube başına haftalık çalışma saatleri |
| 284 İşletme Ayarları (tek ayar ekranı kısmı) | Dağınık ayar sayfaları ayarlar merkezinde dizinlenir ve aranır; sayfalar yerinde kalır |

Pencere açıkları: "Yeni Destek Talebi" ve yardım penceresindeki destek bağlantısı
(kullanıcı menüsünde "Destek talebi aç", açık olan sayfayla birlikte).
Kayıt türleri: destek talebi (yeni), işletme bilgileri (tamamlandı).

Kardo'nun destek talebi detay sayfası ve hesap güvenliği ekranları
Kardo'da görülemedi; bu ekranlar kendi tasarımımızla yapıldı.

## Yetkiler

İki yeni izin:

- `AUDIT_VIEW` (yalnız hesap kapsamı): işlem geçmişi. Hesap Sahibi ve İşletme
  Yöneticisi şablonu; göç bu şablondan gelen var olan rollere de ekler.
- `SUPPORT_CREATE`: destek talebi açma ve yazışma. Hesap Sahibi (hesap),
  İşletme Yöneticisi (işletme), Şube Müdürü (şube). Göçle var olan rollere de
  eklendi.

Diğerleri var olan izinlerle:

- Kişiye özel izin istisnası: görmek `MEMBER_VIEW`, yazmak `ROLE_MANAGE` ve
  `MEMBER_MANAGE`; hesap geneli liste `ROLE_VIEW`.
- İK karnesi: `REPORT_VIEW` ve `PERSONNEL_VIEW`; ağırlık ayarı
  `BUSINESS_UPDATE`. Çalışan kendi karnesini yalnız işletme açarsa görür.
- Logo ve işletme bilgileri `BUSINESS_UPDATE`; çalışma saatleri
  `BRANCH_UPDATE` (görmek `BRANCH_VIEW`).
- Hesabım, oturumlar ve e-posta değişikliği kişinin kendisine aittir; hesap
  seçmeden çalışır.

## Uçlar

| Uç | Açıklama |
| --- | --- |
| `GET /me/account` | Profil, üyelikler, bekleyen e-posta değişikliği, parola tarihi, açık oturum sayısı |
| `PUT /me/profile` | Ad soyad |
| `POST /me/password` | Mevcut parolayla yeni parola; bütün oturumlar kapanır, bu cihaz için yeni jeton döner (`accessToken`, `closedSessions`) |
| `POST /me/email-change`, `DELETE /me/email-change` | Mevcut parolayla yeni adres ister ya da bekleyen isteği iptal eder |
| `POST /auth/email-change/confirm` | Bağlantıdaki anahtarla değişikliği tamamlar (oturum gerekmez) |
| `GET /me/sessions`, `DELETE /me/sessions/:id`, `POST /me/sessions/revoke-others` | Açık oturumlar ve cihazlar; tekli ya da "diğerlerini kapat" |
| `GET /me/security-events` | Son 50 güvenlik olayı |
| `POST /auth/logout` | Bu oturumu sunucuda kapatır |
| `GET /settings/overview` | Ayarlar merkezi için sayılar (yalnız görme izni olanlar), modüller, son ayar değişiklikleri, şubelerin saat ve kesim durumu |
| `GET/POST/DELETE /businesses/:id/logo` | Logo (çok parçalı `file`); oturumla indirilir |
| `GET/PUT /branches/:id/working-hours` | Gün gün açılış, kapanış, kapalı gün; kesim saati önerisi |
| `GET /permission-overrides`, `GET /members/:id/permission-overrides` | Hesap geneli ve kişi başına istisnalar |
| `PUT/DELETE /members/:id/permission-overrides/:permission` | İstisna ekle, değiştir, kaldır (`effect`, `scope`, `expiresAt`, `note`, `confirmSensitive`) |
| `GET /audit-trail`, `/audit-trail/facets`, `/audit-trail/export` | Süzgeçli liste (imleçle sayfalama), süzgeç seçenekleri, CSV ya da Excel (en çok 5000 satır) |
| `GET/POST /support/tickets`, `GET /support/tickets/:id`, `POST /support/tickets/:id/messages`, `POST /support/tickets/:id/close`, `GET /support/attachments/:id` | Destek talepleri ve yazışma |
| `POST /support/inbound-email` | E-postayla gelen yanıt (varsayılan kapalı, 404) |
| `GET /platform/support/tickets`, `/:id`, `POST /:id/reply`, `POST /:id/status`, `GET /:id/attachments/:aid` | Yönetici panelindeki destek kutusu (yönetici oturumuyla) |
| `GET /hr-score`, `GET /hr-score/me`, `GET/PUT /hr-score/settings` | İK karnesi (JSON, `format=xlsx` ya da `pdf`), çalışanın kendi karnesi, ağırlıklar |

## Ekranlar

- **Hesabım** (`/panel/hesabim`, kullanıcı menüsünden; personelde `/m/hesabim`):
  Profil ve Güvenlik sekmeleri. Parola değişince bu cihaz yeni jetonla devam
  eder, ekran yeniden yüklenmez; kaç oturumun kapandığı yazılır. Oturum
  kapatma ve "Diğer oturumları kapat" onay penceresiyle.
- **E-posta değişikliği onayı** (`/eposta-degistir#anahtar`): bağlantıyı
  açmak adresi değiştirmez, kişi "Adresimi değiştir" düğmesine basar.
- **Ayarlar** (`/panel/ayarlar`): sekmeler adreste (`?sekme=`), arama da
  (`?ara=`). Arama Türkçe harflerden bağımsızdır; başlıkta geçen öne gelir.
  Çalışma saatleri kartı şubeleri listeler ve saatleri yerinde açar.
- **İşletmeler**: kartta logo ve iletişim satırı; logo düğmesi; formda yeni
  alanlar. **Şubeler**: "çalışma saatleri" düğmesi.
- **Kişi kartı**: "İzin istisnaları" (hesap sahibine ve kendine görünmez) ve
  "İK karnesi" sekmeleri. **Roller**: istisnası olan kişilerin yanında
  "(istisna)"; karşılaştırma tablosunda izin başına istisna sayısı ve
  istisnası olan kişiler listesi.
- **İşlem geçmişi** (`/panel/islem-gecmisi`): kişi, eylem (tek tek ya da
  grup), kayıt türü, şube, tarih ve metin süzgeci adreste; kayda geçiş;
  "Daha eski kayıtlar"; Excel ve CSV.
- **Destek talepleri** (`/panel/destek`, `/panel/destek/:id`): talep açma
  (tür, konu, telefon, açıklama, dosya), süren, kapanan ve hepsi sekmeleri,
  yazışma, kapatma. Yanıt gelince bildirim (zilde talebi açar) ve e-posta.
- **Yönetici paneli > Destek** (`/yonetim/destek`): yanıt bekleyen ve acil
  sayıları, durum ve metin süzgeci, yazışma, yanıt, kapat ve yeniden aç.
- **İK karnesi** (`/panel/ik-karnesi`): işletme, şube, dönem (bu ay, geçen ay,
  son 30 ve 90 gün, tarih seç); dönemin en iyisi; ölçüt ölçüt tablo; Excel ve
  PDF; "Ağırlıklar" penceresi. Personelde `/m/karnem`.

## Kararlar ve varsayımlar

Plan sorulmadan şu varsayılanlarla uygulandı:

### Hesap ve oturum (N13)

- Her girişte bir oturum satırı açılır; jetona oturum kimliği (`sid`) eklenir.
  Oturum kimliği olmayan eski jetonlar süreleri dolana kadar geçerli kalır;
  Oturumlar sayfası bunu söyler.
- Son etkinlik en çok 5 dakikada bir yazılır (her istekte yazma yükü olmasın).
- Parola değişince ve parola sıfırlanınca bütün oturumlar kapanır; parolayı
  değiştiren cihaz yeni bir oturum ve jeton alır. Var olan `passwordChangedAt`
  denetimi korunur.
- Kullanıcı düzeyindeki tablolar (`user_sessions`, `email_change_requests`,
  `user_security_events`) hesaba bağlı değildir; RLS `app.user_id` ile kişinin
  kendi satırlarına sınırlıdır. Kişisel veri dışa aktarımına eklenir, hesap
  silinince kişiyle birlikte silinir.
- E-posta değişikliği: anahtar kişi kimliğini içerir; onaylanana kadar eski
  adres geçerli; saatte en çok 3 istek, 24 saat geçerli, en çok 5 deneme. Eski
  adrese hem istekte hem değişiklikte bilgi gider. Onay sayfası bağlantıyı
  açınca değil, düğmeye basınca değiştirir (e-posta programlarının bağlantıyı
  önceden açması bir şey değiştirmesin).
- Çıkış yapınca sunucudaki oturum da kapatılır; ağ yoksa yerel çıkış yine
  olur. Sunucu 401 dediğinde yalnız yerel oturum silinir.
- Parola ve e-posta değişikliğindeki yeniden doğrulama 15 dakikada en çok 5
  hatalı mevcut parola denemesine izin verir (iki işlem birlikte sayılır);
  sınır aşılınca doğru parola da 15 dakika beklenir. Ele geçirilmiş bir
  jetonla parola tahmin edilmesin diye. Hatalı denemeler güvenlik olaylarında
  görünür.
- Profil fotoğrafı 53. aşamanın ucuna bağlıdır; 53 bu aşamadan sonra indi ve
  Hesabım'ın Profil sekmesine fotoğraf kartını ekledi (`docs/asama-53.md`).

### Ayarlar ve işletme bilgileri (G9)

- Ayarlar merkezi var olan sayfaları taşımaz; dizin (`settingsIndex.ts`)
  onları başlık, açıklama, anahtar sözcük, düzey ve izinle tanımlar. Kişi
  yalnız görebildiği ayarları görür; abonelik yalnız hesap sahibine.
- Ayar düzeyleri: bütün hesap, işletme başına, şube başına, yalnız siz.
- Sayılar sunucudan ve yalnız o kaydı görme izni olana döner.
- Logo PNG, JPEG ya da WebP, en çok 1 MB; tür dosyanın ilk baytlarından
  anlaşılır. SVG kabul edilmez (betik taşıyabilir). Logo herkese açık bir
  adresten değil, oturumlu uçtan indirilir.
- Çalışma saati kaydedilince ciro hedefindeki açılış ve kapanış saati aynı
  değerden doldurulur. İş günü kesim saati kendiliğinden değişmez; pencerede
  öneri gösterilir, değiştirmek İş günü sayfasındadır. Kesim saati boşsa
  "otomatik (ciro hedefi saatlerinden)" yazılır.
- Gece yarısını geçen kapanış (ör. 18:00 - 02:00) kabul edilir ve "ertesi
  gün kapanır" diye yazılır; açılış ve kapanış aynı olamaz.

### Kişiye özel izin (P12)

- Yalnız "kendisi" kapsamı olan izinler istisnaya konmaz. Hesap sahibine ve
  kişinin kendisine istisna tanımlanmaz. Veren kişi yalnız kendi verebileceği
  kapsamı verebilir. Yetkisi kendisininkinden geniş olan kişinin istisnalarını
  değiştiremez (`docs/asama-39.md`, "Yetkisi daha geniş olan kişi").
- Onay ya da kasa yönetimi izni kazandıran istisnada, kişiye başkasının verdiği
  PIN kaldırılır ve yanıtta `pinRemoved: true` gelir (`docs/pos-1.md`).
- Hassas izin (`PERSONNEL_SENSITIVE`, `PAYROLL_*`, `FINANCE_APPROVE`) ancak
  onay kutusuyla verilir; sunucu da `confirmSensitive` ister.
- Modülü kapalı izinde istisna etkisizdir. Süresi geçen istisna yok sayılır,
  listede soluk görünür.
- İstisnalar `/me/access` sonucuna (`overrides`) ve sunucunun bütün izin
  denetimlerine yansır. Her değişiklik işlem geçmişine yazılır.

### İşlem geçmişi (G7)

- `AUDIT_VIEW` yalnız hesap kapsamıyla verilir. Şube süzgeci kaydın şubesine
  ya da ayrıntısındaki `branchId` alanına bakar.
- Eylem süzgeci tek eylem ya da grup (ör. "Roller (hepsi)") olabilir.
- Dışa aktarma en çok 5000 satır; dışa aktarma da işlem geçmişine yazılır.

### Destek talebi (G8)

- Hesap sahibi ve `ACCOUNT_MANAGE` sahibi hesaptaki bütün talepleri görür;
  diğerleri yalnız kendi açtıklarını.
- Saatte en çok 10 talep. Açılan sayfa, ekran, dil, uygulama sürümü ve saat
  dilimi kendiliğinden eklenir; hesap, rol ve tarayıcıyı sunucu ekler.
- Ek: görsel (JPEG, PNG, WebP, GIF) ya da PDF, en çok 10 MB; tür ilk
  baytlardan anlaşılır.
- Yanıt bildirimi ve e-postası yalnız var olan e-posta kanalından gider
  (testlerde sahte). Bildirim türü `SUPPORT_REPLY`, tercih kategorisi
  "Destek".
- E-postayla yanıt varsayılan kapalıdır (`SUPPORT_INBOUND_DRIVER=none`).
  Açıkken her destek yanıtı talebe özel bir yanıt adresiyle gider; adresteki
  gizli parça her yanıtta yenilenir. Gelen posta sağlayıcıdan bağımsız uca
  paylaşılan gizli anahtarla gelir; gönderen talebi açan kişiyle eşleşmezse
  alınmaz.
- Ekip e-postası tanımlıysa yeni talep bu adrese de bildirilir.
- Yönetici panelinde yanıt yalnız metin olarak yazılır (uç dosyayı da kabul
  eder).

### İK karnesi (P47)

- Ölçütler 0-5 puan: dakiklik, devamlılık, mola aşımı, görev zamanında
  tamamlama, görev değerlendirme puanı, denetim puanı (şubenin puanı, kişinin
  o dönemde o şubede çalıştığı payla) ve kayıtlar (uyarı, kınama, teşekkür).
  Verisi olmayan ölçüt genel puana katılmaz.
- Varsayılan ağırlıklar 25, 25, 10, 15, 10, 10, 5; geç kalma toleransı 5
  dakika; çalışanın kendi karnesini görmesi varsayılan kapalı.
- "Dönemin en iyisi" için en az 3 vardiya gerekir.

## 51. aşamayla bağlar (ikinci inen)

51. aşama (kabuk) bu aşamadan önce indi; plandaki iki bağ burada kuruldu:

- **Ayar dizini:** komut paleti (Ctrl+K) "Ayarlar" sonuçlarını
  `settingsIndex.ts` dizininden kurar (`settingsPaletteEntries`): başlık,
  açıklama ve anahtar sözcüklerde arar, grup adı "Ayarlar › sekme" olur,
  kişi yalnız görebildiği ayarları bulur. Dizinin kapsamadığı menü ayar
  sayfaları da sonuçlarda kalır.
- **Destek bağlantısı:** yardım sayfasındaki Destek kartı "Destek talebi aç"
  ve "Taleplerim" düğmelerini gösterir; üst çubuktaki yardım menüsüne
  "Destek talebi aç" eklendi (açık olan sayfa talebe yazılır). İzni olmayan
  kişi kartta kimin talep açabileceğini okur.
- `AUDIT_VIEW` yönetim izinleri arasına alındı: yalnız bu izni (istisnayla)
  alan kişi de paneli açar.

## Destek postasını firma panelinden yönetme

Yönetici `/yonetim/iletisim` sayfasındaki **Destek postası** bölümünü açar.
Gönderim için önce e-posta kanalını yapılandırın. Ekip adresine tüm
müşterilerin yeni talep metni ve açan kişinin adı gideceği için adresi
doğrulayın. Bu bildirimi durdurmak için adresi boş bırakın.

E-postayla yanıtları almak için sağlayıcıda `+` sonrasındaki talep kodunu
koruyan bir adres tanımlayın. Adreste `@` öncesi en çok 11 karakter olabilir.
Sağlayıcı, doğrulanmış gönderenden aldığı mesajları HTTPS üzerinden
`POST /api/support/inbound-email` yoluna JSON olarak iletmelidir. Alanlar
`to` (talebe özel tam adres), `from` (gönderen) ve `text` (düz metin).
`X-Support-Inbound-Secret` başlığında paneldeki 32–256 karakterlik gizli
anahtarı kullanın. Bu anahtarı işlem gerekçesine veya talep mesajına yazmayın.

Kaydederken değişiklik nedenini girip onaylayın. Ayarlar tüm hesaplar için
geçerlidir. Yeni anahtar hemen etkinleşir. Sağlayıcıdaki anahtarı da değiştirin.
Panel ayarları şifreli tutulur. Şifre çözülemezse ekip bildirimleri ve gelen
posta durur. Yönetici adresleri ve yeni anahtarı panelden yeniden girebilir.

## Ortam değişkenleri

Aşağıdaki ayarlar yalnızca ilk panel kaydından önce kullanılır. Panelde
yanıtları kapatmak eski sunucu anahtarını yeniden etkinleştirmez.

`apps/api/.env.example` içinde:

- `SUPPORT_INBOUND_DRIVER` (`none` varsayılan, `webhook`, testlerde `fake`)
- `SUPPORT_INBOUND_SECRET` (gelen posta ucunun `X-Support-Inbound-Secret`
  başlığı)
- `SUPPORT_REPLY_ADDRESS` (yanıt adresinin tabanı, ör. `destek@ornek.com`)
- `SUPPORT_TEAM_EMAIL` (isteğe bağlı, yeni talep bildirimi)

## Göç

`20270127000300_account_settings`: kullanıcı oturumu, e-posta değişikliği
isteği, güvenlik olayı, kişi izin istisnası, destek talebi, mesajı ve eki,
işletme bilgisi alanları ve logo, şube çalışma saati, İK karnesi ayarı.
Hesaba bağlı bütün yeni tablolar `account_id`, ENABLE ve FORCE RLS ve
`tenant_isolation` politikasıyla; yeni izinler var olan rollere eklenir.

## Testler

- API: hesap güvenliği (yeniden kimlik doğrulama ve deneme sınırı, oturum kapatma, jetonun
  kapanan oturumla reddedilmesi, e-posta değişikliği, başka kişinin oturumuna
  erişememe), ayarlar merkezi, logo ve çalışma saatleri, izin istisnaları
  (hassas onay, kapsam sınırı, modül kapalı, süresi geçen, ikinci hesaptan
  erişememe), işlem geçmişi, destek (görünürlük, sınır, ek, e-postayla yanıt,
  platform kutusu), İK karnesi (birim ve uçtan uca).
- Web: Hesabım, e-posta onay sayfası, ayarlar dizini ve merkezi, çalışma
  saatleri, logo, izin istisnaları ve roller sayfası, işlem geçmişi, destek ve
  yönetici destek kutusu, İK karnesi, komut paletinde ayar araması, yardım
  menüsü ve yardım sayfasından destek talebi.
