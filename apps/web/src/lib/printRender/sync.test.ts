import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { normalizePrintSettings } from './print-settings';

const FILES = ['print-types', 'print-settings', 'receipt-blocks', 'money-unit', 'report-words', 'receipt-render'];
const api = join(__dirname, '../../../../api/src/pos/printing');

describe('fiş çizimi kopyası', () => {
  it('çevrimdışıyken de ayar adını hata iletisine ekler', () => {
    expect(() => normalizePrintSettings({ geçersiz: true })).toThrow('Bilinmeyen ayar: geçersiz.');
  });

  it.skipIf(!existsSync(api))('sunucudaki kaynakla birebir aynı', () => {
    const msg = readFileSync(join(__dirname, '../../i18n/msg.ts'), 'utf8').split('\n').slice(1).join('\n');
    expect(msg, 'node apps/web/scripts/sync-print-render.mjs').toBe(readFileSync(join(api, '../../i18n/msg.ts'), 'utf8'));
    for (const name of FILES) {
      const copy = readFileSync(join(__dirname, `${name}.ts`), 'utf8').split('\n').slice(2).join('\n');
      expect(copy, `${name}.ts eskimiş: node apps/web/scripts/sync-print-render.mjs`).toBe(readFileSync(join(api, `${name}.ts`), 'utf8'));
    }
  });
});
