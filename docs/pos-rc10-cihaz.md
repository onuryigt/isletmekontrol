# RC10 cihaz kabul testi

Bu denetim kasa ajanının ESC/POS kodlayıcısını ve TCP sürücüsünü, API’nin deneme kart terminalini, bellek içi ÖKC sürücüsünü ve iade kurallarını kullanır. Gerçek fiş, banka işlemi veya mali belge oluşturmaz. Şube bilgisi, cihaz adresi ve kimlik bilgisi istemez.

## Çalıştırma

Node.js 20 veya üstü, çalışma alanının geliştirme bağımlılıkları ve üretilmiş Prisma istemcisi gerekir. Depo kökünde çalıştırın.

```sh
node scripts/pos-device-check.cjs
```

Komut standart çıktıya tek JSON belgesi yazar. Dosyaya almak için sonuna `> cihaz-sonuc.json` ekleyin. Ağ erişimi yalnızca aynı süreçte açılan `127.0.0.1` üzerindeki geçici TCP portlarını kapsar. Bu portları açma izni yoksa yazıcı kontrolleri `EPERM` veya `EACCES` ile başarısız olur. Diğer kontroller çalışmaya devam eder.

| Sonuç alanı | Anlamı |
| --- | --- |
| `mode`, `liveVerified` | Her zaman `simulation` ve `false` |
| `checks` | Her senaryonun kimliği, sonucu ve ölçümü veya hata kodu |
| `passed`, `failed` | Geçen ve başarısız kontrol sayısı |
| `simulationPassed` | Tüm simülasyon kontrolleri geçtiyse `true` |
| `realReadinessGaps` | Yazıcı, banka ve ÖKC için saha doğrulaması gereken konular |

Çıkış kodu 0 simülasyonun geçtiğini, 1 kontrol hatası oluştuğunu gösterir. `harness` hatasında bağımlılıkları ve Prisma istemcisini kontrol edin. Kurulum ayarlarını ayrıca incelemek için [RC8 entegrasyon kontrolü](pos-rc8-entegrasyon.md) kullanılabilir.

## 13 senaryo

- **Yazıcı, 6 kontrol.** 58 mm için 32, 80 mm için 48 sütun örnek profil olarak seçilir. Gerçek genişlik cihaz ve yazı tipine bağlıdır. Her profil için simülatörün aldığı baytlar karşılaştırılır. Türkçe CP857 karakterleri, satır sarma, QR saklama ve basma komutları, kesim komutu ve çekmece açılmaması doğrulanır. Kâğıt bitti ve kapak açık durumlarında yalnız durum sorgusu gitmelidir.
- **Kart terminali, 3 kontrol.** 23 TL ödeme ve 1 TL bahşişte zaman aşımı sonrası iki durum sorgusu ile onay alınır. Aynı ödeme kimliği tekrar kullanıldığında ikinci çekim oluşmamalıdır. Süresi geçen banka QR’ı reddedilir. İade zaman aşımında otomatik tekrar yapılmaz. Deneme sürücüsünde kesin ret bir kez tekrarlanır.
- **ÖKC ve iadeler, 4 kontrol.** Yüzde 10 ve yüzde 20 KDV içeren toplam 23 TL üç parçaya bölünür. Her kalemin tutarı ve toplam 3 TL vergi korunmalıdır. Bir kuruş eksik ödeme reddedilir. Meşgul, eşleşmemiş veya kısmi belge durumunda iade kilidi, bekleyen iade ve kalan tahsilat sınırı kontrol edilir. 2 TL iadeden sonra Z toplamı 21 TL olmalı ve bir kuruşluk fark saptanmalıdır.

## Fiziksel kabul için kalanlar

Üretici onaylı test ortamı ve deneme cihazları kullanın. Sonuçlara cihaz modeli, yazılım sürümü ve tarih ekleyin. Gerçek müşteri veya kart bilgisi kaydetmeyin.

1. Her iki rulo genişliğinde Türkçe karakterler, gerçek QR taraması, kesici, USB ve ağ baskısı, kapak ve kâğıt sensörleri denensin. Kâğıt değişiminden sonra tek nüsha çıktığı doğrulansın.
2. Banka test terminalinde geciken onay, bağlantı kesintisi, aynı ödeme kimliğiyle mutabakat ve iade sonuçları banka kayıtlarıyla karşılaştırılsın.
3. Üretici test ÖKC’sinde bölüm ve vergi eşlemesi, kısmi ödeme, satış, iade ve gün sonu raporu cihaz belgeleriyle karşılaştırılsın.
