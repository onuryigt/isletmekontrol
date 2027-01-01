# Yazarak ya da söyleyerek sipariş

Kasiyer ya da garson, satış ekranının "Ürün ara" kutusuna siparişi olduğu gibi yazar ya da klavyenin mikrofonuyla söyler: `2 çay 1 az pişmiş köfte, 3 ayran`. Uyan ürünler kutunun altında satır satır görünür; Enter ya da "… ürünü ekle" hepsini ekler.

- Bütün iş cihazda, açık menüyle yapılır (`apps/web/src/lib/typedOrder.ts`). Sunucu ucu, internet ve yapay zekâ yoktur; kesintide de çalışır. Ekleme, tek tek dokunmayla aynı `ADD_ITEM` komutlarıdır.
- Yalnız yazı hiçbir ürün aramasına uymuyorsa devreye girer; bilinen arama, kod ve barkod davranışı değişmez.
- Adet rakamla ya da sözle (`iki`, `altmış beş`, `3x`, `lahmacun 2, ayran 3`) yazılır, en çok 99. Ürün adındaki sayı (`7 Up`, `Efes 50`, `Dört Peynirli Pizza`) adet sayılmaz.
- Üründen artan söz önce seçeneğidir (`büyük`, `yulaf sütü`), uymuyorsa nottur (`az pişmiş`) ve eklenmeden önce yazılır.
- **Yalnız her sözü kesin anlaşılan satır kendiliğinden eklenir.** Ötekiler sorulur:
  - `Hangisi?`: ürün adının bir kısmı yazılmış, aynı sözlere birkaç ürün uyuyor ya da başka bir ürün sözlerin daha çoğunu karşılıyor (`kola light`). Bütün sözler tek bir ürüne uyuyorsa (`mercimek`, tek çorba) sorulmaz; adın kalanı başka bir ürünse (`viski`, Viski Kola) sorulur.
  - `Seç ve ekle`: zorunlu seçim eksik, tartılan, fiyatı satışta yazılan ya da menü. Ayrıca iki sayı arasında iki ürün (`2 çay karışık tost`, `lahmacun 2 ayran`); artan sözde sayı ya da kesir (`bir buçuk`), olumsuzluk (`kaşar olmasın`), bölme (`biri büyük`), başka bir ürünün adının başı; seçeneğin yanında anlaşılmayan söz (`kaşar koyulmasın`); tek seçimlik soruya iki yanıt. Anlaşılmayan satırda seçenek seçilmez, sözler nota yazılıp pencerede gösterilir.
  - Sayı, ürün adının tamamı yan yana yazılmışsa addandır (`kola 1 l`); yoksa adettir (`2 kola 1 adana`). `tane, adet, olsun, lütfen` gibi sözler atılır. Addaki sayı rakamla da sözle de yazılabilir (`4 peynirli pizza` = Dört Peynirli Pizza); menüde `Peynirli Pizza` da varsa sorulur. Tek başına kalan sayı (`lahmacun, 2`, `2, çay`, `çay + 2`) komşusunun adedidir.
  - Virgülsüz gelen sayılı söz öncekinin seçeneğine uyuyor ya da menüde yoksa (`4 lahmacun 2 acılı`, `2 kola 1 litre`) öncekiyle birlikte sorulur.
- Eklenen satırın yazısı kutudan kalkar. Ötekiler yazıldığı hâliyle kutuda kalır; tahmin edilen adet yazılmaz. Adisyon kilitlenir ya da bağlantı koparsa eklenemeyenler kutuya döner. Başında `?` olan satır (belirsiz sözün kalanı ya da eklendiği bilinmeyen ürün) sorulmadan eklenmez. Önceki sipariş gönderilirken yazılan da eklenir.
- 60 satırdan uzun metin sipariş sayılmaz; yazı kutuda kalır.
