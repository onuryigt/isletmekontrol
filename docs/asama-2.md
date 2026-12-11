# 2. aşama: web arayüzü

## Ne var

| Adres | Kim için | Ne var |
| --- | --- | --- |
| `/kayit` | Yeni müşteri | Kişi + hesap + ilk işletme + ilk şube, 14 gün deneme |
| `/giris` | Herkes | Giriş; tek hesabı olan doğrudan, birden çok hesabı olan hesap seçerek girer |
| `/hesaplar` | Birden çok hesabı olan | Hesap seçimi ve yeni hesap açma |
| `/davet#<jeton>` | Davet edilen | Yeni kişi ad ve parola belirler; kayıtlı kişi giriş yapıp katılır |
| `/panel` | Sahip ve yöneticiler (V2) | Sol menülü panel: genel bakış, işletmeler, şubeler, kişiler, roller ve izinler |
| `/m` | Personel (V1) | Kart tabanlı mobil ana ekran, ana ekrana eklenebilir |

Girişten sonra kişi rolüne göre yönlendirilir: hesap sahibi veya bir şeyi
yönetebilen (işletme/şube ekleyen, kişileri gören, rolleri yöneten) herkes
panele, yalnızca kendi işini gören personel `/m` ekranına gider. Yöneticiler
panelden "Mobil görünüm"e, mobil görünümden panele geçebilir.

## Kararlar

- **Menüyü API belirler.** Arayüz `GET /me/access` ile seçili hesaptaki
  izinleri ve kapsamları alır; menüde yalnızca yetkili olunan bölümler
  görünür. Asıl kontrol yine API'dedir, arayüz yalnızca gereksiz düğmeleri
  gizler.
- **Davet jetonu adresin `#` kısmında.** `#` sonrası sunucuya ve başka
  sitelere (Referer) gönderilmez; jeton yalnızca tarayıcıda kalır. Bağlantı
  bir kez gösterilir; kaybolursa davet iptal edilip yenisi oluşturulur.
- **Davet ekranı önce önizleme gösterir.** `GET /invitations/preview` jetonu
  doğrular ve hesap adını, e-postayı ve rolü döner; geçersiz, süresi dolmuş,
  iptal edilmiş veya kullanılmış davet için ayırt etmeden aynı 404 yanıtı
  verilir.
- **Rol düzenleyicide geniş kapsam engeli.** Sahip olmayan bir yönetici yalnızca
  kendi sahip olduğu izinleri, kendi kapsamından dar kapsamla verebilir.
  Ekran bu seçenekleri baştan kısar; API aynı kuralı ayrıca uygular.
- **PWA elle yazıldı.** `public/manifest.webmanifest`, simgeler
  (`scripts/make-icons.mjs` ile bağımlılıksız üretilir) ve `public/sw.js`.
  Hizmet çalışanı `/api` isteklerine hiç dokunmaz (kişisel veri önbelleğe
  alınmaz); sayfa kabuğunu ve derlenmiş dosyaları önbelleğe alır, internet
  yokken son sürümle açılır. Yalnızca üretim derlemesinde kaydedilir.
- **Oturum.** Jeton ve seçili hesap `localStorage`'da tutulur, ana ekrana
  eklenmiş uygulama açılınca oturum sürer. 401 alınınca oturum kapanır.
- **Ürün adı** henüz belli değil; tek yerde (`apps/web/src/config.ts`,
  `BRAND`) ve manifestte duruyor.

## Personel ekranındaki kartlar

Giriş-çıkış, Vardiyam, Görevlerim ve İzin talebi kartları rolün izinlerine
göre görünür ve şimdilik "Yakında" etiketi taşır. Bu işlevler sonraki
aşamalarda (vardiya, mesai, izin, görev) API ile birlikte gelecek.

## Testler

`apps/web` testleri (Vitest + Testing Library) sahte bir API ile çalışır:
API istemcisi ve hata mesajları, rol ve kapsama göre yönlendirme, giriş,
kayıt, davet kabulü, menü filtreleme, işletme ekleme, kişi davet etme, rol
oluşturma, personel kartları ve PWA dosyaları. API tarafına eklenen iki uç
için uçtan uca testler `apps/api/test/api.e2e-spec.ts` içinde.

## Bilinen eksikler

- Kayıtta kullanım koşulları ve KVKK aydınlatma metni yok; metinler
  hazırlanınca kayıt formuna eklenmeli.
- Parola sıfırlama ve e-posta doğrulaması yok (e-posta gönderen bir servis
  gerektirir).
- Abonelik ve ödeme ekranı yok.
