# Ödeme notu, yöntem onayı ve ödeme düğmesi: ekran sözleşmesi

Karşılanan eksik: simpra-satis-37. Sunucu hazır, ekran yapılmadı.

## 1. Yöntemde onay ve not (panel)

Ödeme yönteminin ekleme ve düzenleme gövdesine isteğe bağlı üç alan eklendi; yanıtlarda ve kasanın yöntem listesinde de gelir:

- `askConfirm`: yöntem seçilince onay sorulur. Yalnız ekran uygular, sunucu ödemeyi reddetmez.
- `noteMode`: `NONE` (not istenmez), `OPTIONAL` (sorulur, boş geçilebilir), `REQUIRED` (boş geçilemez).
- `notePresets`: en çok 12 hazır not, her biri 1–60 karakter. Büyük küçük harf ayrılmadan yinelenen düşer.

## 2. Kasada not

- Not, ödeme isteğinin var olan `note` alanıyla gönderilir ve ödemenin kaydına yazılır.
- 400 `POS_PAY_NOTE_REQUIRED`: yöntem not istiyor, not boş. Notu sorup aynı ödemeyi yeniden gönderin.
- Kesintide alınmış ödeme, panelden alınan ödeme ve kioskta müşterinin kendi ödemesi not yok diye reddedilmez.

## 3. Ödeme düğmesi

`payButtons` satış ayarıdır, yalnız işletme katmanında tutulur; en çok 12 düğme:

```json
{ "name": "Personel yemeği", "steps": [
  { "type": "DISCOUNT", "discountId": "…" },
  { "type": "CONFIRM", "text": "Personel kartını gördünüz mü?" },
  { "type": "PAY", "paymentMethodId": "…", "note": "Personel" },
  { "type": "PRINT" },
  { "type": "GO", "to": "TABLES" } ] }
```

- Adımlar yazıldığı sırayla, her biri kendi var olan ucuyla ekranda çalıştırılır. Sunucuda zinciri tek seferde yapan bir uç yoktur; bir adım reddedilirse ekran durur ve nedenini gösterir.
- Her düğmede tam bir `PAY`, öteki adımlardan en çok birer tane olur. `DISCOUNT`, `SERVICE_CHARGE` (`APPLY` / `REMOVE`) ve `CONFIRM` ödemeden önce; `PRINT`, `DRAWER` ve `GO` (`TABLES` / `QUICK` / `PIN`) sonra gelir, `GO` en sondadır.
- `SERVICE_CHARGE` yalnız işletmenin zaten açık olan servis ücreti ayarını adisyona uygular ya da kaldırır.
- Yetki genişlemez: indirim, servis ücreti ve yöntem için kişinin kendi yetkisi aranır.
- 400 `POS_SETTINGS_INVALID`: adımlar geçersiz ya da seçilen yöntem veya indirim kaldırılmış.
- Görünüm (hepsi isteğe bağlı): `color` (`#RRGGBB`), `wide: true` (büyük düğme), `terminalIds` ve `roleIds` (en çok 50'şer; boş ya da yoksa herkeste görünür). Seçenekler `GET /pos/settings` → `payButtonFor: { terminals: [{ id, name, branchName }], roles: [{ id, name }] }` ile gelir; alan yoksa sunucu bilmiyor, seçenekler gösterilmez.
- `onTicket: true`: düğme satış ekranında, adisyonun altında da görünür. Ekran, `payButtonFor.onTicket` gelmiyorsa anahtarı göstermez. Dokununca ödeme ekranı açılır, masa ödeme durumuna geçince adımlar kendiliğinden başlar; ayrı bir ödeme yolu yoktur. Beklerken kasiyer, adisyon, bağlantı ya da düğmenin tanımı değişirse adımlar başlamaz, ödeme ekranı açık kalır.
- Başka kasaya ayrılan düğme kasanın ayarına hiç konmaz. Role göre gizlenenlerin adları `GET /pos/terminal/ops` → `closedPayButtons` ile gelir; yanıt gelene kadar `roleIds` taşıyan düğme gösterilmez. Hesap sahibi hepsini görür. Bunlar yalnız görünürlüktür, ödeme yetkisini değiştirmez.
- Ayarı `payButtons` olmadan kaydeden eski ekran düğmeleri silmez; `null` hepsini kaldırır.

## 4. Çift fiş ve çift çekmece olmaması

`PRINT` ve `DRAWER` adımları ödemenin kimliğiyle gönderilir (`PAY` yanıtındaki adisyonun `payments[].id` alanı). İkisi de sonucu belirsiz kalınca aynen yeniden gönderilebilir; `clientRequestId` değişse de ikinci fiş ya da ikinci açılış olmaz.

- `PRINT`: `POST /pos/print/requests` `{ "kind": "PAYMENT_RECEIPT", "ticketId", "paymentId", "clientRequestId", "printerId"? }`
  - Kapanışın otomatik fişi ödemeyle aynı işlemde kuyruğa girer. O ödemeden sonra kuyrukta fiş varsa yenisi eklenmez; yanıt `duplicate: true` ile var olan işi döndürür. Yoksa bir kez eklenir.
  - Yanıttaki iş `FAILED` ya da `CANCELLED` olsa da yeni fiş eklenmez; yeniden basmak var olan `POST /pos/print/jobs/:id/retry` ucuyla olur.
  - Sonucu sormak için aynı `POST` yinelenir. `GET /pos/print/requests/:clientRequestId` bu tür için 404 verebilir.
  - Kısmi tahsilatta basılan fiş, sonraki ödemenin kapanış fişinin yerine geçmez.
- `DRAWER`: `POST /pos/drawer/payment` `{ "ticketId", "paymentMethodId", "paymentId" }`
  - Yöntemin çekmece bayrağı açıksa sunucu ödemede çekmeceyi zaten açar; bu istek o açılışı `duplicate: true` ile döndürür.
  - `paymentId` boşsa eskisi gibi kişinin bu yöntemle aldığı son ödemeye bakılır.
- 400 `POS_RECEIPT_PAYMENT_REQUIRED` / `POS_DRAWER_PAYMENT_REQUIRED`: ödeme bu adisyonun değil, başarılı değil ya da başka biri almış.
- Kesintide yerelde basılan fiş ve yerelde açılan çekmece: fiş eşitlenince kuyruğa basılmış olarak yazılır ve ikinci kez basılmaz; yerelde açılan çekmece kaydı tutulmaz, o durumda `DRAWER` adımı gönderilmez.

## 5. Bağlantı düğmesi (`tillLinks`)

Kasada adisyonun işlemler menüsünden ve seçilen ekranlardan dış uygulama ya da site açar. Ödeme adımı değildir, hiçbir şey kaydetmez.

- `PUT /pos/settings` → `settings.tillLinks: [{ "name", "url" }]`, yalnız işletme katmanı, en çok 6. Yanıttaki `keys` içinde `tillLinks` yoksa sunucu eskidir, alan gösterilmez. Alan gönderilmezse kayıtlı liste kalır; `null` kaldırır.
- Adres `https://`, `http://` ya da uygulamanın kendi şemasıyla başlar; kod çalıştıran, dosya ve cihaz ayarı açan şemalar 400 `POS_SETTINGS_INVALID` döner. `{adisyon}`, `{masa}`, `{tutar}` (kalan, `125.50`) ve `{kimlik}` sunucu adından sonra kullanılabilir; kasa değerleri kodlayarak yazar.
- Düğme işlemler menüsünden başka ekranlara da konabilir: `screens: ["PAYMENT", "DISCOUNT", "REFUND", "CLOSED"]` (ödeme ve hesap bölme, indirim, iade, kapanmış adisyon). Boş ya da yoksa yalnız menüdedir. `color` (`#RRGGBB`) ve `wide: true` ödeme düğmesindeki gibidir. Bilinmeyen ekran 400 `POS_SETTINGS_INVALID`. Seçenekler `GET /pos/settings` → `tillLinkFor: { screens }` ile gelir; alan yoksa sunucu bilmiyor, seçenekler gösterilmez. Kapanmış adisyonda ve iadede `{tutar}` kalan tutardır, yani `0.00`. Kalem indiriminde de adisyonun bilgisi gider; birden çok kaleme toplu indirim penceresinde düğme yoktur.
- Windows kasa uygulaması dış adres açmaz. Gerçek bir dış uygulamayla denenmedi.
