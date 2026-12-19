import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const FILES = ['print-types', 'print-settings', 'receipt-blocks', 'receipt-render'];
const api = join(__dirname, '../../../../api/src/pos/printing');

describe('fiş çizimi kopyası', () => {
  it.skipIf(!existsSync(api))('sunucudaki kaynakla birebir aynı', () => {
    for (const name of FILES) {
      const copy = readFileSync(join(__dirname, `${name}.ts`), 'utf8').split('\n').slice(2).join('\n');
      expect(copy, `${name}.ts eskimiş: node apps/web/scripts/sync-print-render.mjs`).toBe(readFileSync(join(api, `${name}.ts`), 'utf8'));
    }
  });
});
