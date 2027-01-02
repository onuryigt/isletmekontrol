# Panel kayıtlarında isteğin tekrarı

Yanıtı kaybolan bir kayıt isteği yeniden gönderilince ikinci kayıt açılmaz. Kasa hareketleri ve cari tahsilat için aynı kural `docs/pos-8.md` dosyasındadır.

## Uçlar

`POST /finance/expenses`, `/staff-payments`, `/finance/invoices`, `/finance/other-payments`, `/franchise-office/entries`, `/franchise-office/transfers`, `/franchise-office/shared-costs`, `/loyalty/members/:id/earn`, `/redeem`, `/adjust`, `/pos-admin/staff-points/wallets/:id/grant`, `/bonus/plans/:id/points`, `/sales-reports-network/channel-settlements`, `/accounting/fixed-assets`, `/finance/recurring-costs`, `/purchasing/requests`, `/purchasing/orders`, `/purchasing/suggestions/order`, `/purchasing/orders/from-stock-requests`, `/production/work-orders`, `/overtime`, `/open-shifts`, `/tasks`, `/tasks/urgent`, `/stock/product-requests`, `/leave-balances/:id/adjustments`, `/finance/parties/:id/payment-promises`, `/stock/adjustments`, `/stock/levels/bulk-adjust`, `/operational-requests`.

## Sözleşme

- İstek gövdesinde isteğe bağlı `clientRequestId` (UUID) bulunur. `null` gönderilmemiş sayılır; kimliksiz istek eskisi gibi her seferinde ayrı kayıttır.
- Kimlik, açılan satırın birincil anahtarıdır (mahsup ve ortak giderde grubun kimliği ve ilk satırın anahtarı). Öneriden ve ürün talebinden açılan siparişlerde ilk sipariş isteğin kimliğini, ötekiler ondan türeyen kimlikleri alır. Göç gerekmez.
- Aynı kişi, aynı kimlik, aynı içerik: ilk kayıt `duplicate: true` ile döner. Kayıt sonradan düzeltildiyse güncel hali, sadakatte üyenin şimdiki bakiyesi döner.
- Başka içerik, kişi, şube, uç ya da hesap: 409 `REQUEST_ID_REUSED`. Yanıt eski kayıt hakkında bilgi taşımaz.
- Silinen, iptal edilen, geri alınan ya da arşivlenen kaydın tekrarı onu geri getirmez; aynı 409'u alır.
- Reddedilen istek kimliği tüketmez.
- İçerik özeti, kaydı açan işlem geçmişi satırında (`meta.request`) durur; işlem geçmişi ekranında ve dosyasında gösterilmez. Özet 24 saat aranır. Daha eski tekrar ilk yanıtı almaz, 409 alır; ikinci kayıt yine açılmaz.
- Ödül kullanımında doğrulama kodu özete girmez. Harcanmış SMS koduyla gelen tekrar ilk kullanımı bildirir.

## Kurallar tekrarda da geçerlidir

Oturum, yetki ve şube denetimi tekrar aranmadan önce yapılır: yetkisi olmayan kişi bilinen ve bilinmeyen kimlikte aynı 403'ü alır. Tekrar hiçbir şey yazmadığı için kapanan gün, bakiye ve sıklık sınırı ilk kaydın bildirilmesini engellemez; yeni kimlikle gelen istek bütün kurallardan geçer. Onay sınırını aşan sadakat düzeltmesinin tekrarı ikinci onay talebi açmaz, onayı da atlatmaz.

## Belge numarası

Ödeme ve tahsilat belgesinde numara boş bırakılabilir; koruma istek kimliğidir. Elle yazılan numarada işletme, belge türü, cari ve numara üstüne işlem kilidi alınır: aynı anda gelen ikinci belge 409 `DOCUMENT_NO_IN_USE` alır.

## Sürüm uyumu

Panel bu uçlarda ayrı bir yetenek alanı sormaz.

- Eski sekme, yeni sunucu: kimlik gönderilmez, davranış eskisi gibidir.
- Yeni sekme, eski sunucu: eski sunucu bilinmeyen alanı 400 ile reddeder ve hiçbir şey yazmaz. Panel isteği kimliksiz yinelemez, çünkü o istek korumasız kalırdı; kişiye kaydın yapılmadığını ve biraz sonra yeniden denemesini söyler. Dağıtımda web, API sağlıklı olduktan sonra başladığı için (`deploy/docker-compose.yml`) bu yalnız kısa geçişte ya da API tek başına geri alınırsa görülür. API ve web birlikte geri alınır.
- Panelden adisyon ödemesi ve satış ekranından cari tahsilat kendi yetenek alanlarını (`acceptsRequestId`, `acceptsSessionId`) kullanmayı sürdürür.

## Panel formları

Sunucu hazırdır; aşağıdaki panel davranışı panelin kendi değişikliğiyle gelir. O zamana kadar panel kimlik göndermez.

`apps/web/src/lib/safePost.ts` taslak başına bir kimlik tutar.

- Yanıt kaybolduysa (ağ hatası ya da 5xx) kimlik değişmez, içerik değişse bile: ilk istek yazıldıysa değişen içerik 409 alır, sessizce ikinci kayıt olmaz.
- Kesin ret sonrasında içerik değişirse yeni kimlik üretilir.
- Pencere tek kayıt içindir: kayıt yazılıp yalnız dosya yüklemesi başarısız olduysa yeniden kaydetmek aynı kaydı bulur ve dosyayı yükler.
- `duplicate: true` olağan başarı gibi bir kez gösterilir.
