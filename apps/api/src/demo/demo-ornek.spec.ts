import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

import { MENU } from './demo-data';
import { drawProduct } from './demo-ornek-gorsel';
import { ORNEK_PRODUCTS, RECIPES } from './demo-ornek-mal';

describe('Örnek işletme verisi', () => {
  it('menüdeki her ürünün reçetesi var ve malzemeleri stok kartlarında', () => {
    expect(Object.keys(RECIPES).sort()).toEqual(MENU.map((m) => m.code).sort());
    const stock = readFileSync(join(__dirname, 'demo-stock.ts'), 'utf8');
    const extra = new Set(ORNEK_PRODUCTS.map((p) => p.name));
    for (const lines of Object.values(RECIPES))
      for (const [name, quantity] of lines) {
        expect(quantity).toBeGreaterThan(0);
        expect(extra.has(name) || stock.includes(`name: '${name}'`) ? '' : name).toBe('');
      }
  });

  it('menüdeki her ürün için yüklenebilir bir WebP çizilir', async () => {
    for (const name of [...MENU.map((m) => m.name), 'Öğle Menüsü']) {
      const image = await drawProduct(name);
      expect(image ? '' : name).toBe('');
      expect(await sharp(image!).metadata()).toMatchObject({ format: 'webp', width: 640, height: 640 });
      expect(image!.length).toBeLessThan(2 * 1024 * 1024);
    }
    expect(await drawProduct('Menüde olmayan')).toBeNull();
  });
});
