# Üstünlük turu: u-rapor-isletme

Dal `kardo/u-rapor-isletme`, göç `20270301162000_u_rapor_isletme`, sınama veritabanı kapısı 54472.
Kaynak satırlar: `denetim3-c.md` 49–52, 59, 63, 64.

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
|---|---|---|---|---|
| Ciro bütçeleri (59) | Aylık gelir bütçesi, gerçekleşen ve ilerleme yüzdesi | Yalnız haftanın günlerine göre günlük ciro hedefi vardı; aylık bütçe, yıl görünümü yoktu | Yeni tablo `branch_revenue_budgets` (RLS + FORCE + tenant_isolation, `tenant-filter.ts`); `apps/api/src/sales/budgets.ts` (hesap), `budgets.service.ts`, `budgets.dto.ts`; uçlar `GET/PUT sales-targets/budgets`, `GET …/export`, `POST …/import` (`targets.controller.ts`). Şube × ay bütçe, gerçekleşen net ciro, ilerleme %, bu güne kadar beklenen (şubenin haftalık hedefi varsa günlerin ağırlığıyla), ay sonu tahmini, geçen yıl ve geçen yıla göre değişim; yıl ve şube toplamları. Excel'e 4 sayfa (bütçe, gerçekleşen, ilerleme, geçen yıl) aktarma; Excel'den önizlemeli yükleme (hatalı satır varsa hiçbir şey yazılmaz). Sapma uyarısı: ilk haftadan sonra gerçekleşen beklenenin eşik yüzdesinin altına düşünce şubeyi görenlere ayda bir kez bildirim (`targets.scheduler.ts` → `runBudgetChecks`, yarış korumalı `alerted_at` sahiplenmesi; tutar değişince yeniden kurulur). Girmek SALES_MANAGE, her şube ayrı denetlenir; görmek SALES_VIEW ve şube kapsamı. Ekran: Satışlar sayfasında "Aylık ciro bütçesi" bölümü (`SalesBudgets.tsx`): yıl seçimi, özet kutuları, ay hücresinde ilerleme ve durum (Önde/Yolunda/Geride/Tuttu/Tutmadı), düzenleme penceresinde "geçen yıldan öner (+%)", "Ocağı her aya yaz", uyarı eşiği; telefonda kart görünümü. | Biz: Kardo'da olmayan beklenen ilerleme, ay sonu tahmini, geçen yıl kıyası, otomatik sapma bildirimi ve önizlemeli Excel var |
| Stok tüketimi (49–50) | Teorik ve sayılan tüketim farkı aynı sayfada | Zaten vardı: Tüketim sayfası "Reçete, zayi ve sayım" sekmesi reçeteden beklenen, zayi ve sayım farkını ve sapma yüzdesini aynı tabloda gösteriyor (`stock-reports.service.ts` `usage()`, `ConsumptionPage.tsx`) | Değişiklik yok | Eşit ya da biz (zayi ayrıca gösteriliyor) |
| Çalışma saatleri (51) | Planlanan ve gerçekleşen saat farkı sütunu | Zaten vardı: Çalışma saatleri sayfasında "Tanımlı vardiya" ile gerçekleşen ve "Fark" sütunu var (`WorkingHoursPage.tsx`) | Değişiklik yok | Eşit |
| İzinler (52) | İzinlerde planlanan/gerçekleşen farkı | İzin ekranında fark sütunu yok | Ek bölümde yapıldı: `workforce/leave-actuals.ts`, `leaves.service.ts` `list` (`actual`), `LeavesPanelPage.tsx` "Gerçekleşen" sütunu (ayrıntı: "Ek: 52") | Biz |
| Rapor aboneliği (63) | Abonelikte mobil (müşteri uygulaması) bölümü | E-posta özetinde müşteri uygulaması yoktu | `report-delivery/digest.ts` bölüm kataloğuna "Aylık bütçe ilerlemesi" ve "Müşteri uygulaması"; `mobile-digest.ts` (aktif üye, yükleme, giden bildirim, açılma oranı, uygulamadan sipariş ve tutarı, puan ortalaması; önceki eşit dönemle değişim); `report-subscriptions.service.ts` yalnız seçilen bölümleri hesaplar. Aboneliği kaydeden kişinin yetkisi sunucuda denetlenir (müşteri uygulaması için sahip ya da işletmede LOYALTY_MANAGE, bütçe için SALES_VIEW ve şube kapsamı); yetki yoksa bölümde açıklama yazar. E-posta metni, HTML ve XLSX sayfaları. Panel ekranı bölümleri sunucu kataloğundan aldığı için yeni bölümler kendiliğinden seçilebilir. | Biz: aynı özette bütçe ilerlemesi de var |
| Personel indirimi (64) | Kişi başı aylık indirim limiti ve aşım uyarısı | Günlük puan ve biriken puan vardı, aylık tutar sınırı yoktu | `pos_staff_points.monthly_limit` sütunu; `staff-points.ts` `staffMonthUsed` (iptal edilen ödeme kendi ayından düşer) ve `monthlyLimitState`; satış ekranında puanla ödeme limit aşılırsa 422 `STAFF_MONTHLY_LIMIT` (kişinin adı, limit, kullanılan, kalan); panelde cüzdan satırında "Aylık limit (TL)" alanı, "Bu ay … / … · kalan …", %80'de sarı, dolunca kırmızı uyarı (`PosStaffWalletsPage.tsx`); personel kendi ekranında (`/me/staff-points`) limitini görür; değişiklik işlem kaydına (`pos.staff_monthly_limit_set`). | Biz: sunucuda zorlanıyor, kişi kendi kalanını görüyor |

## Yapılmayanlar

- **52 İzinlerde planlanan/gerçekleşen fark:** ilk teslimde yapılmamıştı; ek bölümde kapandı (ana tablo kapatma turunda, k4-personel, ek bölümle uyumlu hâle getirildi: sonuç "Biz").
- **49–50 ve 51:** zaten vardı, dokunulmadı.
- Bütçe için yeni menü satırı ve el turu açılmadı: var olan Satışlar sayfasına bölüm olarak eklendi (kural gereği). Bu yüzden yeni çeviri metni de yok.
- Müşteri uygulaması bölümünde mağaza (App Store/Play) indirme sayısı yok; "yükleme" dönemde bildirime yeni kaydolan cihaz sayısıdır.

## Sınama

- API tip denetimi: 0 hata. Web tip denetimi: 0 hata.
- API birim: 253 dosya, 2367/2367 geçti (yeni `src/sales/budgets.spec.ts` 9 sınama: beklenen pay, haftagünü ağırlığı, durumlar, uyarı zamanı, öneri, Excel hücresi ve içe aktarma planı, aylık limit düzeyleri, özet bölümleri).
- Veritabanı (54472): `u-rapor-isletme` 8, `rls-coverage`, `pos-staff-points`, `report-delivery`, `cost-targets`, `franchise-office` birlikte 6 dosya 58/58 geçti (ortak dal birleştirildikten sonra).
- Web: `uRaporIsletme.test.tsx` 5/5; `costTargets`, `pages/panel/pos`, `rehber.test.tsx`, `design.test.tsx`, `kabuk2.test.tsx`, `src/i18n` geçti. Birim sınamalarıyla aynı anda koşturulan ilk turda dört katalog dosyasında 5 sınama zaman aşımıyla düştü (`posCatalogD1b`, `posCatalogExtras`, `posCatalogMenu2` ×2, `posOptions`); bu dosyalara dokunulmadı, tek başına yeniden koşunca 90/90 geçti.

## Canlıya geçerken

- Göç: `20270301162000_u_rapor_isletme`.
- Rol betiği yeniden çalıştırılmalı: `apps/api/scripts/apply-app-role.js` (yeni `revenue_budget_account_ids(integer, integer)` işlevine yetki).
- Bütçe sapma uyarısı ciro hedefi zamanlayıcısıyla çalışır: `SALES_TARGET_CHECK_INTERVAL_MINUTES` tanımlı olmalı (yeni değişken yok).

## Bizde zaten daha iyi olanlar

- Bütçe ekranında beklenen ilerleme (haftalık hedefin gün ağırlığıyla), ay sonu tahmini, geçen yıl kıyası ve otomatik sapma bildirimi; Excel yüklemesi önizlemeli ve hatalıysa hiçbir şey yazmıyor.
- Tüketimde zayi, reçete ve sayım farkı aynı tabloda; çalışma saatlerinde fark sütunu.
- Aylık indirim limiti istemcide değil sunucuda zorlanıyor, iptal edilen ödeme limiti geri açıyor, personel kalanını kendi telefonunda görüyor.

## Ek: 52 İzinlerde planlanan ile gerçekleşen

Denetim satırı 52 (`/reports/day-offs`, Eşit) ve "Eşit kalan satırlar" önerisi: "51–52 Çalışma saatleri ve izinler: planlanan ile gerçekleşen saat farkı sütunu." 51 zaten vardı. İzin tarafında var olan rapor İzinler sayfasının "Tümü" sekmesi (`LeavesPanelPage.tsx`, uç `GET /leaves`, LEAVE_APPROVE ve kişi kapsamı). Önerinin en küçük hâli buraya eklendi.

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
|---|---|---|---|---|
| İzin özeti (52) | İzinde planlanan ile gerçekleşen farkı | İzin listesi planlanan süreyi (iş günü) gösteriyordu; kişinin izinliyken giriş yapıp yapmadığı görünmüyordu | Sunucu: `workforce/leave-actuals.ts` (`leaveActual`, `workedByDay`). `leaves.service.ts` `list` her onaylı ve başlamış gün izni için `actual` döner: planlanan gün, geçen gün, izin günlerinde giriş kaydı olan gün, çalışılan dakika, gerçekleşen izin günü ve fark. Gün, giriş yapılan şubenin saat dilimiyle; çıkışı unutulan kayıt 0 dakika. Saatlik, bekleyen ve başlamamış izinde `null`. Yetki var olan uçla aynı. Ekran: "Tümü" sekmesinde "Gerçekleşen" sütunu (fark yoksa "5 gün izinli, fark yok"; varsa "3 gün izinli · 2 gün çalıştı (3 sa 30 dk) · fark -2 gün" uyarı rozeti) ve süzülen listenin planlanan/gerçekleşen toplamı. | Biz: Kardo özetinde olmayan kişi bazında "izinliyken çalıştı" uyarısı |

Sınırlar: saatlik izinde kısmi gün eşleştirmesi yapılmıyor. Liste ucu en çok 1000 izin döndürdüğü için hesap da o satırlarla sınırlı. Yeni göç ya da yetki yok.

Sınama (ortak dal `17284265` ile eşitlendikten sonra):
- API ve web tip denetimi: 0 hata.
- Birim: `budgets.spec.ts` 11/11 (2 yeni: fark hesabı, başlamamış/onaysız/saatlik izin).
- Veritabanı (54472): `u-rapor-isletme` 9/9 (yeni: izinliyken 210 dakikalık giriş → planlanan 3, gerçekleşen 2, fark -1; ileri tarihli izinde `null`; Personel 403). `leave-balance`, `approvals` ve `rls-coverage` geçti. `edge-cases` 9/10: "A hesabı B kimlikleriyle bütün uçları dener" sınaması 360 sn zaman aşımıyla düşüyor. Tek başına da düştü. 52 değişiklikleri olmadan ortak dal ucu `17284265` üzerinde de aynı sınama aynı zaman aşımıyla düştü (9/10), yani bu düşme 52'den gelmiyor. Bu tur içinde 54472'de kendi çalışma kopyamdan artakalan bir test veritabanı süreci de kapatıldı.
- Web: `uRaporIsletme.test.tsx` 7/7 (2 yeni), `leaves.test.tsx`, `leaveBalance.test.tsx` geçti (3 dosya 19/19).
