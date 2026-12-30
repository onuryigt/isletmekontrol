# Yöneticinin oturum yönetimi: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Beş parça: kişinin açık oturumları, toplu işlem, telefona bağlama, kasaya yalnız QR ile giriş, personelin gözünden görme.

Bütün uçlar `Authorization` ve `X-Account-Id` ister (telefona bağlamanın herkese açık üç ucu hariç). Yazılmamışsa izin `MEMBER_MANAGE`'dir. Hata gövdesi `{ statusCode, code, message }`; `message` isteğin dilindedir, ekran karara `code` ile varır.

## Ortak kural: kimi yönetebilirim?

Kişi, bağlı olduğu bütün birimlerle birlikte yöneticinin kapsamında olmalı ve yöneticiden yetkili olmamalıdır. Hesap sahibine yalnız başka bir hesap sahibi dokunur. Kimse bu uçları kendisi için kullanamaz.

| Kod | Durum | Anlamı |
|---|---|---|
| `MEMBER_NOT_FOUND` | 404 | Bu hesapta böyle biri yok |
| `MEMBER_SELF` | 403 | İşlem kendisi için |
| `MEMBER_OWNER` | 403 | Hesap sahibi |
| `MEMBER_NOT_COVERED` | 403 | Kişinin bir birimi yöneticinin kapsamı dışında |
| `MEMBER_WIDER_RIGHTS` | 403 | Kişinin yetkisi yöneticininkinden geniş |

## 1. Kişinin açık oturumları

- `GET /members/:id/sessions` → `{ items: [{ id, device, app, appVersion, firstSeenAt, lastSeenAt }] }`
- `DELETE /members/:id/sessions/:sessionId` → `{ closed: 0 | 1 }`
- `POST /members/:id/sessions/close-all` → `{ closed: n }`

`device` hesabım sayfasındaki oturum listesiyle aynı nesnedir (`GET /me/sessions`). `app`: telefon uygulaması ise `true`. `appVersion`, istemcinin yolladığı **`X-App-Version`** başlığından gelir (en çok 40 karakter; örnek `2.4.1`). Başlık yollanmadıkça `null`'dır: panel ve telefon uygulaması her istekte bu başlığı eklemelidir.

**Hesap sınırı.** Bir kişi birden çok hesapta üye olabilir ve tek oturumla hepsine girer. Bu yüzden:

- Listede yalnız **bu hesapta kullanılmış** oturumlar vardır. Kişinin başka bir hesabı olduğu, orada oturumu bulunduğu hiçbir alandan anlaşılmaz.
- Kapatma bu hesabı keser. Kişi yalnız bu hesabın üyesiyse oturum tümüyle biter. Başka hesapta da üyeyse oturum bu hesaba kapanır, öbür hesapta sürer. Yanıt iki durumda aynıdır; ekran da ayrım yapmaz.
- Kapanan oturumun eski ve yenilenmiş jetonu, açık canlı bağlantısı ve o cihazın bildirim aboneliği hemen biter. Kişi yeniden giriş yapınca bu hesabı yine kullanır; işe girişi kesmek için kişi pasife alınır.

IP adresi ve tarayıcının ham bilgisi yöneticiye verilmez. Kasadaki PIN oturumları ve dış asistan bağlantıları bu listede yoktur; onların kendi ekranları vardır.

Kapatma işlem kaydına yazılır, kişiye bildirim gider. "Hepsini kapat" bu hesapta henüz kullanılmamış, listede görünmeyen oturumları da geçersiz kılar; `closed` yalnız listedekileri sayar, bu yüzden `closed: 0` dönse de işlem yapılmış ve kaydolmuştur. Aynı yetkili bir dakika içinde yinelerse ve kapanan oturum yoksa ikinci kayıt yazılmaz. Kişiye haber yalnız gerçekten bir oturumu kapandıysa gider. Ekran: kişi ayrıntısında liste, satırda "Kapat", altta "Hepsini kapat" (onaylı). Tek oturumda `closed: 0` hata değildir, oturum o arada kapanmıştır; liste yenilenir.

Oturumu kapatılan istemci 401 `SESSION_ENDED` alır ve giriş ekranına döner; bu davranış yeni değildir.

## 1.1 Yalnız telefon uygulamasından giriş

`GET /members/:id/sessions` yanıtının kökünde `appAccess: { allowed, stoppedAt, stoppedByName }`. Alan yoksa sunucu eskidir ve ekran bölümü çizmez.

`PUT /members/:id/app-access` gövdesi `{ "allowed": false }` ya da `{ "allowed": true }`; yanıt aynı `appAccess` nesnesidir. Aynı değer yinelenirse hiçbir şey yazılmaz.

- Durdurulunca kişi telefon uygulamasında bu hesabı açamaz: açık uygulama da, yeniden giriş yapan uygulama da `403 APP_ACCESS_STOPPED` alır. Canlı bağlantısı kapanır, telefonuna bildirim gitmez, bekleyen telefona bağlama kodu geçersiz olur ve yenisi üretilmez (`409 APP_ACCESS_STOPPED`).
- Tarayıcı, kasa PIN'i ve kişinin başka hesapları etkilenmez. Kasaya telefonla QR okutarak giriş uygulamanın işidir; o da durur. Kasaya yalnız QR ile giren kişide ekran bunu onay penceresinde söyler.
- Oturumlar silinmez: yeniden açılınca uygulama giriş istemeden sürer.
- Uygulama, istemcinin kendini tanıttığı `User-Agent` ile ayrılır. Bu bir çalışma düzeni ayarıdır; kişinin hesaba girmesini kesin olarak engellemek için kişi pasife alınır.
- İşlem kaydına yazılır (`member.app_access_changed`), kişiye haber gider.

## 2. Toplu rol, pasife alma ve geri alma

`POST /members/bulk` (200)

```json
{ "action": "ROLE", "roleId": "uuid", "members": [{ "id": "uuid", "expectedVersion": "q3ZkT0…" }] }
```

`action`: `ROLE` (`roleId` zorunlu), `DISABLE` ya da `ENABLE` (pasife alınanı yeniden etkinleştirir). En çok 100 kişi, her kişi bir kez. `expectedVersion` kişi listesindeki `version`'dır: sayı değil, içeriği anlamsız bir **metindir**. Listeden geldiği gibi geri gönderilir, hesaplanmaz ve karşılaştırılmaz; başka türde gönderilirse istek 400 ile reddedilir.

```json
{ "done": 1, "unchanged": 1, "skipped": 1, "items": [
  { "id": "…", "result": "DONE", "version": "b81xRm…", "pinRemoved": true },
  { "id": "…", "result": "UNCHANGED", "version": "Zp0e5c…" },
  { "id": "…", "result": "SKIPPED", "code": "MEMBER_CHANGED", "message": "…" } ] }
```

- Her kişi ayrı işlenir ve tek kişilik `PATCH /members/:id` ile aynı kurallardan geçer. Birinin atlanması ötekileri durdurmaz.
- `UNCHANGED`: kişi zaten istenen durumda. Yarıda kalan istek aynen tekrarlanabilir; ikinci kayıt ya da bildirim oluşmaz.
- `pinRemoved`: yeni rol kasada geçmediği için kasa PIN'i kaldırıldı.
- Atlama kodları: ortak kodlar ve `MEMBER_CHANGED` (sürüm eski, listeyi yenileyin), `ROLE_NOT_FOUND`, `ROLE_OWNER_ONLY`, `ROLE_ABOVE_YOUR_RIGHTS`, `LAST_OWNER`, `MEMBER_COURIER_SHIFT_OPEN`, `MEMBER_DEPARTED` (`ENABLE`: işten ayrılan kişi kendi kartından yeniden işe alınır), `TILL_ROLE_NOT_ALLOWED`, `POS_PIN_BUSY` (tekrar deneyin), `NOT_ALLOWED`, `FAILED`. Bilinmeyen kodda `message` gösterilir. Tek kişilik uçta ayrı onay isteyen durumlar burada atlanır; kişi kendi sayfasından işlenir.

Ekran: sonucu özetler ("12 kişi güncellendi, 2 kişi atlandı"), atlananları adı ve `message` ile listeler.

## 3. Telefona bağlama

Yönetici:

- `GET /members/:id/phone-link` → `{ mode, link }`. `mode`: `SETUP` (kişinin parolası yok, telefonda kurar) ya da `LOGIN` (parolası var, onunla girer). `link`: `{ status, createdAt, createdByName, expiresAt, usedAt }` ya da `null`; `status`: `WAITING`, `USED`, `CANCELLED`, `EXPIRED`.
- `POST /members/:id/phone-link` → aynı alanlar ve `token`, `url`, `qrSvg`. **Bağlantı yalnız bu yanıtta vardır**, sonradan okunamaz. Yenisi üretilince öncekisi geçersizdir.
- `DELETE /members/:id/phone-link` → `{ cancelled }`

Bağlantı 15 dakika geçerli ve tek kullanımlıktır; kişi pasife alınınca ya da işten ayrılınca da biter. QR ekranda açıkken `GET` ile birkaç saniyede bir bakıp `USED` olunca kapatın.

Kodlar: ortak kodlar, `PHONE_LINK_PERSON_PASSIVE` 409, `ROLE_ABOVE_YOUR_RIGHTS` 403.

Telefon (oturumsuz, bağlantı `…/m/baglan#<token>`):

1. `POST /auth/phone-link/preview` `{ token }` → `{ mode, accountName, fullName, emailHint, expiresAt }`
2. `LOGIN`: `POST /auth/phone-link/login` `{ token, password }` → girişteki yanıtın aynısı. İki aşamalı girişi olan kişide `{ twoFactorRequired, challenge, expiresInSeconds }` döner ve bilinen `POST /auth/login/2fa` ile tamamlanır.
3. `SETUP`: `POST /auth/phone-link/setup` `{ token, email, password, acceptTerms, acceptPrivacyNotice }` → oturum. Kişi kasa personeliyken panel kullanıcısı olur; geçmişi, birimleri, rolü ve PIN'i korunur. E-postası doğrulanmamış başlar, doğrulama kodu gider.

Yönetici hiçbir adımda parola görmez ve belirlemez. **Parolası olan kişide bağlantı parolanın yerine geçmez**, yalnız girişi kısaltır; başka hesapta da üye olan kişi hep bu yoldadır.

Kodlar: `PHONE_LINK_INVALID` 404 (yok, süresi dolmuş, kullanılmış, iptal: tek yanıt), `PHONE_LINK_WRONG_PASSWORD` 401 (`attemptsLeft`), `PHONE_LINK_TRY_LIMIT` 429, `PHONE_LINK_EMAIL_USED` 409.

Ekran: `/m/baglan` jetonu adresin `#` parçasından okur, okuyunca adres çubuğundan siler, sunucuya yalnız gövdede yollar. Bağlanan cihaz ve sürüm 1. bölümdeki listede görünür.

## 4. Kasaya yalnız QR ile giriş

`PUT /pos/staff/:membershipId/qr-only` `{ "enabled": true }` → `{ qrOnly }`. İzin kasa personelinin PIN'ini yönetmekle aynıdır. Varsayılan kapalıdır.

Açıkken kişi kasaya yalnız telefonundan QR onayıyla girer. PIN'i silinir; yenisi verilemez ve kişi kendisi de belirleyemez.

- `qrOnly` alanı `GET /pos/staff`, `GET /pos/me/pin` ve kasanın personel listesinde vardır; bu kişide `hasPin` `false`'tur.
- Kapatınca eski PIN geri gelmez, yeni PIN verilir.
- **Yönetici onayı:** işaretli kişinin PIN'i onayda ve personel puanı harcamada da geçmez; onayı telefonundan (uzaktan onay) verir. PIN'i bilmek hiçbir yerde yetmemelidir.
  - Kasada PIN'iyle onaylayacak başka kimse yoksa yanıt yine 403 `POS_APPROVAL_REQUIRED`'dır; `approvers` boş gelir, `details` içinde "Uzaktan onay isteyin" ve kimin onaylayabileceği yazar. Ekran PIN alanı göstermez, "Uzaktan onay iste" düğmesini öne çıkarır (`POST /pos/terminal/approvals/ticket/:id`, komutun aynı gövdesi). Şubede uzaktan onay ayarı yapılmış olması gerekmez. Ayar yapılmış ve kişi onaycılar arasında değilse kişi sayılmaz.
  - `POS_NO_APPROVER`, kasada PIN'iyle onaylayacak biri ve telefonundan onaylayacak işaretli ya da uzaktan onay ayarında seçili biri yoksa döner.
  - `GET /pos/terminal/approvers` yalnız kasada PIN girebilenleri verir. İşlem kurallarındaki `approverCount` ve kural kaydı (422 `APPROVER_REQUIRED`) telefonundan onaylayabilen işaretli kişiyi de sayar.
- **İnternet kesikken** (aşağıdaki işi yapmış ekranda) PIN yine çalışmaz. Kasada başka yetkili girer; kimse yoksa bağlantı gelince yönetici işareti kaldırıp yeni PIN verir. Kişinin o kasada açık oturumu varsa bilinen süre kuralıyla sürer.
- **Kasanın yerel kopyası:** kasa `qrOnly` olan kişi için çevrimdışı PIN kaydı oluşturmaz, eskisini personel listesini ilk aldığında siler. Bu iş ekrandadır: yapılana kadar, kişinin işaretten önce o kasada açılmış çevrimdışı PIN kaydı son çevrimiçi girişinden 7 gün sonrasına kadar kesinti sırasında geçerli kalır. Bağlantı gelince PIN'le ne giriş ne onay yapılır.
- **PIN'in silindiğini ya da değiştiğini anlama:** kasanın personel listesinde her kişide `hasPin` (yalnız QR ile girende `false`) ve `pinVersion` (kısa metin; yalnız QR ile girende `null`) vardır. `pinVersion` PIN her kaydedildiğinde değişir (aynı PIN yeniden verilse de); giriş, hatalı deneme ve kilit onu değiştirmez. Kasa giriş yanıtının `staff` bölümünde de gelir. PIN'i ya da özetini vermez.
  - `hasPin` `false` ise ya da cihazdaki kaydın sürümü listedekinden farklıysa kasa çevrimdışı PIN kaydını siler. Böylece işaret, kasa bağlantısızken açılıp kapatılmış olsa da eski PIN kalmaz.
  - İşareti kaldırılan kişi yeni PIN alana kadar listede yoktur. **Sunucudan yeni gelen** listede olmayan kişinin cihazdaki kaydı da silinir.
  - Cihazdaki kayıtta sürüm yoksa (eski ekranla açılmış) kayıt yalnız bu yüzden silinmez; kişinin ilk çevrimiçi girişinde sürümle yenilenir.
  - Alanlar hiç yoksa sunucu eskidir, eski davranış sürer. `pinLength`'in `null` olması PIN'in olmadığını göstermez.
- **Yerel merkez:** işaretten sonra o cihazda yalnız QR girişi personel kanıtı yazar. İşaretten önceki PIN girişi de 7 gün boyunca kanıt sayılmaya devam eder; böylece kesintide yapılmış satış bağlantı gelince kaybolmaz.

Kodlar: `POS_QR_ONLY` 403 (PIN ile giriş ya da onay) ve 409 (PIN verme ya da belirleme), `POS_QR_ONLY_SELF` 403 (kendi işareti; hesap sahibi hariç), `POS_QR_ONLY_NEEDS_PHONE` 409 (kişinin telefonda oturum açacak hesabı yok; önce telefona bağlayın).

Ekran: kişi kartında anahtar; açarken "PIN'i silinecek" uyarısı. Kasada `POS_QR_ONLY` gelince PIN alanı yerine QR girişi açılır.

## 5. Personelin gözünden görme

`POST /members/:id/view` → `{ viewToken, viewSessionId, accountId, membershipId, fullName, expiresAt }`

Yeni sekme `viewToken` ile (`Authorization: Bearer`) ve aynı `X-Account-Id` ile açılır. Destek ekibinin görüntüleme sekmesiyle aynı düzendir: jeton sekmeye özel tutulur, yöneticinin kendi oturumunun üzerine yazılmaz.

- 15 dakika sürer, uzamaz. Bir yönetici aynı anda bir kişiyi görür; yenisi eskisini bitirir.
- Görünüm yalnız okur. Yeni yazılan ve izin bildiren bir `GET` ucu bu görünümde kendiliğinden açılır; kişiye özel ya da gizli veri dönen bir uç eklenirken bu düşünülmelidir (`memberViewOpens`).
- `GET /me` yanıtında `memberView: { sessionId, accountId, membershipId, fullName, expiresAt }` vardır; şerit bununla çizilir. Kişinin e-postası, telefonu ve başka hesapları gelmez.
- `GET /me/access` kişinin rolünü, birimlerini ve **iki tarafın kesişen** izinlerini verir; menü buna göre çizilir. Bir izni kişi kullanıp yönetici aynı genişlikte kullanamıyorsa o izin tümüyle düşer.
- Yalnız okuma. Her yazma, indirme ve dışa aktarma 403 `MEMBER_VIEW_READ_ONLY`. İlk açılışta kendi varsayılanını oluşturan az sayıda okuma ucu da (örneğin hiç açılmamış ödeme yöntemleri) bu kodu verir; ekran "Bu sayfa görüntüleme sırasında açılmaz" boş durumunu gösterir.
- Kişiye özel sayfalar kapalıdır: hesap ve güvenlik ayarları, oturumlar, bildirimler, mesajlar, geri bildirim, destek, asistan, özlük dosyası ve talepleri, izin talepleri, primi, eğitimleri, telefon ana sayfası.
- Kimse kendi hakkındaki uyarı, ikaz ve notları ya da kendi düzeltme isteğini yönetici ekranından göremez (hesap sahibi hariç). Görüntülemede bu kural hem bakan hem görülen kişi için geçerlidir: ikisinin kayıtları kapalıdır, `can.recordsView` `false` gelir.
- Kişinin kendi vardiya, mesai ve görev listesi, yönetici o kayıtların bulunduğu bütün şubeleri görebiliyorsa görünür.
- Görüntüleme kişinin kimliğiyle çalışmaz; "benim" diyen bölümler boş gelebilir.

Bitirme: sekmeden `POST /member-view/end` (görüntüleme jetonuyla) → `{ endedAt }`. Süre dolunca, yönetici çıkış yapınca ya da oturumu kapatılınca, yetkisi kalkınca, kişi pasife alınınca kendiliğinden biter: 401 `MEMBER_VIEW_ENDED`. Ekran bu kodda giriş sayfasına değil "Görüntüleme bitti" sayfasına gider ve yöneticinin oturumuna dokunmaz.

Başlatma kodları: ortak kodlar, `MEMBER_VIEW_NO_PANEL` 409 (pasif kişi ya da yalnız kasa personeli), `MEMBER_VIEW_SIGN_IN` 403 (yeniden giriş gerekir).

Başlama ve bitirme işlem kaydına yöneticinin adıyla yazılır. Kendiliğinden biten görüntülemede ayrı bitiş satırı yoktur; bitiş anı başlama kaydındaki `expiresAt` değerinden geç olamaz. Kişiye bildirim gitmez.

## Panelin çevireceği etiketler

İşlem kaydı: `member.sessions_closed`, `member.phone_link_created`, `member.phone_link_cancelled`, `member.phone_link_used`, `member.view_started`, `member.view_ended`, `pos.qr_only_set`. Türkçe adları `src/audit/audit.ts` içindedir; öbür dillerde panel çevirir.

## Eski sürümlerle uyum

- Var olan uçların yanıtlarına yalnız alan eklendi. Yeni alanları bilmeyen ekran aynı çalışır.
- Eski kasa ekranı `qrOnly` kişiyi PIN'i olmayan kişi gibi gösterir; bağlantı varken PIN denemesi reddedilir. Kesintide, kasada önceden duran çevrimdışı PIN kaydıyla giriş kayıt süresi (7 gün) dolana kadar sürer; hemen kapanması için kasa ekranı güncellenmelidir (4. bölüm).
- `X-App-Version` yollamayan istemci çalışır, listede sürümü boş kalır.
- Göçler yalnız tablo ve sütun ekler; önceki sunucu sürümü yeni şemayla çalışır. Önceki sürüme dönülürse işaretli kişinin PIN'i yine geçmez.
