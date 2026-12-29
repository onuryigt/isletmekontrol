# Seçeneğin fiş tercihi ve görseli

`GET /pos/option-groups` seçeneğinde ve `POST`/`PATCH /pos/option-groups` gövdesinde iki alan vardır; verilmezse değişmez, yeni seçenekte ikisi de `true` olur:

- `printBill: false`: seçenek hesap ve kapanış fişine yazılmaz. **Ücretli seçenek hep yazılır**, müşteri neye para verdiğini görür.
- `printKitchen: false`: seçenek mutfak fişine yazılmaz. Mutfak ekranında ve adisyonda görünmeye devam eder.

Boy (porsiyon) grubunda ayarın etkisi yoktur, boy hep yazılır. Tercih basım anındaki ayara göredir; mutfakta sipariş gönderildiği andaki ayar geçerlidir.

Fiş verisinde gizlenen satır `detail[].noPrint: true` taşır, çizim onu atlar. Kesintide kendisi basan kasa `GET /pos/print/kit` yanıtındaki `hiddenOptions: { bill, kitchen }` (seçenek kimlikleri) listesini kullanır; gizli seçenek yoksa alan gelmez. Ana kasa, yayınladığı kaleme `options` ile aynı sırada `optionRefs` (seçenek kimliği, ücretliyse `paid`) ekler; ikinci kasanın fişi de böyle süzülür. Eski ana kasa bu alanı göndermez; o kalemde seçenek gizlenmez, adla eşleme yapılmaz.

## Görsel

`POST /pos/options/:id/image` (çok parçalı `file`; JPEG, PNG ya da WebP, en çok 2 MB) `{ imageUrl }` döndürür, `DELETE` kaldırır. Yeni görsel eskisinin dosyasını siler; grup kopyası kendi dosyasını alır.

- `GET /pos/option-groups` seçeneğinde `imageUrl` (yoksa `null`) seçeneğin **kendi** görselidir.
- Misafir menüsü, kiosk ve üye uygulamasında `groups[].options[].imageUrl` yalnız görsel varsa gelir. Kategoriden doldurulan seçeneğin kendi görseli yoksa ürününün görseli gönderilir. Uygulamada görseller kapalıysa hiç gelmez.
- Kasa paketinde (`GET /pos/menu/terminal`) aynı alan `optionGroups[].options[]` içindedir; satış ekranı şimdilik göstermez.
