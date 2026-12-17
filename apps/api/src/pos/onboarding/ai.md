# Menü taslağı ve ürün fotoğrafı

Bu pilot şube yöneticisine taslak döndürür. Menüyü kaydetmez, fiş ve sipariş üretmez. Fiyat, içerik, porsiyon ve görsel mağaza sorumlusu tarafından gözden geçirilmelidir. Eksik fiyatlar boş kalır.

## Sunucu

- `POS_ONBOARDING_OPENAI_KEY` yalnız API sunucusunun gizli değişkeninde tutulur. Ayrı proje anahtarı ve sağlayıcı tarafında harcama sınırı kullanın.
- `POS_ONBOARDING_AI_BRANCHES` virgülle ayrılmış izinli şube UUID’lerini içerir. İzin listesi veya anahtar yoksa özellik kapalı kalır. Şube için `POS_MANAGE` gerekir.
- Bu pilot, asistanın kredi hesabından bağımsızdır. İzinli şubede saatte 12 menü ve 30 görsel isteği, kullanıcı başına dakikada 4 menü ve 6 görsel isteği sınırı vardır. Başarısız sağlayıcı istekleri de sayılır. Bellek sayacı süreç yeniden başlayınca sıfırlanır. Birden çok sunucuda paylaşılan sayaç gerekir. Üretimde hız sınırlarını devre dışı bırakmayın.
- OpenAI Responses ile gpt-4.1-mini ve Image Edits ile gpt-image-1.5 kullanılır. Proje her iki modele de erişebilmelidir. Ağ geçidinin gövde ve zaman sınırlarını kontrol edin. Uygulama istekleri 75 ve 120 saniyede sonlandırır. Zaman aşımı ücret oluşmadığını göstermez. Otomatik tekrar yoktur.

## İstekler

Kök yol `/pos/onboarding/:branchId/ai`. Sunucunun genel API öneki ayrıca eklenir.

- `GET` yalnızca şube için yapılandırma durumunu döndürür. Sağlayıcıya istek yapmaz.
- `POST /extract` için `{"consent":true,"text":"Kaşarlı pide 125,50 TL"}` veya `images` alanında en fazla dört JPEG veya PNG data URL gönderilir. Her görsel en çok 2 MiB, metin en çok 30.000 karakterdir. Yanıt `items` ve `warnings` dizilerini içerir. Satırda `name`, `category`, `description`, `price` vardır. Fiyat tamsayı kuruş veya `null` olur.
- `POST /style` için `consent` değeri true, `name` ürün adı, `image` JPEG veya PNG data URL ve `style` değeri studio, natural ya da dark olmalıdır. Yanıt `image` alanında JPEG data URL içerir.

## Bilgi güvenliği

Her işlemden önce işletmenin aktarım iznini doğrulayın. Onaylı menü metni, görsel ve ürün adı ilgili işleme göre OpenAI’a gönderilir. Kişisel veri, konum içeren fotoğraf üstverisi, hesap bilgisi ve sır göndermeyin. Görselleri göndermeden önce üstverisiz olarak yeniden kaydedin. Responses saklama seçeneği kapalıdır. Sağlayıcının veri işleme ve saklama koşullarını ayrıca inceleyin. İstek gövdelerini vekil sunucu kayıtlarına dahil etmeyin. Testler sağlayıcı ve veritabanını taklit eder.

[Responses](https://platform.openai.com/docs/api-reference/responses/create) · [Görsel düzenleme](https://platform.openai.com/docs/api-reference/images/createEdit)
