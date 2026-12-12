# 20. aşama: telefon uygulamasında SMS ile telefon doğrulaması

19. aşamada API'ye ve web'e eklenen telefon doğrulaması artık personelin
telefon uygulamasında (Expo, `apps/mobile`) da var. Yeni bir API ucu
eklenmedi; uygulama 19. aşamadaki uçları kullanıyor.

SMS sağlayıcısı kapalıyken (`SMS_DRIVER=none`, şu anki durum) uygulama
eskisi gibi çalışır: doğrulama ekranı çıkmaz, uyarı görünmez, telefon kodsuz
kaydedilir.

## Ne eklendi

- **İlk girişte telefon doğrulama:** doğrulama açıksa ve kişinin telefonu
  doğrulanmamışsa, girişten sonra "Telefonunuzu doğrulayın" ekranı açılır.
  Kayıtlı numara hazır gelir; kişi "Kod gönder"e basar, SMS'teki 6 haneli
  kodu yazar, "Doğrula" der. "Şimdi değil" ile geçilebilir. Ekran her kişiye
  bu telefonda **bir kez** gösterilir (her açılışta sormasın diye).
- **Telefonum ekranı** (ana ekranın altındaki "Telefonum" bağlantısı):
  kayıtlı numara, "Doğrulandı / Doğrulanmadı" etiketi, numara ekleme,
  doğrulama ve kodla numara değiştirme. Web'deki Verilerim > Telefonum
  kartının karşılığı.
- **Ana ekran uyarısı:** doğrulama açık ve telefon doğrulanmamışsa
  "Telefonunuz doğrulanmadı. Doğrulamak için dokunun." uyarısı; dokununca
  Telefonum açılır.
- **Kod gönderme:** "Kod gönder" → "Yeniden gönder (59 sn)" sayacı →
  "Kodu yeniden gönder". Numara değişirse eski kod geçersiz sayılır ve
  yeniden kod istenir. Kod alanı yalnızca rakam alır; iPhone ve Android
  SMS'teki kodu klavyede önerir.
- **Hatalar:** yurt dışı ya da sabit hat numarasına kod istenmez ("Yalnızca
  Türkiye cep telefonu…"); kod istemeden kaydetmeye basılırsa "Önce Kod
  gönder…" der; yanlış/süresi dolmuş kod, çok sık istek (sunucunun verdiği
  bekleme süresi düğmeye yazılır), SMS gönderilemedi ve günlük sınır doldu
  durumlarında sunucunun Türkçe mesajı gösterilir. Sunucu doğrulamayı
  kapatırsa form kendiliğinden kodsuz kaydetmeye döner.
- **Test kurulumu:** `SMS_DRIVER=log` iken ekran "Test kurulumu: SMS
  gerçekten gönderilmiyor, kod sunucu günlüğüne yazıldı" der.
- **Eski sunucu:** ayar okunamazsa doğrulama kapalı sayılır ve ayar ekranlar
  açılıp kapandıkça tekrar tekrar istenmez.

## Dosyalar

| Dosya | Ne |
|---|---|
| `apps/mobile/src/lib/phone.ts` | Numara denetimi (sunucuyla aynı kural), ayar sorgusu, ilk giriş kararı, geri sayım |
| `apps/mobile/src/ui/PhoneForm.tsx` | Numara + kod gönder + SMS kodu + kaydet formu |
| `apps/mobile/src/screens/PhoneScreen.tsx` | Telefonum ve ilk giriş doğrulama ekranları |
| `apps/mobile/app/telefon-dogrula.tsx`, `app/(personel)/telefon.tsx` | Ekran yolları |
| `apps/mobile/__tests__/phone.test.tsx` | 23 yeni test (mobilde toplam 57) |

## Kapsam dışı

- **Telefonda üye olma yok.** Uygulama personel içindir; hesaplar web'den
  açılır, personel davetle gelir. Kayıttaki SMS kodu web'de (19. aşama).
- Telefon uygulamasında yeni işletme hesabı açılmıyor; yeni hesapta SMS kodu
  web'deki hesap seçme ekranında soruluyor.
- Yurt dışı numaralar hâlâ kabul edilmiyor (yalnızca +90 5xx).

## Onur'a kalanlar

19. aşamadakilerle aynı; bu aşama yeni bir hesap ya da ayar istemiyor:

1. **SMS sağlayıcısı** (Netgsm hazır) ve **BTK onaylı gönderici adı**.
   Sağlayıcı açılınca telefon uygulaması da doğrulamayı kendiliğinden
   gösterir; uygulamayı yeniden yayınlamak gerekmez.
2. **Test sunucusunda dene:** `SMS_DRIVER=log` ile telefon uygulamasından
   giriş yap; "Telefonunuzu doğrulayın" ekranı çıkmalı, kod sunucu
   günlüğünde görünür.
3. **Mağaza hesapları** (Apple Developer, Google Play, Expo) 6. aşamadan beri
   bekliyor; uygulama mağazaya bunlarla yüklenir.
4. **Avukat / KVKK:** 19. aşamadaki not geçerli (numara SMS sağlayıcısına
   iletiliyor, özetler 2 gün tutuluyor).
