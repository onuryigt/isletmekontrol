/**
 * Telefonda geniş tablo kartın kenarında kesilmesin: panel ve personel sayfalarındaki her sütunlu
 * tablo yana kayan bir kabın (`TableContainer`, `StackedTable`, `ResponsiveTable` ya da kaydıran kutu) içindedir.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const ROOT = join(__dirname, '..');
// Kâğıda basılan sayfa: ekranda kaymaz.
const EXEMPT = ['pages/panel/inspections/InspectionPrintPage.tsx'];

const files = (dir: string): string[] => readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${dir}/${e.name}`) : e.name.endsWith('.tsx') && !e.name.includes('.test.') ? [`${dir}/${e.name}`] : []));
const count = (text: string, part: string) => text.split(part).length - 1;

/** Sarmalanmamış, başlığında en az üç sütun olan tabloların satır numaraları. */
export function looseTables(source: string): number[] {
  const out: number[] = [];
  for (const m of source.matchAll(/<Table[\s>]/g)) {
    const before = source.slice(0, m.index);
    const inside = (tag: string) => count(before, `<${tag}`) > count(before, `</${tag}>`);
    if (inside('TableContainer') || inside('StackedTable') || inside('ResponsiveTable') || /overflowX|overflow: 'auto'/.test(before.slice(-600))) continue;
    const head = source.slice(m.index).split(/<\/TableHead>|<\/Table>/)[0]!;
    if (!head.includes('<TableHead')) continue;
    if (count(head, '<TableCell') + count(head, '<SortCell') >= 3) out.push(count(before, '\n') + 1);
  }
  return out;
}

it('sütunlu tablolar yana kayan kabın içindedir', () => {
  const loose = ['pages/panel', 'pages/staff', 'components'].flatMap(files).filter((f) => !EXEMPT.includes(f)).flatMap((f) => looseTables(readFileSync(join(ROOT, f), 'utf8')).map((n) => `${f}:${n}`));
  expect(loose).toEqual([]);
});

it('denetim kapsız tabloyu bulur', () => {
  const table = '<Table size="small"><TableHead><TableRow><TableCell /><TableCell /><TableCell /></TableRow></TableHead></Table>';
  expect(looseTables(`<Card>\n${table}</Card>`)).toEqual([2]);
  expect(looseTables(`<TableContainer>${table}</TableContainer>`)).toEqual([]);
});
