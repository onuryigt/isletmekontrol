# Ücretsiz deneme sınırı

Ücretsiz deneme (14 gün) şu değerlerin her biri için **bir kez** verilir,
bütün hesaplar arasında bakılarak:

| Değer | Ne zaman bakılır | Normalleştirme |
| --- | --- | --- |
| Cep telefonu | Kayıt (`POST /auth/signup`, telefon zorunlu) ve yeni hesap (`POST /accounts`) | Yalnızca rakamlar, Türkiye ülke koduyla: `0532 123 45 67`, `532 123 45 67`, `+90 532 123 45 67` ve `0090 532…` aynı sayılır |
| Kişi (kullanıcı) | Kayıt ve yeni hesap | Kullanıcı kimliği |
| Vergi numarası (VKN/TCKN) | Fatura bilgisi kaydedilirken (`PUT /billing/profile`) | Yalnızca rakamlar |

## Ne olur

- **Değer daha önce kullanılmışsa** hesap yine açılır ama denemesiz başlar:
  hemen salt okunur olur, neden `TRIAL_NOT_AVAILABLE`. Panel bunu yazar ve
  sahibe "Aboneliğe git" düğmesini gösterir. Abone olunca hesap açılır.
- **Vergi numarası denemedeyken girilirse**: numara başka bir hesapta
  kullanılmışsa ve bu hesap henüz ödeme yapmamışsa deneme o anda biter.
  Ödeme yapmış hesaba dokunulmaz. Aynı hesabın aynı numarayı yeniden
  kaydetmesi sorun değildir.
- **Davetle gelen ve hiç deneme almamış kişi** kendi hesabını açarken
  telefonu kayıtlı değilse telefon ister; o telefon ve kişi daha önce deneme
  almadıysa denemeyle başlar.

## Nasıl saklanır

`trial_claims` tablosu: tür (`PHONE`, `TAX_ID`, `USER`), değerin özeti
(`sha256("TÜR:değer")`) ve hesabın kimliği. Değerin kendisi saklanmaz.
Hesaplar arası bakıldığı için satır düzeyi güvenliğin dışındadır (`users`
gibi). Hesap silinse de kayıt kalır (hesaba yabancı anahtar yok), yoksa
hesabı silip yeniden deneme almak mümkün olurdu. Benzersiz dizin aynı anda
gelen iki kaydı sıraya sokar; ikincisi "kullanılmış" görür.

Not: Telefon numarasının özeti tahmin edilerek geri bulunabilir (numara
uzayı küçük). Kişisel veri olarak değerlendirilmeli; KVKK aydınlatma
metninde "ücretsiz denemenin tekrar kullanımını önlemek" amacı yazılmalı
(avukat gözden geçirirken).

## Telefon doğrulaması (19. aşama)

SMS sağlayıcısı açıkken (`SMS_DRIVER=netgsm`) kayıt, yeni hesap ve telefon
değişikliği telefona gelen 6 haneli kodu ister. Doğrulanmamış bir numarayla
deneme başlamaz; her seferinde başka numara yazan kişi o numaraya gelen
kodu da girmek zorundadır. Ayrıntılar ve sınırlar: `docs/asama-19.md`.

Sağlayıcı seçilene kadar `SMS_DRIVER=none` kalır. O zaman telefon eskisi gibi
doğrulanmadan kaydedilir ve sınır yalnızca aynı numara ya da aynı vergi
numarasıyla tekrar geleni durdurur.
