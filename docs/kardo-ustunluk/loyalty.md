# Kardo üstünlük turu: loyalty (sadakat)

Kapsam: Kardo `/loyalty/dashboard`, `/setup`, `/program`, `/settings`, `/products`, `/receipts`, `/transactions`, `/cards` (ve programdan açılan `/loyalty/payment-methods`).
Bizde: `/panel/sadakat/kasa` (Kasada sadakat: kurulum, adisyonlar, hareketler, kartlar, **ürünler**), `/panel/sadakat/program`, `/panel/sadakat/uyeler`, `/panel/sadakat/hareketler`, `/panel/sadakat/rapor`, `/sadakat/katil` (QR ile katılım), kasada `LoyaltyPay`.

İnceleme notu: Kardo hesabında sadakat kurulumu tamamlanmamış, listeler boş. Pano göstergeleri, sihirbazın 2–4. adımları (İleri kayıt yapabileceği için basılmadı) ve dolu tabloların satır işlemleri görülemedi; bu maddeler sayfa başlıklarından ve boş durumlardan değerlendirildi.

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
|---|---|---|---|---|
| /loyalty/products | Ürün bazında sadakat indirimi raporu (tarih, kategori süzgeci; ürün, kategori, adet, toplam indirim) | Yoktu | Yeni "Ürünler" sekmesi; sunucuda kalem dağıtımından hesap, iade düşülür, ürüne dağıtılmamış yüzde indirim "Adisyon geneli" satırında, toplam satırı, kullanım sayısı (`apps/api/src/pos/loyalty-records.ts` `productTotals`, `pos-loyalty.controller.ts` `view=products`, `apps/web/src/pages/panel/pos/PosLoyaltyRecords.tsx`, `PosLoyaltyProgramPage.tsx`) | Biz (iade düşümü, kullanım sayısı, dağıtılmamış indirim görünür) |
| /loyalty/transactions | Tür süzgeci (kazanım/harcama/iade) ve tarih aralığı | Kasa hareketlerinde yalnız durum süzgeci vardı (tür ve tarih yalnız eski `/sadakat/hareketler` sayfasında) | Tür (kazanım, harcama, düzeltme, süre dolumu) ve hazır tarih aralıkları; reddedilenlerde tür uyumu (`pos-loyalty.controller.ts`, `PosLoyaltyRecords.tsx`, `loyaltyRange.ts`) | Biz (durum + tür birlikte; iade "Geri alındı (iade)" durumu olarak) |
| /loyalty/receipts | Tarih aralığı | Yoktu | Adisyon açılış tarihine göre tarih aralığı (`pos-loyalty.controller.ts`) | Eşit (bizde ayrıca fiş ayrıntısı penceresi, iade ve kazanım) |
| /loyalty/cards | Sütuna göre sıralama (puan, işlem, durum, kayıt), işlem sayısı ve kayıt tarihi sütunları, kayıt tarihine göre süzgeç | Ada göre sabit sıralı; ziyaret ve kayıt sütunu yoktu | Sıralanabilir başlıklar (ad, bakiye, ziyaret, son ziyaret, kayıt), ziyaret / son ziyaret / kayıt sütunları, kayıt tarihi aralığı (`loyalty-records.ts` `cardOrder`, `PosLoyaltyRecords.tsx`) | Biz (son ziyarete göre sıralama ek) |
| /loyalty/cards | Excel'e aktarma; e-posta yalnız kampanya izni verenlerde | Yoktu | Sunucuda üretilen CSV (Türkçe Excel uyumlu, formül enjeksiyonuna karşı korumalı), aynı süzgeç ve sıralama, izinsiz üyenin e-postası hiç yazılmaz, dışa aktarma denetim kaydına düşer (`loyalty-records.ts` `cardsCsv`, `GET /pos-admin/loyalty/records/export`) | Biz (kural sunucuda zorunlu, denetim kaydı) |
| Tüm liste sayfaları | Hazır tarih aralıkları (Bugün, Dün, Son 7/30 gün, Bu ay, Geçen ay, Tüm zamanlar), en çok 90 gün | Kasa kayıtlarında tarih yoktu | Bugün, Dün, Son 7/30/90 gün, Bu ay, Geçen ay, Son 1 yıl, Tüm zamanlar; sunucu en çok bir yıl ve bitiş > başlangıç denetimi (`loyaltyRange.ts`, `rangeOf`) | Biz (bir yıla kadar) |
| /loyalty/setup | Üç kurgu (Damga, Para puan, Yüzde indirim), sıklık ve tavan | Vardı (ayrıca ürün puanı modu) | Dokunulmadı | Biz (dördüncü mod: ürün bazlı puan) |
| /loyalty/setup | Dört adımlı sihirbaz, Kurulumu sıfırla, Nasıl kullanılır turu, Web/Apple/Samsung canlı önizleme | Vardı (4 adım, 8 adımlı tur, üçlü önizleme) | Dokunulmadı | Eşit |
| /loyalty/program | Kategoriden ya da tek ürün seçimi, Tüm ürünleri ekle, kurgu değişince puan sıfırlanır uyarısı | Kategoriyi ekle, Tüm ürünleri ekle, ürün başına puan; bakiyeli üye varken birim değişikliği sunucuda engelli | Dokunulmadı | Biz (puanlar sıfırlanmaz, değişiklik engellenir) |
| /loyalty/program | Damga eşiği (en çok 16) | 2–100 | Dokunulmadı | Biz |
| /loyalty/payment-methods | Ödeme yöntemine göre sadakat geçerliliği (iki yönlü) | Vardı (`excluded`, `loyaltyAllowed`) | Dokunulmadı | Eşit |
| /loyalty/settings | Marka adı, Code128/QR, 7 tema, 6 damga simgesi, Apple/Samsung logosu, konum, e-posta doğrulaması zorunlu, işletme QR'ı ile kendi kendine kayıt | Vardı (aynı seçenekler, QR indirme, katılım sayfası) | Dokunulmadı | Eşit |
| /loyalty/dashboard | Program özeti, kurulum bitmeden yönlendirici boş durum | Genel bakışta üye sayısı ve bakiye; `/panel/sadakat/rapor`'da etkin/yeni üye, geri gelme oranı, kazanılan/kullanılan/bekleyen, verilen indirim, günlük ziyaret, en sık gelenler | Dokunulmadı | Biz (Kardo panosu bu hesapta boştu; bizde ölçüler daha geniş) |
| Tüm sayfalar | Sayfa başında "Rehber · N dk" etkileşimli turu, tamamlanma izleme | Kasada sadakatte 8 adımlı yerinde tur var; tamamlanma izlenmiyor | Yapılmadı (kabuk ekibinin ortak rehber altyapısı) | Kardo (tamamlanma izleme) |

## Yapılmayanlar

- Gerçek Apple Wallet / Samsung Wallet kartı (pass üretimi, imzalama, konumla kilit ekranı bildirimi): yapılmadı, nedeni: dış hesap gerekir (Apple Developer pass sertifikası, Samsung Wallet ortaklığı). Ekran, ayarlar ve önizleme bizde zaten var.
- Sayfa rehberlerinin tamamlanma izlenmesi ve "Rehber · N dk" düğmesi: ortak kabuk özelliği, kabuk ekibinin alanı.
- Kardo panosunun dolu hâli görülemediği için birebir gösterge kıyası yapılamadı.

## Sınama

- `cd apps/api && agir.sh npx tsc --noEmit -p tsconfig.json`: temiz.
- `cd apps/web && agir.sh npx tsc --noEmit -p tsconfig.json`: temiz.
- `npm run test:local -w apps/api -- --selectProjects db --runTestsByPath test/pos-loyalty-records.e2e-spec.ts` (PG_PORT=54410): 3/3 geçti (ürün raporu ve kategori/tarih süzgeci; tür, sıralama, aralık denetimi; izne bağlı dışa aktarma ve hesap sınırı).
- Aynı komutla `test/pos-e13.e2e-spec.ts test/pos-g4.e2e-spec.ts` (değişen denetleyiciyi kullanan mevcut testler): 12/12 geçti.
- `cd apps/web && agir.sh npx vitest run src/pages/panel/pos/posLoyaltyRecords.test.tsx src/pages/panel/pos/posLoyalty.test.tsx src/pages/panel/pos/posG4.test.tsx`: 27/27 geçti (3 yeni: hazır aralık hesabı, ürünler sekmesi ve kategori süzgeci, tür/tarih/sıralama/dışa aktarma). İlk koşuda `posG4` kart testi, `createdAt` alanı olmayan satırda tarih biçimlemesi yüzünden düştü; satır eksik tarihe dayanıklı yapıldı ve yeniden geçti.

## İnceleme sırasında Kardo tarafı

İnceleme alt ekibi, kurulum sihirbazında Para Puan ve Yüzdelik İndirim ayarlarını görmek için bu iki kurgunun seçim kartına tıkladı, sonra yeniden Damga'yı seçti; "İleri" ya da kaydet düğmesine basılmadı. Program Kurgusu sayfası etkin kurguyu hâlâ Damga gösteriyor. Sihirbaz seçimi taslak olarak saklıyorsa bile son seçim başlangıçtaki Damga olduğundan durum değişmemiş olmalı; yönetici yine de Kardo kurulum sayfasının Damga'da olduğunu bir kez göz ile doğrulamalı.

## Bizde zaten daha iyi olanlar

- Ürün bazlı puan modu (her ürüne ayrı kazanım ve ödül puanı), dört kurgu.
- Bakiyeli üye varken birim değişikliği sunucuda engellenir; Kardo puanları sıfırlıyor.
- Kademe (Bronz → Elmas), süre dolumu (son hareketten N gün), SMS ile ödül doğrulama, kasada reddedilen kullanımların kaydı, bekleyen (açık adisyondaki) kullanımlar.
- Üye silinince kayıt anonimleşir; telefon özeti ile eşleşme; KVKK açık rıza tarihi zorunlu.
- Cari hesapta QR ile bakiye yükleme talebi, cari kart sekmesinde sadakat.
- Ayrıntılı sadakat raporu (geri gelme oranı, günlük ziyaret, en sık gelen üyeler, şube kapsamı).
