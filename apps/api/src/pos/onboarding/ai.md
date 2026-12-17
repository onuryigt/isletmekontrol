# Şube kurulum asistanı, menü taslağı ve ürün fotoğrafı

Bu pilot şube yöneticisine taslak döndürür. Menüyü kaydetmez, fiş ve sipariş üretmez. Fiyat, içerik, porsiyon ve görsel mağaza sorumlusu tarafından gözden geçirilmelidir. Eksik fiyatlar boş kalır.

## Firma paneli

Firma sahibi iki adımlı doğrulamayla `/yonetim/yapay-zeka` ekranına girer. Anahtarı yalnızca özel kurulumunuzda HTTPS üzerinden girin. İzin verilen şubeleri seçin, erişimi açın ve ayarları kaydedin. Kayıt sonrasında yalnızca son dört karakter görünür. Bağlantı testi yalnızca gpt-4.1-mini model bilgisini sorgular. Görsel üretimini veya faturalandırmayı sınamaz.

Anahtar AES-256-GCM ile saklanır. İlk kayıttan önce sunucuda ayrı, en az 32 karakterlik `POS_SECRET_KEY` tanımlayın ve güvenli yedekleyin. Aksi durumda şifreleme anahtarı `JWT_SECRET` üzerinden türetilir. Şifreleme sırrını değiştirirken kayıtlı bağlantıları yeniden şifreleyin. Sağlayıcı anahtarını tamamen iptal etmek için sağlayıcı panelinde de kaldırın.

## Sunucu

- `POS_ONBOARDING_OPENAI_KEY` yalnız API sunucusunun gizli değişkeninde tutulur. Ayrı proje anahtarı ve sağlayıcı tarafında harcama sınırı kullanın.
- `POS_ONBOARDING_AI_BRANCHES` virgülle ayrılmış izinli şube UUID’lerini içerir. Platform ayarlarında yönetilen şubeler için sunucuda saklanan anahtar kullanılır. İlk panel kaydından önce ortam değişkenleri geçerlidir. İlk kayıtta panel yönetimine geçilir. Panelde silme veya kapatma eski ortam anahtarını yeniden etkinleştirmez. Şube için `POS_MANAGE` gerekir.
- Bu pilot, asistanın kredi hesabından bağımsızdır. İzinli şubede saatte 20 rehber, 12 menü ve 30 görsel isteği, kullanıcı başına dakikada 4 rehber, 4 menü ve 6 görsel isteği sınırı vardır. Başarısız sağlayıcı istekleri de sayılır. Bellek sayacı süreç yeniden başlayınca sıfırlanır. Birden çok sunucuda paylaşılan sayaç gerekir. Üretimde hız sınırlarını devre dışı bırakmayın.
- OpenAI Responses ile gpt-4.1-mini ve Image Edits ile gpt-image-1.5 kullanılır. Proje her iki modele de erişebilmelidir. Ağ geçidinin gövde ve zaman sınırlarını kontrol edin. Uygulama istekleri 75 ve 120 saniyede sonlandırır. Zaman aşımı ücret oluşmadığını göstermez. Otomatik tekrar yoktur.

## İstekler

Kök yol `/pos/onboarding/:branchId/ai`. Sunucunun genel API öneki ayrıca eklenir.

- `GET` yalnızca şube için yapılandırma durumunu döndürür. Sağlayıcıya istek yapmaz.
- `POST /guide` için `{"consent":true,"question":"Arayan kimliğini nasıl denerim?"}` örneğini kullanın. Soru isteğe bağlıdır ve en çok 400 karakter alır. Yanıtta `steps` listesi bir ila üç kontrol kodu içerir. `guidance` alanında bu adımlara uygun Türkçe yönergeler yer alır. Şube ayarlarına yazılmaz.
- `POST /extract` için `{"consent":true,"text":"Kaşarlı pide 125,50 TL"}` veya `images` alanında en fazla dört JPEG veya PNG data URL gönderilir. Her görsel en çok 2 MiB, metin en çok 30.000 karakterdir. Yanıt `items` ve `warnings` dizilerini içerir. Satırda `name`, `category`, `description`, `price` vardır. Fiyat tamsayı kuruş veya `null` olur.
- `POST /style` için `consent` değeri true, `name` ürün adı, `image` JPEG veya PNG data URL ve `style` değeri studio, natural ya da dark olmalıdır. Yanıt `image` alanında JPEG data URL içerir.

## Bilgi güvenliği

Rehber sunucudaki güncel kurulum listesinden yalnızca izinli kontrol kodlarını ve durumlarını seçer. Bu özet ve varsa soru OpenAI’a iletilir. Şube kimliği, başlıklar, sayılar ve ayrıntılar özete dahil edilmez. Her soru bağımsızdır. Soruda kişisel bilgi veya sır paylaşmayın. Filtreler sık rastlanan telefon, bağlantı ve kod biçimlerini engeller ancak her türlü hassas içeriği tanıyamaz. Model yalnızca adımları sıralar. Sistem geçerli kontrol kodlarını doğrular ve yönergeleri onaylı yerel metinlerden seçer. Soru yoksa eksik zorunlu adımlar önce gelir. Öneriler cihaz kontrolü yapmaz ve canlıya geçiş onayı vermez.

Her işlemden önce işletmenin aktarım iznini doğrulayın. Onaylı menü metni, görsel ve ürün adı ilgili işleme göre OpenAI’a gönderilir. Kişisel veri, konum içeren fotoğraf üstverisi, hesap bilgisi ve sır göndermeyin. Görselleri göndermeden önce üstverisiz olarak yeniden kaydedin. Responses saklama seçeneği kapalıdır. Sağlayıcının veri işleme ve saklama koşullarını ayrıca inceleyin. İstek gövdelerini vekil sunucu kayıtlarına dahil etmeyin. Testler sağlayıcı ve veritabanını taklit eder.

[Responses](https://platform.openai.com/docs/api-reference/responses/create) · [Görsel düzenleme](https://platform.openai.com/docs/api-reference/images/createEdit)
