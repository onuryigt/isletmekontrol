# Satış belgesinin para birimi

`GET /pos/terminal/fiscal/:id` ve `GET /pos/fiscal/:branch` yanıtındaki her `documents[]` satırı (panelde `failures[]` de) `currency` taşır: tutarın birimi (`TRY`, `EUR`…).

- Adisyon satışa dönmüşse satışın kayıtlı birimi. İşletmenin bugünkü birimi değildir.
- Adisyon henüz satışa dönmemişse ya da belge bir adisyona bağlı değilse işletmenin birimi.
- `null`: satış bulunamadı, birim bilinmiyor. Tutar simgesiz gösterilir.
- Alan yoksa sunucu eskidir; tutar simgesiz gösterilir.
- Belge düzenleme yanıtı (`POST …/document/:id`) bu alanı taşımaz; liste yeniden okunur.
