# RoofPOS test sırası

## Günlük çalışma

Birbirine bağlı küçük düzeltmeleri aynı dalda ayrı commit'lerle tutun. İlgili testleri yerelde çalıştırın. Açık taslağa düzeltmeleri mümkün olduğunda birlikte gönderin. Birbirinden bağımsız ödeme, yetki veya veri değişikliklerini tek pakete sıkıştırmayın.

Aynı taslak güncellendiğinde GitHub bir çalışan ve en fazla bir bekleyen CI çalışması tutar. Yeni gönderim, grubun bekleme yerindeki eski sürümün yerini alır. Başlamış çalışma kesilmez. GitHub'ın çalışıyor kabul edip makine beklettiği işler yine görünebilir. Yeniden çalıştırmalar, incelemeye açık işler ve doğrudan dal gönderimleri ayrı kalır. Windows kontrolleri kendi koşullarını korur.

## Taslakta neler çalışır?

Hızlı kontrol yalnız aynı depodan `test/pos` hedefine açılan taslaklarda geçerlidir. Geçici birleşim ile hedefi karşılaştırır. Yalnızca son commit'e bakmaz.

| Değişiklik | Ön kontrol |
| --- | --- |
| Sadece web kaynakları ve değişen 1–10 web test dosyası | Web paketleri kurulur. Değişen testler, sözlük testi, değişen kaynaklara göreli yolla doğrudan başvuran en fazla beş ek test ve web tip denetimi çalışır. Test komutunun sınırı 240 saniyedir. Süre aşımı başarısızlık sayılır. Liste okunamazsa tam denetime geçilir. |
| Yalnız mobil kaynak veya test dosyaları | Tam mobil tip denetimi ve testleri çalışır. |
| Yalnız tarayıcı senaryoları | Sözdizimi denetlenir. Gerçek tarayıcı denemesini ayrıca yapıp sonucu kaydedin. |
| Diğer değişiklikler | Tam denetim çalışır. |

API, veri tabanı şeması, geçişler, bağımlılık dosyaları, iş akışları, kurulum ve sunucuyla eşitlenen fiyat, fiş ve ileti dosyaları tam denetime gider. Silme, yeniden adlandırma, 60'tan fazla dosya veya doğrulanamayan karşılaştırma da tam denetime gider.

## Birleştirme

1. Taslak kontrolü geçince PR'ı incelemeye açın. `ready_for_review` tam CI'ı başlatır. Açık PR'ın sonraki her güncellemesi de tam CI çalıştırır.
2. PR'ın son commit'inde **tam-kontrol** işinin sonucu **success** olmalı. Özetinde aynı commit kimliğini doğrulayın. Atlanmış iş, taslak sonucu veya önceki commit'in başarısı yeterli değildir. Tam kontrol altı test grubunun tamamını ve kapsam sonucunu doğrular.
3. Varsa ilgili Windows kontrolleri ve bağımsız inceleme de geçince birleştirin. `main` ve `test/pos` gönderimlerinde tam denetim sürer. `pos-ready` yalnız doğrulanan güncel `test/pos` sürümünü işaretler.

Kapsam kurallarını yerelde sınamak için depo kökünde `node --test .github/ci/draft.test.mjs` çalıştırın. Hız değerlendirmesinde sırada geçen zamanı, ilk test sonucunu ve tam test süresini ayrı ölçün.
