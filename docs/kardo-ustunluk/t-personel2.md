# İkinci tur: personel2

Dal: `kardo/t-personel2`. Göç aralığı: 20270301136000–136999. Kullanılan göçler: `20270301136500_bonus_loyalty_members`, `20270301136510_pos_izin_ayrintisi`.

Kaynak: ilk tur `personel.md` "Yapılmayanlar" bölümü. Denetim A ve C'nin 4. bölümünde personel alanına ait ayrı bir yanlış hüküm yok; personel satış, silinenler matrisi ve stok nabzındaki personel tüketimi rapor ekiplerinin alanında. İş üç alt ekiple yapıldı (takvim, taslak, kadro); hepsi aynı çalışma kopyasında, ayrı dosyalarda. Kardo'ya bu turda girilmedi.

## Karşılaştırma

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
|---|---|---|---|---|
| /shifts | Takvimde ay ve gün görünümü | Yalnız haftalık ızgara, liste ve yazdırma vardı | **Kapandı.** Ay: Pazartesi başlangıçlı ızgara; her günde vardiya, kişi ve saat sayısı, izin ve tatil rozetleri, "Kadro eksik" işareti, aylık özet. Dar ekranda liste. Gün: saat ekseninde kişi satırları, gece yarısını aşan vardiya işareti, çakışma ve müsaitlik dışı renkleri, saat başına çalışan sayısı, günün vardiya tablosu, vardiyasız izinliler. Görünüm adres çubuğunda (`?gorunum=ay|gun&tarih=`) tutulur (`ShiftCalendarViews.tsx`, `ShiftPlanPage.tsx`) | Biz (kadro açığı ve izin aynı takvimde) |
| /shifts (Toplu giriş) | "Plan öner" ve şablon uygulamanın taslağa yazması | İkisi de doğrudan yayınlıyordu | **Kapandı.** Uçlara isteğe bağlı `target: 'draft' \| 'publish'`; verilmezse eski davranış. Taslak yolunda bildirim gitmez; çakışan, izinli, mesaisi kapalı ya da aynı saatte taslağı olan satır nedeniyle atlanır; denetim kaydı (`shift_suggestion.drafted`, `shift_template.drafted`, `shift_week.drafted`). Plan öner geri alması yalnız değişmemiş taslakları siler. Hafta kopyalama da taslağa yazabilir. Web'de varsayılan "Taslağa yaz (önerilen)", sonuçta yazılan/atlanan sayısı ve nedenleri (`shift-suggest.service.ts`, `shift-templates.service.ts`, `shift-drafts.service.ts` `writeShiftDrafts`, `ShiftDraftTarget.tsx`, `ShiftSuggest.tsx`, `ShiftTemplatesPage.tsx`) | Biz (atlananların nedeni görünür, geri alma var) |
| /shifts (Toplu giriş) | Taslak hücresinde uyarı ve müsaitlik rozeti | Sunucu uyarıyı yalnız ekleme yanıtında döndürüyordu, hücrede görünmüyordu | **Kapandı.** Liste ucu `withIssues=true` ile her taslağı bugünkü duruma göre yeniden denetler (ilk 400 taslak). Hücrede en ağır soruna göre rozet ("İzinli", "Çakışma", "Müsait değil", "N uyarı"), ipucu ve ekran okuyucu açıklaması; düzenleme penceresinde "Onayda yayınlanmaz" kutusu (`shift-drafts.*`, `ShiftDrafts.tsx`) | Biz |
| /staff (personel kartı) | Kartta etkin hedefler | Kişi kendi hedefini görüyordu; yönetici kartında plan başına ayrı istek, ilerleme yoktu | **Kapandı.** `GET /bonus/people/:membershipId` (BONUS_MANAGE, şube kapsamı). Genel görünümde özet, "Prim ve hedef" sekmesinde ayrıntı: dönem değeri, kademe, prim, sonraki kademeye kalan, ilerleme çubuğu, geçmiş dönemler ve ödeme durumu (`bonus.service.ts`, `bonus.controller.ts`, `person/ActiveTargets.tsx`) | Biz |
| /shops (kişiler) | Çoklu rol süzgeci | Tek rol seçilebiliyordu | **Kapandı.** Onay kutulu çoklu seçim, adres çubuğunda `?rol=a,b`, etkin süzgeç çipleri, tek tek kaldırma ve "Temizle"; CSV ve sıralama süzülmüş listeyle çalışır (`PeoplePage.tsx`) | Biz |
| /settings/staff-roles | Satış ekranı izinlerinin ayrı ayrı tanımı | POS izinleri tek düz grupta; adisyon iptali kalem iptaliyle (POS_VOID) aynı izindi; fiş yeniden yazdırma izinsizdi | **Kapandı.** Yeni `POS_TICKET_CANCEL` (adisyon iptali, `ops-policy`) ve `POS_REPRINT` (hesap fişi yeniden yazdırma, `print-terminal.service`, fiş ekranında `can.reprint`) sunucuda uygulanıyor. Göç mevcut rollere aynı yetkiyi veriyor, davranış değişmiyor. Rol penceresinde satış ekranı izinleri alt başlıklı: Genel ve onay, Adisyon, Masa, İndirim ve ikram, İptal ve iade, Kasa ve ödeme, Diğer (`permissions.ts`, `role-templates.ts`, `roleInsights.ts`, `RolesPage.tsx`). Eşleme tablosu aşağıda | Biz |
| /staff/targets | Abonelik satış hedefi | Ölçülebilecek veri yok sanılıyordu | **Kapandı (bizim karşılığıyla).** Bizde müşteriye satılan abonelik ürünü yok; en yakın gerçek veri personelin kazandırdığı sadakat üyesi (`LoyaltyMember.createdById`). Yeni `LOYALTY_MEMBERS` ölçütü: dönemde kişinin kaydettiği üye sayısı, "üye başına TL" prim. Silinmiş, kaydedeni belirsiz ya da plan dışı kişinin kaydettiği üye sayılmaz; sadakat modülü kapalıysa nedeniyle hesaplanmaz (`bonus.ts`, `bonus.service.ts`, `TargetKinds.tsx`, `BonusPage.tsx`, `MyBonusPage.tsx`, göç 136500) | Biz (gerçek veriye dayanıyor); şube toplamı açık, bkz. Yapılmayanlar |

Özet: 7 açık maddenin 7'si kapandı; iki madde içinde küçük açık kaldı (aşağıda).

### Satış ekranı izin eşlemesi

Kardo'nun yaklaşık 35 maddelik POS izin listesi `00-rea-harita.md`'de sayılı olarak yok. Eşleme haritadaki POS Onayları satırı, ayarlar ve bizim katalogdan kuruldu; Kardo listesinin tamamını karşıladığını iddia etmiyoruz.

| Kardo eylemi | Bizim izin |
|---|---|
| Kalem iptali | POS_VOID |
| Adisyon iptali | POS_TICKET_CANCEL (yeni) |
| İkram / Fiyat düşürme / Fiyat artırma / İndirim | POS_TREAT / POS_PRICE_OVERRIDE / POS_PRICE_INCREASE / POS_DISCOUNT |
| Ödeme silme / Ödeme düzenleme | POS_PAYMENT_VOID / POS_PAYMENT_EDIT |
| Zayi / İade / Ödenmez / Yeniden açma | POS_WASTE / POS_REFUND / POS_UNPAID / POS_REOPEN |
| Hesap fişini yeniden yazdırma | POS_REPRINT (yeni) |
| Masa taşıma / birleştirme / ürün taşıma / devralma / garson atama | POS_MOVE_TABLE / POS_MERGE_TABLE / POS_MOVE_LINES / POS_TABLE_TAKEOVER / POS_ASSIGN_WAITER |
| Tükendi işaretleme | POS_STOCK_OUT |
| Ödeme alma / Para çekmecesi | POS_TAKE_PAYMENT / POS_CASH_DRAWER |
| Sadakat / Cari hesap | POS_LOYALTY / POS_ACCOUNT_MANAGE |
| Kasa raporları / Onay verme / Satış / Yönetim | POS_REPORTS_VIEW / POS_APPROVE / POS_SELL / POS_MANAGE |
| Sipariş ve ödeme bildirimleri | POS_ORDER_NOTIFY / POS_PAYMENT_NOTIFY |

İndirim oranları, "yalnız tanımlı indirimler" ve rol başına indirim/ikram limitleri izin değil ayar; mevcut şube politikası ve `/pos/ops/limits` ile yönetiliyor.

## Yapılmayanlar

- **Sadakat üyesi hedefinde şube toplamı.** `LoyaltyMember` hangi şubede açıldığını tutmuyor. Şube toplamı seçeneği bu ölçüt için kapalı; sunucu nedenini Türkçe hata olarak döndürüyor. Şube alanı eklemek sadakat ekibinin tablosunu değiştirir.
- **Kardo'nun tam POS izin listesiyle bire bir doğrulama.** Liste elimizdeki kaynaklarda yok; Kardo'ya bu turda girilmedi.
- **Satış ekranı arayüzünde yeni izinlere göre düğme gizleme.** "Adisyon iptal" ve "Yeniden yazdır" izni olmayana sunucu 403 döndürüyor, panel fiş ekranı `can.reprint`'e uyuyor; POS terminal arayüzünde düğmeler henüz gizlenmiyor. POS dosyalarında değişiklik en küçükte tutuldu.
- **Kişisiz şablon satırları taslağa yazılmıyor.** `shift_drafts.membership_id` zorunlu; bu satırlar atlanıp nedeniyle gösteriliyor. "Hemen yayınla" ile açık vardiya olarak yayınlanabiliyor.
- **Gün görünümünde doğrudan düzenleme ve ay görünümünde taslaklar.** Gün görünümü "Haftada düzenle" ile haftalık ızgaraya götürüyor; ay görünümü yalnız yayınlanmış vardiyaları sayıyor.

## Sınama

Lider, üç alt ekibin bütün değişiklikleri birlikteyken, commit'ten önce koşturdu (`nvm use 22`, `agir.sh`):

- `apps/api: npx tsc --noEmit -p tsconfig.json`: temiz (çıkış 0).
- `apps/web: npx tsc --noEmit -p tsconfig.json`: temiz (çıkış 0).
- `apps/web: npx vitest run`, 13 dosya (shiftCalendar, shiftDrafts, shiftWeek, shiftSuggest, shiftTemplates, kadroDepth, people, personnel, peopleSort, rolesDepth, rolesGroupToggle, bonusDepth, person/personCard): **104/104 geçti**.
- `apps/api: npx jest --selectProjects unit`, 5 dosya (bonus.spec, role-templates.spec, ops-policy.spec, shift-suggest.spec, shift-template.spec): **45/45 geçti**.
- Veritabanlı, `PG_PORT=54437 npm run test:local -w apps/api -- --selectProjects db --runTestsByPath` ile 6 dosya (shift-drafts, shift-draft-target, shift-suggest, shift-templates, bonus-loyalty, pos-ticket-ops): **68/68 geçti**.

Alt ekipler ayrıca şunları koşturduklarını bildirdi (lider tekrar koşturmadı): web modules, billingModules, receipts, shell, posOps, BranchModulePolicy, PosSetupCenter, bonus vitest dosyaları 134/134; jest pos-g4, access, permission-overrides; db pos-print-queue, pos-kitchen-isolation, bonus-targets, pos-d1a, bonus.

## Bizde zaten daha iyi olanlar

İlk tur `personel.md`'deki liste geçerli. Bu turda ek olarak: ay görünümünde kadro açığı ve izin aynı hücrede; taslağa yazmada atlanan her satırın nedeni; personel kartında ödeme durumlu dönem geçmişi.

## Yöneticinin bilmesi gerekenler

- **Davranış değişikliği:** Adisyon iptali artık `POS_TICKET_CANCEL` istiyor (önce `POS_VOID`). Göç `POS_VOID` olan her role ve kişiye özel istisnaya aynı kapsamla yeni izni veriyor; `POS_SELL` olan rollere `POS_REPRINT` veriliyor. Onay akışında onaycıda da `POS_TICKET_CANCEL` aranıyor.
- **`ALTER TYPE "BonusMetric" ADD VALUE 'LOYALTY_MEMBERS'` geri alınamaz.**
- **Ortak dosyalarda yalnız ekleme:** `schema.prisma` (BonusMetric değeri), `audit.ts` (üç eylem), `permissions.ts`, `role-templates.ts`, `modules.ts`, web `api/types.ts`. `routes.tsx`, `PanelLayout.tsx`, `app.module.ts`, `apply-app-role.js` değişmedi.
- **Çakışma beklenebilecek dosyalar:** `ShiftPlanPage.tsx` (rehber ekibi `data-tour` çapası eklerse), `RolesPage.tsx`/`roleInsights.ts`, `audit.ts`, `api/types.ts`, `ops-policy.ts`.
