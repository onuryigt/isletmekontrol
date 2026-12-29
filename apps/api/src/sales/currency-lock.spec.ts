import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { FREE_TABLES, LOCKING_TABLES } from './currency-lock';

const MONEY = /amount|total|balance|cost|price|cash|fee|opening|carryOver|^net|value|expected|gross|minimum|target$|vat$|kurus/i;

/** İşletmeye ya da şubeye bağlı ve içinde tutar tutan tablolar. */
function moneyTables() {
  const schema = readFileSync(join(__dirname, '../../prisma/schema.prisma'), 'utf8');
  return [...schema.matchAll(/^model \w+ \{([\s\S]*?)^\}/gm)].flatMap(([, body]) => {
    if (!/@map\("(source_|target_)?(business_id|branch_id)"\)/.test(body)) return [];
    const columns = [...body.matchAll(/^\s+(\w+)\s+(?:Int|BigInt|Decimal)\b/gm)].map((m) => m[1]);
    return columns.some((c) => MONEY.test(c)) ? [/@@map\("(\w+)"\)/.exec(body)![1]] : [];
  });
}

describe('para birimi kilidi', () => {
  it('tutar tutan her yeni tablo ya kilitler ya da neden kilitlemediği yazılır', () => {
    const known = new Set([...LOCKING_TABLES, ...FREE_TABLES]);
    expect(moneyTables().filter((t) => !known.has(t))).toEqual([]);
  });

  it('bir tablo iki listede birden olmaz', () => {
    expect(LOCKING_TABLES.filter((t) => FREE_TABLES.includes(t))).toEqual([]);
  });
});
