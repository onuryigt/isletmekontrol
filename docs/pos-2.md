# POS-2: Seçenekler, porsiyon, set menü

Plan: `docs/pos-plan.md` (POS-2). Önceki aşama: `docs/pos-1.md`. Kardo
karşılaştırması `kardo-kayitlari` dalındaki canlı inceleme kayıtlarıyla
yapıldı (aşağıda).

## Ne yapıldı

- **Seçim grupları.** `PosOptionGroup` işletmede bir kez tanımlanır,
  istenen ürünlere bağlanır (`PosMenuItemOptionGroup`, ürün içinde sıralı).
  Alanlar: ad, soru metni ("Hangi süt olsun?"), tür, en az seçim (0
  isteğe bağlı, ≥1 zorunlu), en çok seçim (1 tekli, boş sınırsız), aynı
  seçeneğin birden çok kez seçilmesi. Seçenek (`PosOption`): ad, ek fiyat
  (kuruş, KDV dahil), varsayılan, açık/tükendi, sıra. Grup kopyalanır,
  arşivlenir, sürükleyerek sıralanır; grubun kullanıldığı ürünler görünür.
- **Porsiyon (boy).** Grup türü `PORTION`: tam bir seçim; farkı (küçük boyda
  eksi olabilir) ürünün birim fiyatına katılır, adı ürünün yanına yazılır
  ("Latte (Büyük)"). Satış sayıları raporunda boylar ayrı satır olur.
  Boy stok reçetesindeki boy opsiyonuna bağlanır (porsiyon başına reçete
  katsayısı: büyük boy iki porsiyon düşer). Boya barkod verilir: okutulunca
  ürün o boyla eklenir (barkod ürün barkodlarıyla ve diğer boylarla tekil).
- **Stok ve maliyet.** Seçenek stok reçetesindeki bir opsiyona bağlanır
  (`PosOption.saleKey` = `StockRecipeOption.saleKey`; opsiyonun anahtarı yoksa
  seçeneğinki yazılır). Satışta o opsiyonun reçetesi düşer, zorunlu grubun
  varsayılanı ikinci kez düşmez (49–50. aşamanın düşüm kuralı aynen). Grup
  listesinde seçeneğin reçete maliyeti görünür.
- **Set menü.** Ürün türü `SET` (menü ürünü). Bölümler (`PosSetMenuSlot`)
  yeniden kullanılabilir: ad, soru, en az/en çok, tekrar seçim, bileşenler
  (`PosSetMenuSlotItem`: ürün, fiyat farkı, varsayılan, açık) ya da kaynak
  satış kategorisi (bileşenler o kategorinin ürünleri). Menü ürününe sıralı
  bağlanır (`PosSetMenuItemSlot`); aynı **alternatif grup** adını taşıyan
  bölümlerden yalnız biri doldurulur ("İçecek ya da Tatlı"). Bileşenin
  kendi seçim grupları menü içinde de sorulur (Kardo'da set menüye grup
  bağlanamıyor). Menü içinde menü olmaz; bileşen olan ürün menü ürününe
  çevrilemez; şubede satışa kapalı bileşen menüde seçilemez.
- **Fiyat ve KDV.** Menü fiyatı bileşenlere şubedeki liste fiyatları
  oranında tam kuruşlarla paylaştırılır (`pos/money.ts` `allocate`; toplam
  her zaman korunur), bileşenin fiyat farkı kendi payına eklenir. KDV her
  bileşenin kendi oranıyla. Menü başlığı 0 TL'dir.
- **Hazır notlar.** `PosNotePreset` (işletmede tekil, sıralı, arşivli).
  Satış ekranında tek dokunuşla kalem notuna eklenir.
- **Adisyon.** Seçimler üst kalemin alt satırlarıdır
  (`PosTicketLine.parentLineId`, `kind` OPTION/PORTION/COMPONENT; bileşenin
  seçenekleri onun altında). Grup/seçenek/bölüm adları ve ek fiyat satırda
  saklanır (adlar sonradan değişse de geçmiş doğru kalır). Aynı ürün aynı
  seçimle ve notsuz yeniden eklenince adet artar (`configKey`). Üst kalemin
  adedi değişince alt satırlar birlikte değişir; alt satır doğrudan
  hedeflenemez (`400 POS_LINE_CHILD`).
- **Komutlar.** `ADD_ITEM` artık `options`, `components`, `note` alır;
  seçim verilmezse varsayılanlar uygulanır (barkodla okutma), tamamlanamayan
  zorunlu grup `400 POS_OPTION_REQUIRED` ve eksik grupların listesiyle döner.
  Yeni: `UPDATE_LINE` (kalemin seçimini, notunu, adedini değiştirir),
  `SET_NOTE`. Seçim kuralları saf doğrulayıcıda: `pos/selection.ts`.
- **Satış kaydına yansıtma** (`pos/mirror.ts`). Ek fiyatlı ya da stoğa bağlı
  seçenek ayrı satış satırıdır (rapor kategorisi üst ürününki); fiyatsız ve
  bağsız seçenekler üst satırın notuna yazılır ("Az şekerli · Sıcak olsun").
  Menü başlığı satış satırı değildir; bileşenler "menü içinde"
  (`SaleItem.inBundle`) kendi KDV'si ve reçetesiyle yazılır, notunda menünün
  adı durur. Böylece satış sayılarının "Menü içinde" sütunu dolar ve stok
  her bileşenin reçetesini düşer.
- **Dört rapor** (Satış raporları › "Seçenek ve menü"; satış ekranının
  tamamlanmış fişlerinden):
  - *Seçim grubu satışları* (`option-sales`): grup › seçenek; adet, grup içi
    pay, ek ciro (porsiyonda fark × adet), ortalama ek fiyat, fiş; sekmeler
    Tümü/Zorunlu/İsteğe bağlı/Porsiyon, arama.
  - *Ürün opsiyonları* (`product-options`): ürün › grup › seçenek; adet,
    ürünün satılan adedi, seçilme oranı, ek ciro, menüde de seçildi mi.
  - *Menü bileşenleri* (`set-components`): menü › bölüm › bileşen; adet,
    bölüm içi pay, menü başına adet, fiyat farkı, paylaştırılan ciro; kartlarda
    satılan menü ve menü cirosu.
  - *Seçim grupları* (`option-groups`): tanım (tür, tekli/çoklu, en az/en çok,
    seçenek ve ürün sayısı, durum) ve dönemdeki seçim adedi, ek ciro;
    kartlarda ürüne bağlı olmayan ve hiç seçilmeyen gruplar.
  Hepsi CSV/Excel'e aktarılır; kapsam ve hesap ayrımı diğer raporlarla aynı.
- **Katalog.** Ürün yanıtında `kind`, `optionGroupIds`, `setSlots` ve menü
  ürünü için bileşen reçetelerinden maliyet aralığı (`setCost`).
- **Demo.** Kahvelere boy, süt ve ekstralar; köfteye pişme derecesi; "Öğle
  Menüsü" (ana yemek + içecek ya da tatlı); beş hazır not.

## Ekranlar

- **Satış ekranı (`/satis`).** Seçenekli ürün dokununca seçim penceresi açılır:
  gruplar sırayla, porsiyon üstte büyük düğmelerle, tekli seçim radyo gibi,
  çoklu seçim aç/kapa, tekrarlı seçenekte −/adet/+; her seçenekte fiyat
  farkı; başlıkta "Zorunlu · 1 seçin" / "İsteğe bağlı · en çok 3"; hazır not
  çipleri ve serbest not (140 karakter); adet; altta güncel tutarla "Ekle"
  düğmesi zorunlu grup tamamlanana kadar kapalı ve eksik grubu söyler.
  Varsayılanlar seçili gelir: eksik yoksa iki dokunuş (ürün → Ekle) ya da
  ürün + Enter. Klavye: 1–9 seçer, Enter ekler, Esc kapatır; zorunlu tekli
  seçim yapılınca odak sıradaki eksik gruba geçer. "Son seçim" ürün başına bu
  terminalde hatırlanır. Set menü adım adım: alternatif bölümler tek adımda
  ("İçecek ya da Tatlı"), tekli bölüm dolunca sonraki eksik adıma geçer,
  bileşenin kendi seçenekleri aynı adımda sorulur, özet ve "Ekle".
  Adisyonda alt satırlar girintili ("+ Yulaf sütü", "+ 2× Ekstra shot",
  "Ana yemek: Burger"), not italik; seçimli kaleme dokununca aynı pencere
  dolu açılır (UPDATE_LINE), not düğmesi (SET_NOTE), "+" aynı seçimi
  tekrarlar. Katalogda "Seçenekli" ve "Menü" rozeti. Barkodla okutulan
  seçenekli ürün varsayılanlarla eklenir; zorunlu seçim eksikse pencere açılır.
- **Panel › Satış ekranı › Seçenekler (`/panel/satis-ekrani/secenekler`).**
  Sekmeler: Seçim grupları (Tümü/Zorunlu/İsteğe bağlı/Porsiyon, arama,
  arşiv, sürükleyerek ve klavyeyle sıralama, kopyala/arşivle; düzenleyicide
  tür kartları, tekli/çoklu, en az/en çok/sınırsız, tekrar, seçenek satırları,
  stok bağı ve maliyet/marj ipucu, kullanan ürünler), Menü bölümleri (elle
  ürünler ya da kaynak kategori), Hazır notlar (Enter ile ekle, yerinde
  düzenle, sırala, arşivle).
- **Panel › Satış kataloğu.** Ürün kartında "Menü ürünü" anahtarı; ürüne
  sıralı seçim grupları, menü ürününe alternatif gruplu bölümler; menü
  ürününde maliyet ve marj aralığı, eksik reçete uyarısı; listede rozetler.
  POS-1'den kalan eksik tamamlandı: kategori içinde ürünler sürükleyerek
  (fare, dokunmatik) ve klavyeyle (Boşluk, oklar) sıralanır; kayıt
  başarısızsa sıra geri alınır.
- **Satış raporları.** "Seçenek ve menü" grubunda dört rapor; tür süzgeci.

## Testler

Not (Jest'in kapanmaması): bir db test dosyasının `beforeAll` kurulumu soğuk
ts-jest derlemesinde 30 sn'yi aşınca yarım açılmış Nest uygulaması süreci açık
tutuyor ve Jest kendiliğinden çıkmıyor (`afterAll` `app` tanımsız kaldığı için
kapatamıyor). Kaynak test altyapısı (`test/helpers.ts` / zaman aşımı), POS kodu
değil; ısınmış önbellekte ve `--detectOpenHandles` ile tam koşu kendiliğinden
çıkıyor, açık tutamaç raporlanmıyor.

- API birim: `pos/selection.spec.ts` (seçim kuralları, paylaştırma özellik
  testi), `pos/mirror.spec.ts` (seçimli kalem ve set menünün satış kaydı).
- API e2e: `test/pos-options.e2e-spec.ts` (yönetim kuralları, paket, seçimli
  kalem, birleştirme, düzenleme, not, ödeme, satış kaydı, stok düşümü, dört
  rapor ve yalıtımı). `test/sales-depth.e2e-spec.ts` genel yalıtım döngüsü
  satış ekranı verisi isteyen dört raporu POS-2 testine bırakır.
- Web: `lib/posOptions.test.ts`, `pages/pos/PosScreen.test.tsx`,
  `pages/panel/pos/posOptions.test.tsx`, `posPanel.test.tsx`,
  `sales-reports/salesReports.test.tsx`.

## API

| Uç | Kim | Ne |
| --- | --- | --- |
| `GET /pos/option-groups?businessId`, `GET /pos/option-groups/stock-options?businessId` | POS_MANAGE (işletme) | Gruplar (seçenek, stok bağı, maliyet, kullanan ürünler); bağlanabilecek stok opsiyonları |
| `POST /pos/option-groups`, `PATCH /pos/option-groups/:id`, `POST /pos/option-groups/:id/copy`, `PUT /pos/option-groups/order` | POS_MANAGE (işletme) | Grup ve seçenekleri (seçenek listesi tam gönderilir; listede olmayan arşivlenir), ürün listesi (`itemIds`) |
| `PUT /pos/menu/items/:id/option-groups` | POS_MANAGE (işletme) | Ürünün grupları, sırasıyla |
| `GET /pos/set-slots`, `POST /pos/set-slots`, `PATCH /pos/set-slots/:id`, `POST /pos/set-slots/:id/copy`, `PUT /pos/set-slots/order` | POS_MANAGE (işletme) | Menü bölümleri |
| `PUT /pos/menu/items/:id/set-slots` | POS_MANAGE (işletme) | Menü ürününün bölümleri ve alternatif grupları |
| `GET /pos/note-presets/suggestions` | POS_MANAGE (işletme) | Liste yanıtında `suggestions: true` varsa sorulur. Son 60 günde ürüne elle en az 5 kez ve 3 ayrı günde yazılan, hazır notu olmayan notlar (`suggestions`, en çok 10) ve en az 60 günlük olup hiç geçmeyen hazır notlar (`unused`). Arşivdeki not yeniden önerilmez; 7 ve daha çok rakamlı (telefon olabilecek) parça ve QR menüden gelen misafir adı yazılmaz. Not virgülden bölünmez. Masa notunda geçen hazır not kullanılmış sayılır; son 60 günde değiştirilen hazır nota bakılmaz |
| `GET/POST /pos/note-presets`, `PATCH /pos/note-presets/:id`, `PUT /pos/note-presets/order` | POS_MANAGE (işletme) | Hazır notlar |
| `POST/PATCH /pos/menu/items` | POS_MANAGE | `kind: ITEM | SET` |
| `GET /pos/menu/terminal` | Terminal | Ürünlerde `kind`, `groupIds`, `slots`; pakette `optionGroups` (yalnız açık seçenekler), `notePresets` |
| `POST /pos/tickets/:id/commands` | Terminal | `ADD_ITEM` seçimlerle, `UPDATE_LINE`, `SET_NOTE` |
| `GET /sales-reports/option-sales|product-options|set-components|option-groups` | Satış raporu yetkisi | Dört rapor (`groupBy`: `all`/`required`/`optional`/`portion`, `q`) |

Seçim hataları (400): `POS_OPTION_REQUIRED` (`groups`), `POS_OPTION_TOO_MANY`,
`POS_OPTION_REPEAT`, `POS_OPTION_UNAVAILABLE`, `POS_OPTION_INVALID`,
`POS_SELECTION_INVALID`, `POS_SET_REQUIRED` (`slots`), `POS_SET_ALTERNATIVE`,
`POS_SET_TOO_MANY`, `POS_SET_REPEAT`, `POS_SET_INVALID`, `POS_SET_EMPTY`,
`POS_LINE_CHILD`. Yönetim kuralları (400 `POS_OPTIONS_INVALID`): porsiyon
grubu en az 1 / en çok 1 / tekrarsız; eksi ek fiyat yalnız porsiyonda; en az
≤ en çok; grupta aynı ad iki kez olmaz; varsayılanlar en çoku aşmaz; menü
ürününe grup bağlanmaz; alternatif grup en az iki bölümde kullanılır.

Göç: `20270301000300_pos_2_secenekler` (yeni yedi tablo RLS'li; adisyon
satırına alt satır alanları). Yeni yetki yok: yönetim `POS_MANAGE`, satış
`POS_SELL`.

## Kardo kayıtlarıyla karşılaştırma

Kaynak: `kardo-kayitlari` dalı, `docs/kardo-kayitlari/canli-envanter/yeni-panel/`
01-pos-menu, 02-pos-satis-ayarlari, 05-muhasebe-kayitlar, 08-raporlar,
09-ust-duzey, 10-fis-sablonlari ve eski panel 01, 05. Satış ekranındaki
seçim penceresi Kardo'da gezilemediği için davranış panel tanımlarından
çıkarıldı.

| Kardo | Bizde |
| --- | --- |
| Ürün Opsiyonları (zorunlu/opsiyonel, tekli/çoklu, min/maks, öğe ek fiyatı, varsayılan, aktif, gösterim adı + soru metni) | Aynısı; ayrıca tekrar seçim (eski panelde vardı, yenide yok), porsiyon türü, açık/tükendi |
| Ürüne özel opsiyon (tip A) | Tek ürüne bağlanan grup olarak; ayrı kavram açılmadı (bkz. varsayımlar) |
| Öğe başına reçete | Seçenek stok reçetesi opsiyonuna bağlanır; reçete 50. aşamanın reçete ekranında yazılır; maliyet grup listesinde |
| "Bu seçim grubunu kullanan ürünler", "Bağlı" anahtarı | Grup düzenleyicide ürün listesi; ürün kartında sıralı grup listesi |
| Menü Slotları (min/maks, tekrar, kaynak kategori, bileşen ek fiyatı, aktif; menü ürününde alternatif grup) | Aynısı; ayrıca bileşen varsayılanı, bölümün kullanıldığı menüler, bileşenin kendi seçim grupları, şubede kapalı bileşenin gizlenmesi |
| Menü ürününde KDV ve stok bileşenlerden | Aynısı; fiyat paylaştırma kuruşu kaybetmez; maliyet aralığı |
| Ön Tanımlı Notlar | Aynısı; ayrıca sıralama |
| Seçim Grubu Satış, Ürün Opsiyonu, Menü Bileşeni Satış, Opsiyon Raporları | Dört rapor; "Opsiyon Raporları" Kardo'da yalnız tanım, bizde dönemdeki kullanımla; seçilme oranı ve pay |
| Satış Adetleri: Menü İçinde, Menü Ek Ücreti | "Menü içinde" var (38. aşama sütunu artık doluyor); menü ek ücreti Menü bileşenleri raporunda |
| Opsiyon ve slot adlarında 7 dil | Yok (ürün genelinde çok dil yok; QR menü aşamasına) |
| Fiş/mutfak şablonunda seçenek ve not gösterimi, menüyü tek satırda basma, bileşeni istasyona yönlendirme | POS-6 (yazıcı/KDS) |
| "Ürün detayında kal", "opsiyon adedini dağıt" | POS-2b'de yapıldı (ürün bayrağı `splitOptionsPerUnit`, terminalde hatırlanan "Eklemeden sonra açık kalsın"; `docs/pos-2b.md`); terminal profili varsayılanı (`keepChoiceOpen`, `splitOptionsPerUnit` ayarları) POS-2 geriye dönük düzeltmelerde (d1c) eklendi. Plan §10 madde 4 ile aynı kaynak. |
| "Personel ücretsiz ekstra alamaz", not zorunluluğu ayarları | POS-4 (adisyon işlemleri ve ayarlar) |
| Stoklu üründen "Ürünlere opsiyon olarak ekle" toplu akışı | Yok; seçenek stok reçetesine bağlanır (bkz. bilinen eksikler) |

## Plan §10 (POS-2 ek işleri) durumu

| # | Madde | Durum |
| --- | --- | --- |
| 1 | Tekli/çoklu, min/maks, gösterim adı (soru) | VAR |
| 2 | Öğe başına reçete/stok bağı | VAR (`saleKey` → `StockRecipeOption`); D1c ile grup detayında “Tüm seçeneklere uygula” VAR |
| 3 | Restoran geneli grup + ürüne özel opsiyon | VAR (ürüne özel = tek ürüne bağlı grup) |
| 4 | "Opsiyonları adet boyunca dağıt", "eklemeden sonra seçimde kal" | VAR (POS-2b, profil varsayılanları D1c) |
| 5 | Slot kategoriden otomatik, tekrar, alternatif grup, aktif/pasif, kullanıldığı menüler | VAR |
| 6 | Menü ürününde KDV bileşenlerden (karışık oran) | VAR (kuruş kaybı yok, özellik testi) |
| 7 | Menüyü fişte tek satır bayrağı, KDS bileşen kartı | KISMİ (POS-2b veri, POS-6 basım ve istasyonlar, tek satırda ayrı kart için B·A1) |
| 8 | Porsiyon başına reçete katsayısı ve barkod | VAR (boy ↔ reçete opsiyonu; boy barkodu) |
| 9 | Kanala göre opsiyon/slot fiyatı | POS-7 |
| 10 | Koşullu opsiyon | POS-2b adayı |

## Varsayımlar

- Kardo'daki "ürüne özel opsiyon" ayrı bir kavram olarak açılmadı: tek ürüne
  bağlanan seçim grubu aynı işi görür ve raporda tek kavram kalır.
- Fiyatsız ve stoğa bağlı olmayan seçenek satış kaydında ayrı satır değil,
  not olarak yazılır (satış sayılarını şişirmesin, stok "reçetesi yok"
  uyarısı vermesin). Ek fiyatlı ama bağsız seçenek ayrı satırdır ve stokta
  "reçetesi eksik" listesine düşer: bağlanması için kasıtlı işaret.
- Menü fiyatı bileşenlere liste fiyatı oranında paylaştırılır; menü başlığı
  satış satırı yazılmaz (Kardo'da da menü ürününün kendi KDV'si ve reçetesi
  yok). Menü adedi Menü bileşenleri raporundadır.
- Seçenek fiyatı şubeye göre değişmez (Kardo'da da yok); ürünün şube fiyatı
  geçerlidir, set menüde paylaştırma şube fiyatlarıyla yapılır.
- Seçimi verilmeyen `ADD_ITEM` varsayılanlarla eklenir; seçim verildiyse
  açık seçimdir (verilmeyen grup için varsayılan uygulanmaz).
- Porsiyon farkı ürün fiyatından düşük olamaz (sonuç 0'ın altına inemez).

## Bilinen eksikler

- Plan §10 madde 4, 7, 10 POS-2b'ye (yukarıdaki tablo).
- Seçenek ve slot adlarında çok dil yok.
- Stok kartından "ürünlere opsiyon olarak ekle" toplu akışı yok; seçenek
  yalnız var olan reçete opsiyonuna bağlanır.
- Satış adetleri raporuna "Menü ek ücreti" sütunu eklenmedi (bilgi Menü
  bileşenleri raporunda).
- Fiş ve mutfak yazdırma POS-6'da; seçenekler ve notlar orada fişe basılacak.

## POS-3 için notlar

- Adisyon satırları artık ağaç: üst kalem `parentLineId` boş; masa taşıma,
  kalem taşıma ve hesap bölme (POS-4/5) alt satırları üst kalemle birlikte
  taşımalı. `ticketView` üst kalemleri `children` ile döner;
  `displayUnitPrice`/`displayTotal` ekranda gösterilecek tutardır.
- Komut eklerken alt satır kuralı için `topLine` yardımcısını kullanın;
  adet değişikliği `setLineQuantity`, silme `removeDescendants` ile.
- Satış kaydına ürün eşlemesi tekilleştirilerek yazılır (aynı ürün anahtarı
  iki satırda olabilir).

## Geriye dönük düzeltmeler (Kardo çizelgesi 1.B, d1c)

- Seçim grubu ve menü bölümü detay sayfaları: `/panel/satis-ekrani/secenekler/:id`
  ve `…/secenekler/bolum/:id` (`apps/web/src/pages/panel/pos/OptionDetailPages.tsx`).
  Grup sayfasında seçenek başına satır içi malzeme ve "Tüm seçeneklere uygula":
  malzeme, grubu kullanan her ürünün menü reçetesine aynı satış anahtarlı
  opsiyon olarak yazılır (`apps/api/src/pos/option-recipes.service.ts`;
  `PUT /pos/option-groups/:id/options/:optionId/recipe`,
  `POST /pos/option-groups/:id/recipes/apply-all`, `GET …/recipes`,
  `GET /pos/option-owner/:id`). Aynı satış anahtarına sahip başka bir grubun
  bağlı olduğu diğer ürünler değişmez.
- Menü bölümüne "geçici kapalı" (`PosSetMenuSlot.pausedAt`, `PATCH … {paused}`):
  kapalı bölüm satış paketinde yok; zorunluysa menü paketten düşer, komutla
  eklenmek istenirse `400 POS_SET_PAUSED` nedenini söyler.
- Alternatif grubun bütün dalları boşalırsa (şubede kapalı ya da tükendi) menü
  paketten düşer (`selection.ts` `setSellable`; Kardo K kod/A:63 ile aynı kural).
- Ürün bağında seçenek gizleme (`PosMenuItemOptionGroup.hiddenOptionIds`;
  `PUT /pos/menu/items/:id/option-groups {hidden}`; pakette `hiddenOptions`).
  `hidden` verilmezse var olan gizlemeler korunur.
- Kopyalamada yeni ad (`POST …/copy {name}`), liste durumu adreste
  (`tur=`, `arsiv=1` veya `arsiv=dahil`, `sirala=`), notlarda "A→Z sırala".
- Seçenek raporları: en uzun aralık 730 gün (Kardo ile aynı), seçim grubu
  çoklu süzgeci (`optionGroups=`), arama üst kalemin ürün adına da bakar;
  menü bileşenlerinde en çok/en az seçilen kartları. Dört raporda da
  arşiv dahil gelir, `optionArchive=active` yalnız etkin tanımları gösterir.
- `POS_BARCODE_AMBIGUOUS` gövdesinde aday listesi; satış ekranında "Hangi ürün?"
  penceresi; ürün + barkod birlikte gelince ürün okutulan boyla eklenir.
- Bilinçli kapsam dışı: Kardo'nun market kipinde çok satırlı karekodun 150 ms
  içinde birleştirilmesi (K kod/D:117; yalnız `business_type === 'market'`).
  Market kipimiz yok; barkod okuyucu tamponu (`useBarcode.ts`) tek satır okur.
