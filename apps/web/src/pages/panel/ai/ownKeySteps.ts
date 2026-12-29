/**
 * Sağlayıcıdan anahtar alma adımları. Düğme adları sağlayıcının İngilizce
 * ekranındaki gibidir. Kaynak: sağlayıcıların yardım sayfaları, 29 Aralık 2026.
 */
import { tx } from '../../../i18n';

const SAVE = tx('Anahtarı bu karttaki kutuya yapıştırıp "Kaydet ve sına" düğmesine basın. Çalışmazsa nedeni burada yazar.');

export const OWN_KEY_STEPS: Record<string, readonly string[]> = {
  claude: [
    tx('"Anahtar al" bağlantısıyla Claude Console\'u açın; hesabınız yoksa e-postanızla oluşturun. Claude sohbet aboneliği burada geçmez, API ayrı ödenir.'),
    tx('Billing sayfasında "Buy credits" düğmesiyle kredi alın. Kredi bir yıl geçerlidir ve iade edilmez; ilk seferde küçük bir tutar yeter.'),
    tx('API keys sayfasında "Create key" düğmesine basın, ad verin ve anahtarı hemen kopyalayın. Anahtar yalnız bir kez gösterilir.'),
    SAVE,
  ],
  openai: [
    tx('"Anahtar al" bağlantısıyla OpenAI Platform\'u açın; hesabınız yoksa oluşturun. ChatGPT aboneliği burada geçmez, API ayrı ödenir.'),
    tx('Billing sayfasında "Add payment details" ile kart ekleyip en az 5 dolar kredi alın. "Use auto-reload" açık gelir; kendiliğinden ödeme istemiyorsanız kapatın.'),
    tx('API keys sayfasında "Create new secret key" düğmesine basın ve anahtarı hemen kopyalayın.'),
    SAVE,
  ],
  xai: [
    tx('"Anahtar al" bağlantısıyla xAI Console\'u açın; hesabınız yoksa oluşturun.'),
    tx('Hesaba kredi yükleyin; kredi olmadan anahtar çalışmaz.'),
    tx('API Keys sayfasında yeni bir anahtar oluşturun ve hemen kopyalayın.'),
    SAVE,
  ],
  gemini: [
    tx('"Anahtar al" bağlantısıyla Google AI Studio\'yu açın ve Google hesabınızla girin.'),
    tx('API keys sayfasında projenizin yanındaki "Set up billing" ile ödeme hesabı bağlayın. İşletme verisi için ücretli kullanımı seçin: ücretli kullanımda yazdıklarınız Google\'ın ürün geliştirmesine girmez.'),
    tx('Aynı sayfada "Create API key" düğmesine basın ve anahtarı kopyalayın.'),
    SAVE,
  ],
};
