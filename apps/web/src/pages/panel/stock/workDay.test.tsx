/** Yeni stok kaydının günü: gece yarısını geçen şubede süren iş günü önerilir, takvimde bugün seçilebilir. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderApp } from '../../../test/render';
import { workDayKey } from './common';
import { baseRoutes, signedIn, stockAccess, warehouses } from './fixtures';

const ist = (dayShift: number) => ({ timezone: 'Europe/Istanbul', dayShift });

describe('şubenin iş günü', () => {
  it('kesim saatine kadar önceki gündür; saat dilimi şubenindir', () => {
    const one = new Date('2026-12-31T22:30:00Z'); // İstanbul 1 Ocak 01.30
    expect(workDayKey(ist(240), one)).toBe('2026-12-31');
    expect(workDayKey(ist(0), one)).toBe('2027-01-01');
    expect(workDayKey(ist(240), new Date('2027-01-01T00:59:00Z'))).toBe('2026-12-31');
    expect(workDayKey(ist(240), new Date('2027-01-01T01:00:00Z'))).toBe('2027-01-01');
    // Saatin bir ileri alındığı gece: 01.30 + kayma 180 dakika yine önceki gün.
    expect(workDayKey({ timezone: 'Europe/Berlin', dayShift: 180 }, new Date('2027-03-28T01:30:00Z'))).toBe('2027-03-28');
    expect(workDayKey({ timezone: 'Europe/Berlin', dayShift: 180 }, new Date('2027-03-28T00:59:00Z'))).toBe('2027-03-27');
  });
});

describe('gece yarısından sonra açılan pencere', () => {
  beforeEach(() => { vi.useFakeTimers({ now: new Date('2026-12-31T22:30:00Z'), toFake: ['Date'] }); });
  afterEach(() => { vi.useRealTimers(); });

  it('sayım kartı süren iş gününe açılır', async () => {
    const user = userEvent.setup({ delay: null });
    const list = { ...warehouses, branches: warehouses.branches.map((b) => ({ ...b, ...ist(240) })) };
    const { api } = renderApp('/panel/stok/sayim', { ...signedIn, routes: {
      ...baseRoutes(stockAccess()), 'GET /stock/warehouses': list,
      'GET /stock/counts': { from: '2026-12-01', to: '2026-12-31', items: [], total: { count: 0, open: 0, submitted: 0, approved: 0, diffAmount: 0 }, canCreate: true },
      'GET /stock/categories': { items: [] },
      'POST /stock/counts': { created: ['c-1'], skipped: [], preview: [] },
    } });
    await user.click((await screen.findAllByRole('button', { name: 'Sayım başlat' }))[0]);
    const dialog = await screen.findByRole('dialog');
    const day = within(dialog).getByLabelText(/Sayım günü/);
    expect(day).toHaveValue('2026-12-31');
    const box = within(dialog).getAllByRole('checkbox')[0] as HTMLInputElement;
    if (!box.checked) await user.click(box);
    await user.click(within(dialog).getByRole('button', { name: 'Sayımı başlat' }));
    await waitFor(() => expect(api.find('POST', '/stock/counts')[0].body).toMatchObject({ countDate: '2026-12-31' }));
  });
});
