# Kasada bulunamayan barkodlar: ekran sözleşmesi

Kasada okutulan ama hiçbir ürünün, ek barkodun ya da boyun barkodu olmayan kodlar şube başına sayılır; panel bunları ürüne bağlatır.

**Ne yazılır:** yalnız ürün barkodu (EAN-8, UPC-A, EAN-13, GTIN-14) ve kontrol hanesi doğru olan kod. Yanlış okuma, kart ve telefon numarası, tartı etiketi (27, 28, 29 ile başlayan) yazılmaz. Kişi ve adisyon yazılmaz. Bir dakika içinde yinelenen okutma bir kez sayılır. İnternet yokken girilen okutma sayılmaz. Kayıt yazılamazsa kasanın aldığı ileti değişmez.

- `GET /pos/menu/unknown-barcodes?businessId` → `{ days: 30, items: [{ barcode, scans, lastAt, branches: [ad], stockName, item }] }`, en çok 50 satır, çok okutulan önde. Kişi yalnız yetkili olduğu şubelerinkini görür. Sonradan bir ürüne yazılan barkod kendiliğinden düşer. `stockName`: aynı barkodlu stok kartı; `item`: menüde o adla tek bir ürün varsa `{ id, name }`.
- `POST /pos/menu/unknown-barcodes/hide` `{ businessId, barcode, hidden? }`: barkod bir daha listelenmez; `hidden: false` geri alır (panelde "Geri al").
- Bağlama ayrı uç istemez: `PATCH /pos/menu/items/:id` ile `barcode` ya da (asıl barkodu varsa) `barcodes`.
- Yetki `POS_MANAGE`. `GET /pos/menu` yanıtında `unknownBarcodes: true` yoksa sunucu eskidir, bölüm görünmez.
