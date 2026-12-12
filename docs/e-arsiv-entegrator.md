# e-Arşiv / e-Fatura entegratörü seçimi

Abonelik faturalarını kendiliğinden kesmek için GİB'e bağlı bir **özel
entegratör** gerekiyor. GİB'in ücretsiz e-Arşiv Portalı'nın resmi bir API'si
yok; elle kesmek için uygun, otomatik kesim için değil. Seçimi Onur ve mali
müşavir yapar; bu belge karar için özet.

Fiyatlar üçüncü taraf karşılaştırma sayfalarından ve Paraşüt'ün kendi fiyat
sayfasından, 12 Aralık 2026'da okundu. Değişebilir; teklif alırken API
erişiminin ücrete dahil olup olmadığı ayrıca sorulmalı.

## Bizim ihtiyacımız

- Yazılımdan (REST API) e-Arşiv ve e-Fatura kesmek, alıcının e-Fatura
  kullanıcısı olup olmadığını sorgulamak.
- Aynı ETTN ile ikinci kez kesmeyi engelleyen (ya da reddeden) bir yapı.
- Test ortamı (sandbox) ve iyi belgelenmiş API.
- Faturanın alıcıya e-postayla gönderilmesi (e-Arşivde zorunlu) ve 10 yıllık
  saklama entegratörde.
- Hacim: ilk yıl şube başı aylık bir fatura; 100 müşteride ayda ~100–150
  belge, yılda ~1.500.

## Karşılaştırma

| | BirFatura | Paraşüt | Nilvera |
| --- | --- | --- | --- |
| Ne | e-Dönüşüm + e-ticaret entegratörü | Ön muhasebe + e-Fatura/e-Arşiv | Özel entegratör, yazılımcılara API odaklı |
| Yıllık ücret | 7.100 TL/yıl (KDV dahil; ilk yıl 1.000 kontör hediye). Aylık 790 TL. Ayda 20 belgeye kadar ücretsiz paket var (e-Fatura mükellefi olma şartıyla). | e-Fatura programı tek sefer 1.800 TL + KDV (120 kontör). Ön muhasebe + e-Fatura 9.024 TL + KDV/yıl (300 kontör). | Fiyat listesi yok, teklif usulü (hacme ve sözleşmeye göre). |
| Kontör | 1.000 kontör 870 TL, 5.000 kontör 3.600 TL; süresiz. Bir kontör bir belge. | 100 kontör 400 TL + KDV, 200 kontör 660 TL + KDV; 12 ay geçerli. | Teklifle. |
| API | REST API ile e-Fatura/e-Arşiv; ücretsiz test ortamı. API ücreti sayfada yok, sorulmalı. | Geliştirici API'si var; hangi pakette açık olduğu fiyat sayfasında yazmıyor, sorulmalı. | Açık geliştirici belgeleri (developer.nilvera.com), API asıl ürün. |
| Yılda ~1.500 belge için kaba maliyet | ~7.100 TL (hediye kontör ilk yıla yeter) + sonraki yıllarda ~1.300 TL kontör | ~9.024 TL + KDV, ayrıca 300'ü aşan ~1.200 kontör için ~4.000 TL + KDV (200'lük paketle) | Teklif |
| Artı | En ucuz, fiyatı açık, kontör süresiz. | Mali müşavirlerin çoğu biliyor; ön muhasebe de aynı yerde. | API'si en olgun; yazılım entegrasyonu için tasarlanmış. |
| Eksi | E-ticaret mağazası odaklı; API'nin abonelik yazılımı için yeterliliği test ortamında denenmeli. | Kontör pahalı ve 12 ayda bitiyor; API'nin pakete dahil olduğu belirsiz. | Fiyatı açık değil, pazarlık gerekiyor. |

Diğerleri (QNB eSolutions, Uyumsoft, EDM, İzibiz, Logo) de API veriyor ama
daha çok orta/büyük şirket ya da ERP için; QNB'nin 1.000 kontör + 12 ay
paketi 13.550 TL + KDV.

## Öneri

Başlangıç için **BirFatura** ya da **Nilvera**: ikisi de API'yi açıkça
sunuyor. Fiyatı açık ve düşük olduğu için önce BirFatura'nın test ortamında
API denenir; Nilvera'dan da teklif alınır. Mali müşavir zaten Paraşüt
kullanıyorsa Paraşüt de olur, ama API'nin pakete dahil olduğu yazılı
alınmalı. Seçim gelince yalnızca `invoice-provider.ts` içindeki iki işlev
(`checkTaxpayer`, `issue`) o entegratöre göre yazılacak.

## Teklif isterken sorulacaklar

1. REST API e-Arşiv ve e-Fatura kesimi pakete dahil mi, ek ücret var mı?
2. Test ortamı var mı, hesap açmadan erişilebilir mi?
3. Aynı ETTN ile ikinci istek gelince ne oluyor (aynı faturayı mı döner)?
4. e-Arşiv faturası alıcıya entegratör tarafından e-postayla gidiyor mu?
5. Kontör süresi, yıllık sabit ücret, kurulum ücreti.
6. 10 yıllık saklama ve şirket kapanırsa arşivin teslimi.

## Kaynaklar

- [Paraşüt fiyatları](https://www.parasut.com/on-muhasebe-fiyatlari)
- [BirFatura fiyatları (eticaretradari.com)](https://eticaretradari.com/e-fatura/birfatura/)
- [E-fatura programları karşılaştırması (karekod.org)](https://www.karekod.org/blog/?p=63369)
- [Nilvera geliştirici belgeleri](https://developer.nilvera.com/en/api/e-invoice-api/e-fatura-goenderme)
