# k4-sadakat · kapatma turu (13-kapatma-turu.md, ekip k4-sadakat)

Dal: `kardo/k4-sadakat` · Göçler: `20270301172000_sadakat_dogum_gunu`, `20270301172100_mobil_kismi_iade`, `20270301172200_platform_ai_key` · DB testi kapısı 54462.

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
|---|---|---|---|---|
| 15 · Cüzdan kartı / konum | Kartta şube konumu ve yol tarifi | Yol tarifi yalnız katılma sayfasında ve kurulum ön izlemesinde; `/uye` kart ekranında konum yok, Şubeler sekmesinde konum izni reddi sessiz, kartın şubesi öne alınmıyor | `api/src/mobile-app/mobile-extras.service.ts` (`GET /mobile-app/branches` yanıtına `card` ve şube başına `mapUrl`), `api/src/pos/loyalty-location.ts`; `web/src/pages/pos/memberLocation.ts` (haversine, sıralama), `MemberAppLocation.tsx` (yeni), `MemberAppPage.tsx`, `MemberAppExtras.tsx` | Biz: kart ekranında en yakın şube mesafeyle; konum yalnız tarayıcıda, sunucuya gitmez; izin reddinde açıklama ve kartın şubesi üstte |
| Anasayfa / sadakat · doğum günü | Üyeye doğum gününde kutlama ve hediye | Kutlama yalnız personele | Program anahtarı (varsayılan kapalı), isteğe bağlı puan ya da hediye kodu, üye başına yılda bir (DB tekliği), gönderim kaydı, SMS ile otomatik ve elle gönderim, panoda "Bugün doğum günü olan üyeler" kartı (`api/src/loyalty/loyalty-birthday.{service,controller,scheduler}.ts`, `web/src/pages/panel/loyalty/LoyaltyBirthday.tsx`, `LoyaltyProgramPage.tsx`, `LoyaltyMembersPage.tsx`, `pano/PanoSection.tsx`) | Biz: izin denetimli, yılda bir garantili, kayıtlı, başarısız gönderim yeniden denenebilir (canlıda İYS'li ticari SMS gerekir) |
| 78 · Asistan kaynakları | Kaynak kayıt düzeyinde | Kaynak yalnız sayfaya götürüyordu | `api/src/ai/record-links.ts` (yeni), `tools.ts`, `ai.service.ts`; `web/src/components/assistant/AnswerSources.tsx`, `AssistantPanel.tsx`, `lib/ai.ts`. Kişi, stok ürünü (araçlar bugün bunları döndürüyor); adisyon, fatura, cari kuralı hazır. Kimliği araç çıktısında olmayan ve yetkisi/modülü/şube kapsamı olmayan bağlantı düşer; eski konuşmada izni kalkan bağlantı söner | Biz |
| 30 · Yapay zekâ anahtarı | Tek anahtar ayarı | Kurulum asistanı panelden, sürücü yalnız `AI_API_KEY`'den: iki kaynak | `api/src/ai/platform-key.ts` (tek kural: panel önce, sonra ortam), `platform-key-store.ts`, `provider.ts`, `ai.parts.ts`, `platform/ai-settings.controller.ts`, göç `20270301172200_platform_ai_key` (`platform_ai_key_sealed` SECURITY DEFINER), `scripts/apply-app-role.js`, `docs/yapay-zeka-saglayici.md` | Biz |
| 9 · Not kapsamı | Hazır not yalnız ilgili ürün/kategoride | Yalnız satış ekranında süzülüyordu; paket sipariş formu bütün notları gösteriyordu; sunucu denetlemiyordu | `web/src/lib/noteScope.ts` (`notesForMenuItem`), `pages/pos/delivery/OrderForm.tsx`, `SaleScreen.tsx`; `api/src/pos/note-presets.ts` (`scopeLineNote`), `tickets.service.ts`, `delivery/orders.service.ts`, `delivery.controller.ts` | Biz: iki ekran ve sunucu aynı kural; ayıklanan not olay kaydında |
| 54 · Mobil ödeme iadesi | Kısmi iade | Yalnız tam iade/iptal | `api/src/mobile-app/mobile-pos.service.ts` (`refundInfo`, `partialRefund`), `mobile-app.service.ts`, `mobile-app.controller.ts` (`GET/POST /mobile-admin/payments/:id/refunds`), `mobile-app.dto.ts`, göç `20270301172100_mobil_kismi_iade`; `web/src/pages/panel/loyalty/MobilePaymentRefund.tsx`, `MobileAppPage.tsx` | Biz: tutar ya da kalem; aşım ve eşzamanlılık korumalı; adisyonda kendiliğinden ters kayıt; neden, yapan kişi ve geçmiş görünür. Sağlayıcı sahte |

## Yapılmayanlar

- **15:** Expo uygulamasına (`apps/mobile`) ekleme yok: o uygulama yalnız personel uygulaması, içinde üye kartı yok. Üyenin mobil kartı `/uye` (PWA); konum orada. Cüzdan kartı ve yaklaşınca bildirim kapsam dışı.
- **15 dil:** `pages/pos/` (üye uygulaması) için sözlük parçası yok (`areaOf` → `pos`; `pos1/pos2` yalnız `pages/panel/pos`). Metinler sarıldı, çeviri yazılmadı (ortak kural: parçası olmayan alanda yalnız sar).
- **Doğum günü:** e-posta kanalı yok (üye e-postası yalnız özet olarak saklanıyor); push kanalı eklenmedi; katılma sayfasında ve uygulamada iletişim izni kutusu yok (izin panelde üye kartından veriliyor).
- **78:** Adisyon, fatura, cari bağlantı kuralı yazıldı ve birim testli, ama bugün bu kayıtları tek tek döndüren asistan aracı yok; pratikte kişi ve stok ürünü bağlantısı çıkar. Görev kaydı (ayrıntı rotası yok), `week_hours`, `leaves_week` bağlantısız.
- **9:** QR, kiosk ve platform siparişinde not ayıklanmadığı (bilerek) db testiyle sınanmadı; kod yolunda işaret kapalı.
- **54:** Kısmi iade şu durumlarda gerekçeli 409: gel-al siparişi; kapalı adisyonda tutarla iade (yalnız kalem); kapalı adisyonda uygulama ödemesinden sonra başka ödeme varsa. Gün sonu için ayrı denetim yok; adisyon komutlarının kendi kasa/yetki/onay kuralları geçerli.

## Onur'a söylenecek

1. **Doğum günü, iletişim izni:** üyeye yeni `contact_consent_at` alanı; bütün var olan üyelerde boş. Anahtar açılsa bile personel izni işaretleyene kadar kimseye kutlama gitmez.
2. **Doğum günü, ticari ileti:** kutlama ticari SMS sayılır; var olan Netgsm sürücüsü OTP paketi ve İYS dışı. Canlıda açmadan önce İYS kaydı ve ticari SMS paketi gerekir. Yalnız sahte sağlayıcıyla denendi.
3. **Doğum günü, zamanlayıcı:** `LOYALTY_BIRTHDAY_INTERVAL_MINUTES` (varsayılan 0 = kapalı, önerilen 30; gönderim işletmenin yerel saatiyle 10:00–21:00). Kurulum dosyalarına (k4-personel'in 5. işi) eklenmeli.
4. **Doğum günü, kısıt gevşedi:** göç `mobile_gift_redemptions_values_check`'i `points > 0` → `points >= 0` yapıyor (puansız hediye kodu için). Süresi dolan puansız kod 0 puanlık "Hediye iadesi" hareketi yazar.
5. **Doğum günü, çift puan:** müşteri uygulamasının kendi doğum günü kuralı aynı yıl puan verdiyse bizim kutlama puan vermez; ters sıra (önce bizim kutlama) uygulama kuralında engellenmiyor. Doğum günü, uygulamayla ortak `mobile_member_profiles` tablosunda.
6. **Yapay zekâ anahtarı:** sürücü artık platform panelinde o sağlayıcı için açık anahtar varsa onu kullanır (en geç 30 sn), yoksa `AI_API_KEY`. Canlıda ikisi farklıysa asistan panel anahtarına geçer. `AI_DRIVER` verilip `AI_API_KEY` yoksa sunucu başlar (anahtar panelden). Panel yönetilmiyorken ve `POS_ONBOARDING_AI_ENABLED=true` iken kurulum asistanı `AI_API_KEY`'i de okur (OpenAI'da eski `POS_ONBOARDING_OPENAI_KEY`'den önce). İlk panel kaydı ortam anahtarlarını panele mühürler. Panelde kapatılan sağlayıcıda sürücü ortam anahtarına düşer, kurulum asistanı düşmez. Dağıtımda `apply-app-role.js` yeniden çalıştırılmalı.
7. **Not kapsamı, sunucu:** reddetmek yerine **ayıklama** seçildi (satır notu serbest metin; reddetmek çevrimdışı kuyruğu ve müşteri yollarını kırardı). Yalnız personel yollarında: notta "·" ile ayrılmış bir parça, o ürünün kapsamı dışındaki etkin bir hazır notla birebir aynıysa çıkarılır; elle yazılan başka metin kalır; çıkan parça olay kaydına `droppedNotes` olarak yazılır. **Varsayılan değişikliği:** kasiyer kapsam dışı bir hazır not metnini elle birebir yazarsa o parça da düşer.

   | Yol | Davranış |
   |---|---|
   | Kasa ADD_ITEM / UPDATE_LINE / SET_NOTE (çevrimdışı kuyruk dahil) | Ayıklanır, reddedilmez |
   | Paket sipariş formu (`POST /orders`, personel) | Ayıklanır |
   | Platform siparişi ve `pull` | Dokunulmaz (not müşterinin) |
   | QR ve kiosk siparişi | Dokunulmaz (müşteri metni) |
   | Mobil gel-al siparişi | Dokunulmaz |
   | Mobil hediye ADD_ITEM | Kural uygulanır; "Uygulama hediyesi" notunda pratikte değişiklik yok |
   | Dış API `POST /v1/sales` | Uygulanmaz (adisyon kalemi yaratmıyor) |

8. **Mobil iade, tam iade değişti:** tam iade/iptal artık yalnız kalan (kısmi iadeden sonra) tutarı iade eder ve `refunded_amount`'ı tutara eşitler. Açık adisyonda uygulama ödemesi silinip kalan tutar yeniden işlenir (düşerse saat yeniden dener; saat son 2 günün ödemelerine bakar). Kapalı adisyonda sağlayıcı iadesi düşerse adisyon iadesi geri alınmaz (tam iadedeki var olan riskle aynı; sahte sağlayıcıda oluşmuyor).
9. **Ortak dalla birleştirme:** `kabuk.ts` (6 dil) çakışmasında ortak dalın dosyası alındı, asistanın iki anahtarı (`Stok ürünü`, `{kind}: {label}`) sona eklendi. Doğum günü ekibinin `tur.ts`'e yazdığı `Kutla`, `Gönderilemedi`, `Yeniden dene` başka parçalarda (genel, lib, pos1/2) farklı çevrili olduğu için `tur.ts`'ten çıkarıldı; o parçaların çevirisi kullanılıyor.

## Sınama

Hepsi teslimden önce ortak dal (`origin/kardo/ustunluk`) birleştirildikten sonra, Node 22.

- `npm run prisma:generate -w apps/api`: tamam.
- API tip denetimi (`tsc --noEmit`): 0 hata. Web tip denetimi: 0 hata.
- Web vitest: `src/i18n`, `pages/pos/memberLocation`, `MemberAppLocation`, `MemberAppPage`, `components/assistant`, `pages/panel/ai`, `pages/panel/loyalty`, `pages/panel/pano`, `pages/pos/delivery`: 31 dosya, 410/410 geçti.
- `node scripts/i18n-denetim.mjs`: altı dilde 0 eksik, 0 yer tutucu uyumsuz, 0 parçalar arası çelişki. Dokunulan dosyalarda varsayılan ve `--genis` sayım ortak daldaki sayıdan fazla değil (yeni satır yok; `MemberAppExtras.tsx` 100 → 85).
- API birim (jest): `src/ai src/platform src/loyalty src/overview src/pos/note-presets` 23 dosya 227/227; `src/mobile-app src/pos/delivery src/pos/note-presets src/pos/tickets src/pos/loyalty` 26 dosya 473/473.
- DB testleri (kapı 54462, tek koşu, 21 dosya): `k4-ai-anahtar`, `k4-sadakat-dogum-gunu`, `k4-sadakat-konum`, `k4-sadakat-mobil-kismi-iade`, `k4-sadakat-not-kapsam` ile `ai`, `ai-s`, `ai-write`, `ai-own-keys`, `platform-ai`, `rls-coverage`, `bonus-loyalty`, `mobile-app`, `mobile-extras`, `mobile-pos`, `pano-home`, `pos-options`, `pos-options-d1c`, `pos-options-extras`, `u-sadakat-qr-loyalty`, `u-sadakat-qr-menu`: 21/21 dosya, 153/153 test geçti. (`k4-ai-anahtar` ilk koşuda, panel başka dosyada önceden yönetildiği için düştü; test sıra bağımsız yapıldı, tek başına ve toplu koşuda geçiyor.)
- Mobil (Expo): değişiklik yok, koşulmadı.

## Bizde zaten daha iyi olanlar

- `/uye` Şubeler sekmesinde "en yakın" sıralaması zaten vardı; bu turda kart ekranına taşındı ve izin reddi görünür yapıldı.
- Personel doğum günü kutlaması (günde bir, duyuruyu kapatanı bildirir) aynen duruyor.
