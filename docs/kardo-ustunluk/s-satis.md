# Son tur: s-satis

Dal: `kardo/s-satis` (`origin/kardo/ustunluk` ucundan; `2215d55e` düzeltmesi birleştirildi). Göç aralığı 20270301143000–143999; kullanılan: `20270301143100_complaint_email_default`. Yeni tablo yok. Kardo'ya girilmedi.

## Kapanan (7/7)

| # | İş | Yapılan (dosya) | Not |
|---|---|---|---|
| 1 | İzni olmayana "Adisyon iptal" ve "Yeniden yazdır" görünmesin | Sunucu terminal işlem bayraklarına `reprint` (POS_REPRINT) eklendi (`cancelTicket` zaten vardı) — `api/src/pos/ops-admin.service.ts`. Adisyon işlemleri menüsünde "Adisyonu iptal et" yalnız `cancelTicket` varsa eklenir; onay kuralı olsa da yetkisize görünmez (`web/src/pages/pos/OpsMenus.tsx`). Satış ekranı yazdırma penceresinde "Son fişi bas" yalnız `reprint` varsa (`kds/TerminalKitchen.tsx`, `SaleScreen.tsx`). Kayda geçmiş kalemi olan adisyonda "Temizle" (iptal demektir) yetkisize iptal akışını açmaz, uyarı verir. Fiş geçmişindeki "Tekrar yazdır" zaten sunucudaki `can.reprint`'e uyuyordu | Karar: Kardo'daki gibi gizle; izinsiz kişinin onayla iptal yolu arayüzden kalktı (sunucu yolu duruyor). Eski sunucu (alan yok) için eski davranış korunur |
| 2 | Anlaşmalı şirket çalışan kodu satış ekranında | Cari ödeme penceresine "Anlaşmalı şirket çalışan kodu" alanı: `POST /pos/corporate/lookup` (kod gövdede), çalışan, şirket, kalan kişi/şirket limiti, günlük öğün; şirket payı ödeme tutarından azsa yalnız şirket payı yazılır, kalanı adisyonda açık kalır. "Şirkete yaz" → PAY (ACCOUNT, `partyId`, `employeeCode`); 422 `CORPORATE_LIMIT` onaylanabilirse "Yetkili onayıyla yaz" (cari yetkilisi PIN). `payment/CorporateCode.tsx`, `AccountPicker.tsx`, `usePayments.tsx`, `posApi.ts`, `lib/pos.ts` | Sunucuya dokunulmadı (API hazırdı) |
| 3 | "Kalan adet" panelden | Tükenenler sayfasında ürün kapatma/düzenleme penceresine "Kalan adet" alanı (boş: hemen tükendi; kesir yalnız kg). Var olan sayaç pencerede önceden dolu gelir: önceden panelden yalnız sebep değiştirmek sayacı siliyordu (düzeltildi). `panel/pos/PosStockOutsPage.tsx` | Sunucu `remaining`'i zaten kabul ediyordu |
| 4 | Misafir menüsünde çeviriyle arama | Arama metni: ürün adı (Türkçe + seçilen dil), kategori adı (iki dil), kategori yolu (Türkçe + her basamağın çevirisi). Sunucu menü yanıtına `categoryPathNames` (yol basamaklarının çevirileri) eklendi. `delivery/MobileMenu.tsx` (`searchText`), `api/src/pos/qr/visibility.ts`, `qr.service.ts` | Bölüm başlıkları hâlâ Türkçe yol (istenmedi) |
| 5 | QR menü Excel içe aktarmada açıklama | "Açıklama" sütunu (eş başlıklar: ürün açıklaması, menü açıklaması, tanım, description) eşlenir, satırla gider, yeni ürünün `description` alanına yazılır; 1000 karakteri aşan satır hatalı. Örnek dosyaya sütun eklendi. `productImport.ts`, `api/src/pos/catalog-import.*` | Var olan ürünün açıklaması bu yolla değişmez (içe aktarma yalnız yeni ürün açar) |
| 6 | Şikâyet devri e-postayla da | Yeni bildirim kategorisi "Müşteri şikâyetleri" (`COMPLAINTS`, POS_MANAGE görür); `POS_COMPLAINT_*` buraya düşer. Devir bildirimi artık `inAppOnly` değil: uygulama içi + telefon + e-posta, sessiz saate uyar. E-postası varsayılan açık (tercih kaydı yoksa açık; yeni kayıt açık başlar; göç var olan kayıtlara ekler, uygulama içi kapalıysa eklemez). Kişi ayarlardan kapatabilir. `notifications/preferences.ts`, `complaint-extras.ts`, göç | Gerçek gönderim mevcut posta sürücüsüyle; testte sahte (`MemoryMailSender`) — gerçek sağlayıcıyla denenmedi |
| 7 | Derin kategori ağacı taraması | Aşağıdaki tablo | |

### Madde 7: `parentId`'yi kök sayan kod

`grep -rn parentId apps/api/src apps/web/src` (132 satır) tarandı. Zinciri doğru izleyenler (dokunulmadı): `menu-tree.ts` (iki taraf), `qr/visibility.ts`, `kitchen-routing.ts` `rulesFor`, `default-course.ts`, `catalog-reset.service.ts`, `CatalogPane.tsx`, `CatalogExtras.courseInheritance`, `posCatalog.ts`, `catalog-import` yol kurma. Yanlış çalışanlar ve düzeltme:

| Yer | Hata | Düzeltme |
|---|---|---|
| `api/src/pos/qr/menu-rules.ts` `viewAllows` | Masa/bölge QR görünümünde seçili kategorinin yalnız doğrudan alt kategorisi dahildi; torun kategorideki ürün menüde görünmüyor, sipariş sunucuda reddediliyordu | Bütün üst zinciri yürür (döngü korumalı); `menu-rules.spec.ts` yeni test |
| `api/src/pos/catalog-tools.service.ts` `exportPriceList` | Kategoriye süzülmüş fiyat listesinde torunlar yoktu; kategori adı iki seviye; sıralama yalnız üst kategoriye göre; "Katalog" sayfasında üst/alt yanlış | `descendants`, `categoryPath`, `flattenTree` sırası; "Alt kategori" sütununda kök altındaki yol |
| `web/.../PosStockOutsPage.tsx` `categoryPaths` | Yalnız "Üst / Alt" | Tam yol |
| `web/src/lib/posD1b.ts` `matchesCatalogSearch` | Satış kataloğu araması yalnız doğrudan üst adına bakıyordu | Bütün üstler |
| `web/.../catalogBarcodes.ts` `labelDefaults` | Etiket basımı yalnız bir üstten devralıyordu | En yakın tanımlı üst |
| `web/.../ItemLinks.tsx` `ComponentRoutes` | Bileşen yönlendirme önizlemesi bir üstte duruyordu (sunucu köke kadar çıkar) → yanlış "Şube varsayılanı" | Sunucu gibi köke kadar |
| `web/.../PosItemDetailPage.tsx` | Kategori yolu iki seviye | Tam yol |
| `web/.../ReportComparison.tsx` `ReportSelection` | Satış raporu kategori seçiminde grup başlığı doğrudan üst; başlık seçimi torunları seçmiyordu | Grup kök kategori (`chainOf`), aramada bütün zincir |

## Açık kalan

Yok (7 maddenin hepsi kodla kapandı). Kodla kapanmayan: madde 6'nın gerçek posta sağlayıcısıyla gönderimi (sahte sağlayıcıyla sınandı).

## Testler

- API tip denetimi (`tsc --noEmit`, 8 GB): 0 hata. Web tip denetimi: 0 hata.
- API birim (jest unit): 232/232 dosya, 2239/2239 test geçti.
- API veritabanı (PG 54454, `2215d55e` birleştirmesinden sonra): `pos-complaint-email` (yeni, 2 test), `pos-complaint-extras`, `notifications`, `pos-catalog-extras`, `rls-coverage` — 5/5 dosya, 32/32 test geçti.
- Web vitest (ilgili 38 dosya): 561/564 ilk koşuda; düşen 3'ten 2'si `posStockOuts.test.tsx`'te gövdeye eklenen `remaining: null` beklentisiydi (test güncellendi), 1'i `PosTicketOps.test.tsx` "sebep zorunlu…" testinde yük altında 15 sn zaman aşımı. Yeniden koşu (`posStockOuts` + `PosTicketOps`): 51/52; bu kez başka bir test ("masa taşıma Geri al") zaman aşımına düştü. Zaman aşımına düşen iki test tek başına koşulunca 7/7 geçti (yük kaynaklı; menu2 raporundaki aynı gözlem).
- Yeni web testi `src/pages/pos/sSatis.test.tsx`: 7 maddenin tümü (düğme gizleme, şirket kodu akışı ve onay, kalan adet ayrıştırma, çeviriyle arama, açıklama sütunu, derin ağaç yardımcıları).

## Çakışma beklenen dosyalar

- `apps/web/src/pages/pos/SaleScreen.tsx`, `OpsMenus.tsx`, `kds/TerminalKitchen.tsx`, `payment/usePayments.tsx`, `payment/AccountPicker.tsx`, `posApi.ts` (satış ekranına dokunan ekipler, s-stok madde 1–2 dahil).
- `apps/api/src/notifications/preferences.ts` ve `preferences.spec.ts` (yeni kategori; s-rapor / başka bildirim ekleyen olursa).
- `apps/web/src/pages/panel/pos/PosStockOutsPage.tsx` (s-stok), `api/src/pos/qr/*` ve `MobileMenu.tsx`, `catalog-tools.service.ts`, `ReportComparison.tsx`.
- s-dil: `pages/panel/` gövdelerine dokunulmadığı varsayıldı; kabuk/ortak bileşenlerde değişiklik yok.

## Riskler

- Davranış değişikliği: POS_TICKET_CANCEL'ı olmayan kişi artık onay isteyerek de adisyon iptal edemez (düğme yok).
- Şikâyet devri artık telefona ve e-postaya da gider; e-posta varsayılan açık. Göç var olan tercih kayıtlarına `COMPLAINTS` ekler.
- `PosStockOutsPage` kapatma gövdesi artık her ürün kapatmada `remaining` taşır (boşsa `null`, önceki anlamla aynı).
