# 19. aşama: SMS ile telefon doğrulaması

4. aşamadaki deneme sınırı (telefon ve vergi numarası başına bir deneme)
artık gerçek bir telefona bağlanabiliyor. SMS sağlayıcısı açıldığında
telefona 6 haneli, tek kullanımlık bir kod gider; kod girilmeden kayıt
olunmaz, yeni hesap açılmaz, telefon değişmez. Doğrulanmamış numarayla
ücretsiz deneme başlamaz.

Sağlayıcı hesabı olmadığı için şimdilik **kapalı** (`SMS_DRIVER=none`).
Kapalıyken her şey eskisi gibi çalışır: telefon kodsuz kaydedilir.

## Ne eklendi

- **Kayıt:** "Cep telefonu"nun altında "Kod gönder" düğmesi ve "SMS kodu"
  alanı. Kod gelmeden "Hesabımı oluştur" çalışmaz.
- **Yeni hesap (hesap seçme ekranı):** telefonu doğrulanmamış kişiden kod
  ister. Bu, sağlayıcı açılmadan önce üye olmuş herkesi kapsar: ilk yeni
  hesapta telefonlarını bir kez doğrularlar.
- **Telefonum kartı** (Verilerim / Gizlilik sayfasının başında): numara,
  "Doğrulandı / Doğrulanmadı" ve kodla telefon değiştirme.
- **Sağlayıcı arayüzü** (`apps/api/src/phone/sms.ts`): `SmsSender`.
  Sürücüler: `none` (kapalı), `log` (kodu sunucu günlüğüne yazar, test
  kurulumu için), `memory` (otomatik testler), `netgsm` (Netgsm OTP SMS,
  REST v2). İleti Merkezi, Twilio ya da başka bir sağlayıcı aynı arayüze
  bir sürücü olarak eklenir.
- **Veri:** `phone_verifications` tablosu. Numara ve IP açık yazılmaz,
  yalnızca özetleri (hash) tutulur; kod da özet olarak saklanır. Kayıtlar 2
  gün sonra silinir. `users.phone_verified_at` doğrulama zamanını tutar.
  Kişi verisini indirince doğrulama zamanı da gelir; kullanıcı silinince
  doğrulama kayıtları da silinir.

## Sınırlar

| Kural | Değer |
|---|---|
| Kodun geçerlilik süresi | 5 dakika |
| Yanlış kod hakkı | 5 (sonra kod geçersiz, yenisi istenir) |
| Aynı numaraya yeniden gönderme | 60 saniye sonra |
| Aynı numaraya | saatte 5, günde 10 SMS |
| Aynı IP'den | saatte 10, günde 30 SMS |
| Aynı kişiye (oturum açıkken) | günde 10 SMS |
| Bütün sistem | günde `SMS_DAILY_LIMIT` (varsayılan 500) |
| Numara | yalnızca Türkiye cep (+90 5xx) |

Yeni kod istenince eskisi geçersiz olur. Kod amaca (kayıt, yeni hesap,
telefon değişikliği) ve kişiye bağlıdır; birinin kodu başka işte
kullanılamaz. Günlük sistem sınırı dolarsa kod gönderilmez ve kişiye
"şu an gönderilemiyor" denir: kötüye kullanılırsa fatura bu sayıyı geçmez.

## Uçlar

| Uç | Ne yapar |
|---|---|
| `GET /auth/phone/config` | Doğrulama açık mı, süreler |
| `POST /auth/phone/code` | Kayıt için kod (oturum gerekmez) |
| `POST /me/phone/code` | Yeni hesap ya da telefon değişikliği için kod |
| `PUT /me/phone` | Telefonu kodla değiştir |
| `POST /auth/signup`, `POST /accounts` | `phoneCode` alanı |

## Ayarlar (`deploy/api.env`)

```sh
SMS_DRIVER=none          # none | log | netgsm
NETGSM_USERCODE=         # Netgsm abone numarası / API kullanıcısı
NETGSM_PASSWORD=         # Netgsm API parolası
NETGSM_HEADER=           # BTK onaylı gönderici adı (başlık)
SMS_DAILY_LIMIT=500
```

`SMS_DRIVER=log` kodu SMS göndermeden sunucu günlüğüne yazar; ekran da
"Test kurulumu: SMS gerçekten gönderilmiyor" der. Yalnızca test sunucusunda
kullanın, gerçek müşteriye açık bir kurulumda kullanmayın.

## Onur'a kalanlar

1. **SMS sağlayıcısı seç ve hesap aç.** Hazır sürücü Netgsm için (OTP SMS
   paketi; tek kullanımlık kodlar için ayrı, hızlı bir hat). İleti Merkezi
   ya da başka biri seçilirse sürücüsünü eklerim.
2. **Gönderici adı (başlık):** sağlayıcıdan BTK onaylı bir başlık al (ör.
   ürün adı). Şirket ve ürün adı kesinleşince başvurulur.
3. **Ayarları gir:** `NETGSM_USERCODE`, `NETGSM_PASSWORD`, `NETGSM_HEADER`,
   `SMS_DRIVER=netgsm`, istersen `SMS_DAILY_LIMIT`.
4. **Test sunucusunda dene:** önce `SMS_DRIVER=log` ile akışı gör, sonra
   `netgsm` ile kendi telefonuna bir kayıt yap.
5. **Avukat / KVKK metni:** telefon doğrulaması için numaranın SMS
   sağlayıcısına iletildiği, numara ve IP özetlerinin 2 gün tutulduğu
   aydınlatma metnine eklenmeli.

## Sonraya kalan

- Mobil (Expo) uygulamada telefon değiştirme ekranı yok; personel telefonunu
  web'deki Verilerim sayfasından değiştirir.
- Yurt dışı numaralar kabul edilmiyor (yalnızca +90 5xx).
