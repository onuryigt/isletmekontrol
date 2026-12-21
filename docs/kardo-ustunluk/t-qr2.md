# Kardo üstünlük turu, ikinci dalga: qr2 (şikâyet, geri bildirim formları, QR menü)

Dal: `kardo/t-qr2` · Göçler: `20270301129000_pos_complaint_extras`, `20270301129100_pos_qr_feedback_forms`, `20270301129200_pos_qr_menu_extras` · Test kapısı: 54430

Kaynak: `denetim-a.md` ("Şikâyetler", "QR Menü ▸ Geri Bildirimler", "QR Menü ▸ QR Ayarları / Menüler" satırları ve 4. bölümdeki qr hükmü), ilk tur `qr.md` açıkları. Bu turda Kardo'ya tarayıcıyla girilmedi.

## Karşılaştırma

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
|---|---|---|---|---|
| Şikâyetler | Yanıt şablonları | Yoktu | `api/src/pos/complaints/complaint-extras.ts`, `ComplaintSetup.tsx`, `ComplaintsPage.tsx`: şube ya da işletme geneli şablon, kullanım yeri (açıklama / müşteriye dönüş), sınıfa göre süzme, yalnız güvenli yer tutucular (`{şube}`, `{işletme}`, `{şikâyet no}`, `{tarih}`; başkası 400), kullanım sayısı, zaman çizelgesinde "Şablon: ad", arşiv | **Kapandı · Biz** |
| Şikâyetler | Şikâyet ayarları | Sabit 24 saat | Açıklama süresi (1–168 saat), kritik/gıda güvenliği için ayrı daha kısa süre, otomatik devir aç/kapa, devir hedefi, sınıf başına varsayılan görevli (kendiliğinden atanır); ayar değişikliği denetim kaydında | **Kapandı · Biz** |
| Şikâyetler | Açıklamaya fotoğraf/PDF eki | Yoktu | `complaint-attachments.ts`: tür ilk baytlardan anlaşılır, 8 MB, şikâyet başına 5 ek, kapalı şikâyete ek yok, dosya adı saklanmaz, indirme yalnız şubeyi yönetene (`nosniff`, `no-store`), ekleme/kaldırma zaman çizelgesinde ve denetim kaydında | **Kapandı · Biz** |
| Şikâyetler | 24 saat sonra genel merkeze devir (denetim A 4. bölüm: "Eşit" hükmü abartılıydı) | Yalnız "Süresi geçen" sekmesi | `complaint-clock.ts` (dakikada bir) + okuma anında değerlendirme; koşullu güncellemeyle tek devir; ESCALATED olayı, denetim kaydı, uygulama içi bildirim; çok şubeli hesapta tüm şubelerden "Devredilen" sekmesi (`GET /pos/complaints-escalated`); tek şubeli işletmede "Sahibe yükseltilen" | **Kapandı · Biz** (ayarlanabilir süre, kişi seçimi, tek şube dili) |
| QR Menü ▸ Geri Bildirimler | Birden çok özel form (ad, karşılama metni, sıralı sorular, etkin/pasif) | Sabit form | `api/src/pos/qr/feedback-forms*.ts`, `web/.../delivery/FeedbackForms.tsx`, `GuestFeedbackForm.tsx`, menüde "Geri bildirim formları": dört soru türü (yıldız, evet/hayır, tek seçim, kısa metin), zorunlu işareti, yukarı/aşağı sıralama, şube başına tek etkin form (veritabanında kısmi tekil dizin), yanıtlı soru silinmez arşivlenir, 8 dilde çeviri alanları; form yoksa eski form aynen çalışır; sunucuda yanıt doğrulaması; olumsuz yorum yine şikâyete döner | **Kapandı · Biz** |
| QR Menü ▸ Geri Bildirimler | Soru bazlı rapor | Yoktu | Yıldızda ortalama + dağılım, evet/hayır oranı, seçenek dağılımı, metin yanıtlar; tarih süzgeci; özet ve yanıt tablosu Excel/CSV | **Kapandı · Biz** |
| QR Ayarları | Siparişte ad zorunluluğu | Yoktu | Ayar anahtarı; sunucuda doğrulama (yalnız harf, 40 karakter: telefon yazılamaz), `pos_qr_requests.guest_name`, satır notunda "Ad: …" ile fiş ve adisyonda görünür, gelen kutusunda gösterilir | **Kapandı · Biz** (en az veri) |
| QR Ayarları | Özel menü adresi (slug) | Yoktu | `menu-slug.ts`, `pos_qr_menu_slugs`, `GET /pos/qr/m/:slug`, web `/menu/:slug`: biçim kuralı veritabanında da, 29 ayrılmış ad, başka hesabın adresi 409, eski adres 90 gün yönlendirir, adresten açılan menü yalnız görüntüleme (masa imzası zayıflamadı), IP başına dakikada 120 istek, panelde öneri/önizleme/kopyalama | **Kapandı · Biz** |
| Menüler | Ürün başına saat aralığı | Yoktu | `menu-rules.ts`, `ProductHours.tsx`: saat + gün, şube saat dilimi, gece yarısını aşan aralık; misafirde "Şu saatlerde" ve sepet düğmesi gizli; sunucu siparişi reddeder | **Kapandı · Biz** |
| Menüler | Basılı menü PDF'i | Yalnız masa QR PDF'i | `menu-print.ts`, `GET /pos/delivery/:branchId/qr-menu/pdf`: kategorili, şube fiyatlı, dil seçimli, isteğe bağlı açıklama/alerjen/kalori/QR kodu, görünüm süzgeci, satışta olmayan basılmaz, basım denetim kaydında | **Kapandı · Biz** |
| Menüler | Çoklu QR menü | Tek menü | `menu-admin*.ts`, `QrMenuTools.tsx`, `pos_qr_menu_views`: katalogdan süzen "menü görünümü" (kategori + ek ürün, alt kategoriler dahil), masa/bölüm bağı, saat ve gün, ayrı adres; görünüm dışı ürün siparişi reddedilir; kartta ürün/kategori sayısı, saat, güncelleme tarihi ve kişi; fiyat ve stok tek kaynaktan | **Kapandı · Biz** (fiyat/stok ayrışmaz) |
| Menüler | Excel'den menü oluşturma | Katalogda içe aktarma vardı, QR yüzeyinde yoktu | Mevcut `ProductImportStep` (önizleme, "zaten var" uyarısı, örnek şablon) QR menü ekranına gömüldü | **Kısmen açık**: açıklama sütunu taşınmıyor (aşağıda) |
| Misafir menüsü | Seçim grubu sorusu çevirisi | Grup sorusu ve seçenek adları Türkçe kalıyordu | `guest-i18n.ts`, `MobileMenu.tsx`: grup/bileşen adı ve sorusu, seçenek adı, alt ürün ve kategori adı seçilen dilde | **Kapandı · Eşit ya da biz** |

## Yapılmayanlar

- **Excel içe aktarmada açıklama sütunu**: içe aktarma biçimi satış kataloğuna ait (`POST /pos/menu/items-import`); değiştirmek menu2/katalog alanına girer. Ürün, kategori, fiyat ve çift kayıt uyarısı çalışıyor.
- **Formu şubeler arası kopyalama**: formlar şube bazlı; kopyalama yok.
- **Devir bildiriminin telefona/e-postaya gitmesi**: bildirim uygulama içi; ortak `notifications/preferences.ts` kategori eşlemesine dokunulmadı.
- **Gerçek müşteriye ileti gönderimi** (SMS/WhatsApp/e-posta): dış hesap gerekir; ilk turdaki gibi yalnız dönüş kanalı kaydedilir.
- **Dar ekran (360–390 px)**: esnek/sarmalanan düzenle yazıldı; tarayıcıda gözle denenmedi.

## Sınama

Birleşik ağaçta (üç alt ekibin değişiklikleri bir arada) lider koşturdu:

- `apps/api`: `npx tsc --noEmit -p tsconfig.json` → temiz (çıkış 0).
- `apps/web`: `npx tsc --noEmit -p tsconfig.json` → temiz (çıkış 0).
- Web vitest: `src/pages/panel/pos/complaints`, `src/pages/pos/delivery`, `src/pages/panel/PanelLayout` → 15 dosya, 287/287 geçti (yeni: `ComplaintsPage.test.tsx` +7, `FeedbackForms.test.tsx` 7, `QrMenuExtras.test.tsx`).
- API jest: `src/pos/qr`, `src/db/tenant-filter.spec.ts` → 5 dosya, 38/38 geçti (yeni `menu-rules.spec.ts` dahil).
- Veritabanlı (PG_PORT=54430): `pos-complaints`, `pos-complaint-extras` (yeni), `pos-misafir`, `pos-qr-feedback-forms` (yeni), `pos-qr-menu-extras` (yeni), `rls-coverage` → 6 dosya, 27/27 geçti.

## Bizde zaten daha iyi olanlar

- İlk turdaki üstünlükler korunuyor: QR menü satış kataloğundan canlı okunur (görünümler yalnız süzgeç), şikâyet akışı (kapatma onayı, mühürlü iletişim, izin dayanağı), görüşten şikâyete tek tık, QR raporlarında baktı-almadı oranı ve masa doluluğu.
- Yeni: ek türü içerikten anlaşılır, şablonlarda kişisel veri yer tutucusu yasak, siparişte adda telefon yazılamaz, slug ve görünüm kuralları veritabanında da zorunlu, yeni tablolarda RLS + FORCE.

## Riskler (birleştirme)

- Ortak dosyalar: `schema.prisma`, `pos.parts.ts`, `audit.ts`, `tenant-filter.ts`, `apply-app-role.js`, `PanelLayout.tsx` (`qr` grubu), `qr.service.ts`, `qr.controller.ts`, `MobileMenu.tsx`, `DeliveryPanel.tsx`.
- `apply-app-role.js` içindeki yeni GRANT'ler (`pos_complaint_due_accounts()`, `pos_qr_slug_resolve`, `pos_qr_slug_foreign`) ortamda yeniden uygulanmalı; yoksa devir zamanlayıcısı ve adresle açılış yetki hatası alır (okuma anındaki devir yine çalışır).
- Şikâyet listesi/ayrıntısı açılınca süresi dolanlar devredilir (okuma anında yazma; bilinçli).
