# 3. aşama: giriş-çıkış, vardiya, görev, izin ve parola sıfırlama

Personelin V1 ana ekranındaki dört kart artık çalışıyor; yöneticiler aynı
işleri V2 panelinden yönetiyor.

## Ekranlar

| Adres | Kim için | Ne var |
| --- | --- | --- |
| `/m/giris-cikis` | Personel | Saat, giriş/çıkış düğmesi, sıradaki vardiya, son 14 gün |
| `/m/vardiya` | Personel | Önümüzdeki iki haftanın vardiyaları, gün gün |
| `/m/gorevler` | Personel | Açık görevler, kontrol listesi, "Tamamladım" |
| `/m/izin` | Personel | İzin talebi ve taleplerin durumu, bekleyeni geri çekme |
| `/panel/vardiya` | Vardiya planlayan | Şube seçimli haftalık tablo, hücreye tıklayıp ekleme/düzenleme |
| `/panel/giris-cikis` | Giriş-çıkış yöneten | Tarih ve şube süzgeci, içeridekiler, kişi bazında toplam süre, elle kayıt ve düzeltme |
| `/panel/gorevler` | Görev veren | Açık/tamamlanan görevler, şubeye ya da kişiye görev, son zaman, kontrol listesi |
| `/panel/izinler` | İzin onaylayan | Bekleyen talepler, vardiya çakışması uyarısı, onay/ret notu |
| `/sifremi-unuttum`, `/sifre-yenile#<anahtar>` | Herkes | Parola yenileme |

## Kararlar

- **Kim nerede çalışır?** Kişiye şube atanmışsa o şubeler, işletme atanmışsa
  o işletmenin şubeleri, hiç birim atanmamışsa hesabın bütün etkin şubeleri.
  Arşivlenmiş şube ve işletmeye vardiya, giriş ve görev yazılmaz.
- **Konum çemberi yalnızca girişte zorunlu.** Şubenin koordinatı ve yarıçapı
  varsa giriş, telefonun bildirdiği konum çemberin içindeyse kabul edilir
  (telefonun bildirdiği doğruluk payı sınırlı ölçüde hesaba katılır). Çıkışta konum varsa kaydedilir ama
  istenmez; kişi şubeden çıktıktan sonra da çıkış yapabilmeli.
- **Aynı anda tek açık giriş.** Veritabanında kısmi tekil dizinle korunur;
  iki telefondan aynı anda giriş denense de ikinci kayıt oluşmaz.
- **Yönetici düzeltmeleri iz bırakır.** Elle eklenen kayıt "Elle girildi",
  düzeltilen kayıt "Düzeltildi" olarak görünür, notu saklanır. Yönetici kendi
  kaydını düzeltemez; bunu yalnızca hesap sahibi yapabilir. İzin onayında da
  aynı kural geçerli.
- **Vardiya çakışması ve izin.** Aynı kişiye üst üste binen vardiya ve onaylı
  izin gününe vardiya yazılamaz. İzin onaylanırken o tarihlerdeki vardiyalar
  silinmez; onaylayan kişiye kaç vardiya olduğu gösterilir, planı kendisi
  düzenler.
- **Görev kime görünür?** Kişiye atanan görev o kişiye, kimseye atanmamış
  görev şubedeki herkese görünür. Kontrol listesini ve "Tamamladım"ı görevi
  görebilen herkes işaretleyebilir; kimin tamamladığı yazılır.
- **Saat dilimi.** Zamanlar sunucuda UTC saklanır. Vardiyanın onaylı izin
  gününe denk gelip gelmediğine şubenin (yoksa işletmenin) saat dilimine göre
  bakılır; ekranlar saati telefonun ya da tarayıcının saat diliminde gösterir.

## Parola sıfırlama

- `POST /auth/password/forgot` e-posta kayıtlı olsun olmasın aynı yanıtı
  verir (hesapların varlığı sızmaz). Bir adrese 15 dakikada en fazla 3
  bağlantı gönderilir; bağlantı 1 saat geçerlidir ve bir kez kullanılır.
- Anahtar veritabanında yalnızca özeti (hash) olarak saklanır, bağlantıda
  adresin `#` kısmında gelir.
- Parola değişince o ana kadar verilmiş bütün oturum jetonları geçersiz olur
  ve kullanılmamış diğer bağlantılar iptal edilir.
- **E-posta gönderimi takılabilir.** `MailSender` arayüzü var; şimdilik
  `MAIL_DRIVER=log` e-postayı sunucu günlüğüne yazar (geliştirme), `none`
  hiçbir şey göndermez (production varsayılanı). Gerçek bir e-posta servisi
  seçildiğinde yalnızca yeni bir `MailSender` eklenir. Servis seçimi ve hesap
  açma kararı ürün sahibine aittir.

## Kurulum notu

Yeni tablolar göç (migration) ile gelir. `npm run db:migrate` göçten sonra
uygulama rolünün tablo izinlerini yeniden verir; göçü başka yolla
çalıştırırsanız izin betiğini de çalıştırın, yoksa uygulama rolü yeni
tablolara erişemez.

## Henüz yok

- Gerçek e-posta servisi (production'da parola sıfırlama e-postası gitmez).
- Bordro/puantaj dışa aktarımı, fazla mesai kuralları.
- Bildirimler (yeni görev, izin kararı); şimdilik ekranlar açıldığında görünür.
