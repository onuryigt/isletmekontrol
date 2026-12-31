/**
 * Yönetici sayfaları, QR menü ve üye uygulaması açılırken kasa ekranının parçaları inmez. Kasanın on iki dilli sözlüğü tek
 * başına sayfanın öteki bütün dosyalarına yakın büyüktür; bir içe aktarma satırı onu geri getirebilir.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';

const ROOT = join(__dirname, '..');
const file = (base: string) => [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')].find((f) => /\.tsx?$/.test(f) && existsSync(f));

/** Bir dosyanın sayfa açılırken istediği dosyalar; `import type` ve `import()` sayılmaz. */
export function staticImports(source: string): string[] {
  return [...source.matchAll(/^(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?'(\.[^']+)'/gm)].map((m) => m[1]!);
}

/** Hedefe giden ilk yol; yoksa null. */
function pathTo(entry: string, target: string): string[] | null {
  const queue = [[join(ROOT, entry)]];
  const seen = new Set(queue[0]);
  for (let way = queue.shift(); way; way = queue.shift()) {
    const at = way[way.length - 1]!;
    if (at === join(ROOT, target)) return way.map((f) => f.slice(ROOT.length + 1));
    for (const name of staticImports(readFileSync(at, 'utf8'))) {
      const next = file(join(dirname(at), name));
      if (next && !seen.has(next)) { seen.add(next); queue.push([...way, next]); }
    }
  }
  return null;
}

it.each(['main.tsx', 'pages/panel/PanelLayout.tsx', 'pages/panel/OverviewPage.tsx', 'pages/staff/StaffHome.tsx', 'pages/panel/ReceiptsPage.tsx', 'pages/panel/sales-reports/SalesReportPage.tsx',
  'pages/panel/finance/CashClosingPage.tsx', 'pages/panel/pos/PosSettingsPage.tsx', 'pages/pos/drawer/Panel.tsx', 'pages/pos/delivery/MobileMenu.tsx', 'pages/pos/MemberAppPage.tsx'])('%s kasa sözlüğünü indirmez', (entry) => {
  expect(pathTo(entry, 'pages/pos/terminalWords.ts')).toBeNull();
});

it('denetim gerçek yolu bulur, tür ve sonradan yüklemeyi saymaz', () => {
  expect(pathTo('pages/pos/PosScreenPage.tsx', 'pages/pos/terminalWords.ts')).not.toBeNull();
  expect(staticImports("import type { A } from './a';\nimport {\n  b,\n} from './b';\nconst c = () => import('./c');\nexport { d } from './d';\nimport './e';")).toEqual(['./b', './d', './e']);
});
