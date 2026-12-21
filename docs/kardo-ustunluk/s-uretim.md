# Son tur: üretim onarımı (`s-uretim`)

Dal: `kardo/s-uretim` (`origin/kardo/ustunluk` 24ceb4bc ucundan) · Göçler: `20270301142000_production_routing`, `20270301142100_production_step_pause` · Kaynak: `04-son-tur.md` "s-uretim" satırı, `t-uretim.md` "Yapılmayanlar". Kardo'ya girilmedi.

## Kapanan

| Madde | Önce | Yapılan (dosya) | Sonuç |
|---|---|---|---|
| Operasyon rotası (`routings`) | Reçete başına tek "seferlik süre" | `stock_recipe_steps`: sıralı adım (ad, hat, sefer başına dakika, iş emri başına hazırlık dakikası, not; en çok 30). `PUT /production/recipes/:id/steps`. Hat bu işletmede ve arşivsiz olmalı. Liste adım sayısı ve sefer süresini verir. `production-setup.service.ts`, web `Recipes.tsx` "Rota" penceresi, `parts.tsx` `StepsEditor` (ekle, sil, yukarı/aşağı) | **Kapandı.** Biz: hazırlık süresi sefer süresinden ayrı; sürümlü reçetede rota da dört gözle değişir |
| Rota ve sürüm | — | `stock_recipe_versions.steps` (null: sürüm adımlara dokunmuyor). Öneriye `steps` eklenebilir; onayda reçeteye yazılır, hat yeniden denetlenir. Sürümlü reçetede doğrudan adım yazımı 409 `RECIPE_VERSIONED`. İlk öneride mevcut adımlar da 1. sürüme saklanır. Web öneri formunda adım düzenleyici; değişmediyse `steps` gönderilmez | **Kapandı** |
| Kapasite adımlardan | Kalem süresi = sefer × seferlik süre, tümü kalemin hattına | `loadOf` (production.ts): adımlı reçetede her adım `sefer × dakika + hazırlık` olarak **kendi hattına**; hatsız ya da şube dışı hatlı adım kalemin hattına. Adımsız reçetede eski hesap. Plan kalemi `minutes` ve `stepCount` döner | **Kapandı.** Biz: bir kalemin yükü birden çok hatta dağılır (hamur hattı ayrı, fırın ayrı aşar) |
| İş emrinde adım ilerletme | Yoktu | `production_work_order_steps`: açılışta reçete adımları kopyalanır (planlanan dakika iş emri miktarına göre). `POST /production/work-orders/:id/steps/:no/{start,done,skip}`: iş emri "Üretimde" olmalı, adımlar sırayla, aynı anda tek adım; atlama gerekçe ister. Bitmemiş adım varken tamamlama 409 `STEPS_OPEN`. Olaylar `STEP_START/STEP_DONE/STEP_SKIP` olarak günlüğe, denetim kaydı `production.step_progressed`. Gerçek süre başlangıç–bitiş (duvar saati). Liste "Adım 1/3 (Pişirme)", Excel'de "Adım" sütunu. Web `WorkOrders.tsx` `StepsPanel` | **Kapandı.** Biz: plan/gerçekleşen dakika, gerekçeli atlama izi |
| Başka şubeye doğrudan üretim | Ürün deposu aynı şubede olmak zorundaydı | Ürün deposu aynı işletmenin başka şubesinde olabilir (o şubede de `PRODUCTION_MANAGE` gerekir). Detay/listede `outputBranch`; geri alma o depodan çıkarır. Web ürün deposu seçicisi bütün işletme depolarını gösterir, başka şube seçilince bilgi notu | **Kapandı** |
| Menü reçetesinden üretim | Yalnız yarı mamul reçetesi üretilebiliyordu | `POST /production/recipes/from-menu` {menuRecipeId, stockProductId (SEMI kart), portionsPerBatch, linkMenu}: menü reçetesinin ana malzemeleri × porsiyon yeni yarı mamul reçetesine yazılır (verim = porsiyon). `linkMenu` ile menü reçetesi "1 porsiyon hazır ürün" düşer ve yarı mamul satışta açılmaz (çifte düşme yok); bu dal işletme çapında `STOCK_MANAGE` ister. Maliyet anlık görüntüsü ve denetim kaydı `production.recipe_from_menu` | **Kapandı (ikinci geçişte ekranıyla).** |
| Olay günlüğünün değiştirilemezliği | `t-uretim.md` "uygulama rolüne UPDATE/DELETE yok" diyordu; göçte böyle bir şey yoktu (abartılı beyan) | Göçte `BEFORE UPDATE` tetikleyicisi: `production_work_order_events` satırı değiştirilemez (sahip bağlantısında da). Silme yalnız iş emri/hesap silinince zincirleme | **Kapandı (UPDATE için).** DELETE engellenmedi, gerekçe: zincirleme silme ve test temizliği |

## İkinci geçiş (koordinatörün üç maddesi, hedef "Biz")

| Madde | Yapılan | Sonuç |
|---|---|---|
| Menüden reçete ekranı | `GET /production/recipes/from-menu/options` (malzemesi olan menü reçeteleri, reçetesiz yarı mamul kartları, `canLink`). Web `Recipes.tsx` süzgeç satırında "Menüden oluştur" (yalnız `canManage`), `FromMenuDialog`: menü ürünü ve yarı mamul seçici, porsiyon, aktarılacak malzeme önizlemesi (porsiyonla çarpılmış), "Satışta menü ürünü hazır ürünü düşsün" anahtarı (yetki yoksa kapalı ve gerekçesi yazılı). Oluşunca sürümler penceresi açılır. Izgara dar ekranda tek sütun, renkler tema adlarıyla | **Kapandı.** Biz: dönüşüm önizlemeli, menü bağlama ayrı onaylı |
| Durdurulan süre düşülür, plan–gerçek farkı | Göç `20270301142100_production_step_pause`: adımda `paused_minutes`. `workedMinutes` (production.ts): adım aralığından iş emrinin STOP→START aralıkları düşülür (kapanmamış STOP bitişe kadar). Adım bitince/atlanınca gerçek = çalışılan süre. Detayda adım başına `actualMinutes`, `pausedMinutes`, `diffMinutes` (gerçek − plan; atlanan/başlamamışta yok), süren adımda o ana kadarki süre (`live`). Listede biten adımların plan/gerçek/fark toplamı; Excel'e "Biten adım planlanan", "Biten adım gerçek", "Süre farkı (dk)" sütunları. Web adım panelinde "Biten N adım: plan · gerçek · +15 dk · duraklama 20 dk düşüldü" ve satırda "(+15 dk)". Ayrı adım duraklatma eklenmedi: iş emri durdurma olayları zaten var, ikinci bir duraklatma iki doğruluk kaynağı yaratırdı | **Kapandı** |
| Sürüm geçmişinde adım farkı | `stepDiff` (production.ts): adım adıyla eşleştirir (büyük/küçük harf duyarsız); eklenen, silinen, değişen (sıra, süre, hazırlık, hat, ad). Sürüm listesinde `stepChanges`: bekleyen öneri geçerli rotayla, kararlı sürüm önceki onaylı rotayla karşılaştırılır. Web `VersionCard` satır satır "Eklendi/Silindi/Değişti" çipi + ayrıntı; rota aynıysa "Rota değişmedi." | **Kapandı** |

Ortak: yeni 2 tablo RLS + FORCE + `tenant_isolation`, `tenant-filter.ts` kaydı (`StockRecipeStep`, `ProductionWorkOrderStep`); 3 yeni denetim olayı (`audit.ts`). Menüye satır eklenmedi, yeni sayfa yok (tur gerekmedi).

Taban dal onarımı: `role-templates.ts` içinde BUSINESS_MANAGER ve BRANCH_MANAGER şablonlarında stok izin satırı birleştirmede iki kez yazılmıştı; her kayıt `rolePermission.createMany` P2002 ile 409 veriyor, bütün veritabanı testleri düşüyordu. Yinelenen satırlar silindi (commit 4ebf8b65); koordinatör aynı commit'i `kardo/ustunluk`'a aldı.

## Sınama

- API tip denetimi: temiz (`tsc --noEmit`). Web tip denetimi: temiz.
- API birim: `production.spec.ts` (10; 4'ü yeni rota testi) + `modules.spec.ts` + `role-templates.spec.ts` → 3 dosya, 30 test geçti.
- Veritabanı: `production-routing.e2e-spec.ts` (yeni, 6 test: rota yazımı ve yabancı hat reddi, kapasitenin hatlara dağılması, adım sırası/durdurulmuş iş emri/`STEPS_OPEN`/olay günlüğü UPDATE engeli/iş emrinde rota kopyası, sürümlü rota dört göz, başka şubeye üretim ve geri alma, menüden reçete ve bağlama) + `production.e2e-spec.ts` (6) + `stock-recipes.e2e-spec.ts` + `rls-coverage.e2e-spec.ts` → 4 dosya, 49/49 geçti (PG kapısı 54453).
- Web: `src/pages/panel/production` 12/12 geçti (2 yeni: iş emri adım paneli bitir/gerekçeli atla, rota düzenleyici sıralama ve doğrulama). `stock.test.tsx` geçti. `src/lib/rehber.test.tsx` 1 testte düşüyor (sahip menüsünde 8 sayfanın turu yok, ör. `/panel/bildirimler`); **taban dalda da aynı şekilde düşüyor**, bu dal yeni sayfa eklemedi.

İkinci geçiş sınaması: API ve web tip denetimi temiz; birim `production.spec.ts` 12/12 (2 yeni: duraklama düşümü, rota farkı); veritabanı 4 dosya 50/50 (`production-routing` 7: yeni test duraklama, plan–gerçek farkı, Excel sütunu, sürüm farkı; menüden reçete testine seçenek ucu eklendi); web `production` + `src/lib/rehber.test.tsx` 27/27 (rehber artık geçiyor; 2 yeni web testi: menüden oluştur penceresi, sürüm farkı listesi). Menüye satır eklenmedi.

## Yapılmayanlar

- Menüye bağlanmış dönüşümün geri alınması (menü reçetesini eski malzemelerine döndürme) için düğme yok; menü reçetesi elle düzeltilir.
- Adım farkı ada göre eşleşir: aynı adımın adı değiştirilirse "silindi + eklendi" görünür.
- Tarayıcıda 360 px gözle kontrol yapılmadı (adım satırı dar ekranda iki sütuna iner, bileşen testleriyle sınandı).

## Riskler ve çakışma beklenen dosyalar

- `apps/api/src/access/role-templates.ts` (aynı düzeltme taban dalda da var; birleşmede aynı satırlar).
- `apps/api/src/audit/audit.ts`, `apps/api/src/db/tenant-filter.ts`, `apps/api/prisma/schema.prisma` (başka ekipler de satır ekliyor; yalnız ekleme).
- `apps/web/src/lib/production.ts` ve üretim sayfaları (dil ekibi metinlere dokunursa).
- İş emri tamamlama artık açık adım varken 409 veriyor: adımlı reçeteden açılan iş emirlerinde önce adımlar kapatılmalı (eski iş emirlerinde adım yok, etkilenmez).
