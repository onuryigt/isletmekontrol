// Panel dili: es sözlüğü, "kurulum-yapay-zeka" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  'Deneme süresince ücretsizdir. Abone olurken tutarsanız şube başına aylık {tutar} + KDV.': 'Gratis durante la prueba. Si lo mantiene al suscribirse: {tutar} + IVA por sucursal al mes.',
  'Menü fotoğrafından ürün taslağı çıkarır, satış ve stok sorularınızı yanıtlar.': 'Crea borradores de productos desde una foto del menú y responde a sus preguntas sobre ventas y existencias.',
  'Şimdilik istemiyorum': 'Ahora no',
  'Yapay zekâ açıldı.': 'La IA está activada.',
  'Yapay zekâ kapalı kaldı. İsterseniz Modüller sayfasından açarsınız.': 'La IA sigue desactivada. Puede activarla en la página Módulos.',
  'Yapay zekâ kullanmak ister misiniz?': '¿Quiere usar la IA?',
  'Yapay zekâyı aç': 'Activar la IA',
};

export default dict;
