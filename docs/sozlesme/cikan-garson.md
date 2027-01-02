# Mesaiden çıkan garsonun açık adisyonları

`GET /pos/floor` yanıtında `leftWaiters: [{ membershipId, at }]`: açık adisyonu kalmış ve mesaiden çıkmış garsonlar. Yalnız `POS_ASSIGN_WAITER` izni olan kişiye gelir; izni olmayanda alan hiç yoktur.

- Son 36 saatteki en yeni mesai kaydına bakılır. Açık kayıt, çıkışı unutulup sistemin kapattığı kayıt (`clockOutMissing`) ve mesai kaydı olmaması uyarı vermez.
- Kişi çıkıştan sonra adisyon açtıysa ya da ürün girdiyse çalışıyor sayılır. Masasına başkasının girdiği sipariş uyarıyı kaldırmaz.
- Masa planının üstünde "Ayşe çıkış yaptı · 3 açık adisyon" düğmesi çıkar; devir penceresi o kişi seçili açılır. Adisyonlar tek tek seçimden çıkarılabilir, böylece masalar birkaç kişiye bölüştürülür.
- Devir her adisyon için ayrı `SET_WAITER_HANDOVER` komutudur; kilitli ya da ödemesi süren adisyon atlanır ve nedeni yazılır. Hiçbir adisyon kendiliğinden devredilmez.
