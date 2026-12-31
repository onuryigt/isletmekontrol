# Asistan: serbest soruda raporları okuma

Hazır soruyla eşleşmeyen bir soru gelince asistan önce hangi raporlara bakacağını seçer, sonra yanıtı o raporlarla yazar. Yeni uç, yeni istek alanı ya da göç yoktur.

## Akış

1. Soru hazır bir raporla eşleşiyorsa bugünkü gibi kredi harcamadan yanıtlanır; bu adımlara girilmez. Belgeyle sorulan ve önceki raporun yorumunu isteyen sorular da değişmedi.
2. Modele soranın o an açabildiği raporların adı ve açıklaması gider, veri gitmez. Model en çok üç rapor, varsa dönem ve soruda geçen şube adını yazar.
3. Sunucu seçimi denetler (`ai/report-choice.ts`): sunulmayan rapor, soruda geçmeyen şube ve okunamayan yanıt atılır.
4. Raporlar soranın yetkisi ve şubeleriyle okunur (`AiToolsService.run`). Dönem okunamazsa rapor bunu söyler, başka dönemin rakamı verilmez.
5. Yanıt yalnız bu raporlarla ve kaynak numaralarıyla yazılır. Rapor okunmadıysa model işletme hakkında yorum yapmaz, eksik bilgiyi söyler.

## Modele giden veri

- Yalnız `MODEL_READABLE` listesindeki işletme toplamları (`ai/conversation-scope.ts`). Kimin geç kaldığı, izinli olduğu ya da çalıştığı gibi kişi adı taşıyan araçlar sunulmaz.
- Rapor metni ve tablosu gider, iç kimlikleri taşıyan ham çıktı gitmez. Uzun tablo satırdan kesilir ve kesildiği yazılır.
- Kişinin yetkisi, şubesi ya da açık modülleri değişirse eski iletiler modele gitmez (`conversationScope`).

## Kredi

İki istek vardır; ayrılan kredi baştan ikisini birden karşılar ve tek harekette gerçek kullanım kadar düşer. İlk ya da ikinci istek hata verirse hepsi geri bırakılır. Kendi anahtarını kullanan hesapta kredi düşmez, sağlayıcıya iki istek sayılır.

## Yanıt

İleti `intent: "free"`, rapor okunduysa `grounding: "data"` ve `sources` doludur. Bunu izleyen "bunu yorumla" sorusunda raporlar yeniden seçilir.
