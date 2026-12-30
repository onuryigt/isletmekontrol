# Satış belgesinin para birimi

`GET /pos/terminal/fiscal/:id` ve `GET /pos/fiscal/:branch` yanıtındaki her `documents[]` satırı (panelde `failures[]` de) `currency` taşır: tutarın birimi (`TRY`, `EUR`…).

- Adisyon satışa dönmüşse satışın kayıtlı birimi. İşletmenin bugünkü birimi değildir.
- Adisyon henüz satışa dönmemişse ya da belge bir adisyona bağlı değilse işletmenin birimi.
- `null`: satış bulunamadı, birim bilinmiyor. Tutar simgesiz gösterilir.
- Alan yoksa sunucu eskidir; tutar simgesiz gösterilir.
- Belge düzenleme yanıtı (`POST …/document/:id`) bu alanı taşımaz; liste yeniden okunur.

## Kesilmiş belgeye ikinci istek

`POST …/document/:id`, aynı türde düzenlenmiş (`status: OK`) belge varken:

- Alıcının bütün bilgileri aynıysa önceki belge 201 ile döner; yanıtı kaybolan istek güvenle yinelenir.
- VKN/TCKN farklıysa 409 `POS_DOCUMENT_BUYER`. Yanıtta belge, numara ve kesilen alıcı yoktur. Ekran belge listesini yeniler.
- VKN/TCKN aynı ama ad, adres, vergi dairesi ya da iletişim farklıysa yine 409 `POS_DOCUMENT_BUYER`, iletisi ayrıdır; belge ilk bilgilerle kalır.
- Başka türde belge varsa önceki gibi 409 "Bu adisyon zaten faturalı."
- `FAILED` belgede alıcı değiştirilip yeniden denenebilir.
