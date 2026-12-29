# Seçeneğin fiş tercihi

`GET /pos/option-groups` seçeneğinde ve `POST`/`PATCH /pos/option-groups` gövdesinde iki alan vardır; verilmezse değişmez, yeni seçenekte ikisi de `true` olur:

- `printBill: false`: seçenek hesap ve kapanış fişine yazılmaz. **Ücretli seçenek hep yazılır**, müşteri neye para verdiğini görür.
- `printKitchen: false`: seçenek mutfak fişine yazılmaz. Mutfak ekranında ve adisyonda görünmeye devam eder.

Boy (porsiyon) grubunda ayarın etkisi yoktur, boy hep yazılır. Tercih basım anındaki ayara göredir; mutfakta sipariş gönderildiği andaki ayar geçerlidir.

Fiş verisinde gizlenen satır `detail[].noPrint: true` taşır, çizim onu atlar. Kesintide kendisi basan kasa `GET /pos/print/kit` yanıtındaki `hiddenOptions: { bill, kitchen }` (seçenek kimlikleri) listesini kullanır; gizli seçenek yoksa alan gelmez.
