// Fiş çiziminin sunucudaki kaynağını satış ekranına kopyalar (çevrimdışı basım aynı çıktıyı üretsin).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const FILES = ['print-types', 'print-settings', 'receipt-blocks', 'money-unit', 'report-words', 'receipt-render'];
export const header = (name) => `// Sunucudaki apps/api/src/pos/printing/${name}.ts dosyasının birebir kopyası. Elle değiştirmeyin:\n// sunucudaki dosyayı değiştirip \`node apps/web/scripts/sync-print-render.mjs\` çalıştırın.\n`;
for (const name of FILES) {
  writeFileSync(join(root, 'web/src/lib/printRender', `${name}.ts`), header(name) + readFileSync(join(root, 'api/src/pos/printing', `${name}.ts`), 'utf8'));
}
// Fiş doğrulama iletileri de çevrimdışı çalışır. Sunucu sözlüğü ve dosya sistemi bağımlılığı taşımaz.
writeFileSync(join(root, 'web/src/i18n/msg.ts'),
  '// apps/api/src/i18n/msg.ts kopyası. Güncellemek için node apps/web/scripts/sync-print-render.mjs çalıştırın.\n' +
  readFileSync(join(root, 'api/src/i18n/msg.ts'), 'utf8'));
