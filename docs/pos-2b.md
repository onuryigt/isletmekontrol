# POS-2b: seçenek ekleri

Plan: `docs/pos-plan.md` §10 "POS-2 ek işleri" (madde 4, 7, 10) ve
`docs/pos-2.md` "Bilinen eksikler". Önceki aşama: `docs/pos-1b.md`. Kardo
kayıtları (yeni panel 01-pos-menu "Ürün Opsiyonları", "Opsiyon Ekle",
02-pos-satis-ayarlari, 08-raporlar "Satış Adetleri") yalnız okundu.

## Ne yapıldı

- **Koşullu seçim grubu** (Kardo'da yok). Ürüne bağlanan grup, üründe
  kendisinden önce sorulan bir grubun belirli seçeneklerinden biri seçilince
  sorulur ("Soslu" seçilince "Sos", "Acılı" seçilince "Acı derecesi"; zincir
  olabilir). Koşul ürünün grubu bağlayışına aittir
  (`PosMenuItemOptionGroup.showWhenOptionIds`): aynı grup bir üründe koşullu,
  başka üründe koşulsuz olabilir. Koşulu sağlanmayan grubun zorunluluğu
  aranmaz, varsayılanı uygulanmaz; o gruptan seçim gönderilirse
  `400 POS_OPTION_CONDITION`. Döngü olmasın diye koşul yalnız önceki grubun
  seçeneğine bağlanır. Saf doğrulayıcı `pos/selection.ts` (`groupActive`).
- **Seçenekleri adet boyunca dağıt.** Ürün bayrağı `splitOptionsPerUnit`:
  3 adet eklenirken her adedin seçimi ayrı sorulur; `ADD_ITEM` `units`
  listesiyle tek komutta (tek sürüm artışı, hepsi ya da hiçbiri) eklenir,
  aynı seçimli adetler tek kalemde birleşir.
- **Eklemeden sonra seçimde kal.** Satış ekranında seçim penceresinin
  terminalde hatırlanan tercihi: "Ekle"den sonra pencere aynı ürünle açık
  kalır (aynı üründen farklı seçimle art arda eklemek için).
- **Menüyü fişte tek satır.** Menü ürünü bayrağı `printAsSingleLine` (panel
  ve satış paketi); basım POS-6'da.
- **Çok dilli ad.** Seçim grubu, seçenek ve menü bölümü adlarında
  `nameI18n` (POS-1b'deki diller).
- **Stok kartından "ürünlere seçenek olarak ekle".** Bir stok kartı (ör.
  Cheddar), miktar ve birim, ek fiyat, grup (var olan ya da adıyla açılan,
  varsayılan "Ekstralar") ve ürünler seçilir: seçenek eklenir/güncellenir,
  ürünlere bağlanır, her ürünün menü reçetesine (yoksa açılır) aynı satış
  anahtarlı reçete opsiyonu ve stok satırı yazılır. Satışta o ürünün
  reçetesindeki miktar düşer; grup listesinde maliyet görünür. Tekrar
  çalıştırılınca miktar ve fiyat güncellenir, satır çoğalmaz.
- **Satış adetlerinde "Menü ek ücreti".** Satış sayıları raporunda bileşenin
  menü bölümündeki fiyat farkının toplamı (satış ekranının adisyonundan).
- **Ekranda:** düzenleme penceresinde adet değişir; gönderilmekte olan
  kalemin seçenek/bileşen alt satırları yanıt beklenmeden gösterilir.

## API

| Uç | Ne |
| --- | --- |
| `PUT /pos/menu/items/:id/option-groups` | `conditions: [{groupId, showWhenOptionIds}]` (verilmezse koşul kalkar) |
| `POST/PATCH /pos/menu/items` | `splitOptionsPerUnit`, `printAsSingleLine` |
| `POST/PATCH /pos/option-groups`, `/pos/set-slots` | `nameI18n`; seçenekte `options[].nameI18n` |
| `POST /pos/option-groups/from-stock` | Stok kartından ürünlere seçenek |
| `POST /pos/tickets/:id/commands` | `ADD_ITEM` `units` |
| `GET /pos/menu/terminal` | Üründe `splitOptionsPerUnit`, `printAsSingleLine`, `conditions` (bileşenlerde de) |
| `GET /sales-reports/sell-counts` | `bundleExtra` sütunu |

Göç: `20270301000510_pos_2b_secenek_ekleri` (yeni sütunlar; adisyonun satış
kaydı için dizin). Yeni yetki yok.

## Testler

- API birim: `pos/selection.spec.ts` (koşullu grup: gizli zorunlu grup,
  zincir, koşulsuz seçimin reddi, varsayılanla sağlanan koşul).
- API e2e: `test/pos-options-extras.e2e-spec.ts` (koşul kuralları, paket,
  adisyon; adet boyunca dağıtma ve birleşme, hepsi-ya-da-hiçbiri; tek satır
  bayrağı ve bölüm dili; stok kartından seçenek, maliyet, ikinci çalıştırma,
  satışta stok düşümü, hesap ayrımı), `test/pos-options.e2e-spec.ts` (menü
  ek ücreti).

## Varsayımlar

- "Adet boyunca dağıt" ve "eklemeden sonra seçimde kal" Kardo'da satış
  ayarıdır; terminal profilleri POS-3'te geldiği için ilki ürün bayrağı,
  ikincisi terminalde hatırlanan tercih olarak yapıldı. POS-3 profili
  geldiğinde profil varsayılanı olarak taşınabilir.
- Koşullu grup ürüne bağlanışa aittir; koşulu olan bir seçenek arşivlenirse
  koşul kendiliğinden sağlanamaz hale gelir (grup sorulmaz).
- Stok kartından eklenen seçeneğin reçete grubu, POS grubunun adıyla açılır.
- Menü ek ücreti yalnız satış ekranından gelen fişlerde hesaplanır (eski
  kasalardan gelen satışta bu bilgi yok).

## Kalanlar

- Kanala göre seçenek/bölüm fiyatı POS-7.
- Fişte menüyü tek satır basma ve KDS bileşen kartı POS-6.
- Dil seçimi (arayüz dili) POS-10; diller şimdilik veri.
