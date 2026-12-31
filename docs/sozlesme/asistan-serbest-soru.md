# Asistan: serbest soruda raporları okuma

Hazır soruyla eşleşmeyen bir soru gelince asistan önce hangi raporlara bakacağını seçer, sonra yanıtı o raporlarla yazar. Yeni uç, yeni istek alanı ya da göç yoktur.

## Akış

1. Soru hazır bir raporla eşleşiyorsa bugünkü gibi kredi harcamadan yanıtlanır; bu adımlara girilmez. Belgeyle sorulan ve önceki raporun yorumunu isteyen sorular da değişmedi.
2. Modele soranın o an açabildiği raporların adı ve açıklaması gider, veri gitmez. Model en çok üç rapor, varsa dönem ve soruda geçen şube adını yazar.
3. Sunucu seçimi denetler (`ai/report-choice.ts`): sunulmayan rapor, soruda geçmeyen şube ve okunamayan yanıt atılır. Kıyas sorusunda aynı rapor iki şube ya da iki dönem için ayrı ayrı okunur.
4. Model şubeyi ya da dönemi yazmadıysa ve soruda tek bir şube adı ya da tek bir dönem geçiyorsa sunucu ekler. Soru birden çok şubeyi ya da bütün şubeleri de soruyorsa ekleme yapılmaz; raporun kapsamı metninde yazar.
5. Raporlar soranın yetkisi ve şubeleriyle okunur (`AiToolsService.run`). Dönem okunamazsa rapor bunu söyler, başka dönemin rakamı verilmez.
6. Okunamayan ya da üç sınırına takılan seçimin adı ve gerekçesi modele `okunmayanlar` listesinde gider; model rakam tahmin etmez, eksiği ve nedenini söyler.
7. Yanıt yalnız bu raporlarla ve kaynak numaralarıyla yazılır. Rapor okunmadıysa model işletme hakkında yorum yapmaz, eksik bilgiyi söyler.

## Modele giden veri

- Yalnız `MODEL_READABLE` listesindeki işletme toplamları (`ai/conversation-scope.ts`). Kimin geç kaldığı, izinli olduğu ya da çalıştığı gibi kişi adı taşıyan araçlar sunulmaz.
- Rapor metni ve tablosu gider, iç kimlikleri taşıyan ham çıktı gitmez. Uzun tablo satırdan kesilir ve kesildiği yazılır.
- Kişinin yetkisi, şubesi ya da açık modülleri değişirse eski iletiler modele gitmez (`conversationScope`).

## Kredi

İki istek vardır; ayrılan kredi baştan ikisini birden karşılar ve tek harekette gerçek kullanım kadar düşer. İlk ya da ikinci istek hata verirse hepsi geri bırakılır. Kendi anahtarını kullanan hesapta kredi düşmez, sağlayıcıya iki istek sayılır. Harcama tavanı ilk istekten önce denetlenir; başlamış soru tavan arada dolsa da tamamlanır.

## Yanıt

İleti `intent: "free"`, rapor okunduysa `grounding: "data"` ve `sources` doludur. Bunu izleyen "bunu yorumla" sorusunda raporlar yeniden seçilir.

## Tek gün

"12 Kasım", "12 Kasım 2025", "geçen cuma" ve "cumartesi günü" hem hazır raporlarda hem serbest soruda okunur. Yılsız tarih en yakın geçmiş yıldadır; haftanın günü bugünden önceki en yakın gündür. Yanıtta gün adı ve tarihi birlikte yazar, bir hafta önceki aynı günle kıyaslanır. Bugünün tarihi "bugün" ile aynıdır.

Okunmayanlar (rakam verilmez): "cuma günleri", "her cuma", "bu cuma", "12-18 Kasım", "12 Kasım'dan beri", gelecekteki gün ve yazıyla yazılan tarih ("on iki kasım"). "19 Mayıs" adlı şube varken "19 Mayıs cirosu" okunmaz; "19 Mayıs şubesi cirosu" şubedir.
