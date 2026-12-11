# 6. aşama: personel için telefon uygulaması (Expo)

Personel artık mağazadan indirilecek bir telefon uygulamasıyla da çalışabilir.
Uygulama `apps/mobile` klasöründedir; web'deki V1 personel görünümüyle
(`/m`) aynı işleri yapar ve aynı API'yi kullanır. Mobil uygulamayı
indiremeyen personel V1 web görünümünü kullanmaya devam eder.

Mağaza, Apple, Google veya Expo (EAS) hesabı **açılmadı**; uygulama henüz
mağazaya yüklenmedi. Bunun için gerekenler aşağıda, "Mağazaya yükleme"
bölümündedir.

## Ekranlar

| Ekran | Ne var |
| --- | --- |
| Giriş | E-posta ve parola. Oturum telefonun güvenli deposunda (iOS Keychain / Android Keystore) tutulur |
| İşyeri seçimi | Kişi birden çok hesapta çalışıyorsa hangisiyle devam edeceğini seçer; tek hesapta otomatik geçilir |
| Ana ekran | Selamlama, hesap durumu uyarısı, rolün izin verdiği kartlar (giriş-çıkış, vardiya, görevler, izin), okunmamış bildirim sayısı, işyeri değiştirme ve çıkış |
| Giriş - çıkış | Saat, içerideyse ne zamandan beri, şube seçimi, sıradaki vardiya, son 14 gün. Şubede konum çemberi varsa giriş için telefonun konumu bir kez okunur; uzaklık kararı sunucuda verilir |
| Vardiyam | Önümüzdeki iki haftanın vardiyaları, güne göre |
| Görevlerim | Görevler, kontrol listesi maddeleri, "Tamamladım" ve "Yeniden aç" |
| İzin talebi | İzin türü, başlangıç ve bitiş günü, not; geçmiş talepler ve bekleyeni geri çekme |
| Bildirimler | Son 50 bildirim, okundu sayma; dokununca ilgili ekran açılır |

Ekranlar aşağı çekilerek yenilenir. Yönetici ekranları (onay, rapor, vardiya
yazma) bu aşamada telefona taşınmadı; yöneticiler V2 web panelini kullanır.

## Konum

- Konum yalnızca "Giriş yap" ve "Çıkış yap" düğmesine basıldığında, bir kez
  okunur. Arka planda konum izlenmez, uygulama "her zaman konum" izni istemez.
- İzin verilmezse giriş gönderilmez ve kişiye telefonun Ayarlar bölümünden
  izin vermesi söylenir. Konum 10 saniyede alınamazsa tekrar denemesi istenir.
- Çıkışta konum alınamasa da çıkış yapılır (web'deki gibi).
- İzin metni `app.json` içindedir ("Giriş ve çıkışınızı şubede olduğunuzu
  doğrulayarak kaydetmek için konumunuz kullanılır.").

## Telefon bildirimleri (push)

Sunucuya eklenenler:

- `push_devices` tablosu (hesaba özel, RLS açık): kişinin bu hesaptaki
  telefonlarının Expo push adresleri.
- `POST /notifications/devices` `{ token, platform: IOS|ANDROID }`: telefonu
  seçili hesapta kaydeder. Aynı telefon başka bir kişiyle kaydolursa eski kayıt
  yeni kişiye geçer (paylaşılan telefon).
- `POST /notifications/devices/unregister` `{ token }`: kişinin kendi kaydını
  siler. Uygulama çıkış yapılırken telefonun kayıtlı olduğu her hesap için
  bunu çağırır.
- `push` gönderim kanalı ve `PUSH_DRIVER` ayarı:
  - `none` (varsayılan): gönderilmez.
  - `log`: yalnızca sunucu günlüğüne yazar (geliştirme).
  - `expo`: Expo'nun push servisine gönderir (en fazla 100'lük paketler).
    `EXPO_ACCESS_TOKEN` verilirse kullanılır. Expo "bu adres artık geçersiz"
    derse kayıt silinir.
- Kullanıcı hesabını sildiğinde telefon kayıtları da silinir; hesap
  kapatılınca hesabın bütün satırlarıyla birlikte gider.

Bildirimi açmak için `.env` içinde `NOTIFICATION_CHANNELS` listesine `push` eklenir
ve `PUSH_DRIVER=expo` yapılır. Bu, aşağıdaki mağaza hazırlığından **sonra**
anlamlıdır; o zamana kadar uygulama push adresi almaz (bkz. `src/lib/push.ts`,
`no-project`), uygulama içi bildirim listesi yine çalışır.

Bildirime dokunulunca türüne göre izin, görev, vardiya ya da bildirim ekranı
açılır; bildirim başka bir hesaba aitse önce o hesaba geçilir.

## Geliştirme

```bash
cd apps/mobile
npm ci
# Telefon bilgisayardaki API'ye "localhost" ile ulaşamaz; bilgisayarın ağ adresini verin:
EXPO_PUBLIC_API_URL=http://192.168.1.20:3000 npx expo start
npm run typecheck
npm test
```

API adresi önce `EXPO_PUBLIC_API_URL` ortam değişkeninden, yoksa
`app.json` içindeki `extra.apiUrl` değerinden okunur. Üretimde API web
paneliyle aynı alan adında `/api` altında sunuluyorsa adres
`https://panel.ornek.com/api` biçiminde verilir.

`apps/mobile` kök `package.json` çalışma alanlarına (workspaces) dahil
değildir; kendi `package-lock.json` dosyası vardır. Sebep: Expo SDK 58'in
istediği React sürümü web uygulamasınınkinden farklıdır, ortak kurulumda
çakışır. Otomatik kontrollerde (CI) `mobile` işi bu klasörde ayrı kurulum
yapar, tip kontrolünü ve testleri çalıştırır.

Testler (`jest-expo` + React Native Testing Library) telefonun yerel
modüllerini (güvenli depo, konum, bildirim, yönlendirme) sahteleriyle
değiştirir (`jest.setup.ts`). Kapsam: API istemcisi ve hata mesajları, API
adresi, konum izni/zaman aşımı, push kaydı ve çıkışta silinmesi, bildirimden
ekrana yönlendirme, giriş, ana ekran kartlarının role göre görünmesi,
giriş-çıkış (konumla giriş, izin yok, şube uzak, şube seçimi, çıkış), izin
talebi ve geri çekme, görev tamamlama, bildirim listesi.

## Mağazaya yükleme (sahibin yapacakları)

Uygulamayı mağazalara koymak için aşağıdakiler gerekir. Hepsi şirket adına
açılmalıdır; kişisel hesapla açılan uygulama sonradan şirkete taşınabilir
ama uğraştırır.

1. **Apple Developer Program** üyeliği (yıllık ücretli; şirket olarak
   başvuruda D-U-N-S numarası istenir).
2. **Google Play Console** geliştirici hesabı (tek seferlik ücret; kuruluş
   hesabında kimlik ve adres doğrulaması yapılır).
3. **Expo hesabı** ve bir EAS projesi. `eas init` komutu proje kimliğini
   (`extra.eas.projectId`) `app.json` içine yazar; push adresi almak için bu
   şarttır. Derleme ve mağazaya gönderme `eas build` / `eas submit` ile
   yapılır; Expo'nun ücretsiz planı başlangıç için yeterlidir.
4. **Uygulama adı ve kimliği:** mağazada görünecek ad (şu an "İşletme
   Kontrol", ürün adı kesinleşince değişir), paket kimliği
   (`app.json` içinde şimdilik `com.example.isletmekontrol`; şirketin alan
   adıyla, ör. `com.firmaadi.uygulama`, değiştirilmeli; mağazaya bir kez
   yüklendikten sonra değişmez).
5. **Simge ve açılış görseli:** 1024×1024 simge, Android için ön/arka plan
   katmanları, açılış görseli (`apps/mobile/assets`, şu an Expo'nun
   varsayılanları).
6. **Push için anahtarlar:** iOS'ta Apple Push Notifications anahtarı, Android'de
   Firebase Cloud Messaging (FCM) bilgileri. EAS bunları derleme sırasında
   ister ve saklar.
7. **Mağaza bilgileri:** açıklama, ekran görüntüleri, destek e-postası,
   gizlilik politikası adresi (KVKK aydınlatma metni avukat onayından sonra
   yayımlanmalı), Google Play "veri güvenliği" formu ve Apple "gizlilik
   etiketleri" (konum: yalnızca uygulama açıkken, giriş-çıkış için;
   iletişim bilgisi: e-posta; kimlik: kullanıcı kimliği).
8. **İnceleme için deneme hesabı:** Apple ve Google inceleme ekibine giriş
   yapabilecekleri bir personel hesabı verilmelidir.
9. **API'nin yayında olması:** mağaza sürümündeki `extra.apiUrl` gerçek
   sunucu adresini göstermelidir (HTTPS).

Bunlar hazır olunca: `eas init`, `app.json` içinde ad/kimlik/simge
güncellemesi, `eas build --platform all`, `eas submit`, sunucuda
`NOTIFICATION_CHANNELS` içine `push` ve `PUSH_DRIVER=expo`.
