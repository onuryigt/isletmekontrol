# Yazarak ya da söyleyerek sipariş

Kasiyer ya da garson, satış ekranının "Ürün ara" kutusuna siparişi olduğu gibi yazar ya da klavyenin mikrofonuyla söyler: `2 çay 1 az pişmiş köfte, 3 ayran`. Uyan ürünler kutunun altında satır satır görünür; Enter ya da "… ürünü ekle" hepsini ekler.

- Bütün iş cihazda, açık menüyle yapılır (`apps/web/src/lib/typedOrder.ts`). Sunucu ucu, internet ve yapay zekâ yoktur; kesintide de çalışır. Ekleme, tek tek dokunmayla aynı `ADD_ITEM` komutlarıdır.
- Yalnız yazı hiçbir ürün aramasına uymuyorsa devreye girer; bilinen arama, kod ve barkod davranışı değişmez.
- Adet rakamla ya da sözle (`iki`, `altmış beş`, `3x`, `lahmacun 2, ayran 3`) yazılır, en çok 99. Ürün adındaki sayı (`7 Up`, `Efes 50`, `Dört Peynirli Pizza`) adet sayılmaz.
- Üründen artan söz önce seçeneğidir (`büyük`, `yulaf sütü`), uymuyorsa nottur (`az pişmiş`) ve eklenmeden önce yazılır.
- **Yalnız her sözü kesin anlaşılan satır kendiliğinden eklenir.** Ötekiler sorulur:
  - `Hangisi?`: ürün adının yalnız bir kısmı yazılmış (tek aday olsa da), aynı sözlere birkaç ürün uyuyor ya da başka bir ürün sözlerin daha çoğunu karşılıyor (`kola light`, `viski`).
  - `Seç ve ekle`: zorunlu seçim eksik, tartılan, fiyatı satışta yazılan ya da menü; ayrıca artan sözde sayı/kesir (`bir buçuk`, `yarım`), olumsuzluk (`kaşar olmasın`), bölme (`biri büyük`) varsa ya da tek seçimlik soruya iki yanıt uyuyorsa. Olumsuz ve bölünen satırda seçenek seçilmez, söz nota yazılıp pencerede gösterilir.
- Eklenen satırın yazısı kutudan kalkar. Vazgeçilen, tükenen, menüde olmayan ve adisyon kilitlendiği için eklenemeyen satır kutuda kalır ya da kutuya döner. Önceki sipariş gönderilirken yazılan da eklenir.
