// Sunucudaki apps/api/src/pos/printing/money-unit.ts dosyasının birebir kopyası. Elle değiştirmeyin:
// sunucudaki dosyayı değiştirip `node apps/web/scripts/sync-print-render.mjs` çalıştırın.
/**
 * Para biriminin yazısı. Fiş çizimi kasada çevrimdışı da çalıştığı için bu dosya
 * hiçbir sunucu paketine bağlanmaz (`apps/web/scripts/sync-print-render.mjs`).
 */

/** Yazılarda tutarın arkasına gelen birim: lira 'TL', diğerleri kodun kendisi. */
export const moneyUnit = (code: string | null | undefined): string => (!code || code === 'TRY' ? 'TL' : code);

const SIGN: Record<string, string> = { TRY: '₺', EUR: '€', USD: '$', GBP: '£' };

/** Birim işaretiyle tutar: "₺1.234,50", "-€0,50"; işareti olmayan birim arkaya koduyla yazılır. `text` eksisiz tutardır. */
export function withSign(text: string, negative: boolean, currency: string | null | undefined): string {
  const code = (currency ?? '').trim().toUpperCase() || 'TRY';
  return `${negative ? '-' : ''}${SIGN[code] ? SIGN[code] + text : `${text} ${code}`}`;
}
