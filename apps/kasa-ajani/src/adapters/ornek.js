// Örnek adaptör: gerçek kasa olmadan kurulumu denemek için örnek fiş üretir.
// Fiş kimlikleri "ornek-" ile başlar; panelde kolayca ayırt edilir. Varsayılan olarak
// gönderimler kuru denemedir (?dryRun=1): panel doğrular, olay günlüğüne "Deneme" yazar,
// satış kaydı oluşmaz.
import { randomBytes } from 'node:crypto';

const PRODUCTS = [
  { name: 'Çay', unitPrice: 25, category: 'İçecek', taxRate: 10 },
  { name: 'Türk kahvesi', unitPrice: 60, category: 'İçecek', taxRate: 10 },
  { name: 'Tost', unitPrice: 90, category: 'Yiyecek', taxRate: 10 },
  { name: 'Su', unitPrice: 15, category: 'İçecek', taxRate: 10 },
];

/** Belirli bir an için örnek fiş. */
export function sampleSale(at, seed = randomBytes(4).toString('hex')) {
  const count = 1 + (parseInt(seed.slice(0, 2), 16) % 3);
  const items = Array.from({ length: count }, (_, i) => {
    const p = PRODUCTS[(parseInt(seed.slice(2 + i, 4 + i) || '0', 16) + i) % PRODUCTS.length];
    return { ...p, quantity: 1 };
  });
  const total = items.reduce((a, i) => a + i.unitPrice * i.quantity, 0);
  return {
    externalId: `ornek-${at.getTime()}-${seed}`,
    soldAt: at.toISOString(),
    total,
    items,
    payments: [{ method: parseInt(seed.slice(-1), 16) % 2 ? 'Nakit' : 'Kredi Kartı', amount: total }],
  };
}

export function createOrnekAdapter(cfg, _state, { now = () => Date.now() } = {}) {
  return {
    name: 'ornek',
    describe: () => ({ fisPerTur: cfg.ornek.fisPerTur }),

    async read(enqueue) {
      const t = now();
      const sales = Array.from({ length: cfg.ornek.fisPerTur }, (_, i) => sampleSale(new Date(t - i * 1000)));
      enqueue({ endpoint: '', body: { sales }, kaynak: 'ornek', dryRun: !cfg.ornek.gercek });
      return { files: 0, sales: sales.length };
    },

    /** Geçmiş aktarma: aralıktaki her gün öğlen için birkaç örnek fiş. */
    async history(from, to, enqueue) {
      let days = 0;
      for (let d = new Date(from); d <= to; d = new Date(d.getTime() + 86_400_000)) {
        const noon = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 9, 0, 0));
        const sales = Array.from({ length: cfg.ornek.fisPerTur }, (_, i) => sampleSale(new Date(noon.getTime() + i * 600_000), `${days}${i}`.padStart(8, '0')));
        enqueue({ endpoint: '', body: { sales }, kaynak: `ornek-gecmis-${noon.toISOString().slice(0, 10)}`, dryRun: !cfg.ornek.gercek });
        days++;
      }
      return { files: 0, days };
    },
  };
}
