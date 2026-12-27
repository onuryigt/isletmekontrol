# Asıl faturadan iade ve bekleyen sipariş uyarısı

## Kurulan hali

Sunucu hazır, ekran yapılmadı. Alan ve kod adları aynen geçerlidir.

### Alanlar ve yanıtlar

- All amounts are integer kuruş, dates are YYYY-MM-DD, quantities have up to 3 decimals.
- GET /finance/invoices/:id/returnable -> { invoiceId, documentNo, documentDate, kind, partyId, partyName, currency, eDocument, canReturn, blockedReason: null|'KIND'|'IS_RETURN'|'OWN_BRANCH'|'MANAGED_ELSEWHERE'|'NOT_APPROVED', blockedMessage (Turkish only; translate from blockedReason), state: 'NONE'|'PARTIAL'|'FULL', grandTotal, returnedTotal (approved), pendingTotal (not yet approved), remainingTotal, remainingShipping (without VAT), shippingVatRate, lines: [{ lineId, productName, unit, unitPrice, vatIncluded, vatRate, stockProductId, quantity, returnedQuantity, pendingQuantity, remainingQuantity, total, remainingBase, remainingVat, remainingTotal }], returns: [Ref], unlinkedReturns: [Ref] }. Ref = { id, documentNo, documentDate, status, statusLabel, grandTotal, link: 'ORIGINAL'|'LINKED'|null }.
- POST /finance/invoices/:id/returns (permission INVOICE_CREATE), body { clientRequestId?: uuid, documentNo: string, documentDate, description?: string|null, all?: true, lines?: [{ lineId, quantity }], shipping?: int, expectedTotal?: int, tagIds?: uuid[], submit?: boolean }. Send either all:true, or lines and/or shipping. Send remainingTotal from the returnable answer as expectedTotal, and one clientRequestId per form opening. 201 -> the usual invoice detail plus duplicate: boolean. The return is a draft unless submit is true, and is approved as usual with POST /finance/invoices/:id/approve.
- Errors of that call (409, code): RETURN_NOT_ALLOWED {reason}, RETURN_NOTHING_LEFT, RETURN_EXCEEDS {lineId, remainingQuantity}, RETURN_CHANGED {remainingTotal} (reload and show again), REQUEST_ID_REUSED, DOCUMENT_NO_IN_USE. 400 for an unknown or repeated line, a date before the original, or no selection.
- PUT /finance/invoices/:returnId/return-of, body { invoiceId, lines?: [{ returnLineId, lineId }] } links a hand-entered return; lines are matched by stock card or name when omitted. 200 -> invoice detail. 409 RETURN_EXCEEDS, RETURN_LINE_NOT_FOUND {returnLineId}, RETURN_NOT_ALLOWED. DELETE on the same address removes a hand-made link -> 200 invoice detail; 409 RETURN_LOCKED when the return was opened from the original.
- Every invoice row (list and detail) now has: returned (int|null, approved linked returns), returnState 'NONE'|'PARTIAL'|'FULL' (use for the list badge; open returns count too), returnLink null|'ORIGINAL'|'LINKED'|'UNLINKED' (on return documents), returnOf null|{ id, documentNo, documentDate }, can.return: boolean. open = grandTotal - paid - returned.
- Invoice detail also has: currency, eDocument, returnSummary null|{ state, returnedTotal, pendingTotal, remainingTotal, returns: [Ref] }, lines[].returnOfLineId, openOrderWarning. eDocument is null, or { typeCode, profile, original: null, uuid } on an ordinary invoice, or { typeCode: 'IADE', profile, original: { uuid, documentNo, issueDate, profile, typeCode } } on a linked return and in the returnable answer.
- PATCH of a linked return: only documentNo, documentDate, description, tagIds, submit take effect; other changes give 409 RETURN_LOCKED. Disable those fields when returnOf is set. Move-branch gives RETURN_LOCKED too (can.moveBranch is false).
- Cancel or unapprove of an original with returns: 409 { code: 'INVOICE_HAS_RETURNS', returns: [Ref] }. Show links to them.
- GET /finance/invoices/open items also have returned; paid is now only real payments.
- Open-order warning W = { code: 'OPEN_ORDER_EXISTS', count, orders: [{ id, no, status, statusLabel, supplier: { id, name }, orderDate, expectedDate, matchedBy: ('SUPPLIER'|'PRODUCT')[], canReceive, canMatch, lines: null | [{ orderLineId, product: { id, name }, remaining, unit, entering }] }] } (at most 20 orders; lines is null for someone without stock permission).
- POST /stock/entries accepts confirmOpenOrder?: boolean. The new screen should send false first: 409 with W and message, nothing saved. Offer 'Siparişten teslim al' (POST /purchasing/orders/:id/receipts) or 'Yine de kaydet' (send again with true). If the field is omitted the entry is saved as today. The 201 answer always has openOrderWarning: W|null.
- POST /finance/invoices/:id/approve accepts confirmOpenOrder?: boolean with the same meaning, next to acknowledgePriceDeviation. The open-order question comes first and the price question can follow, so keep both flags when sending again. Offer matching with POST /purchasing/orders/:id/matches { invoiceId, note? }. The 200 answer has openOrderWarning: W|null, and the detail of an unapproved invoice shows it beforehand.

### Denetimden gelen düzeltmeler

- remainingTotal is the amount that returning everything left would give. After linking a cheaper hand-entered return it can be smaller than grandTotal - returnedTotal - pendingTotal. Do not compute it in the web; use the server value and send it back as expectedTotal.
- Likewise lines[].remainingBase, remainingVat and remainingTotal can be smaller than the original minus returned amounts after such a link.
- POST /finance/invoices/:id/returns: with all:true, only shipping: 0 is accepted (everything except the shipping cost). all:true with a positive shipping gives 400; leave shipping out to return all of it.
- The applied STOCK text of a return can be 'Bu iadenin malı stoğa girmemişti; stoktan düşülmedi.' and the deducted quantity can be smaller than the returned quantity when the order was delivered short. Show the server's text.
- PUT /finance/invoices/:returnId/return-of gives 400 with a message (no code) when the original belongs to another branch, party or kind, when the return date is before the original, or when the document is not a return. It gives 409 without a code when the return is already linked or cancelled.
- In the invoice detail, show 'returned' next to 'paid'. A fully returned invoice has paid 0 and open 0, and its due state reads as closed.

### Siparişle birlikte

- Teslimde geri çevrilen mal zaten stokta değildir: asıl faturadan açılan iade önce onu karşılar, kalanı stoktan düşer. Yerine yenisi geldiyse iadenin tamamı düşer.
- Satır satır siparişe bağlanan faturada mal kısmen teslimle girmiş olabilir; iade ikisini birlikte sayar, önce faturanın kendi girişinden çıkar. Siparişe bağlı satır açık sipariş uyarısına girmez.
- Vade hatırlatması bağlı iadeleri düşülmüş kalanı yazar; tamamı iade edilen fatura hatırlatılmaz.

### Açık kalan küçük maddeler

- Hiç gelmemiş (geri çevrilmemiş) malın kısmi iadesi, stokta karşılığı varsa yine stoktan düşer.
- İade, asıl faturanın gider kaydını azaltmaz.
- Gelen e-Faturası olmayan belgede para birimi hep TRY görünür.
