# Üye uygulamasında geçen siparişler

Üye gel-al, eve servis ya da masa menüsünü uygulamadan açınca son sepetlerini üstte görür ve tek dokunuşla sepete ekler. Sipariş kendiliğinden gitmez; fiyat ve kurallar o anki menüyle yeniden hesaplanır.

- **`GET /mobile-app/orders/again`** (`x-member-session`): `{ items: [{ at, times, names, lines: [{ menuItemId, quantity, options?, components?, note? }] }] }`. En yeni önce, en çok 6 sepet. `lines` sipariş isteğindeki sepetle aynı biçimdedir.
- Yalnız üyenin uygulamadan verdiği siparişler gelir (son 40). Masadaki öteki misafirlerin siparişi ve kasada açılan adisyon girmez. Reddedilen ve iptal edilen sipariş gelmez.
- Aynı sepet bir kez yazılır, `times` kaç kez verildiğini söyler.
- Zorunlu ad açıkken nota yazılan "Ad: …" taşınmaz, üyenin kendi notu kalır.
- Ekran o menüde en az bir ürünü verilebilen ilk üç sepeti gösterir. Verilemeyen ürünler eklenmez ve adlarıyla söylenir; satıştan kalkan ürünün adı `names` içindedir (`{ menuItemId: ad }`).
- Uç yoksa (eski sunucu) ya da okunamazsa bölüm çıkmaz, menü açılır.

## Son sipariş verilen şube

`GET /mobile-app/extras` yanıtındaki `orders[]` satırına `branchId` eklendi. Ekran gel-al ve eve serviste son siparişin türünü ve şubesini hazır seçer; üye değiştirebilir. Tek şube varsa o seçilir. Şube şimdi kapalıysa, artık sipariş almıyorsa ya da sunucu `branchId` göndermiyorsa üye kendi seçer. Menü açılınca seçim sabitlenir.
