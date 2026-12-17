# 07 · Veri ve yapay zekâ direktörlüğü

**Direktörün görevi** yeni bir işletmenin doğrulanmış menü ve doğru raporlarla açılma süresini azaltmak. Model seçimi, hesap güvenliği, ürün doğruluğu ve maliyetin her biri için ölçülebilir kabul şartı belirler. Hiçbir modelin kasa, banka veya fiyat listesinde kendi kararıyla işlem yapma yetkisi yoktur.

## Alt birimlerin görevleri

| Birim ve sorumlu | Karar alanı ve teslim | Hangi durumda durur |
|---|---|---|
| Kurulum deneyimi yöneticisi | Eksik adımları sıralar, manuel yol ve taslağın karşılaştırmasını tasarlar. İlk satışa kadar engel listesini çıkarır. | Yanlış şubeye ait bağlam, eksik zorunlu adım veya gerçek ödeme riski |
| Menü tanıma ekibi | Fotoğraf, metin ve izinli QR menü kaynaklarını alanlara ayırır. Ürün, seçenek, porsiyon ve para birimini kaynak bölgesiyle eşleştirir. | Belirsiz fiyat, birden çok olası porsiyon, güvenilmeyen dış bağlantı |
| Görsel stüdyo | Arka plan, marka şablonu, renk, kadraj, POS ve QR için uygun çıktı boyutları. Orijinali ve türevi ayırır. | Üründe olmayan içerik veya yanıltıcı porsiyon, doğrulanmamış kullanım hakkı |
| Model ve sağlayıcı mühendisliği | İşlev başına model kataloğu, sürüm, zaman aşımı, kota, geri çekme ve test hesapları. Aynı örneklemde yeni ve eski modeli karşılaştırır. | Onaysız sağlayıcı, veri bölgesi veya fiyat değişimi |
| Veri mühendisliği | Satış, iade, indirim, stok, vardiya ve teslimat olaylarının sözlüğünü yönetir. Yineleme, geç gelen olay ve geçmiş düzeltme kurallarını yayımlar. | Gün sonu toplamı ile rapor farkı, mükerrer olay |
| Analitik ürünler | Şube sahibinin ciro görünümü, karşılaştırılabilir mağaza grupları ve uyarılar. Her cevabın kaynak raporunu ve iş gününü gösterir. | Filtreler veya iş günü tanımları uyuşmuyor |
| Model kalite ve güvenliği | Yetki kaybı, yanıltıcı belge, görsel içindeki talimat, bozuk dosya ve kişisel veri test kütüphanesi. Bağımsız kaliteye örnekleri teslim eder. | Veri sınırı ihlali, yanlış alerjen veya kullanıcı onayını atlama |
| Kullanım ve maliyet yöneticisi | Hesap ve kişi sınırlarını, rezervasyonu, sağlayıcı maliyetini ve ticari kredi hareketlerini ayrı izler. | Bir isteğe iki kesinti, eksi bakiye, açıklanamayan maliyet |

## Ürünün karar noktaları

1. **İzin.** Hesap ve şube sunucuda doğrulanır. Garson menü düzenleme hakkı kazanmaz. Sağlayıcı anahtarını merkez yönetir. Şube, paket kapsamında izinli modellerden seçim yapar. Model fiyatını değiştiren kişi aynı değişikliği mali yönden tek başına onaylamaz.
2. **Kaynak.** İşletmeden yetkili olduğu içeriği isteriz. Kişi, adres, telefon, hesap veya kart bilgisi içeren alanları gönderimden önce ayıklamak gerekir. QR adresi metin olarak kaydedildi diye sunucunun bu adresi otomatik açmasına izin verilmez. Erişimi doğrulanamayan kaynakta dosya yükleme yolu sunulur.
3. **Teklif.** Model, sayfa adedi ve toplam kredi açıkça gösterilir. İki görsel seçilirse hesap görüntü başınadır. Kullanıcı görevi veya modeli değiştirince eski onay düşer. Teklif ile geçerli tarife farklıysa kesinti yapılmadan yeni fiyat gösterilir.
4. **Üretim.** Sağlayıcı isteği sırasında veri tabanı kilidi açık tutulmaz. Zaman aşımında yeni bir istek kendiliğinden oluşturulmaz. Başarılı sağlayıcı cevabı da şema ve içerik denetiminden geçer. Belirsiz fiyat boş kalır.
5. **İnsan denetimi.** Kaynak ile taslak yan yana görülmeli. İsim benzerliği tek başına ürün birleştirme gerekçesi değildir. Yeni, güncellenecek, atlanacak ve inceleme bekleyen satırlar ayrılır. Kullanıcı açıkça seçmediği şubelerde yayın yapılmaz.
6. **Yayın ve düzeltme.** POS ve QR menünün hangi sürümü kullandığı kaydedilmeli. Şubeye özel fiyat ve stok durumuna dokunmadan görsel geri alınabilmeli. Satılmış fişin tutarı sonradan yapılan menü düzeltmesiyle değişmez.

## Örnek karar dosyası · Karaali

Fotoğrafta “Kaşarlı pide 220,50” ve alt satırda “1,5 porsiyon 310” yazıyor. Asistan ikinci fiyatı ikinci bir ürünmüş gibi eklerse işlem incelemeye düşmeli. Birim sorumlusu iki porsiyonun ürün kümesine bağlandığını, ilk fiyatın 22.050 kuruş olduğunu, 310 TL'nin 31.000 kuruş olduğunu ve açıklamadaki içeriğin kaynağa uyduğunu kontrol eder. Fiyatı okunamayan ayrana sıfır bedel atanmaz. Ürün sahibinin onayından sonra tek şubede örnek fiş ve QR görünümü karşılaştırılır.

**Kabul kaydı** kaynak kimliği, şube, alan bazında düzeltmeler, model sürümü, hesaplanan kredi, onaylayan kullanıcı, oluşturulan ürün kimlikleri ve yayın sonucu içerir. Raporlama için tam görseli veya soru metnini uygulama günlüğüne kopyalamak gerekmez.

## Veri sözlüğü ve işletme sahibi raporları

| Soru | Yetkili kaynak | Yanlış yorumu önleyen kontrol |
|---|---|---|
| Bugünkü net satış ne kadar? | İlgili şubenin satış raporu | Takvim günü ile işletmenin kapanış saati ayrılır. İade ve ciro dışı kalemler gösterilir. |
| Dün neden daha düşüktü? | Aynı saat aralığında karşılaştırılabilir iki dönem | Kapalı şubeler, eksik eşitleme ve kanal değişikliği belirtilir. Nedensellik iddiası kurulmaz. |
| Hangi üründe kayıp var? | Reçete, sayım, alış ve satış | Gram ve adet dönüşümü, yarım porsiyon ve zayi kaydı yoksa sonuç kesin gibi sunulmaz. |
| Hangi şube daha iyi? | Aynı para birimi, açık saat ve kanal kapsamı | Verisi geciken veya eksik şube sıralamaya sessizce dahil edilmez. |

## Ölçüm ve hesap verme

- **Fiyat doğruluğu** doğru ürün ve porsiyona bağlı, kuruşu doğru fiyat sayısı / kaynakta okunabilir tüm fiyatlar. Boş bırakma oranı ayrıca raporlanır. Pilot için onaylı fiyatlarda tek hata dahi düzeltme gerektirir.
- **Bağımsız kurulum oranı** destek müdahalesi olmadan örnek fiş ve menü kontrolünü geçen işletmeler / kuruluma başlayan işletmeler. Destek kaydı açmayan terkler de paydada tutulur.
- **Gerçek iş maliyeti** sağlayıcı faturası ile doğrulanmış gider / kullanıcıca kabul edilen taslak sayısı. Başarısız çağrılar giderden çıkarılmaz. Kullanıcıya kesilen kredi ayrı bir defterdir.
- **Yetki sızıntısı ve mükerrer kredi** olay bazında sıfır tolerans. Direktör ilgili modeli veya özelliği durdurur. Güvenlik hangi verinin etkilendiğini, finans hangi hareketin düzeltileceğini belirler. Otomatik fiyat veya bakiye düzeltmesi yapılmaz.

## Bugünkü kanıt ve geliştirme sırası

Kurulumda model seçimi, onay ve ortak cüzdan var. On dakika içinde sonuçlanmayan rezervasyon bırakılır. Genel rapor asistanındaki sağlayıcı seçenekleri sınırlıdır. Ürün görseli, menü ve öneri akışının gerçek sağlayıcıyla saha başarısı ayrıca ölçülmelidir. Referanslar `apps/api/src/pos/onboarding/ai.md`, `apps/api/src/ai/setup-wallet.md`, `apps/api/src/ai/tools.ts`, `apps/api/src/ai/provider.ts` ve `apps/api/test/setup-wallet.e2e-spec.ts`.

- **İlk 30 gün** izinli örnek menü seti, doğru fiyat ve porsiyon anahtarı, Türkçe karakterler, elle kurulum süresi, kredi hata senaryoları.
- **60 güne kadar** iki modelle kör karşılaştırma, maliyet üst sınırı, şube rolüne göre rapor testi, ağ kesilince taslak koruma ve elle devam.
- **90 güne kadar** izinli bir şubede kontrollü deneme, model değişikliğinde aynı veriyle gerileme, destek ekibine devredilebilir hata kılavuzu. Yanlış fiyat veya yetki ihlali kapanmadan genişleme yapılmaz.
