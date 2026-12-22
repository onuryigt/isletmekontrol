// Kasada ve sunucuda aynı kuruş hesabı. --check dosya yazmadan farkı bildirir.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const source = new URL('../../api/src/pos/', import.meta.url);
const dest = new URL('../src/lib/posPricing/', import.meta.url);
const check = process.argv.includes('--check');
if (!check) mkdirSync(dest, { recursive: true });
for (const name of ['money.ts', 'pricing.ts', 'promotions.ts']) {
  const path = new URL(name, dest);
  const value = '// Kaynak apps/api/src/pos/' + name + '. Güncellemek için node apps/web/scripts/sync-pricing.mjs\n'
    + readFileSync(new URL(name, source), 'utf8');
  if (!check) writeFileSync(path, value);
  else if (readFileSync(path, 'utf8') !== value) {
    console.error('Fiyat hesabı güncel değil', fileURLToPath(path));
    process.exitCode = 1;
  }
}
