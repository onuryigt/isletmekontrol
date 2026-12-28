import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { EVENT_LABEL, TERMINAL_EVENT_LABEL } from './event-labels';
import { COMMAND_TYPES } from './pos.dto';
import { DEVICE_RETURNED, PAYMENT_ABANDONED } from './ops-policy';

/** Motorun komut dışında yazdığı olaylar: kaynakta `clientOpId: …, type: '…'` diye geçer. */
const written = readdirSync(__dirname)
  .filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'))
  .flatMap((f) => {
    const src = readFileSync(join(__dirname, f), 'utf8');
    return [...src.matchAll(/clientOpId: [\w.]+,\s+type: '([A-Z_]*[A-Z])'(?! \+)/g), ...src.matchAll(/logEvent\(\s*ctx,\s*\w+,\s*'([A-Z_]+)'/g)].map((m) => m[1]);
  });

describe('adisyon geçmişindeki işlem adları', () => {
  const types = [...new Set<string>([...COMMAND_TYPES, ...written, PAYMENT_ABANDONED, DEVICE_RETURNED, 'OPEN', 'TAKEOVER', 'QR_ORDER', 'DELIVERY_ORDER', 'DELIVERY_DELIVER', 'DELIVERY_REJECT'])];

  it('kaynaktan okunan olaylar gerçekten bulunur', () => {
    expect(written).toEqual(expect.arrayContaining(['PAYMENT_RESULT', 'MOVE_LINES_IN', 'UNMERGE', 'PROMO_LOST', 'PANEL_CORRECTION']));
  });

  it.each([['panel', EVENT_LABEL], ['kasa', TERMINAL_EVENT_LABEL]])('%s: yazılan her olayın adı var, kod görünmez', (_, labels) => {
    expect(types.filter((t) => !labels[t])).toEqual([]);
  });
});
