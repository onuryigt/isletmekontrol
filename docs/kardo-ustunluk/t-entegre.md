# Entegrasyon: `kardo/ustunluk` web testleri

13 ekibin birleşmesinden sonra web testlerinde 5 dosyada 6 test düşüyordu. Her düşüşün nedeni ve seçilen yol:

| Düşen test | Neden (commit) | Yol | Gerekçe | Değişen dosya |
|---|---|---|---|---|
| `design.test.tsx` › kaynak dosyalarda #rrggbb renk yok | Numaratör görünüm ayarları (`fa87523b`) rozet renklerini ve logodan renk önerisinin sabitlerini `lib/boardLook.ts` ve `BoardView.tsx` içine düz hex olarak yazdı. | Kod düzeltildi | Sabit renk yasağı kuraldır; renkler tokenlardan gelir. Değerler aynı kaldı, `design/tokens.ts`'e `POS_BOARD_BADGE_COLORS` ve `POS_BOARD_SUGGEST` olarak taşındı; koyu zemin önerisi `POS_BOARD_COLORS.DARK`'tan okunuyor. | `design/tokens.ts`, `lib/boardLook.ts`, `pages/pos/board/BoardView.tsx` |
| `PosPanelMenu.test.tsx` › her yönetim bağlantısı tam bir gruptadır | Menü ekibi "Fiyat versiyonları" bağlantısını (`670d0488`) `posNav.tsx`'e ekledi, ama POS menüsünün hiçbir grubuna koymadı; bağlantı menüde görünmüyordu. | Kod düzeltildi | Her bağlantının bir gruba ait olması kuraldır. Bağlantı "Menü ve fiyatlar" grubuna, nav sırasına uygun olarak "Tükenen ürünler"in ardına eklendi. | `pages/panel/pos/PosPanelMenu.tsx` |
| `posPanel.test.tsx` › menü izne ve modüle göre görünür | Şikâyetler sayfası (`d5c2688e`) nav'a ve menü grubuna bilinçli olarak eklendi; test eski listeyi bekliyordu. | Test güncellendi | Yeni bağlantı bilinçli bir özellik ve gruba doğru bağlı. Beklenen listeye "QR ve mobil menü"nün ardından "Şikâyetler" eklendi. | `pages/panel/pos/posPanel.test.tsx` |
| `pos6.test.tsx` › numaratörde sıra, tema, ad uyarısı ve yetkili bağlantı | Numaratör görünüm düzenleyicisi (`fa87523b`) "Zemin" adlı renk alanını ve önizleme etiketini ekledi; test ekran adı olarak da "Zemin" kullandığı için `findByText('Zemin')` birden çok öğe buldu. | Test güncellendi | Yeni alan bilinçli bir iyileştirme. Sorgular listedeki ekran adlarına (`strong`) daraltıldı; sıralama denetimi aynen duruyor. | `pages/panel/pos/pos6.test.tsx` |
| `posSalonExtras.test.tsx` › tükenen ürünler sayfası (D3-8), iki test | Menü ekibi tükendi sayfasını yeniden yazdı (`ad1c44c3`): tablo yerine kategori kartları, yeni pano ucu `GET /pos/branch-stock-outs/board`, açma/kapama `PUT /pos/branch-stock-outs` ile. Eski testler kaldırılan tabloyu ve `DELETE` ucunu arıyordu. | Test güncellendi | Yeni sayfa bilinçli bir iyileştirme ve kendi testi (`posStockOuts.test.tsx`) var. Eski D3-8 testleri silinmedi, yeni panoya uyarlandı; yeni testlerde olmayan "kim / ne zaman", "kalan adet" ve seçenek satırı denetimleri korunuyor. | `pages/panel/pos/posSalonExtras.test.tsx` |

## Sınama

- Etkilenen dosyalar (`src/design`, `PosPanelMenu`, `pos6`, `posPanel`, `posSalonExtras`, `posStockOuts`, `pages/pos/board`): 7 dosya, 99 test geçti.
- Web tip denetimi (`npx tsc --noEmit -p tsconfig.json`): temiz.
- Tüm web testleri (`cd apps/web && npx vitest run`): 293 dosyadan 284'ü, 3046 testten 3022'si geçti. Başta düşen 6 testin hepsi geçti. Düşen 24 test (9 dosya: `PosOffline`, `PosSalonExtras` (satış ekranı), `PosScreen`, `PosScreenD1c`, `PosTicketOps`, `RemoteApproval`, `TerminalE08`, `posOptions`, `PaymentScreen`) yük altındaydı: 18'i 15 sn zaman aşımı, kalanı aynı ağır ekran testlerinde zamanlama. Bu 9 dosya tek başına yeniden koşunca 225 testin tamamı geçti; bu değişikliklerle ilgileri yok.
