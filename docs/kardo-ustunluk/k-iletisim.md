# k-iletisim: genel merkez ↔ şube yazışması, öneri kutusu, destek iptal durumu ve yanıt süresi, telefonda yardım balonu

Dal `kardo/k-iletisim` (`origin/kardo/ustunluk` ucundan; iki kez birleştirildi, son birleştirme `30392409` sonrası). Göç aralığı 20270301152000–152999, PG kapısı 54462. Kaynak: `05-kapanis-turu.md` satırı, `denetim2-d.md` P24, `denetim2-c.md` 66, 69, 74, `00-rea-harita.md` (`hq-messages`, `hq_conversations[convert_to_ticket]`, `hq_inbox`, `branch_tickets`, `/suggestions`, `/feedback`, `tickets[cancel]`, yardım balonu).

## Kapanan (4 / 4)

### 1. Genel merkez ↔ şube yazışması (d: 3, P24) — Biz

- Şema: `hq_conversations`, `hq_messages` (RLS + FORCE + `tenant_isolation`, `tenant-filter.ts` kaydı). Göç `20270301152000_iletisim`.
- API `apps/api/src/iletisim/`: `GET /hq-messages` (süren, yanıtınızı bekleyen, okunmamış, kapanan, hepsi; şube ve metin süzgeci; sayaçlar), `GET /hq-messages/branches`, `POST /hq-messages` (çok parçalı, dosya eki), `GET /:id`, `POST /:id/read`, `POST /:id/messages`, `/close`, `/reopen`, `/due`, `/task`, `/support-ticket`, `GET /attachments/:id`.
- Yan kuralı (`hq-side.ts`): sahip ya da duyuru/görev yönetimi hesap veya işletme kapsamında olan kişi genel merkez; aynı izin yalnız şube kapsamında olan kişi kendi şubesinde şube yanı; diğerleri görmez (404).
- İki yönlü yazışma, tek dosya eki (JPG/PNG/GIF/WebP/PDF; destek ekiyle aynı denetim ve depo), okundu bilgisi yan başına (kim, ne zaman; mesajın altında "Şube gördü (ad) · zaman"), karşı yana bildirim (`HQ_MESSAGE`, bağlantılı), işlem kaydı.
- Göreve çevirme: yalnız genel merkez, mevcut `TasksService.create` ile şubedeki ekibe; son üç mesaj açıklamaya. Destek talebine çevirme: iki yan, `SUPPORT_CREATE` gerekir; mevcut `SupportService.create` ile.
- Ekran: `/panel/sube-yazismalari` (liste, `ResponsiveTable` ile dar ekranda kart) ve `/panel/sube-yazismalari/:id`; menü Personel › İletişim (yalnız şubeli işletme modelleri), tur `k-sube-yazismalari`.
- **Kardo'da olmayan fazlalık:** (a) aynı konuyu birden çok şubeye tek seferde açma (her şubeye ayrı dizi, ortak `groupId`, yanıtlar karışmaz); (b) "yanıt beklenen zaman" ve gecikme göstergesi (iki yanda "Yanıtınız gecikti", sayaçta gecikmiş sayısı); (c) "yanıtınızı bekleyen" süzgeci (son mesajı kimin yazdığına göre kim bekliyor).
- Not: Kardo'nun `branch_tickets` / `my_hq_tickets` ayrımı (şubenin genel merkeze "talep" açması) burada ayrı bir tür değil; şube de yazışma açar ve destek talebine çevirebilir.

### 2. Öneri ve geri bildirim (c: 74) — Biz

- Şema `product_feedback` (RLS). Uç `GET/POST /feedback` (her üye; kişi kendininkini, sahip hepsini görür; günde 20 sınırı). Platform: `GET /platform/feedback` (`platform_product_feedback` güvenli fonksiyonu, yalnız platform yöneticisi), `POST /platform/feedback/:id` (durum ve not; `platform_product_feedback_account`). `scripts/apply-app-role.js`'e yetki satırı eklendi.
- Ekran: `/panel/oneriler` (menü Yardım ve destek, tur `k-oneriler`), platform paneli `oneriler` (`adminPath("/oneriler")`) (menü "Öneriler"). Yardım balonunda "Öneri ya da geri bildirim" bağlantısı bulunulan sayfayı öneriye ekler.
- **Kardo'da olmayan fazlalık:** kapalı döngü: ürün ekibinin durumu (Yeni, İnceleniyor, Planlandı, Yayında, Şimdilik yok) ve notu gönderen kişiye panelde görünür, değişince bildirim (`FEEDBACK_UPDATE`) gider; ayrıca isteğe bağlı 1–5 memnuniyet puanı ve gönderildiği sayfa.

### 3. Destek talebinde "İptal edildi" durumu ve yanıt süresi (c: 66) — Biz

- `support_tickets` yeni alanlar `first_support_reply_at`, `cancelled_at`; durum kısıtına `CANCELLED` eklendi. Göç, var olan iptalleri (kapandı + iptal notu, destek yanıtı yok) `CANCELLED`'a taşır ve ilk yanıt zamanını yazışmadan doldurur.
- İptal artık `CANCELLED`; "süren" listesine girmez, ayrı "İptal edilen" sekmesi (panel ve platform); yazınca yeniden açılır. Platform listesi fonksiyonu (`platform_support_tickets`) yeniden tanımlandı: `cancelled` süzgeci, `active` iptali dışlar, ilk yanıt zamanı döner.
- Yanıt süresi göstergesi (`supportTiming`): ilk yanıt süresi ya da yanıt yoksa bekleme süresi; talep listesinde, ayrıntıda ve platform kutusunda rozet.
- **Kardo'da olmayan fazlalık:** talep türüne göre hedef ilk yanıt süresi (Acil 1 sa, Teknik 4 sa, Kurulum/Muhasebe 8 sa, Eğitim 1 gün, Özellik isteği 2 gün) ve "hedef aşıldı" işareti; panel başlığında son 90 günün ortalama ilk yanıt süresi.

### 4. Telefonda kısaltılmış yardım balonu (c: 69, a: 60) — Eşit → Biz

- `HelpBubble.tsx`: telefonda balon artık gizlenmiyor; küçük simge (sayfanın alt düğmelerinin üstünde, `bottom: 72`), açılınca alttan kısa sayfa: bu sayfanın turu, destek talebi, öneri gönder, her yerde ara, gizle.
- **Fazlalık:** balondan doğrudan öneri gönderme (sayfa bilgisiyle). WhatsApp hattı dış işletme hesabı ister: **kodla kapanmaz**.

## Testler

- API birim (jest `unit`): **2244 / 2244 geçti** (yeni `src/iletisim/hq-side.spec.ts`: yan kuralı, bekleme/okunma, yanıt süresi).
- API veritabanı (PG 54462): `test/hq-messages.e2e-spec.ts` (9 yeni), `test/support.e2e-spec.ts` (iptal ve süre beklentileriyle güncellendi), `test/rls-coverage.e2e-spec.ts`: **3 dosya, 23 / 23 geçti**.
- API tip denetimi (`tsc --noEmit`): hatasız. Web tip denetimi: hatasız.
- Web (vitest): `src/pages/panel/iletisim/iletisim.test.tsx` 6/6, `SupportCancel` 4/4, `SupportAccess` 5/5, `platformSupport` 4/4, `kabuk2` 12/12, `phase54` 13/13 geçti.
- **`src/lib/rehber.test.tsx`: 13 / 13 geçti** (son birleştirmeden sonra; iki yeni menü satırının elle yazılmış turu var).
- **`src/design/design.test.tsx`: 1 düşen** ("kaynak dosyalarda #rrggbb renk yok"). Düşüren 5 satır bu dalın değil, ortak daldan geliyor: `components/Barcode128.tsx:21`, `components/charts/chartExport.tsx:39`, `components/assistant/AssistantPanel.tsx:91`, `pages/panel/ShiftCalendarViews.tsx:755`, `pages/panel/report-delivery/ReportDeliveryPage.tsx:584`. Bu ekibin dosyalarında sabit renk yok; dokunulmadı.
- Tam web takımı ve tam veritabanı takımı koşulmadı (yalnız ilgili dosyalar).

## Göç

- `20270301152000_iletisim`

## Ortak dosyalara eklemeler (çakışma beklenebilir)

- `apps/api/prisma/schema.prisma` (dosya sonuna üç model; `SupportTicket`'a iki alan)
- `apps/api/src/db/tenant-filter.ts` (üç satır)
- `apps/api/src/audit/audit.ts`, `apps/api/src/platform/platform-audit.ts` (eylem adları)
- `apps/api/src/account/phase54.ts` (denetleyici ve sağlayıcı listesine yayılım)
- `apps/api/scripts/apply-app-role.js` (yetki satırı)
- `apps/web/src/pages/panel/PanelLayout.tsx` (iki menü satırı, iki simge içe aktarımı)
- `apps/web/src/routes.tsx` (dört tembel içe aktarım, beş rota)
- `apps/web/src/lib/guides.ts` (`PART_K_TOURS`), `apps/web/src/lib/navDescriptions.ts`
- `apps/web/src/pages/platform/PlatformLayout.tsx` (menü satırı)
- `apps/web/src/components/shell/HelpBubble.tsx`, destek sayfaları (`SupportPage`, `SupportTicketPage`, `PlatformSupportPage`), `api/phase54.ts`, `lib/phase54.ts`

## Riskler ve notlar

- Yazışma ekleri depoda destek ekleriyle aynı yol biçimini kullanır (`<hesap>/support/<yazışma>/<dosya>`): `account-files.ts`'deki anahtar kalıbı ortak dosya olduğu için değiştirilmedi.
- Yan kuralı yeni izin eklemeden mevcut `ANNOUNCEMENT_MANAGE` ve `TASK_MANAGE` kapsamından türetildi; ayrı "genel merkez yazışması" izni istenirse ileride eklenebilir.
- Bildirimlerde `entityType` olarak mevcut `BRANCH`/`ACCOUNT` kullanıldı (ortak türü değiştirmemek için); yönlendirme `link` ile.
- `platform_support_tickets` fonksiyonu DROP + CREATE ile yeniden tanımlandı (dönüş sütunu eklendi); aynı fonksiyona dokunan başka göç varsa sıra önemlidir.

## Yapılmayanlar

- Yardım balonunda WhatsApp: dış işletme hesabı ister, kodla kapanmaz.
- `design.test.tsx` düşüşü ortak daldaki beş dosyadan; bu ekibin işi olmadığı için düzeltilmedi.
- Tarayıcıda elle deneme yapılmadı; ekranlar birim testleri ve tip denetimiyle sınandı.
