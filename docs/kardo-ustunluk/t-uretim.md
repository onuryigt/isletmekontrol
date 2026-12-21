# İkinci tur: üretim (merkez mutfak)

Dal: `kardo/t-uretim` · Göç: `20270301124000_production` · Kaynak: `denetim-b.md` madde 6, `03-ikinci-tur.md` "uretim" bölümü, ilk turdan açık "sürümlü reçete". Bu turda Kardo'ya girilmedi; karşılaştırma haritaya ve denetim raporuna dayanır.

## Karşılaştırma

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
|---|---|---|---|---|
| `/manufacturing/recipe-categories` | Reçete kategorileri | Yoktu; yarı mamul reçeteleri düz liste | `stock_recipe_categories` tablosu, ad tekilliği (büyük/küçük harf duyarsız), sıra, arşiv; reçeteye kategori bağlama. `apps/api/src/production/production-setup.service.ts`, web `production/Setup.tsx`, `Recipes.tsx` | **Kapandı.** Biz: kategori başına reçete sayısı, arşivli kategoriye bağlama engeli, denetim kaydı |
| `/manufacturing/recipes` + `recipe_versions[approve, reject]` (ilk turdan açık "sürümlü reçete") | Reçete sürümü, onay/ret | Reçete doğrudan düzenleniyordu; sürüm ve onay yoktu | `stock_recipe_versions`: öneri (gerekçe zorunlu) → ikinci yetkili onay ya da gerekçeli ret. Öneren onaylayamaz (409 `FOUR_EYES`); aynı anda tek bekleyen öneri (409 `VERSION_PENDING`); ilk öneride mevcut reçete 1. sürüm olarak saklanır; onayda satırlar, verim ve sefer süresi reçeteye yazılır, maliyet anlık görüntüsü alınır, eski sürüm "yerini aldı" olur. Sürümle yönetilen reçete stok ekranından doğrudan değişmez (409 `RECIPE_VERSIONED`). `production-setup.service.ts`, `stock/stock-recipes.service.ts`, web `Recipes.tsx` (geçmiş, öneri formu, "Onay bekleyenler" sekmesi) | **Kapandı.** Biz: dört göz kuralı sunucuda zorunlu, satır satır geçmiş, kim önerdi/kim karar verdi kayıtlı |
| `/manufacturing/work-orders` `work_orders(start/record/stop/complete/reverse/cancel)` | İş emri yaşam döngüsü; tamamlanınca hammadde düşer, mamul girer | Yoktu (denetim: "İş emri yok") | `production_work_orders` + değiştirilemez olay günlüğü `production_work_order_events` (uygulama rolüne UPDATE/DELETE yok). Başlat, durdur/devam, üretim kaydet (kısmi, birden çok), tamamla, iptal (yalnız kayıt yokken), geri al (onay izni + gerekçe). Her kayıt hareket defterinden: `PRODUCTION_CONSUME` malzeme deposundan, `PRODUCTION_OUTPUT` ürün deposuna; geri almada `PRODUCTION_REVERSAL`. Reçete iş emrine kopyalanır (sonradan değişse de aynı malzeme düşer). `production-orders.service.ts`, web `WorkOrders.tsx` | **Kapandı.** Biz: kısmi kayıt, ilerleme çubuğu, malzeme yetmezse 409 ve yalnız stok düzeltme yetkilisine "yine de kaydet", geri almada ürün kullanılmışsa engel |
| aynı: parti takibi | Parti/son kullanma ile uyum | Parti katmanı vardı, üretimle bağlantısı yoktu | Parti takipli malzeme ilk biten ilk çıkar, geri çağrılan parti atlanır; parti takipli ürün `U{gün}-{no}` (ya da girilen) parti numarası ve son kullanma tarihiyle girer; geri alma malzemeyi aynı partilere iade eder. İş emri ayrıntısında hareket başına parti dökümü | **Kapandı.** Biz: üretimden geriye izlenebilirlik (hangi malzeme partisi hangi ürün partisine) |
| aynı: maliyet | Üretim maliyeti | Yarı mamul maliyeti yalnız reçete hesabında | Kayıt başına malzeme son maliyetinden toplam ve birim maliyet; ürün kartının son maliyeti güncellenir; maliyeti bilinmeyen malzeme "eksik" işaretlenir (yanlış sıfır yazılmaz) | **Kapandı.** Biz: eksik maliyet açıkça gösterilir |
| `production_plans[capacity, materials, lock]` | Üretim planı: kapasite, malzeme ihtiyacı, kilit | Yoktu | `production_plans` + kalemler (reçete, hat, gün, miktar; en çok 63 gün). Hat × gün kapasitesi (sefer × reçete sefer süresi ÷ hattın günlük dakikası, aşım işaretli; süresi tanımsız reçete ayrıca sayılır). Depo başına malzeme ihtiyacı ve eksik. Kilit (onay izni) her kalem için iş emri açar; kilit açma gerekçeli, başlamış iş emri varsa engellenir, başlamamışları iptal eder. Web `Plans.tsx` | **Kapandı.** Biz: kilitte iş emri otomatik açılır, eksik malzeme önce sıralanır, "yalnız eksikler" süzgeci |
| `production_lines` | Üretim hattı | Yoktu | `production_lines`: şube ve depo bağlı, günlük kapasite (dakika), arşiv; açık iş emri olan hat arşivlenmez. Web `Setup.tsx` | **Kapandı** |
| `routings` | Operasyon rotası (iş adımları) | Yoktu | Yapılmadı; bkz. "Yapılmayanlar" | **Açık.** Kardo daha ayrıntılı (adım bazlı rota) |

Ortak gereklilikler: yeni 7 tablonun hepsinde satır güvenliği (RLS + FORCE + `tenant_isolation`) ve hesap süzgeci kaydı; iki yeni izin (`PRODUCTION_MANAGE`, `PRODUCTION_APPROVE`; STOK modülü, rol şablonlarına eklendi); 18 denetim olayı (`production.*`); şube kapsamı (her uçta şube/işletme kapsamı denetlenir); iş emirleri CSV/Excel dışa aktarma (`report.exported` denetim kaydıyla); boş/yükleniyor/hata durumları; dar ekranda ikincil sütunlar gizlenir, plan tablolarında ilk sütun sabit.

## Yapılmayanlar

- **Operasyon rotası (`routings`).** Adım bazlı rota (hamur → pişirme → soğutma, her adımın süresi ve hattı) bu turda yok; kapasite reçete başına tek sefer süresiyle hesaplanıyor. Gerekçe: iş emri, plan ve sürüm akışı önce; rota bunların üstüne eklenebilir (reçeteye adım tablosu, kapasite hesabında adım toplamı).
- **Menü reçetesinden üretim.** Üretim yalnız stok kartı olan yarı mamul reçeteleri için; menü reçetesi satışta düşmeye devam ediyor. Mevcut yarı mamul reçetesi ve satışta açma davranışı değişmedi.
- **Başka şubeye doğrudan üretim.** Ürün deposu malzeme deposuyla aynı şubede olmalı; şubeye gönderim mevcut depo transferiyle yapılır.
- Tarayıcıda 360 px gözle kontrol yapılmadı (bileşen testleri ve stok sayfalarının dar ekran düzeni izlendi).

## Sınama

- API tip denetimi: temiz (`tsc --noEmit`, çıkış 0).
- Web tip denetimi: temiz (`tsc --noEmit`, çıkış 0).
- Birim: `src/production/production.spec.ts` + `src/modules/modules.spec.ts` → 2 dosya, 20 test geçti.
- Veritabanı: `test/production.e2e-spec.ts` 6/6 geçti (sürüm dört göz, kategori, iş emri kayıt/parti/maliyet/tamamla/geri al, yetersiz stok ve iptal, plan kapasite/malzeme/kilit/kilit açma, Excel ve hesap ayrımı). `test/stock-recipes.e2e-spec.ts` ve `test/stock-lots.e2e-spec.ts` geçti (mevcut yarı mamul reçetesi ve parti davranışı bozulmadı). `test/rls-coverage.e2e-spec.ts`: yeni 7 tablo kapsamda; dosya yine de 1 testte düşüyor, çünkü taban dalda (`kardo/ustunluk`) `PosPriceVersion`, `PosPriceVersionItem`, `AiOwnKey`, `ShiftDraft` hesap süzgecine kayıtlı değil. Bu dal o modellere dokunmuyor; birleştirmede kapatılmalı.
- Web: `src/pages/panel/production` + `src/pages/panel/stock/stock.test.tsx` → 2 dosya, 26 test geçti (10 yeni: liste ve boş durum, kayıt + yetersiz stokta "yine de kaydet", yetkisizde zorlama düğmesi yok, dört göz, ikinci kişinin onayı, plan kapasite aşımı/eksik/kilit, salt okur kullanıcıda yazma düğmesi yok).

## Bizde zaten daha iyi olanlar

- Tek hareket defteri: üretim de satış, fire, sayım ve transferle aynı yerden yazıyor; stok bakiyesi, parti ve maliyet tek kaynaktan, geri alma kaynak kimliğiyle birebir.
- Değiştirilemez iş emri günlüğü (veritabanı rolü düzeyinde) ve her işlem için denetim kaydı.
- Dört göz kuralı arayüzde değil sunucuda zorunlu.
- Yalnız üretim izni olan kullanıcı da depo, birim ve ürün seçicilerini okuyabiliyor (stok yazma izni gerekmeden).
