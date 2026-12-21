# Kardo üstünlük turu: personel

Dal: `kardo/u-personel`. Göç aralığı: 20270301106000–20270301106999. Kullanılan göçler: `20270301106000_announcement_clocked_in`, `20270301106300_shift_drafts`, `20270301106600_task_recurrence_day_times`.

İş beş alt ekiple yapıldı: iki inceleme (Kardo'nun 13 personel sayfası) ve üç uygulama (kadro ve yetki; mesai ve devam; görev, hedef ve anket). Bizim personel alanımız Kardo'nunkinden genelde daha geniş. Bu yüzden önce her maddeyi kendi karşılığıyla kıyasladık, yalnız Kardo'nun gerçekten önde olduğu yerleri yazdık.

## Karşılaştırma

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
|---|---|---|---|---|
| /settings/staff-roles | Her izin grubunda "Tümünü seç" | Yoktu; izinler tek tek seçiliyordu | Grup başına üç durumlu seçim kutusu ve grubun "açık/toplam" sayısı. Seçim kişinin verebileceği en geniş kapsamla açılır, önceden seçilmiş kapsam korunur, kişinin veremediği izin değişmez (`apps/web/src/pages/panel/RolesPage.tsx`, `roleInsights.ts`) | Biz |
| /settings/staff-roles | Pencere başında canlı "N/M yetki aktif" sayacı | Altta yalnız "N izin seçili" yazıyordu | Başlıkta "N/M izin açık" yazısı ve ilerleme çubuğu, ayrıca Türkçe harflere duyarsız izin araması (`RolesPage.tsx`) | Biz |
| /settings/staff-roles | Rol kartında personel ve yetki sayısı | Kişi ve izin sayısı vardı | Kartta "açık/toplam izin" gösterimi (`RolesPage.tsx`) | Biz (kapsam seçimi, rol karşılaştırma, kopyalama ve hassas izin uyarısı zaten vardı) |
| /shops | Personel listesinde sıralama | Sıralama yoktu | "Sırala" seçimi: ad A–Z / Z–A, rol, işe giriş tarihi (yeni ya da eski önce). Dar ekranda da çalışır; CSV aynı sırayla iner (`PeoplePage.tsx`) | Biz |
| /staff/notifications | Bildirimi o an mesaide olanlara gönderme | Yalnız "o gün vardiyası olanlar" seçeneği vardı (plana dayanır) | Yeni "Şu an mesaide olanlar" kitlesi: gönderim anında girişi açık olanlar, şube süzgeçli, unutulmuş açık kayıtlar dışarıda. Editörde canlı kişi sayısı ve "şu an kimse yok" uyarısı (`apps/api/src/notices/announcements.service.ts`, `notices.dto.ts`, göç 106000, `AnnouncementEditor.tsx`, `lib/notices.ts`) | Biz (görsel, şablon, zamanlama ve okundu takibi zaten vardı) |
| /shifts (Toplu giriş) | Taslak plan ve "Tümünü onayla" | Yoktu; her vardiya anında yayınlanıyor, bildirim gidiyordu | `shift_drafts` tablosu (RLS) ve `/shift-drafts` uçları: listele, ekle, düzenle, sil, hepsini sil, onayla, geçen haftayı kopyala. Taslak personele görünmez ve bildirim üretmez. Onay sırasında Engelle kuralına, çakışmaya, izne ya da kapalı mesaiye takılan taslak nedeniyle birlikte taslakta kalır; diğerleri yayınlanır. Her kişiye tek toplu bildirim gider, işlem denetim kaydına yazılır (`apps/api/src/workforce/shift-drafts.*`, göç 106300, `ShiftDrafts.tsx`, `ShiftPlanPage.tsx`) | Biz |
| /shifts (Toplu giriş) | Geçen haftayı taslağa kopyalama | Kopyalama vardı (önizlemeli) ama doğrudan yayınlıyordu | "Geçen haftayı taslağa kopyala": çakışan, şubeden ayrılmış ya da mesaisi kapalı kişiler atlanır | Biz (önizlemeli yayın ve taslak, iki yol) |
| /shifts (Şablonlar) | Geçen haftadan ya da son 3 aydan şablon üretme | Yalnız tek bir haftadan şablon yapılabiliyordu | `POST /shift-templates/from-history` (4, 8 ya da 13 hafta). Kişi-gün-saat satırı haftaların en az yarısında tekrarlıyorsa şablona girer. Kaydetmeden önce "3/4 hafta" gibi tekrar oranlı önizleme gösterilir (`shift-template.ts`, `shift-templates.service.ts`, `ShiftHistoryTemplate.tsx`, `ShiftTemplatesPage.tsx`) | Biz (eşik açıkça görünür, önizleme var) |
| /shift-qr | Kod yenilemesinde geri sayım ve elle yenileme | Kod 20 saniyede bir yenileniyordu, ekranda yalnız sabit bir yazı vardı | Sunucu saatine bağlı halka geri sayım, kalan saniye ve "Yenile" düğmesi (`apps/web/src/pages/kiosk/KioskPage.tsx`) | Biz (sayısal kod, mod hatırlama ve cihaz eşleştirme zaten vardı) |
| /staff/tasks | Haftanın günlerinde her güne ayrı saat | "Seçilen günler" kuralında tek ortak son saat vardı | Güne özel saat: şema, göç 106600, kural, servis, DTO ve form ("Güne göre farklı saat" anahtarı). Saati yazılmayan gün ortak saati kullanır; etiket "Pzt 08:00, Cmt 10:30" biçiminde (`apps/api/src/workforce/task-recurrence.ts`, `task-recurrences.service.ts`, `TaskRecurrences.tsx`) | Biz |
| /staff/tasks | Diğer sıklık türleri, bireysel, rol ya da ekip hedefi, yanıt ve fotoğraf zorunluluğu, acil görev, görev raporları | Hepsi vardı | — | Biz (madde bazında fotoğraf, şablon ve madde havuzu, değerlendirme kuyruğu, hatırlatma, karşılaştırmalı ve dışa aktarılabilir raporlar) |
| /staff/targets | Ürün, kategori ve ödeme yöntemi hedefi; kademeli ödül; Aktif / Süresi Doldu / Arşiv | Vardı (`BonusPage`, `bonus/`) | — | Biz (puan-ödül planı, hakediş ödendi kaydı, personel kendi ilerlemesini görür). Tek fark abonelik hedefi, bkz. Yapılmayanlar |
| /staff/restaurant-questionnaires, /staff/questionnaires | Ağırlıklı Evet/Hayır soru bankası, otomatik puan, Hayır'da gerekçe | Vardı (`inspections/`) | — | Biz (bölümler, kritik soru, çok yanıt türü, geçme eşiği, zamanlama, düzeltici görev, yazdırma) |
| /staff-trackings | Elle kayıt, gelecek saat engeli, süzgeçler | Vardı | — | Biz (30 günlük geriye düzeltme sınırı, düzeltme geçmişi, geç kalan ve gelmeyen göstergesi) |
| /staff/break-times | Vardiya süresine göre mola dakikası ve en fazla mola sayısı | Vardı | — | Biz (kişi > rol > kural > işletme öncelik zinciri) |
| /staff/leave-requests | Ücretli, ücretsiz ve saatlik izin; süzgeçler; onaylı iznin planda görünmesi | Vardı | — | Biz (daha çok izin türü, bakiye, takvim, plan hücresinde izin rozeti) |
| /shifts (Planlama ayarları, rapor) | Uyar/Engelle kuralları, istasyonlar, hızlı vardiya, kadro ihtiyacı, "Plan öner", çalışma saati raporu ve XLSX | Hepsi vardı | — | Biz (Plan öner geri alınabilir; raporda "vardiyayla sınırlı" ve fark sütunları var) |
| /products/staff-points | Kategori süzgeci ve aramayla satır içi puan ve "personel alabilir mi" | Vardı (`pages/panel/pos/PosStaffPointsPage.tsx`) | — | Biz (şube puanı, önizlemeli "kategoriye uygula", değişiklik geçmişi) |

Özet: Kardo'nun önde olduğu 10 madde kapandı; 6 madde açık (aşağıda).

## Yapılmayanlar

- **Vardiya takviminde ay ve gün görünümü.** Bizde haftalık ızgara, liste ve yazdırma görünümü var. Ay ve gün görünümü bu tura sığmadı; açık.
- **"Plan öner" ve şablon uygulamanın taslağa yazması.** Bu iki yol hâlâ doğrudan yayınlıyor. Taslağa yönlendirmek için `shift-suggest` ve `shift-templates` yazma yollarını değiştirmek gerekiyor; bu yüksek riskli bir değişiklik olduğu için ayrı işe bırakıldı.
- **Taslak hücresinde uyarı ve müsaitlik rozeti.** Sunucu ekleme ve düzenleme yanıtında `warnings` döndürüyor, ama hücrede henüz gösterilmiyor.
- **Abonelik satış hedefi.** Bizde işletme düzeyinde abonelik satışı verisi yok, hedefin ölçülebileceği bir kaynak bulunmuyor. Sahte veriyle çalışıyormuş gibi göstermemek için eklenmedi.
- **Personel kartında "Aktif hedefler" kartı ve kişiler listesinde çoklu rol süzgeci.** Personel kendi hedefini `MyBonusPage`'de görebiliyor; tekli rol süzgeci var. Değeri düşük bulundu, ertelendi.
- **Kardo'nun 35 POS eylem izniyle tek tek eşleme.** Bizde yaklaşık 94 izin anahtarı var. POS eylemlerinin eşlemesini POS/cihaz ekibi doğrulamalı.
- **"Rehber · N dk" sayfa turları.** Kabuk ekibinin alanı.
- **Kardo'nun 390 px görünümü.** İnceleme sırasında tarayıcı penceresi başka ekiplerle ortaktı, bu yüzden dar görünüm incelenmedi. Bizim yeni ekranlarımız dar ekran için yazıldı.

## Kardo'da yalnız bakma kuralı

İnceleme alt ekipleri hiçbir şeyi kaydetmedi, göndermedi ya da üretmedi; anahtar çevirmedi. Ancak raporlarından şu etkileşimler anlaşılıyor:
- Alanları görmek için açılan ekleme pencerelerinde seçenekler değiştirildi (ör. görev formunda hedef türü).
- Bir sayfada "Rehber" turu başlatıldı.

Yönetici sonradan bunların da yasak olduğunu duyurdu. Bu duyuru geldiğinde inceleme bitmişti; sonraki aşamada Kardo'ya gidilmedi.

## Sınama

Hepsi `nvm use 22` ve `agir.sh` üzerinden, commit'ten önce bütün değişikliklerle birlikte koşuldu.

- `apps/api: npx tsc --noEmit -p tsconfig.json`: temiz (çıkış 0).
- `apps/web: npx tsc --noEmit -p tsconfig.json`: temiz (çıkış 0).
- `apps/web: npx vitest run` ile şu 12 dosya koşuldu: rolesGroupToggle, rolesDepth, announcementClockedIn, peopleSort, people, notices, shiftDrafts, shiftTemplates, shiftWeek, taskDepth ve `src/pages/kiosk` altındaki iki dosya. **107/107 geçti.**
- `apps/api: npx jest --selectProjects unit --runTestsByPath src/workforce/task-recurrence.spec.ts`: **19/19 geçti.**
- Veritabanlı testler, `PG_PORT=54406 npm run test:local -w apps/api -- --selectProjects db --runTestsByPath ...` ile koşuldu: announcement-clocked-in, shift-drafts, task-day-times, shift-templates, task-depth. **5 paket, 67/67 geçti.**

## Bizde zaten daha iyi olanlar

- **Kişiler:** geniş arama, şube, rol ve durum süzgeçleri, ayrılanlar arşivi, davet ve özlük düzeltme sekmeleri, CSV dışa aktarma.
- **Personel kartı:** Kardo'nun 5 sekmesine karşı 12'den fazla sekme (vardiya, giriş-çıkış, izin, görev, prim, ödeme, belge, İK karnesi gibi).
- **Roller:** her izinde kapsam seçimi (hesap, işletme, şube ya da kendisi), rol karşılaştırma tablosu, ön ayarlar, kişiye özel istisnalar.
- **Mesai:** Uyar/Engelle kuralları rol ve kişi sınırlarıyla çalışır; istasyonlar, hazır vardiyalar, kadro ihtiyacı ve açıkları, geri alınabilir "Plan öner", açık vardiya ve vardiya değişim talepleri.
- **Devam, mola ve izin:** yukarıdaki tabloda.
- **Görev, hedef ve denetim:** yukarıdaki tabloda.

## Yöneticinin bilmesi gerekenler

- **Ortak dosyalarda yalnız ekleme var.**
  - `schema.prisma`: `AnnouncementAudience` enum'una `CLOCKED_IN` değeri, `TaskRecurrence` modeline `dayTimes` alanı, dosya sonuna `ShiftDraft` modeli eklendi.
  - `routes.tsx`, `PanelLayout.tsx`, `app.module.ts` ve `apply-app-role.js` değişmedi. Yeni tablonun yetkisini `apply-app-role.js` içindeki `GRANT ... ON ALL TABLES` zaten veriyor.
  - Yeni denetleyici `workforce/phase41.parts.ts` üzerinden kaydedildi.
- **`apps/api/src/audit/audit.ts`'e iki eylem eklendi:** `shift_draft.approved` ve `shift_draft.discarded`. Başka ekipler de bu dosyaya eylem ekliyorsa birleştirmede yan yana gelir.
- **`ALTER TYPE ... ADD VALUE 'CLOCKED_IN'` geri alınamaz.** Göç yalnız ekleme yapıyor.
