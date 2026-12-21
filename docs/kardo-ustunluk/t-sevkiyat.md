# İkinci tur: sevkiyat

Kapsam: denetim B madde 2, 3, 23. Şubenin merkezden ya da depodan ürün talebi, talepten sevkiyat, şubede satır satır teslim alma ve teslim farkı, transfer formunda barkod. Mevcut depo transferi akışı korundu: gövdesiz "teslim al" eskisi gibi tamamını alır, transfer oluşturma ve iptal aynı yoldan geçer.

Göç: `apps/api/prisma/migrations/20270301121000_sevkiyat/migration.sql`. Yeni izin: `STOCK_REQUEST` (Stok grubu; işletme yöneticisi, şube müdürü ve vardiya sorumlusu şablonlarında; mevcut rollere göçle eklenir).

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
|---|---|---|---|---|
| Mal kabul / Gelen sevkiyatlar (madde 2) | Sevkiyata karşı satır satır teslim alma; eksik ve fazla farkının fotoğrafla kaydı | Transfer "yolda → teslim al" tek adımdı; satırda alınan miktar, fark, fotoğraf yoktu | Teslimde her satır için gelen ve hasarlı miktar, neden (eksik, fazla, hasarlı, yanlış ürün, diğer) ve not. Eksik varsa akıbet zorunlu: kaynağa geri al ya da yolda kayıp say. Hasarlı kısım hedef stoğa girmez. Eksik geri alınırsa kaynağa, fazla gelirse kaynaktan düzeltme hareketi yazılır. Kayıp değeri maliyetten hesaplanır. Fark fotoğrafı satıra ya da transfere bağlanır (en çok 20). Fark raporu tarih, depo ve nedene göre süzülür, CSV/Excel çıkar. Transfer iptali farklı teslimde de iki tarafı sıfırlar. Denetim kaydı `stock.transfer_difference`. API: `stock-shipping.ts`, `stock-shipping.service.ts`, `stock-shipping.controller.ts`, `stock-shipping.dto.ts`, `stock-transfers.service.ts` (receive, detail). Web: `TransferShipping.tsx`, `TransfersPage.tsx` ("Teslim farkları" sekmesi, "Farklı teslim" rozeti) | Biz. Kardo farkı fotoğrafla kaydediyor; biz ayrıca stok düzeltmesini (kaynağa iade ya da kayıp), kayıp değerini, fark raporunu ve dışa aktarmayı kendiliğinden yapıyoruz. **Kapandı** |
| Ürün talepleri (madde 3) | Şubenin merkezden/depodan mal istemesi, onay, geri alma, birleştirme, bekleyen talepler, dışa aktarma, talep edilebilir ürün işareti | Yoktu | Ürün kartında "Talep edilebilir" anahtarı. Şube talep açar: depo, tedarik deposu, istenen gün, not, satırlar; ürünler katalogdan seçilir ya da barkodla okutulur, tedarik deposundaki mevcut görünür. Talep düzeltilebilir ve geri çekilebilir. Tedarik eden, miktarı düşürerek onaylar ya da gerekçeyle reddeder; kararı geri alabilir. Onay bekleyen talepler en eskisinde birleşir. Seçili onaylı talepler sevk edilir: aynı tedarik deposundan aynı depoya gidenler tek transferde toplanır ve transfer "yolda" olur. Transfer iptal edilirse talep yeniden onaylı olur; teslim alınınca "Teslim alındı" görünür. Bekleyen talepler ekranı ürün bazında toplam, depodaki mevcut, eksik ve isteyen şubeleri gösterir; eksik olan vurgulanır, CSV/Excel çıkar. Liste de dışa aktarılır. Tek şubeli işletmede menüde görünmez. API: `stock-requests.service.ts`, `stock-shipping.controller.ts`; tablolar `stock_product_requests`, `stock_product_request_lines` (RLS + FORCE + tenant_isolation). Web: `ProductRequestsPage.tsx`, `lib/stockRequests.ts`, `ProductsPage.tsx`, `routes.tsx`, `PanelLayout.tsx` | Biz. Kardo'daki her adım var; ek olarak talepten tek tıkla birleşik transfer, iptalde talebin geri açılması, eksik vurgulu bekleyen talep özeti, satırda tedarik deposu mevcudu ve teslim farkıyla bağ. **Kapandı** |
| Depo transferleri (madde 23) | Transfer formunda barkodla ürün ekleme | Ortak ürün seçicisi kod okuyordu ve son satıra ürün seçilince yeni satır açılıyordu, ama transfer formunda bu söylenmiyordu ve test yoktu | Transfer formuna barkod ipucu eklendi. Barkod ya da stok kodu okutunca ürünün seçildiğini ve yeni satır açıldığını sınayan test eklendi. Ürün talebi formunda da aynı okutma var. Web: `TransfersPage.tsx`, `transfer-receive.test.tsx` | Eşit. Kardo'da da var; bizde ek olarak talep formunda da var. **Kapandı** |

## Yapılmayanlar

- Teslim farkından otomatik iade belgesi (irsaliye ya da fatura düzeltmesi) üretilmiyor. Stok düzeltmesi ve kayıp değeri var; faturalı transferde fark faturaya yansımıyor, elle düzeltilir.
- Talep onayı ve sevkiyat için bildirim (şubeye "talebin onaylandı/sevk edildi") eklenmedi; bildirim altyapısı ortak dosyada, başka ekiple çakışır.
- Bekleyen talepler ekranından doğrudan satın alma siparişi açılmıyor (satın alma modülü başka ekipte).
- Taleplerde ürün bazında stok yetmezliği sevk anında uyarıyla bildiriliyor ("Yine de gönder"); kısmi sevk (talebin bir kısmını şimdi, kalanını sonra) yok.

## Sınama

Ortak sıradan (`agir.sh`), Node 22:

- `(cd apps/api && npx tsc --noEmit -p tsconfig.json)`: temiz.
- `(cd apps/api && npx jest --selectProjects unit --runTestsByPath src/stock/stock-shipping.spec.ts src/modules/modules.spec.ts)`: 18 geçti, 18.
- `(cd apps/web && npx tsc --noEmit -p tsconfig.json)`: temiz.
- `(cd apps/web && npx vitest run src/pages/panel/stock/transfer-receive.test.tsx src/pages/panel/stock/stock2.test.tsx src/pages/panel/stock/product-requests.test.tsx)`: 7 + 16 + 8 geçti. `stock.test.tsx`: menüye "Ürün talepleri" satırı ve ürün gövdesine `requestable` eklenince iki beklenti güncellendi; yeniden koşuldu, 16 geçti, 16.
- `TZ=UTC LC_ALL=en_US.UTF-8 PG_PORT=54422 npm run test:local -w apps/api -- --selectProjects db --runTestsByPath test/stock-shipping.e2e-spec.ts test/stock-recipes.e2e-spec.ts test/stock-lots.e2e-spec.ts test/rls-coverage.e2e-spec.ts`: 57 geçti, 1 düştü. Yeni `stock-shipping.e2e-spec.ts` (17 senaryo: gövdesiz teslim, eksik akıbeti zorunlu, eksik/fazla/hasarlı stok etkisi, fotoğraf yetkisi ve sahte dosya, fark raporu ve CSV, yolda kayıp, iptalde net sıfır; talep açma, talep edilemez ürün, birleştirme, onay/geri alma, ret ve geri çekme kuralları, birleşik sevk, transfer iptalinde talebin geri açılması, teslim alındı durumu, başka hesap) ile mevcut transfer (`stock-recipes`) ve parti (`stock-lots`) testleri geçti. Düşen tek test `rls-coverage` içindeki "otomatik filtre her hesaba ait modeli tanıyor": eksik dört model (`PosPriceVersion`, `PosPriceVersionItem`, `AiOwnKey`, `ShiftDraft`) bu dalın çıktığı ortak dalda (283ded41) başka ekiplerden geliyor; bu ekibin üç tablosu filtrede kayıtlı ve RLS denetimleri geçti.
- Geliştirme sırasında bulunan hata: `Decimal.isPositive()` sıfır için de doğru döndüğünden her satır eksik ve hasarlı görünüyordu; `gt(0)` ile düzeltildi, birim testi eklendi.

## Bizde zaten daha iyi olanlar

- Transfer zaten maliyetli, parti bölüşümlü, şubeler ve işletmeler arası, faturası kendiliğinden kesilebilen tek belgeydi; sevkiyat bunun üstüne kuruldu, ayrı bir "sevkiyat" belgesi açılmadı.
- Transfer iptali ters hareketle her iki tarafı sıfırlıyor; farklı teslimde de net sıfır sınandı.
- Fotoğraflar oturumla indirilir, adresle açık dağıtılmaz; içerik türü dosyanın baytlarından doğrulanır.
