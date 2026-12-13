# 53. aşama: telefonda yönetici ekranları

Yönetici telefondan günü izler ve günlük işleri bitirir: "Durum" ekranında
ciro, içeride olanlar ve dikkat isteyenler; canlı mesai durumu; birleşik onay
kutusu; giriş-çıkış düzeltmesi; vardiya yazma ve düzenleme; personel listesi ve
salt okunur kişi kartı. Herkes için uygulama kilidi (yüz tanıma, parmak izi ya
da PIN), profil fotoğrafı ve haftalık kişisel özet eklendi. 43. aşamadan
kalan mobil görev eksikleri (hedef türü, bayraklar, değerlendirme) kapatıldı.

Kapsam: P49 (canlı mesai durumu), P50 (kilit, profil fotoğrafı, haftalık
özet), G11 (yönetici ana ekranı). Eşleşme dosyasında satırı yok (rakibin
yönetici uygulaması); dalga 4 planının 53. fazıdır.

## Ekranlar (apps/mobile)

| Ekran | Yol | Kapı |
| --- | --- | --- |
| Durum (yönetici ana ekranı) | `/yonetici` | yönetici (herhangi bir yönetim izni) |
| Canlı durum | `/durum?filtre=INSIDE\|LATE\|MISSING` | `ATTENDANCE_VIEW` (kendisi dışında) |
| Onaylar | `/onaylar?sekme=leaves\|shift-requests\|open-shifts\|overtime\|corrections\|operational` | sunucunun açtığı sekmeler |
| Mesai düzeltme | `/duzeltme?kisi=&gun=` | `ATTENDANCE_MANAGE` |
| Vardiya yaz / düzenle | `/vardiya-duzenle?id=&sube=&gun=&kisi=` | `SHIFT_MANAGE` |
| Vardiya planı (artık yazılır) | `/vardiya-plani` | `SHIFT_MANAGE` |
| Personel | `/personel` | `MEMBER_VIEW` |
| Kişi kartı | `/kisi?id=` | yönetici; içerik sunucu yetkisiyle |
| Profilim (fotoğraf, kilit) | `/profil` | herkes |
| Haftalık özetim | `/haftalik-ozet?hafta=` | herkes |

- **Durum:** ciro (Satış modülü açıksa; dünün ve geçen haftanın aynı saatiyle,
  hedef varsa gerçekleşme), "Şu an" (içeride, molada, geç kalan, gelmedi;
  dokununca canlı durum süzülmüş açılır), "Beni bekleyenler" (onay sekmeleri
  ve sayıları; dokununca o sekme), bugün dikkat isteyenler (cümle telefonda
  kurulur, ilgili ekrana gider; karşılığı yoksa panelde), bugünün görevleri ve
  kısayollar. Ana ekranda yöneticiye "Durum" girişi ve bekleyen onay sayısı.
- **Canlı durum:** şube seçimi, süzgeç (hepsi, içeride, geç kalan, gelmedi),
  satırda fotoğraf ya da baş harfler, "Ara" (telefon yalnızca kişiyi personel
  listesinde görebilen yöneticiye gelir), satıra dokununca kişi kartı.
- **Onaylar:** mevcut `/approvals` uçları; tekli onay ve ret (ret gerekçesi
  zorunlu, en az 3 karakter), toplu onay ve ret (açık vardiya hariç; toplu
  retde not zorunlu), açık vardiyada "Bu kişiyi seç". Sonuç özeti gösterilir.
- **Mesai düzeltme:** son 8 gün; kaydı düzelt (gerekçe zorunlu), kaydı sil
  (gerekçe zorunlu), kişiden gelindiyse eksik kayıt ekle. Gece yarısını geçen
  çıkış ertesi güne sayılır; gelecekteki saat kabul edilmez. Değişiklik
  sunucudaki düzeltme geçmişine ve işlem kaydına yazılır (mevcut uçlar).
- **Vardiya yazma:** şube, kişi, gün (dünden 2 hafta sonrasına), saatler, not.
  Kaydetmeden önce `POST /shifts/check`; engel varsa sorunlar gösterilir ve
  yazılmaz, uyarı varsa (müsaitlik, haftalık süre, dinlenme) gösterilir ve
  "Uyarılara rağmen kaydet" `allowWarnings` ve `allowUnavailable` ile yazar.
  Düzenlemede `exceptShiftId` gönderilir; silme onay ister. Plan ekranında
  "Vardiya ekle", gün başına "+ Ekle" ve vardiyaya dokununca düzenleme.
- **Personel ve kişi kartı:** arama, şubeler, iletişim (arama düğmesi), bu
  haftanın planı ve çalışması, açık ve geciken görev, izinler; karttan
  "Mesaisini düzelt" ve "Vardiya yaz". Kart salt okunurdur.
- **Görevler (43. aşamadan kalanlar):** "Görev ver" hedef türü (ekip,
  kişiler (çoklu, her kişiye ayrı görev), roller), "Tamamlarken açıklama"
  zorunluluğu ve "Acil". Ekip görevlerinde "Değerlendirme" sekmesi: 1-5 puan
  ve yorum (`POST /tasks/:id/review`); listede hedef, bayraklar, tamamlama
  notu ve puan görünür.
- **Bildirimler:** düzeltme talebi, fazla mesai ve gün içi talep bildirimleri
  onay kutusunun ilgili sekmesini; ekip giriş-çıkış uyarıları canlı durumu;
  unutulan çıkış düzeltme ekranını; haftalık özet bildirimi haftalık özeti açar.

## Uygulama kilidi

- Varsayılan kapalı; Profilim'den açılır. Telefonda kayıtlı yüz tanıma ya da
  parmak izi varsa açarken bir kez doğrulanır; yoksa 4-6 haneli PIN belirlenir
  (iki kez yazılır).
- Açılışta ve arka planda seçilen süreden uzun kalınca (hemen, 1, 5, 15
  dakika; varsayılan 5) kilit ekranı gelir. Kilit ekranı gezinmenin üstünü
  örter, açık ekran ve form kaybolmaz. Biyometrik varsa kendiliğinden sorulur.
- PIN 5 kez yanlış girilirse oturum kapatılır. Kilit ekranında "Çıkış yap"
  her zaman vardır (PIN'i unutan yeniden giriş yapar).
- Ayarlar (açık mı, süre, PIN) telefonun güvenli deposunda (iOS Keychain,
  Android Keystore) tutulur ve çıkışta silinir. Kilidi kapatmak da doğrulama
  ister.
- Yalnız "background" durumu sayılır: iOS'ta doğrulama penceresi uygulamayı
  "inactive" yapar, bu yeniden kilitlemez.

## Profil fotoğrafı

- Fotoğraf kişiye aittir (bütün işyerlerinde aynı), `users` tablosunda durur.
  Dosya özlük fotoğrafının deposuyla aynı desende saklanır (`AvatarStorage`).
- `GET /me/avatar`, `POST /me/avatar` (alan adı `file`), `DELETE /me/avatar`:
  hesap seçmeden çalışır (`@UserOnly`). Yanıt `{ hasAvatar, avatarUpdatedAt }`.
- `GET /members/:id/avatar`: seçili hesapta bir kişinin fotoğrafı; kişinin
  kendisi ya da onu kendisi dışındaki kapsamla `MEMBER_VIEW`,
  `ATTENDANCE_VIEW` veya `SHIFT_VIEW` ile gören yönetici. Görmeyen için 404.
- En çok 2 MB; JPEG, PNG ya da WebP (dosyanın baytlarından anlaşılır, uzantıya
  bakılmaz); sunucu yeniden boyutlandırmaz. Yanıtta `nosniff`, CSP `sandbox`,
  `Cache-Control: private, no-cache`.
- `GET /me`, kişi listesi, kişi kartı ve canlı durum satırı
  `avatarUpdatedAt` verir; istemci adrese `?v=` olarak ekler.
- Telefonda galeriden seçilir, kare kırpılır (sistem kırpma ekranı,
  `allowsEditing`, 1:1), %70 kaliteyle gönderilir; 2 MB üstü gönderilmez. Web
  PWA'da (`/m/profil`) fotoğraf tarayıcıda ortadan kare kırpılıp 512 piksele
  küçültülür.
- Kişisel veri dışa aktarımında fotoğrafın türü ve zamanı; hesabını silen
  kişinin fotoğraf dosyası ve alanları silinir.
- **54. aşama ile bağ (bu aşama ikinci indi):** Hesabım'ın Profil sekmesine
  (`/panel/hesabim`, `/m/hesabim`) "Profil fotoğrafı" kartı eklendi. Denetim
  ortak bileşendir (`components/ProfilePhotoEditor.tsx`); `/m/profil` da aynı
  bileşeni kullanır.
- Fotoğrafı kaldırmak her yerde onay ister (web'de onay penceresi, telefonda
  "Evet, fotoğrafı kaldır" adımı); onaysız istek gitmez.

## Haftalık özet

- `GET /me/weekly-summary?week=YYYY-AA-GG` (pazartesi; verilmezse geçen hafta,
  son 12 hafta seçilebilir). Bölümler izne bağlıdır, izni olmayan bölüm `null`:
  çalışma (`ATTENDANCE_SELF` ya da `ATTENDANCE_VIEW`), vardiya (`SHIFT_VIEW`),
  görev (`TASK_VIEW`), prim (`BONUS_SELF`, modül açıksa; dönemin tamamı).
- Çalışılan süre, planlanan süre, çalışılan gün, geç kalma, gelinmeyen
  vardiya, izinli gün, mola, açık kalan çıkış; günlere göre döküm; önceki
  haftayla fark; görevlerde kişinin tamamladığı, kendisine verilen,
  tamamlanma oranı, geciken açık görev ve ortalama puan.
- Pazartesi bildirimi: kişinin saat diliminde (ilk çalıştığı şubenin, yoksa
  Europe/Istanbul) pazartesi 09:00'dan sonra, salı günü sonuna kadar bir kez.
  `weekly_summary_sends` (hesap ve üyelik başına hafta tekil) gönderimi bir
  kez kılar. Haftada hiç kayıt yoksa bildirim gitmez. Bildirim kategorisi
  "Haftalık özet" (`WEEKLY_SUMMARY`), kişi bildirim ayarlarından kapatabilir.
- Zamanlayıcı `SCHEDULED_NOTICES_INTERVAL_MINUTES` aralığıyla çalışır (en az
  15 dakika); hesaplar `weekly_summary_account_ids()` ile bulunur.
- Telefonda `/haftalik-ozet`, web PWA'da `/m/haftalik-ozet`; ana ekranlarda
  "Haftalık özetim" girişi.

## Uçlar

| Uç | Açıklama |
| --- | --- |
| `GET /overview/mobile/home?branchId=` | Durum: ciro, şu an, dikkat isteyenler, beni bekleyenler, görevler |
| `GET /overview/mobile/status?branchId=` | Canlı personel durumu satırları |
| `GET /me/weekly-summary?week=` | Kişinin haftalık özeti |
| `GET/POST/DELETE /me/avatar` | Kendi profil fotoğrafı |
| `GET /members/:id/avatar` | Hesaptaki bir kişinin fotoğrafı |

Onay, düzeltme, vardiya, kişi ve görev uçları mevcut uçlardır; bu aşamada
değişmedi.

## Veri

Göç `20270127000200_mobile_manager`:

- `users.avatar_key`, `users.avatar_mime`, `users.avatar_updated_at`.
- `weekly_summary_sends` (`account_id`, `membership_id`, `week_start`,
  `worked_minutes`, `notified`): RLS açık ve zorunlu, `tenant_isolation`
  politikası, uygulama rolüne izinler, `TENANT_MODELS`, hesap dışa aktarımı.
- `weekly_summary_account_ids()` (SECURITY DEFINER): zamanlayıcının
  bakacağı hesaplar.

## Yeni bağımlılıklar (apps/mobile)

- `expo-local-authentication` `~58.0.3` (uygulama kilidi).
- `expo-image-picker` `~58.0.10` (galeriden fotoğraf seçme ve kırpma). Plan
  bu paketi galeri seçimi için tek ek olarak kabul ediyor.

İkisi de Expo'nun resmi paketleri, SDK 58'in `bundledNativeModules.json`
sürümleriyle npm kayıt deposundan kuruldu. `app.json` eklentileri: Face ID
açıklaması ve fotoğraf arşivi açıklaması (Türkçe); görüntü seçicinin kamera
izni QR okutma açıklamasıyla aynı bırakıldı (kamera izni kapatılmaz, QR giriş
kamerayı kullanır), mikrofon izni kapalı.

## Kararlar ve varsayımlar

- **"Durum" sekmesi ayrı ekran:** uygulama sekme değil yığın gezinmesi
  kullanır; Durum `/yonetici` ekranıdır ve ana ekrandan açılır.
- **Telefon numarası** canlı durumda yalnız `MEMBER_VIEW` (kendisi dışında)
  o şubeyi kapsayan yöneticiye gönderilir.
- **Ret gerekçesi** en az 3 karakter; toplu retde ortak not zorunlu. Açık
  vardiya toplu karara ve redde girmez (sunucu da kabul etmez).
- **Eksik kayıt ekleme** yalnız kişiden gelindiğinde (kişi ve şubeleri belli
  olsun diye); genel düzeltme ekranı o günün kayıtlarını listeler.
- **Kişi kartı salt okunurdur;** rol, birim ve özlük değişiklikleri panelde.
- **Kilit:** biyometrik varken PIN istenmez (telefonun kendi kodu yedek
  doğrulamadır); PIN yalnızca biyometrisi olmayan telefonda. PIN düz metin
  olarak yalnız güvenli depoda tutulur.
- **Profil fotoğrafında işlem kaydı yok:** işlem kaydı hesaba bağlıdır,
  fotoğraf ise kişiye; telefon değişikliği gibi kayda yazılmaz.
- **Fotoğrafı görme:** kişinin kendisi ya da onu yönetici kapsamıyla gören
  kişi; personel iş arkadaşının fotoğrafını görmez.
- **Haftalık özet bildirimi** kayıt yoksa gitmez; bildirim gövdesi tek
  cümlelik özettir (çalışılan süre, geç kalma, tamamlanan görev).
- **Saat dilimi:** haftalık özet kişinin ilk çalıştığı şubenin diliminde
  hesaplanır; şubesi yoksa Europe/Istanbul.
- **Web PWA** yönetici ekranı almaz (panel telefona uyumlu); haftalık özet ve
  profil fotoğrafı eklendi.

## Rakip şemasında karşılık

Eşleşme dosyasında bu fazın satırı yok (patron uygulaması). P49, P50 ve G11
maddeleri bu aşamada "var" oldu:

| Madde | Karşılık |
| --- | --- |
| G11 Yönetici ana ekranı | `/yonetici` (Durum) |
| P49 Canlı mesai durumu | `/durum` |
| P50 Uygulama kilidi | Profilim > Uygulama kilidi |
| P50 Profil fotoğrafı | Profilim (telefon), `/m/profil` (PWA), `/me/avatar` |
| P50 Haftalık kişisel özet | `/haftalik-ozet`, `/m/haftalik-ozet`, pazartesi bildirimi |

## Testler

- API uçtan uca: `test/phone-manager.e2e-spec.ts` (12 test: fotoğraf
  yükleme, tür ve boyut sınırı, başka şubenin müdüründen, personelden ve
  başka hesaptan görünmeme, kaldırma ve kişisel veri dışa aktarımı; Durum ve
  canlı durum yetki ve içerik, başka hesabın şubesi ve kişileri; haftalık özet
  bölümleri, hafta doğrulaması, bildirim zamanı ve tek gönderim; gönderim
  kayıtlarını ikinci hesabın göremediği).
  `test/intraday.e2e-spec.ts` (bildirim kategorileri), `test/rls-coverage`,
  `test/privacy` yeni tabloyla geçer.
- API birim: `src/workforce/weekly-summary.spec.ts` (hafta hesabı, çalışma
  ve görev rakamları, süre metni, özet cümlesi).
- Mobil: `__tests__/phone-manager.test.tsx` (30 test: kilit süresi, PIN,
  süzgeçler, bildirim yönlendirmeleri, yönetim menüsü, vardiya ve düzeltme
  saatleri, Durum ekranı, canlı durumda arama, onay kutusu tekli ve toplu,
  düzeltme gerekçesi, vardiya uyarı ve engel, plan ekranı, personel ve kişi
  kartı, rol hedefli görev, değerlendirme, kilit açılışı, arka plandan dönüş,
  PIN ve 5 yanlış PIN, fotoğraf yükleme ve boyut sınırı, kilit açma, PIN
  belirleme, haftalık özet). `__tests__/manager.test.tsx` görev verme testi
  hedef türüne göre güncellendi.
- Web: `src/pages/staff/weeklySummary.test.tsx` (hafta adı, bildirim
  bağlantısı, haftalık özet sayfası ve hafta seçimi, profil fotoğrafı yükleme
  ve onaylı kaldırma); `src/pages/panel/account/account.test.tsx` (Hesabım'da
  fotoğraf yükleme, onaylı kaldırma, desteklenmeyen türün gönderilmemesi).

## Açık kalanlar

- Fotoğraf sunucuda yeniden boyutlandırılmaz ve küçük resmi yoktur (ilk
  sürüm); liste ekranları tam fotoğrafı indirir.
- Canlı durum ve Durum ekranı kendiliğinden yenilenmez; aşağı çekerek
  yenilenir.
- Kilit ayarları cihaz başınadır; aynı kişinin başka telefonuna taşınmaz.
- Kişi kartında rol, birim ve özlük düzenleme yok (panelde).
- Haftalık özet bildirimi e-postayla gitmez (uygulama içi ve anlık bildirim).
