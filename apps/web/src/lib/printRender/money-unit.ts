// Sunucudaki apps/api/src/pos/printing/money-unit.ts dosyasının birebir kopyası. Elle değiştirmeyin:
// sunucudaki dosyayı değiştirip `node apps/web/scripts/sync-print-render.mjs` çalıştırın.
/**
 * Para biriminin yazısı. Fiş çizimi kasada çevrimdışı da çalıştığı için bu dosya
 * hiçbir sunucu paketine bağlanmaz (`apps/web/scripts/sync-print-render.mjs`).
 */

/** Yazılarda tutarın arkasına gelen birim: lira 'TL', diğerleri kodun kendisi. */
export const moneyUnit = (code: string | null | undefined): string => (!code || code === 'TRY' ? 'TL' : code);
