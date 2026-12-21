import { t } from '../i18n';
/**
 * Code 128 barkodu (B kümesi; yalnız rakamdan oluşan çift uzunluklu kodlarda
 * daha kısa olan C kümesi). Çıktı, çizgi ve boşluk genişliklerinin dizisidir
 * (modül cinsinden, siyah çizgiyle başlar); sessiz bölge çizen bileşene aittir.
 */
const PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];
const START_B = 104;
const START_C = 105;
const STOP = 106;

/** Kodun sembol değerleri (başlangıç, veri, sağlama; bitiş hariç). */
export function code128Values(text: string): number[] {
  if (!text) throw new Error(t('Boş kod çizilemez.'));
  const digits = /^\d+$/.test(text) && text.length % 2 === 0 && text.length >= 4;
  const values = digits
    ? [START_C, ...text.match(/\d\d/g)!.map(Number)]
    : [START_B, ...[...text].map((ch) => {
      const c = ch.charCodeAt(0);
      if (c < 32 || c > 126) throw new Error(t('Barkodda yalnız ASCII harf, rakam ve işaret kullanılabilir.'));
      return c - 32;
    })];
  const check = values.reduce((sum, v, i) => sum + v * (i || 1), 0) % 103;
  return [...values, check];
}

/** Çizgi/boşluk genişlikleri (modül). */
export function code128Widths(text: string): number[] {
  return [...code128Values(text), STOP].flatMap((v) => [...PATTERNS[v]].map(Number));
}
