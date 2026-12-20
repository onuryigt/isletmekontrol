# 18. aşama: yönetici paneli (süper yönetici)

Onur ve destek ekibi için ayrı bir panel: bütün hesapları, abonelikleri,
denemeleri, başarısız ödemeleri, elle bakılacak faturaları ve gönderilemeyen
e-postaları tek yerden görür, destek işlemlerini yapar. Adres: `/yonetim`.

Panel, hesapların kendi rollerinden (sahip, yönetici, personel) tamamen
ayrıdır. Bir hesabın sahibi olmak yönetici paneline erişim vermez; yönetici
olmak da hiçbir hesapta işlem yetkisi vermez.

## Kim yönetici olur

Uygulamada varsayılan bir yönetici, parola ya da "gizli kayıt" **yoktur**.
Yöneticilik yalnızca sunucuda, veritabanı sahibi bağlantısıyla bir betikle
verilir. `ekle`, ürüne normal yoldan üye olmuş kişiyi yönetici yapar;
işletmesi olmayan yönetici için `olustur` (aşağıda).

```sh
# sunucuda, deploy klasöründe
docker compose run --rm migrate node scripts/platform-admin.js liste
docker compose run --rm migrate node scripts/platform-admin.js ekle onur@ornek.com --rol yonetici
docker compose run --rm migrate node scripts/platform-admin.js ekle destek@ornek.com --rol destek
docker compose run --rm migrate node scripts/platform-admin.js 2fa-sifirla destek@ornek.com
docker compose run --rm migrate node scripts/platform-admin.js kaldir destek@ornek.com
```

Yerelde: `cd apps/api && node scripts/platform-admin.js liste` (`.env`'deki
`DATABASE_URL` sahip bağlantısıyla). Her komut platform işlem kaydına
"komut satırı" olarak yazılır.

| Rol | Yapabildikleri |
| --- | --- |
| `yonetici` (ADMIN) | Her şey, hesabı askıya alma ve geri açma dahil. |
| `destek` (SUPPORT) | Teknik hesap bilgileri, destek talepleri ve müşteri onayıyla salt okunur görüntüleme. |
| `operasyon` (OPERATIONS) | Deneme, ödeme, fatura ve e-posta işlemleri. Müşteri paneline bağlanamaz. |

`kaldir` yöneticiliği kapatır, açık yönetici oturumlarını ve görüntülemeleri
hemen geçersiz kılar. Kayıt silinmez (işlem kaydındaki adı kalsın diye).

### İşletmesi olmayan yönetici (platform sahibi)

Platformun sahibi ya da destek ekibi bir işletme hesabı açmak zorunda
değildir. `olustur`, hiçbir hesaba üye olmayan bir yönetici açar:

```sh
docker compose run --rm migrate node scripts/platform-admin.js olustur onur@ornek.com --ad "Ad Soyad" --rol yonetici
# bağlantının süresi dolduysa ya da kaybolduysa:
docker compose run --rm migrate node scripts/platform-admin.js parola-baglantisi onur@ornek.com
```

- Parola betiğe **verilmez**, komut geçmişine ve günlüğe girmez. Betik 30
  dakika geçerli, tek kullanımlık bir `…/sifre-yenile#…` bağlantısını yalnız
  standart çıktıya yazar; kişi parolasını bu bağlantıyla kendisi belirler.
  Altyapı parola sıfırlamanınkiyle aynıdır: veritabanında yalnız gizli
  değerin özeti durur, bağlantı bir kez kullanılır, yeni bağlantı öncekini
  geçersiz kılar. Bağlantıdaki adres `APP_URL`'den gelir.
- Parola belirlenene kadar hiçbir parolayla giriş olmaz. E-posta, betiği
  çalıştıranın beyanıyla doğrulanmış sayılır: bağlantıyı yalnız o kişiye iletin.
- Aynı e-postayla kişi zaten varsa `olustur` reddeder; o durumda `ekle`.
- `parola-baglantisi` yalnız etkin ve hiçbir hesaba üye olmayan yöneticiye
  bağlantı üretir. Üyeliği olan kişi giriş ekranındaki "Parolamı unuttum"u
  kullanır (sunucudaki kişi başkasının işletme hesabını ele geçiremesin diye).
- İki komut da platform işlem kaydına "komut satırı" olarak yazılır
  (`cli.admin_created`, `cli.password_link`); bağlantı kayda girmez.

Giriş yapınca kişi doğrudan `/yonetim`'e gider; iki adımlı doğrulama aynen
zorunludur (ilk girişte kurulum, sonra her oturumda kod). Müşteri paneli
yollarını (`/panel`, `/m`, `/hesaplar` …) açarsa "Bu hesap yalnız yönetim
paneli içindir" ekranını görür. Hesap uçları bu kişiye 403 verir: kimlik
kapısı üyelik doğrulanmadan hesap bağlamı koymaz, hesap bağlamı boşken
satır düzeyi güvenlik hiçbir hesap verisini göstermez.

Açık kayıt (`/auth/signup`) bu yolu açmaz: işletme adı olmadan kayıt
reddedilir. Hesabı olan yöneticilerin akışı değişmedi.

## Giriş: iki adımlı doğrulama zorunlu

1. Kişi normal giriş yapar, `/yonetim` adresine gider.
2. İlk seferde parolasını yeniden girer, ekranda çıkan anahtarı telefonundaki
   doğrulayıcı uygulamaya (Google Authenticator, Microsoft Authenticator,
   1Password vb.) ekler ve uygulamanın gösterdiği 6 haneli kodu yazar.
3. Sonraki girişlerde yalnızca kod sorulur. Kod bir yönetici oturumu açar:
   yalnızca o tarayıcı sekmesinde, varsayılan 120 dakika
   (`PLATFORM_SESSION_MINUTES`, en çok 720).

- Aynı kod iki kez kullanılamaz; 15 dakikada en çok 10 deneme.
- Yönetici oturumu, kişinin normal oturum jetonundan ayrı ve ayrı bir
  anahtarla imzalıdır. Normal jeton yönetici uçlarını açmaz, yönetici
  oturumu tek başına hiçbir şey açmaz (ikisi birlikte gerekir).
- Telefon kaybolursa: `2fa-sifirla` ile sıfırlanır; eski oturumlar hemen
  geçersiz olur, kişi ilk girişteki kurulumu yeniden yapar.
- Doğrulayıcı anahtarları veritabanında şifreli durur. Şifreleme anahtarı
  `PLATFORM_2FA_KEY` (en az 32 karakter); boşsa `JWT_SECRET`'tan türetilir.
  **`JWT_SECRET` ya da `PLATFORM_2FA_KEY` değişirse** yöneticilerin
  2FA'sını `2fa-sifirla` ile sıfırlayın. En temizi kurulumda
  `PLATFORM_2FA_KEY`'i ayrıca ayarlamak.

## Ekranlar

| Sayfa | İçerik |
| --- | --- |
| Özet | Hesap sayısı, denemede / 3 günde denemesi biten / ücretli / ödemesi gecikmiş / salt okunur / askıda / kapatılıyor, son 7 günde yeni hesap ve başarısız ödeme, elle bakılacak fatura, gönderilemeyen e-posta, açık görüntüleme. Kartlar ilgili listeye gider. |
| Hesaplar | Arama (hesap, işletme, sahip adı/e-postası, fatura adı, VKN/TCKN) ve durum süzgeci. |
| Hesap ayrıntısı | Durum, deneme ve erişim tarihleri, abonelik, kart etiketi, fatura bilgisi, kişiler, işletme/şubeler, son ödemeler, faturalar, abonelik e-postaları, görüntülemeler, bu hesaptaki yönetici işlemleri. İşlem düğmeleri burada. |
| Ödemeler | Başarısız (varsayılan), bekleyen, başarılı. |
| Faturalar | Elle bakılacak (entegratör yokken `MANUAL`, ya da denemeleri bitmiş `FAILED`), yeniden denenecek. |
| E-postalar | Gönderilemeyen (5 denemede vazgeçilmiş), yeniden denenecek. |
| İşlem kaydı | Panelde yapılan her şey: kim, ne zaman, hangi hesapta, neden, IP. |

## Destek işlemleri

Her işlem bir **neden** ister (5–500 karakter; ör. destek talebi numarası) ve
iki yere yazılır: platform işlem kaydı ve hesabın kendi işlem kaydı. Hesabın
kendi kaydında yapan kişi "Destek ekibi" olarak görünür (yöneticinin adı ve
IP'si müşteriye gösterilmez, platform kaydında durur).

| İşlem | Ne yapar |
| --- | --- |
| Denemeyi uzat | 1–30 gün; bugünden ya da şimdiki bitişten (hangisi sonraysa). Deneme hakkı engeli (aynı telefon / VKN) varsa kaldırır. Yalnızca deneme durumundaki, kapatılmayan hesapta. |
| Askıya al (yalnızca ADMIN) | Hesaptaki herkesin erişimi hemen kapanır, veri silinmez. |
| Geri aç (yalnızca ADMIN) | Aboneliği varsa aktif, yoksa deneme durumuna döner. |
| E-postayı yeniden gönder | Gönderilmemiş abonelik e-postasını sessiz saatlere bakmadan hemen dener. |
| Faturayı yeniden dene | Entegratör bağlıysa faturayı hemen yeniden gönderir. |
| Kesildi olarak işaretle | Entegratörün ekranından elle kesilen faturanın numarası (ör. `ABC2026000000001`) ve türü (e-Arşiv / e-Fatura). Aynı numara iki kez girilemez. |
| Destek koduyla bağlan | Müşterinin tek kullanımlık kodu ve işlem gerekçesi gerekir. |

## Salt okunur görüntüleme

1. E-postası doğrulanmış hesap sahibi `/panel/destek` sayfasında
   **Destek kodu oluştur** düğmesine basar, 15, 30 veya 60 dakika seçer
   ve erişime izin verir. Bu kapsam hesaptaki tüm şubeleri içerir.
2. Hesap sahibi, 10 dakika geçerli olan tek kullanımlık 12 karakterli kodu
   yetkili görevliye görüşme sırasında iletir. Kod talep metnine yazılmaz.
3. Teknik destek görevlisi veya yönetici `/yonetim/destek` sayfasından,
   açık talepten ya da hesabın ayrıntısından **Destek koduyla bağlan**
   seçeneğini açar. Kodu ve müşteriye de görünen gerekçeyi girer.
4. **Paneli görüntüle** yeni bir sekme açar. Oturum jetonu yalnızca o
   sekmenin geçici deposunda saklanır. Oturum süresi bağlantıyla başlar.
5. Hesap sahibi aynı sayfada görevlinin adını ve gerekçeyi görebilir,
   bekleyen kodu iptal edebilir veya erişimi sonlandırabilir.

- Ekranın altında hep turuncu bir şerit durur: hangi hesap, ne zaman kapanır,
  "Görüntülemeyi bitir".
- **Hiçbir şey değiştirilemez.** Sunucu yalnızca okuma isteklerini kabul eder;
  bunun da ötesinde veritabanı işlemleri `READ ONLY` açılır. Dışa aktarma
  (CSV/Excel) kapalı, yönetici uçları kapalı, başka hesaba geçilemez.
- Her istek (yol ve yöntem) platform işlem kaydına yazılır. Başlangıç ve
  bitiş hesabın kendi işlem kaydında da "Destek ekibi" olarak görünür.
- Süre dolunca, bitirilince ya da yöneticilik kaldırılınca jeton hemen
  geçersiz olur.

## Güvenlik tasarımı

- Yönetici tabloları (`platform_admins`, `platform_audit_logs`,
  `platform_view_sessions`) hesap tablolarından ayrı; satır güvenliği (RLS)
  açık ve zorunlu. Uygulamanın veritabanı rolü yönetici ekleyemez, kendini
  yönetici yapamaz; yalnızca 2FA ve son oturum alanlarını güncelleyebilir.
- Hesaplar arası okuma, yalnızca "bu kişi etkin yönetici mi" diye kendisi
  kontrol eden dar veritabanı fonksiyonlarıyla yapılır. Yönetici olmayan
  biri fonksiyonu doğrudan çağırsa da veri alamaz.
- Platform işlem kaydı yalnızca eklenir: güncellenemez, silinemez.
- Hesap içindeki işlemler (deneme uzatma, askıya alma vb.) o hesabın
  bağlamında, hesabın kendi satır güvenliği altında yapılır.

## Ayarlar

| Ayar | Varsayılan | Açıklama |
| --- | --- | --- |
| `PLATFORM_2FA_KEY` | boş (JWT_SECRET'tan) | Doğrulayıcı anahtarlarını şifreler. En az 32 karakter. |
| `PLATFORM_SESSION_MINUTES` | 120 | Yönetici oturumu süresi, en çok 720. |
| `PLATFORM_2FA_ISSUER` | `PRODUCT_NAME` | Doğrulayıcı uygulamada görünen ad. |

## Onur'un yapacakları

1. Sunucuda `olustur <e-postanız> --ad "Adınız" --rol yonetici` komutunu
   çalıştırın (işletme hesabı açmanız gerekmez); çıktıdaki bağlantıyla 30
   dakika içinde parolanızı belirleyin.
2. Giriş yapın; doğrudan `/yonetim` açılır.
3. Telefonunuza bir doğrulayıcı uygulama kurun, `/yonetim` adresinde
   kurulumu tamamlayın.
4. İsteğe bağlı: `api.env` içine `PLATFORM_2FA_KEY` (`openssl rand -hex 32`)
   yazın; bunu ilk yönetici eklenmeden önce yapın.
5. Destek ekibi için: kişi üye olur, siz `ekle <e-posta> --rol destek`.
