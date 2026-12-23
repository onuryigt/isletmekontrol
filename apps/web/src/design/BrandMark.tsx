import { brandColors } from './tokens';

/**
 * Roof POS işareti: çatı ve altında fiş. Çatı bulunduğu yerin yazı rengini
 * alır (açıkta mürekkep, koyuda beyaz), fiş safrandır. 48 pikselden küçükte
 * dişleri seyrek küçük çizim kullanılır. Ürün adının yanında kutusuz durur.
 */
export function BrandMark({ size = 32 }: { size?: number }) {
  const small = size < 48;
  return (
    <svg width={size} height={size} viewBox={small ? '0 0 24 24' : '0 0 64 64'} aria-hidden="true" focusable="false" style={{ display: 'block', flexShrink: 0 }}>
      <path fill="currentColor" d={small ? 'M2 8L23 1L23 5L2 12Z' : 'M5 20L59 2L59 13L5 31Z'} />
      <path fill={brandColors.saffron} d={small
        ? 'M5 13.5L20 8.5L20 20L17.5 23L15 20L12.5 23L10 20L7.5 23L5 20Z'
        : 'M14 34L50 22L50 55L44 62L38 55L32 62L26 55L20 62L14 55Z'} />
    </svg>
  );
}
