# Üretimde malzeme yetmezse

Yeni uç yok. `GET /production/recipes/:id/requirement` ve `GET /production/work-orders/:id/preview` yanıtına `shortage`, satırlara `blocked` eklendi. Karantinadaki ve geri çağrılan parti (`blocked`) `available` içinde değildir; eksik buna göre hesaplanır, çünkü üretim kaydı o partiyi kullanamaz. Kural kayıttakiyle aynıdır: parti takibi kapalı ürün etkilenmez, temiz partilerin yettiği kadarı her zaman kullanılır. `lotBlocked`: eksikken engelli partisi var; stok düzeltme yetkisi olan da kaydedemez (`409 LOT_BLOCKED`). Malzeme yetiyorsa `null`. Yalnız okur, göç yok.

| Alan | Anlamı |
|---|---|
| `canMake` | Depodaki malzemeyle üretilebilecek en çok miktar. Adetli üründe tam sayıya, ötekinde dört haneye aşağı yuvarlanır. Karantinadaki ve geri çağrılan parti sayılmaz |
| `limitedBy` | En az yeten malzeme (`productId`) |
| `searched` | Kişi bu şubenin stoğunu görebiliyor mu. `false` ise "başka yerde yok" denmez |
| `sources[].warehouse` | Eksiği verebilecek tek depo ve verebileceği miktar (en çok eksik kadar). Önce eksiğin tamamını karşılayan, sonra aynı şubedeki, sonra çok veren |
| `sources[].transfer` | Bu şubeye başka şubeden hazırlanan ve yoldaki sevkiyatın toplamı, en yakın planlanan zaman |
| `sources[].order` | Bu şubenin onaylı ve bekleyen siparişlerinden günü en yakın olan (günü geçmiş sipariş ancak başkası yoksa), kalan miktarıyla (stok birimi) |
| `sources[].recipeId` | Malzeme yarı mamulse kendi üretim reçetesi |

**Başka şube** kritik seviyesine (şubeye özel ya da kart) inmeden verir; hazırlanan sevkiyata ayrılmış, onaylanıp gitmemiş taleplere söz verilmiş ve kullanılamayan parti düşülür. Aynı şubedeki depoda kritik seviye aranmaz, mal şubede kalır.

**Yetki:** başka depo, sevkiyat ve sipariş yalnız kişinin stok yetkisi olan şubelerden gelir. Tutar dönmez.

**Ekran:** yeni iş emri ve üretim kaydı. "Miktarı … yap" miktarı değiştirir. "Transferi hazırla" transfer penceresini kaynak, hedef depo ve miktarla açar; kayıt orada yapılır. Yeni iş emrinde "Önce … üret" formu yarı mamulün iş emrine çevirir.

**Sınırlar:** son günü geçmiş ama karantinaya alınmamış parti elde sayılır (üretim kaydı da kullanır). Üretim planı ekranındaki toplu malzeme listesinde bu öneriler yoktur.
