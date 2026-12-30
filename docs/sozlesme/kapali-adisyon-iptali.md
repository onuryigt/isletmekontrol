# Kapanmış adisyonu panelden iptal etme

Ödenip kapanmış adisyon fiş ayrıntısından tek adımda iptal edilir. Göç ve yeni ayar yok.

## İstek

`POST /pos-admin/tickets/:id/cancel` `{ reason, reasonNote?, expectedVersion, approval? }` → `{ ticket, chain }`

- `reason`, işletmenin "Adisyon iptali" sebep listesindendir (`400 POS_REASON_INVALID`; açıklama isteyen sebepte `422 NOTE_REQUIRED`).
- `expectedVersion` zorunludur; adisyon bu arada değiştiyse `409 TICKET_VERSION`.
- Yetki: `POS_TICKET_CANCEL`, `POS_REOPEN` ve `POS_PAYMENT_VOID` birlikte.
- Onay kuralları adım adım yapıldığındaki gibidir. Gerekirse `403 POS_APPROVAL_REQUIRED`; aynı istek `approval: { membershipId, pin }` ile yinelenir.

## Ne olur

Yeniden açma, her ödemenin silinmesi ve adisyonun iptali **tek veritabanı işlemindedir**: biri olmazsa hiçbiri yazılmaz. Satış iptal olarak görünür ve cirodan düşer. Adımlar olay günlüğünde tek tek durur; sonda `PANEL_CORRECTION` (`kind: "CANCEL_CLOSED"`) ve işlem kaydında `pos.closed_ticket_cancelled` vardır. Masa yeniden dolmuşsa yeni adisyona dokunulmaz. Süresi dolmuş kampanyayla satılmış adisyon, satıldığı tutarla iptal kaydedilir. Mutfağa iptal fişi basılmaz; mutfak ekranında kalem iptal görünür.

## Ne zaman yapılamaz

`409 POS_CANCEL_BLOCKED` ve nedeni: paket siparişi, iadesi yapılmış adisyon, sonucu beklenen ödeme, ödeme cihazından ya da uygulamadan alınan ödeme, kasası sayılmış ya da günü kapanmış ödeme, kesilmiş mali belge, muhasebeye aktarılmış satış. Bunlarda yol iadedir. Kasa kapanışı onaylı günde `CLOSING_LOCKED`, kapanıştan 14 gün sonra `POS_EDIT_WINDOW`, hakkı kullanılmış pakette `PACKAGE_RIGHTS_USED`.

## Ekran

Adisyon yanıtındaki `panel.cancel`: `{ allowed, reason, reasons: [{ name, needsNote }] }`. Yetki ya da süre yoksa `null`; alan hiç yoksa sunucu eskidir. İki durumda da düğme çıkmaz. `allowed: false` ise düğme kapalıdır ve neden altında yazar.
