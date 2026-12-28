import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const panel = dirname(fileURLToPath(import.meta.url));
const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(join(dir, e.name)) : /(?<!\.test)\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));

const ENDPOINTS: [string, number][] = [
  ["'/finance/expenses'", 2],
  ["'/staff-payments'", 1],
  ["'/finance/invoices'", 1],
  ["'/finance/other-payments'", 1],
  ["'/franchise-office/entries'", 1],
  ["'/franchise-office/transfers'", 1],
  ["'/franchise-office/shared-costs'", 1],
  ['`/loyalty/members/${member.id}/earn`', 1],
  ['`/loyalty/members/${member.id}/redeem`', 1],
  ['`/loyalty/members/${member.id}/adjust`', 1],
  ['`/pos-admin/staff-points/wallets/${w.membershipId}/grant`', 1],
  ['`/bonus/plans/${r.plan.id}/points`', 1],
  ["'/sales-reports-network/channel-settlements'", 1],
  ["'/accounting/fixed-assets'", 1],
];

describe('kayıt formları istek kimliğiyle gönderir', () => {
  const text = sources(panel).map((f) => readFileSync(f, 'utf8')).join('\n');
  it.each(ENDPOINTS)('%s yalnız safe.post ile çağrılır', (path, count) => {
    const literal = path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    expect(text.match(new RegExp(`\\bsafe\\w*\\.post(<\\w+>)?\\(api, ${literal},`, 'g'))).toHaveLength(count);
    expect(text.match(new RegExp(`\\bapi\\.post(<\\w+>)?\\(${literal},`, 'g'))).toBeNull();
  });
});
