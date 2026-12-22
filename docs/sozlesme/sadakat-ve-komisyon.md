# Sadakat ürünleri ve pazaryeri komisyonu

Sunucu tarafı `sunucu/sadakat-ve-raporlar` dalında. Teknik alanlar İngilizce yazıldı.

## Denetimden sonra değişen

- `POST /pos/delivery/:branchId/commission` içinde `rateBp` zorunlu. "Girilmedi" için `null` gönder; alan yoksa 400.
- Seçili bütün ürünler sonradan silindiyse okuma `all:false` ve boş liste döner. Boş listeyi geri kaydetme: boş, "bütün ürünler" demektir.

## Uçlar ve ekranda gerekenler

- Loyalty, read: GET /loyalty/program and GET /pos-admin/loyalty return products: {mode:'ALL'|'SELECTED'|'PRODUCT', earn:{all:boolean, items:[{id,name}], categories:[{id,name}]}, reward:{same shape}}. GET /pos-admin/loyalty also returns categories:[{id,name,parentId}] for the picker.
- Loyalty, save: PUT /loyalty/program and PUT /pos-admin/loyalty accept optional earnScope and rewardScope: {itemIds:uuid[], categoryIds:uuid[]} | null. Omitted = unchanged; null or both lists empty = all products. An id from another business gives 400 with a Turkish message.
- Till: GET /pos/tickets/:id/loyalty has products: {mode, earnLineIds:string[], rewardLines:[{lineId,name,amount}]|null} | null. rewardLines null means any product can be the reward; the order of earnLineIds is not guaranteed. suggestedAmount and suggestedLineId already respect the selection.
- Till payment can return 422 {code:'LOYALTY_REWARD_SCOPE', message, maxAmount, lineId?} when the chosen line cannot be the reward or the amount is above the eligible amount.
- QR menu (also the pickup menu): when a loyalty program is active, top-level loyalty:{type,name,mode} and on each item loyalty:{earn:boolean,reward:boolean}. GET /pos/loyalty-join returns products; GET /mobile-app/me returns program.products.
- Commission, read: GET /pos/delivery/:branchId, platforms[].commission = {rateBp:number|null, history:[{from:'YYYY-MM-DD'|null, rateBp:number|null, byName}]} for the marketplace platforms. rateBp null = show 'not entered'; from null = the older rate whose start date is unknown. platforms[].commissionBp is still a number (0 when missing).
- Commission, save: POST /pos/delivery/:branchId/commission {platform, from?:'YYYY-MM-DD', rateBp:0..10000|null} returns 200 {platform, rateBp, history, filled}. from defaults to today and can be at most about one year ahead; rateBp 0 = really no commission, null = not entered; filled = number of past orders completed. In POST /platform commissionBp is now optional; the new form should leave it out.
- Delivery panel: GET /pos/delivery/:branchId/orders, channels[].commission, net and profit can be null, with commissionMissing:number. DeliveryPanel.tsx should show 'Oran girilmedi' for null instead of calling fmtMoney.
- Sales report channels: rows, totals and the 'Paket platformları' section can have commission:null, after:null, diff:null and commissionMissing:number (present only when above 0). The market card hint becomes 'Komisyon oranı girilmedi' and a note gives the count. CSV and Excel already print 'Oran girilmedi'.
- Settlement: a row can carry rateMissing:true with estimatedCommission:null and issue CONFLICT. No new issue code was added, so the present check in Settlement.tsx should still accept it.
