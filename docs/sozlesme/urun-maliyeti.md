# Ürün satış raporunda maliyet ve kâr

Taslak sözleşme. "Denetim düzeltmeleri" bölümü altındaki metne göre önceliklidir.

Extend the existing product sales report (slug `sell-counts`) with an opt-in `cost=yes`. It adds total cost, gross profit, margin and a clear reason when cost is unknown. The same service feeds the screen, CSV, Excel and background files, so all four gain the columns together.

- Cost uses the ingredient prices valid on each sale day and today's recipe, because old recipe versions are not kept.
- Unknown cost stays empty (`null`), never 0. Profit and margin use only sales whose cost and VAT rate are both known, so the sums always agree.
- Cost needs the stock value permission on every branch in the report.
- The weighted average is a second method, chosen per business. The default stays last purchase price. It needs one new daily totals table, kept correct by a database trigger.
- Month closing, stock value and frozen periods do not change.

Permission gap to close first: the existing treat report shows recipe cost to people who have only the sales permission.

This was a read-only study. Nothing was run, so all speed figures are targets to measure.

## Denetim düzeltmeleri

- **high:** The permission gap in the design is real and live today. The treat report shows unit costs after checking only that the STOCK module is on, not that the person may see costs. **Yapılacak:** Ship slice 1 alone, at once: hide cost columns on screen and in exports without the stock/cost permission. Also check the staff-consumption report and the stored treatCost shown in ticket history.
- **medium:** The cost query can cover different rows from the sales query. The product report hides products below a minimum quantity and filters deleted receipts. If the second query does not use the same rules, the total cost includes products not on screen and the total profit is wrong. **Yapılacak:** Calculate cost only for the product keys and receipts the first query returned, ideally in the same query. Test that total cost equals the sum of visible rows with minQty set and with a deleted receipt.
- **medium:** The cost rules do not mention 'Ödenmez' closings. They are stored in sales like a treat: a line fully covered is written as treat with total 0, a partly covered line as a discount. Without a rule, the cost of the same product moves between the sold and treat columns depending on how much was covered. **Yapılacak:** Write the rule: a fully unpaid line follows the treat rule; a partly unpaid line stays a sale with full cost and reduced revenue. Add one test for each. Decide staff-points closings in the same table.
- **medium:** Weighted average cost (slices 4 to 6) costs more than it gives. It adds a trigger on the stock ledger, a new table and a blocking backfill, while the default would stay last price. The trigger idea itself is technically sound. **Yapılacak:** Deliver slices 1 to 3 with last price and a clear 'estimate' label. Postpone 4 to 6 until a customer or accountant asks for average cost.

## Kurallar

- Maliyet, satışın yapıldığı iş günündeki malzeme fiyatıyla hesaplanır. Eski reçeteler saklanmadığı için bugünkü reçete kullanılır ve bu, raporda yazar.
- O güne ait fiyat kaydı yoksa ilk kaydın önceki fiyatı, o da yoksa bugünkü son alış fiyatı kullanılır.
- Reçetesi ya da malzeme fiyatı olmayan ürünün maliyeti, kârı ve marjı boş kalır. Hiçbir zaman 0 yazılmaz; nedeni gösterilir. Fiyatı 0 olan malzeme de fiyatsız sayılır.
- Brüt kâr = maliyeti bilinen satışın KDV hariç tutarı − bu satışların maliyeti. Marj = brüt kâr ÷ aynı KDV hariç tutar.
- KDV oranı bilinmeyen satış kâra katılmaz ve eksik olarak gösterilir. İkramda gelir olmadığı için KDV oranı aranmaz.
- Bir ürünün satışlarının yalnız bir kısmında maliyet biliniyorsa tutarlar o kısım içindir. "Maliyeti bilinen kalem" sütunu 118/120 gibi yazar.
- KDV hariç tutar 0 ya da eksi ise marj boş kalır. Kâr eksi olabilir ve olduğu gibi gösterilir.
- İade geliri azaltır. Maliyeti yalnız "İade fişlerinde malzemeyi stoğa geri yaz" ayarı açıksa azaltır; kapalıysa malzeme harcanmış sayılır.
- İkramın geliri yoktur ama maliyeti toplam maliyete girer. Payı ayrıca "Bunun ikramı" sütununda gösterilir.
- Atık ve silinen ürünler satış maliyetine girmez. Ciro dışı satırlar da kâr hesabına girmez.
- Menü içindeki her ürün, kendi payına düşen fiyat ve kendi maliyetiyle hesaplanır. Menü başlığına ayrıca maliyet yazılmaz.
- Ayrı satır olarak satılan seçenek kendi maliyetiyle görünür. Zorunlu seçim fişte seçilmişse varsayılan seçenek ayrıca sayılmaz. Bu kural stok düşümüyle aynıdır.
- Satışta ayrı satırı olmayan seçenek için reçetedeki varsayılan seçenek kullanılır.
- Tutarlar en sonda kuruşa yuvarlanır. Toplam maliyet bu yüzden, gösterilen adet maliyeti ile adedin çarpımından biraz farklı olabilir.
- Farklı para birimleri toplanmaz. Raporda birden çok para birimi varsa maliyet gösterilmez ve tek işletme seçilmesi istenir.
- Maliyeti görmek için raporun kapsadığı her şubede stok değerini görme ya da stok yönetme yetkisi gerekir. Bir şubede bile eksikse maliyet sütunları gelmez; satış raporu yine açılır. Aynı kural dosyalarda ve ikram raporunda da geçerlidir.
- Varsayılan maliyet yöntemi son alış fiyatıdır. İşletme isterse ağırlıklı ortalamayı seçer. Rapor, ayarı değiştirmeden diğer yöntemle de açılabilir.
- Ağırlıklı ortalama her alış gününde yenilenir: (gün başındaki stok × eski ortalama + o gün alınan malın tutarı) ÷ (gün başındaki stok + o gün alınan miktar). Gün başı stok eksiyse 0 sayılır.
- Ortalamayı fiyatlı alış, fiyatlı açılış stoğu, üretim girişi ve başka işletmeden gelen fiyatlı transfer değiştirir. Satış, sayım, zayi, tedarikçiye iade ve aynı işletme içindeki transfer yalnız miktarı değiştirir.
- Ortalaması hiç oluşmamış malzemede o günkü son alış fiyatı kullanılır ve raporda kaç malzemede böyle yapıldığı yazar. Elle girilen maliyet yalnız bu durumda ortalama yöntemini etkiler.
- Yöntem değişince yalnız raporların hesabı değişir. Ay kapanışı, stok değeri ve kapanmış dönemler değişmez.

## Uçlar

### GET /sales-reports/sell-counts

- **İstek:** All existing parameters stay. New optional parameters:
- `cost`: `yes` | `no`. Missing means `no`.
- `costMethod`: `LAST` | `AVERAGE`. Missing means each business uses its own setting. It is ignored unless `cost=yes`. `AVERAGE` is accepted from slice 5; before that the server accepts only `LAST`.

Example: `?from=2026-01-01&to=2026-12-31&groupBy=product&cost=yes`
- **Yanıt:** 200. All existing fields stay. With `cost=yes`, two top-level fields are added: `currency` (`"TRY"`, or null when mixed) and `costInfo`.

When `costInfo.state` is `OK`, these columns follow the existing ones, in this order:
1. `unitCost` | Ortalama adet maliyeti | money
2. `cost` | Toplam maliyet | money
3. `treatCost` | Bunun ikramı | money
4. `costBase` | Maliyeti bilinen satış (KDV hariç) | money
5. `grossProfit` | Brüt kâr | money
6. `margin` | Kâr marjı | percent
7. `coverage` | Maliyeti bilinen kalem | text
8. `costStatus` | Maliyet durumu | text

Money is integer kuruş (1/100 of `currency`). Margin has one decimal.

Full row, new fields:
`{"label":"Latte","quantity":101,"revenue":1089000,"base":990000,"unitCost":3082,"cost":314400,"treatCost":6400,"costBase":990000,"grossProfit":675600,"margin":68.2,"coverage":"103/103","costStatus":"Tam","_costState":"FULL","_costReasons":[],"_missingIngredients":[]}`
(100 paid, 2 treats, 1 return; 60 sold at cost 30,00 and 42 at 32,00; returns not restocked. `unitCost` = 314400 / 102 sold and treated units.)

Unknown row:
`{"label":"Cheesecake","quantity":10,"revenue":165000,"base":150000,"unitCost":null,"cost":null,"treatCost":null,"costBase":null,"grossProfit":null,"margin":null,"coverage":"0/10","costStatus":"Reçete yok","_costState":"NONE","_costReasons":["NO_RECIPE"],"_missingIngredients":[],"_recipe":"/panel/stok/receteler?ara=Cheesecake"}`

`_costState`: `FULL` | `PARTIAL` | `NONE` | `EMPTY` (no sold line, for example only waste; `costStatus` is null and `coverage` is `0/0`).

`_costReasons` and `costStatus` texts:
- `NO_RECIPE`: Reçete yok
- `NO_PRICE`: Fiyatı olmayan malzeme var
- `NO_TAX_RATE`: KDV oranı yok
- `IGNORED`: Reçetesi izlenmiyor
- `NO_PRODUCT_KEY`: Ürün eşleşmemiş
- `OTHER_CURRENCY`: Para birimi farklı
- more than one reason: Birden çok eksik
- none: Tam

Only for `NO_TAX_RATE`, `unitCost` may be filled while the other cost fields are null.

`totals` gains `unitCost: null`, `treatCost`, `cost`, `costBase`, `grossProfit`, `margin`, `coverage`, `costStatus: null`. For the two rows above: cost 314400, costBase 990000, grossProfit 675600, margin 68.2, coverage `103/113`. If no line is covered, the money and margin totals are null.

New cards: `cost` Toplam maliyet, `grossProfit` Brüt kâr, `margin` Kâr marjı, `costCoverage` Maliyet kapsaması (text `103/113 kalem`).

`costInfo` example:
`{"state":"OK","method":"LAST","text":"Maliyet: satış günündeki son alış fiyatı ve bugünkü reçete. Maliyeti bilinen kalem 103/113.","coveredLines":103,"totalLines":113,"uncoveredRevenue":165000,"fallbackIngredients":0,"missingCount":1,"missing":[{"reason":"NO_RECIPE","businessId":"6f0c…","productKey":"cheesecake","name":"Cheesecake","quantity":10,"revenue":165000,"ingredients":[],"link":"/panel/stok/receteler?ara=Cheesecake"}]}`
- `method`: `LAST` | `AVERAGE` | `MIXED` (businesses use different settings).
- `uncoveredRevenue`: VAT-included kuruş.
- `missing`: at most 20 products, highest revenue first. `missingCount` is the full number. `IGNORED` is not listed. `link` is null for `NO_TAX_RATE`, `NO_PRODUCT_KEY` and `OTHER_CURRENCY`.
- `fallbackIngredients`: ingredients with no average yet, where last purchase price was used.

When `state` is not `OK`, the cost columns, row fields, totals and cards are absent. `method` is null, counts are 0, `missing` is `[]`, and `text` is:
- `NO_PERMISSION`: Maliyet sütunları gösterilmedi: raporun bütün şubelerinde stok değerini görme yetkisi gerekir.
- `STOCK_OFF`: Maliyet için stok modülü açık olmalıdır.
- `MIXED_CURRENCY`: Şubelerin para birimi farklı. Maliyet ve kârı görmek için tek işletme seçin.
- **Hatalar:** Missing permission for cost is not an error: 200 with `costInfo.state`.
- 400, standard validation message: unknown `cost` or `costMethod` value.
- 400 `Bu raporun aralığı en fazla 731 gün olabilir.` (existing, no `code`).
- 403 `Satışları görme yetkiniz yok.`, `Bu işletmenin satışlarını göremezsiniz.` or `Bu şubenin satışlarını göremezsiniz.` (existing, no `code`).
- 404 `İşletme bulunamadı.` or `Şube bulunamadı.` (existing, no `code`).
No new error code.
- **Yetki:** SALES_VIEW as today. Cost also needs the STOCK module and STOCK_VIEW or STOCK_MANAGE on every branch in the report scope. If state checks overlap, the order is STOCK_OFF, NO_PERMISSION, MIXED_CURRENCY.
- **Uyumluluk:** Without `cost=yes` the response is unchanged and no cost query runs. Saved links, the dashboard and the assistant stay the same. The catalog entry's `filters` gains `cost` and later `costMethod`, so the screen can tell what the server supports.

### GET /sales-reports/sell-counts/export

- **İstek:** Same filters plus `format=csv|xlsx`, `cost` and `costMethod`. Background files send the same parameters.
- **Yanıt:** The same new columns after the existing ones. Unknown values are empty cells. With `cost=yes`, `costInfo.text` is written under the total row. Money headers use the currency: `Toplam maliyet (TL)` for TRY, `Toplam maliyet (EUR)` for EUR. File name and existing column order stay.
- **Hatalar:** Same as the report. Missing cost permission still gives a file, without cost columns and with the explanation line.
- **Yetki:** Same as the report. Background files check the requester's current permission when the file is prepared.
- **Uyumluluk:** Files requested without `cost=yes` do not change, except that a single non-TRY business gets its own currency in the header if `cost=yes` is sent.

### GET /sales-reports/treats and /sales-reports/treats/export

- **İstek:** No new parameter.
- **Yanıt:** With permission: same fields. From slice 3, `cost` uses sale-day prices like the product report. Without permission: `cost` and `coverage` are absent from columns, rows, totals and cards, the chart has no cost series, and this note is added: `Reçete maliyetini görmek için raporun bütün şubelerinde stok değerini görme yetkisi gerekir.`
- **Hatalar:** Unchanged.
- **Yetki:** SALES_VIEW for the report. STOCK_VIEW or STOCK_MANAGE on every branch in scope for cost.
- **Uyumluluk:** People with only SALES_VIEW stop seeing recipe cost. This is intended. The screen already draws only the columns it receives.

### GET /stock/sale-deduction/settings and PUT /stock/sale-deduction/settings

- **İstek:** GET `?businessId=<uuid>` is unchanged. PUT gains optional `costMethod`: `LAST` | `AVERAGE`. If it is left out, the saved value stays.

Example: `{"businessId":"6f0c…","saleDeduction":true,"allowNegative":true,"restockReturns":false,"costMethod":"AVERAGE"}`
- **Yanıt:** Both add `costMethod`. Example: `{"saleDeduction":true,"allowNegative":true,"restockReturns":false,"deductSince":"2026-01-01","recountAmount":null,"usageDeviationAlert":10,"costMethod":"AVERAGE","updatedByName":"Ayşe","updatedAt":"2026-12-21T09:00:00.000Z","canManage":true}`. A business with no settings row returns `LAST`.
- **Hatalar:** 400 standard validation message for another value. 403 `Bu işlem işletmenin tamamını kapsayan yetki ister.` 404 `İşletme bulunamadı.` (both existing, no `code`).
- **Yetki:** Read: STOCK_VIEW, STOCK_MANAGE or STOCK_ADJUST, as today. Save: STOCK_MANAGE for the whole business.
- **Uyumluluk:** Old screens do not send `costMethod`, so they cannot reset it. The change is written to the existing audit record `stock.sale_settings_saved`.

### GET /stock/products/:id/insights

- **İstek:** Unchanged.
- **Yanıt:** Adds `movingAverageCost` (number or null, kuruş per stock unit, may have decimals) and `costMethod` (`LAST` | `AVERAGE`). Example: `{"lastCost":4200,"averageCost90":4050,"movingAverageCost":3987.5,"costMethod":"LAST"}` plus the existing fields.
- **Hatalar:** Unchanged.
- **Yetki:** Unchanged: STOCK_VIEW or STOCK_MANAGE.
- **Uyumluluk:** Only new fields. `averageCost90` stays.

### GET /stock/costs (slice 6: cost by branch)

- **İstek:** Adds optional `branchId=<uuid>`. The branch must belong to `businessId`.
- **Yanıt:** With `branchId`, each item adds `branchCost` (kuruş or null), `branchDifference` (`branchCost - cost`, or null) and `branchPricedIngredients` (text). Example: `{"id":"9a…","name":"Latte","cost":3200,"branchCost":3350,"branchDifference":150,"branchPricedIngredients":"2/3"}`. An ingredient uses the branch's own latest priced purchase day, otherwise the business price. `branchCost` is null if any needed price is missing.
- **Hatalar:** 404 `Şube bulunamadı.` if the branch is not in this business. 403 `Bu şubenin maliyetini göremezsiniz.` if it is outside the person's cost permission. No `code`.
- **Yetki:** STOCK_VIEW or STOCK_MANAGE on that branch.
- **Uyumluluk:** Without `branchId` the answer is unchanged. This is a comparison only and does not affect the sales report.

## Adımlar

- 1. Permission fix: treat report cost needs the stock value permission on every branch. Small change, release first.
- 2. Product sales report, server side: `cost=yes`, last purchase price on the sale day, all columns, totals, `costInfo`, currency and files. No screen change and no migration. Release after the speed test.
- 3. Report screen: checkbox, columns, status badges, list of products with missing cost, and messages. The treat report moves to the same calculation, so the two reports agree.
- 4. Weighted average data: migration, trigger, `cost_given` and fill of old rows. Nothing visible changes. Compare totals with movements for several days before the next step.
- 5. Weighted average method: business setting, choice inside the report, product cost tab, and dashboard stock card using the same setting. Default stays last purchase price.
- 6. Cost by branch: the unit cost page compares the business cost with one branch's own latest purchase prices. Until then, the report's branch filter already gives total cost and profit per branch at business prices.
- 7. Separate follow-ups: correct the option quantity rule in stock and cost together, and check the two other screens that may show cost without the stock permission.

## Sunucu işleri

- 1. Close the permission gap. Add one helper in sales-depth.service.ts, `canSeeCost(ctx)`: STOCK module on, and for every `ctx.scope.branches` item `access.coversBranch('STOCK_VIEW', b) || access.coversBranch('STOCK_MANAGE', b)`. Use it in `treats`.
- 2. Move `CostHistoryRow`, `costOnDay` and `groupCostHistory` from overview/pano-home.ts to a new stock/cost-on-day.ts. Re-export them from the old place so behaviour and tests stay the same.
- 3. Add `menuUnitCost(recipe, lookup, companionKeys)` to stock-calc.ts. It returns an unrounded Decimal and the missing names. It counts only the default or replaced choice, so an unpriced choice that is not the default does not make the cost unknown. Keep `recipeCost` unchanged for the cost page.
- 4. Extract the option rule from `itemsConsumption` (stock-recipe-data.ts:107-140) into a small pure function used by both stock deduction and cost. Their results then cannot drift apart. Do not change the rule here.
- 5. Add `cost` and `costMethod` to `DepthQueryDto` with `@IsIn`. Add them to the `sell-counts` catalog filters.
- 6. In `sellCounts`, run a second query only if `cost=yes` and the state is OK. Use the same WHERE and group joins as the first query, but exclude deleted, waste and non-revenue lines. Group by label, business, sale currency, business day, product key, treat, return, and whether the VAT rate is known. Select quantity, line count, VAT-included revenue and VAT-excluded base.
- 7. Only for products with sellable options, or recipes used as options, add the related product keys on the same receipt as one sorted text column. Join it on the receipt id. Other products skip this work.
- 8. Calculate in a new pure file sales/product-cost.ts: parts in, row values and `costInfo` out. Cache unit cost by business, product key, related keys and day. Reuse the previous day's result when no ingredient price changed. Use Decimal and round to kuruş only for the final row, total and card values. Totals come from unrounded sums, not from rounded rows.
- 9. A line is covered if its unit cost is known and either its VAT rate is known or it is a treat. A return line adds negative revenue. Its cost is 0, or minus the cost when `restock_returns` is on. `unitCost` is the average over covered-cost sale and treat lines only, so returns do not distort it.
- 10. Load recipe data, cost history and settings once per business, limited to ingredients reachable from the sold recipes, including semi-finished recipes.
- 11. Run report and export with `timeoutMs: 30_000` only when `cost=yes`, because the default transaction limit is 5 seconds.
- 12. Export: add `costInfo.text` to the footer, and use `res.currency` in money headers when it is present (`TRY` becomes `TL`).
- 13. Make `treats` use the same calculator, so its cost equals `treatCost` in the product report for the same filters. Update its note to say sale-day price.
- 14. Weighted average data: add the migration described under `migration`. In `StockLedger.post`, write `costGiven = input.unitCost !== undefined && input.unitCost !== null`. The database trigger updates the daily totals; there is no second writer in the application.
- 15. For a cancelled transfer between two businesses, pass the original received unit cost in the target-side reversal (stock-transfers.service.ts:379-384). The cancelled inflow then disappears from the average too.
- 16. Add stock/moving-average.ts. One query returns, for the needed ingredients, the days with a priced inflow and the stock at the start of each day (running sum of `net_quantity`). A pure function applies the formula in the rules. If the day's priced quantity or value is not above 0, the average stays the same.
- 17. For a sale before the first average, use the first average. If there has never been one, use the LAST price for that day and count the ingredient in `fallbackIngredients`.
- 18. Add `loadDailyCosts(tx, businessId, productIds, from, to, method)` as the only entry point for sale-day prices. Use it in the report, the treat report and the dashboard stock card, so all three follow the business setting.
- 19. Save and read `costMethod` in the existing settings code. Include old and new values in the audit record.
- 20. Write cost history records for production output (`source: 'PRODUCTION'`) and opening import (`source: 'IMPORT'`) from now on. Also cancel or replace the PRODUCTION record when an order is reversed. `source` is a text field, so no schema change is needed.
- 21. Do not change accounting.service.ts month closing, stock value or `lastCost` updates.

## Ekran işleri

- 1. Add `cost` and `costMethod` to `FILTER_PARAMS` in apps/web/src/lib/salesReports.ts. Add `currency`, `costInfo`, `_costState`, `_costReasons` and `_missingIngredients` to the types.
- 2. In the `sell-counts` filters, add the checkbox `Maliyet ve kârı göster`. Show it only if the catalog `filters` contains `cost` and the person has STOCK_VIEW or STOCK_MANAGE. It sets `cost=yes` in the address, so shared links and files match the screen.
- 3. When a permitted person opens the report from the menu without any address parameters, start with `cost=yes`. If the person turns it off, write `cost=no` so it stays off. Do not add it to links that already have parameters.
- 4. Show an empty cost as `–`, never `₺0,00`. Show `costStatus` as a small badge: `FULL` normal, `PARTIAL` warning, `NONE` neutral. Do not use colour alone.
- 5. For `PARTIAL` and `NONE` rows, reuse the existing `Reçeteye git` link from `_recipe`. Under it, list up to three names: `Fiyatı yok: Süt, Kahve`. For more, add `ve 2 malzeme daha`.
- 6. Above the table show one line with `costInfo.text`. If `uncoveredRevenue` is above 0, add: `₺1.650,00 tutarında satışın maliyeti bilinmiyor; kâr ve marja katılmadı.`
- 7. If `missingCount` is above 0, show a closed section `Maliyeti eksik ürünler (1)`. Columns: `Ürün`, `Neden`, `Eksik malzeme`, `Adet`, `Tutar`, `İşlem`. If there are more than 20, write `En yüksek cirolu 20 ürün gösteriliyor.`
- 8. If `costInfo.state` is not `OK`, show its `text` as an information message and keep the normal report. For `MIXED_CURRENCY`, focus the business filter with the button `İşletme seç`.
- 9. Add an optional currency argument to `fmtMoney`, default `TRY`. When `costInfo` is present, format money with `report.currency`. If it is null because currencies are mixed, show plain numbers and the server's message instead of a TL sign.
- 10. From slice 5, add the choice `Maliyet yöntemi`: `İşletme ayarı` (no parameter), `Son alış fiyatı` (`LAST`), `Ağırlıklı ortalama` (`AVERAGE`). Show it only when cost is on and the catalog lists `costMethod`.
- 11. In SaleDeductionPage add a separate card `Kâr hesabında maliyet yöntemi` with the two choices. Help text: `Bu seçim satış raporundaki kârı değiştirir. Ay kapanışını, stok değerini ve kapanmış dönemleri değiştirmez.` Ask before saving: `Geçmiş günlerin raporu da yeni yöntemle hesaplanır. Yöntemi değiştirelim mi?` Buttons: `Değiştir`, `Vazgeç`.
- 12. In ProductCostTab add the tile `Ağırlıklı ortalama`. If null, show `–` and `Fiyatlı alış yok`. Mark the method in use with `Kâr hesabında kullanılıyor`.
- 13. On a phone, keep `Ürün`, `Adet`, `Tutar`, `Toplam maliyet`, `Brüt kâr`, `Kâr marjı` and `Maliyet durumu` first in the existing narrow table. The other columns can be reached by scrolling.
- 14. Pass the same parameters to print, CSV, Excel and background file buttons. Add all new texts to the language files.

## Testler

- Unit, main example: the Latte and Cheesecake rows and totals in the contract come out exactly.
- Unit, price change inside the range: sales before and after a purchase use different prices. A later price entered with an old date changes only days from that date.
- Unit, missing data: no recipe, no ingredient price, zero price, missing price inside a semi-finished recipe, ignored recipe, no product key. Cost, profit and margin are null in each case, with the correct reason.
- Unit, partial cover: 118 of 120 lines known. Profit uses only the base of those 118 lines, and `uncoveredRevenue` equals the other two.
- Unit, VAT rate unknown: the line is not in cost, base or profit. A treat with no VAT rate is still covered.
- Unit, returns: restock off keeps the cost, restock on removes it. A range with only returns gives null margin and no division error.
- Unit, treats: revenue 0, cost included, `treatCost` correct, and equal to the total in the treat report with the same filters.
- Unit, bundles: component costs are counted once and no cost is added for the header.
- Unit, options: chosen option replaces the default, silent option uses the default, optional choice adds its own cost, and an unpriced non-default choice does not make the product unknown. Cost and stock deduction give the same ingredients for the same receipt.
- Unit, rounding: an option costing 0,034 TL sold 1.000 times costs 34,00 TL. The total equals the unrounded sum.
- Unit, grouping: category, report group and accounting code totals. A product in two report groups counts in both, as the existing note says.
- Permission: SALES_VIEW only, STOCK_VIEW on one of two branches, STOCK_MANAGE, module off, branch excluded from the module. Check report, CSV, Excel and background file, and that no cost value appears anywhere in the JSON.
- Permission regression: the treat report no longer returns cost to a person with only SALES_VIEW.
- Currency: one EUR business, two businesses with different currencies, and one sale whose currency differs from its business.
- Compatibility: without `cost`, the response equals a saved example of the old one and the cost query is not called.
- Files: empty cell for null, footer text, header currency, negative profit, and total row.
- Moving average: 10 kg at 100, use 5, buy 5 at 160 gives 130. Also test negative stock, two purchases on one day, cancelled entry, late entry, supplier return, count correction, production output and cancelled cross-business transfer.
- Database: daily totals equal the sum of movements after random entries, cancels and sales. Two parallel sales of the same product do not lose an update.
- Database: another account cannot read or write `stock_daily_totals`. Run this with the application role, with forced row security on.
- Migration: old rows are filled, a movement written with `cost_given` NULL by the old version is counted by the old rule, and running the check query afterwards finds no difference.
- Settings: old request without `costMethod` keeps AVERAGE. A branch-level STOCK_MANAGE person gets 403. Month closing results are the same before and after switching.
- Speed: one year, 200.000 receipts, 600.000 lines, 300 products and 5 branches. Target under 5 seconds with `cost=yes` and no measurable change without it. Record the query plan and the result.
- Screen: checkbox visibility, address value, `–` for null, status texts, missing list, no-permission message, mixed currency, method choice, keyboard use and 360 px width.

## Riskler

- Today's recipe is applied to old sales. If a recipe changed, old profit is approximate. The report says so. Keeping full recipe history is separate work.
- Existing option rule: if a receipt has two lattes and only one with oat milk, the default milk is removed for both. Cost and stock use are then too low. The report repeats this so both agree. Fix it once, in the shared function, as separate work.
- If an external till writes a receipt discount only on the receipt and not on its lines, product profit looks higher than it is. The existing `Fişle karşılaştırma` section shows the difference.
- If an external till puts the whole menu price on one line, single product margins are misleading, although the total stays right.
- Invoice prices exclude VAT, but a hand-entered purchase price is whatever the person types. I did not check the wording on that form. State there that the price must exclude VAT.
- Old unpriced purchases are stored with the last cost, so the filled history treats them as priced. The effect on the average should be small, and new entries are exact.
- Reversing a production order removes quantity at the current average. The order's wrong price can still affect the average until later purchases outweigh it.
- The trigger adds one small write to every stock movement. Product cards are already locked there, so it adds no new lock order, but busy tills must be measured.
- If the local branch server copies stock movement rows directly between databases, the trigger could count them twice or miss them. I did not verify that path. Check it before slice 4.
- The migration blocks stock writes while it fills the table. Its duration on real data is unknown.
- A year of data over many branches can be slow. No timing was measured. If the target is missed, first group days that have the same prices; do not store ready-made profit values.
- Products with the same name in different businesses share one row today. Their cost is calculated separately and then added, but the row does not show which business it came from.
- Two other places may show recipe cost without checking the stock permission: staff consumption in pos5-reports.service.ts:180-245 and option costs in pos/options.service.ts. Check them separately.
- Switching the method also changes the profit shown for past days. The screen warns before saving, and the report always names the method.

## Veri geçişi

Slices 1-3 need no migration.

One additive migration for the weighted average, with a name that sorts after every folder existing at that time. It adds:

1. `stock_settings.cost_method TEXT NOT NULL DEFAULT 'LAST' CHECK (cost_method IN ('LAST','AVERAGE'))`.
2. `stock_movements.cost_given BOOLEAN NULL`. NULL means the row came from an older version. Old rows are not updated.
3. Table `stock_daily_totals`: `id`, `account_id`, `business_id`, `branch_id`, `product_id`, `day DATE`, `net_quantity DECIMAL(18,4)`, `priced_quantity DECIMAL(18,4)`, `priced_value DECIMAL(24,6)`, all quantities default 0. Unique (`branch_id`, `product_id`, `day`). Indexes on `account_id` and (`business_id`, `product_id`, `day`). Foreign keys to account, branch and (`account_id`, `product_id`), same delete rule as `stock_movements`.
4. `ENABLE` and `FORCE ROW LEVEL SECURITY`, and policy `tenant_isolation` with `USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id())`.
5. An AFTER INSERT trigger on `stock_movements` that adds the row to the daily totals with `INSERT … ON CONFLICT DO UPDATE`. It runs with the caller's rights, so row security also applies.

A movement is priced when `unit_cost > 0` and:
- `cost_given` is true and the type is PURCHASE, PURCHASE_REVERSAL, OPENING, PRODUCTION_OUTPUT, TRANSFER_IN or TRANSFER_REVERSAL; or
- `cost_given` is NULL and the type is PURCHASE, OPENING or PRODUCTION_OUTPUT, or it is PURCHASE_REVERSAL with source STOCK_ENTRY. A PURCHASE with source INVOICE is excluded because it only undoes a supplier return.

Filling old data, in the same transaction:
- Lock `stock_movements` against writes, create the trigger, then insert one grouped sum of all old movements. This leaves no gap between old and new rows.
- Use the NULL rule above. Also count TRANSFER_IN as priced when the linked transfer is between two different businesses and is not cancelled.
- Lift forced row security on the source tables only for the fill and restore it before the transaction ends, as existing migrations do.
- Finish with a check: total `net_quantity` per product must equal the sum of its movements. Otherwise stop and roll back.

First run it on a copy of production data and measure the lock time, because stock writes wait during the fill. Then run it at a quiet hour.

To undo: set the method back to LAST, deploy the previous application, then drop the trigger, table and two columns. No original data is changed.
