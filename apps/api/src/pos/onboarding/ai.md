# Şube kurulum asistanı, menü taslağı ve ürün fotoğrafı

Bu pilot şube yöneticisine taslak döndürür. Menüyü kaydetmez, fiş ve sipariş üretmez. Fiyat, içerik, porsiyon ve görsel mağaza sorumlusu tarafından gözden geçirilmelidir. Eksik fiyatlar boş kalır.

## Firma paneli

Firma sahibi iki adımlı doğrulamayla `/yonetim/yapay-zeka` ekranına girer. Anahtarı yalnızca özel kurulumunuzda HTTPS üzerinden girin. Sağlayıcıyı etkinleştirin ve ayarları kaydedin. Ayrı bir şube listesi gerekmez. Kayıt sonrasında yalnızca son dört karakter görünür. Her sağlayıcı için ayrı anahtar kaydedilir. Bağlantı testi seçilen modelin bilgisini sorgular. Görsel üretimini veya faturalandırmayı sınamaz.

Anahtar AES-256-GCM ile saklanır. İlk kayıttan önce sunucuda ayrı, en az 32 karakterlik `POS_SECRET_KEY` tanımlayın ve güvenli yedekleyin. Aksi durumda şifreleme anahtarı `JWT_SECRET` üzerinden türetilir. Şifreleme sırrını değiştirirken kayıtlı bağlantıları yeniden şifreleyin. Sağlayıcı anahtarını tamamen iptal etmek için sağlayıcı panelinde de kaldırın.

## Özel sağlayıcılar

Platform yöneticisi **Sağlayıcı bağlantıları → Özel sağlayıcı ekle** ile en fazla beş ayrı hizmet tanımlar. Yerleşik bağlantılar bu sınıra dahil değildir. Her hizmet için benzersiz ad, sağlayıcının verdiği HTTPS temel adresi (örneğin `https://api.example.com/v1`) ve o hizmete özel 20–260 karakterlik Bearer anahtarı girilir. Anahtarı adrese eklemeyin. Adres değişince farklı bir anahtar gerekir.

1. Model eklerken hizmeti ve kurulum rehberi veya menü okuma işlemini seçin. Sağlayıcının verdiği model kimliğini, görünen adını ve kredi tutarını girin. Aynı işlemde bir kimlik bir kez kullanılabilir.
2. Önce bağlantı ve modeli kapalı kaydedip model bilgisini sınayın. Test, `GET /models/{model}` yanıtındaki kimliği denetler. Bu yolu sunmayan bir hizmette doğrulama yapılamaz. Modelin ücretini, görsel kabul ettiğini veya çıktı kalitesini doğrulamaz.
3. Hizmetin veri işleme koşullarını inceleyin. Kurulum rehberi ve menü okuma için `POST /chat/completions`, Bearer yetkilendirme, JSON nesnesi yanıtı ve fotoğraf okumak için ayrıca görsel girdi desteği gerekir. Modeli, bağlantıyı ve asistanı etkinleştirin. Önce örnek içerikle deneyin. Ürün görseli üretimi özel bağlantılarda desteklenmez.
4. Şube, sağlayıcı adını ve kredi tutarını görür. Özel tekliflerde GET ile dönen `providerRevision` POST gövdesine aynen eklenir. Ayar değiştiyse 409 ile işlem durur, yeniden onay alınır. İstek başka hizmete kendiliğinden aktarılmaz.
5. Kaldırma sırasında ilgili model seçenekleri de silinir. Önceden kesilen krediler ve kullanım kaydı korunur. Anahtarı sağlayıcı tarafında ayrıca iptal edin.

## Sunucu

- `POS_ONBOARDING_OPENAI_KEY` yalnız API sunucusunun gizli değişkeninde tutulur. Ayrı proje anahtarı ve sağlayıcı tarafında harcama sınırı kullanın.
- İlk panel kaydından önce ortam anahtarı için `POS_ONBOARDING_AI_ENABLED=true` gerekir. İlk panel kaydından sonra anahtar panelden yönetilir. Panelde silme veya kapatma eski ortam anahtarını yeniden etkinleştirmez.
- Hesabın deneme veya abonelik erişimi sürmeli ve yapay zekâ modülü açık olmalıdır. İlgili şubede `POS_MANAGE` ve ayrıca `AI_USE` veya `AI_MANAGE` gerekir.
- Asistanın ortak kredi bakiyesi ve kişi başı aylık sınırı kullanılır. Her şubede saatte 20 rehber, 12 menü ve 30 görsel isteği, kullanıcı başına dakikada 4 rehber, 4 menü ve 6 görsel isteği sınırı vardır. Başarısız sağlayıcı istekleri de hız sınırına dahildir. Bellek sayacı süreç yeniden başlayınca sıfırlanır. Birden çok sunucuda paylaşılan sayaç gerekir.
- Metin ve menü işlemlerinde firma panelinde açılmış OpenAI, Claude, Gemini veya uyumlu özel sağlayıcı modelleri, görsel düzenlemede `gpt-image-1.5:low`, `gpt-image-1.5:medium` veya `gpt-image-1.5:high` seçilir. Projenin seçilen modele erişimi olmalıdır. Ağ geçidinin gövde ve zaman sınırlarını kontrol edin. Uygulama istekleri 75 ve 120 saniyede sonlandırır. Zaman aşımı sağlayıcı ücreti oluşmadığını göstermez. Otomatik tekrar yoktur.

## İstekler

Kök yol `/pos/onboarding/:branchId/ai`. Sunucunun genel API öneki ayrıca eklenir.

- `GET` erişim durumunu (`enabled`, `reason`, `demo`), ayrılmış kredilerin düşüldüğü kullanılabilir bakiyeyi (`balance`), düşük bakiye uyarısını (`low`), dönemi (`period`), kalan kişisel krediyi (`memberRemaining`, sınır yoksa `null`), ayrılmış tutarı (`reserved`) ve güncel teklifleri (`models`) döndürür. Sağlayıcıya istek yapmaz.
- Tüm POST gövdelerinde `consent: true`, her işlem için benzersiz bir UUID olan `requestId`, teklifin `id` değeri olan `model` ve onaylanan toplam kredi tutarı `expectedCredits` zorunludur. Aynı kimlik tekrar kullanılamaz. Her işlem için ilgili `feature` teklifinin `credits` değerini kullanın. Menü okumada birim tutarı görsel sayısıyla çarpın. Yalnızca metin bir sayfadır. Fiyat değişirse HTTP 409 döner. Güncel tutarı yeniden gösterip onay alın.
- `POST /guide` isteğine isteğe bağlı `question` eklenebilir. En çok 400 karakter alır. Yanıtta `steps` listesi bir ila üç kontrol kodu içerir. `guidance` alanında bu adımlara uygun Türkçe yönergeler yer alır. Şube ayarlarına yazılmaz.
- `POST /guide` isteğine isteğe bağlı `step` (kurulum sihirbazının adımı) eklenebilir; o adımın kontrolleri önce gelir.
- `POST /tables` için `description` alanında bölüm ve masa sayıları yazılır (3–400 karakter). Yanıt `areas` dizisidir: `name`, `count`, `check`. Rehberle aynı teklif, kredi ve saatlik sınırı kullanır. Kayıt yapmaz.
- `POST /extract` için `text` alanında menü metni veya `images` alanında en fazla dört JPEG veya PNG data URL gönderilir. Her görsel en çok 2 MiB, metin en çok 30.000 karakterdir. Yanıt `items` ve `warnings` dizilerini içerir. Satırda `name`, `category`, `description`, `price` vardır. Fiyat tamsayı kuruş veya `null` olur.
- `POST /style` için `name` ürün adı, `image` JPEG veya PNG data URL ve `style` değeri studio, natural ya da dark olmalıdır. Yanıt `image` alanında JPEG data URL içerir.

Sunucu hesap ve fiyat denetimlerinden sonra krediyi ayırır. Sağlayıcı çağrısı veritabanı işlemi kapandıktan sonra başlar. Çıktı doğrulanınca harcama kesinleşir. Sağlayıcı hatasında ayrılan kredi serbest bırakılır. Sunucu kesintisiyle açık kalan rezervasyonlar on dakika sonra geçerliliğini yitirir.

### Yerel deneme

Yalnızca `NODE_ENV=development`, `POS_DEMO=local` ve `POS_FIRMA_DEMO=1` birlikte ayarlıysa `demo: true` döner. Bu kipte sağlayıcıya veri aktarılmaz. Rehber yerel kontrol listesinden öneri verir. Menü okuma her zaman aynı örnek pide ve ayran satırlarını gösterir. Fotoğraf düzenleme kapalıdır. Deneme hesabının kredi kayıtları çalışır.

## Bilgi güvenliği

Rehber sunucudaki güncel kurulum listesinden yalnızca izinli kontrol kodlarını ve durumlarını seçer. Bu özet ve varsa soru seçilen sağlayıcıya iletilir. Şube kimliği, başlıklar, sayılar ve ayrıntılar özete dahil edilmez. Her soru bağımsızdır. Soruda kişisel bilgi veya sır paylaşmayın. Filtreler sık rastlanan telefon, bağlantı ve kod biçimlerini engeller ancak her türlü hassas içeriği tanıyamaz. Model yalnızca adımları sıralar. Sistem geçerli kontrol kodlarını doğrular ve yönergeleri onaylı yerel metinlerden seçer. Soru yoksa eksik zorunlu adımlar önce gelir. Öneriler cihaz kontrolü yapmaz ve canlıya geçiş onayı vermez.

Her işlemden önce işletmenin aktarım iznini doğrulayın. Onaylı menü metni, görsel ve ürün adı ilgili işleme göre seçilen sağlayıcıya gönderilir. Kişisel veri, konum içeren fotoğraf üstverisi, hesap bilgisi ve sır göndermeyin. Görselleri göndermeden önce üstverisiz olarak yeniden kaydedin. OpenAI Responses saklama seçeneği kapalıdır. Sağlayıcının veri işleme ve saklama koşullarını ayrıca inceleyin. İstek gövdelerini vekil sunucu kayıtlarına dahil etmeyin. Testler sağlayıcı ve veritabanını taklit eder.

[Responses](https://platform.openai.com/docs/api-reference/responses/create) · [Görsel düzenleme](https://platform.openai.com/docs/api-reference/images/createEdit)

## Dönem kullanımını inceleme

Firma panelinde ilgili hesabın yapay zekâ kredilerini açın. Kurulum asistanı kullanımı bölümünde şube ve sağlayıcı seçerek işlem adedini ve kesinleşen kredi toplamını inceleyin. Bekleyen ve başarısız istekler bu toplama katılmaz. Tutarlar uygulama içi kredi cinsindendir. Sağlayıcıdan gelen para birimli faturalar ayrıca mutabakat gerektirir.

Yeni işlemlerde kredi ayrılırken şube ve sağlayıcı adları ile özel bağlantının ayar sürümü kaydedilir. Bağlantı silinse veya değişse bile geçmiş satırlar korunur. Eski kayıtlarda bulunmayan adlar için bugünkü ayarlar üzerinden tahmin yapılmaz. Bağlantı adresleri, API anahtarları ve gönderilen içerik kullanım raporunda saklanmaz.
