/** Yeni stok kaydının günü: gece yarısını geçen şubede süren iş günü önerilir, takvimde bugün seçilebilir. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderApp } from '../../../test/render';
import { listDay, scopeDay, workDayKey } from './common';
import { presetRange } from '../../../lib/stock';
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

  it('liste süren iş gününün ayıyla açılır, "Bugün" o günü seçer', async () => {
    const list = { ...warehouses, branches: warehouses.branches.map((b) => ({ ...b, ...ist(240) })) };
    const { api } = renderApp('/panel/stok/zayi', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/warehouses': list, 'GET /stock/categories': { items: [] } } });
    expect(await screen.findByLabelText('Başlangıç')).toHaveValue('2026-12-01');
    expect(screen.getByLabelText('Bitiş')).toHaveValue('2026-12-31');
    await waitFor(() => expect(api.find('GET', '/stock/wastes').at(-1)?.query.get('to')).toBe('2026-12-31'));
    await userEvent.setup({ delay: null }).click(screen.getByRole('button', { name: 'Bugün' }));
    expect(screen.getByLabelText('Başlangıç')).toHaveValue('2026-12-31');
  });

  it('ürün talebi listesi gecenin takvim gününü de kapsar: 01.30\'da açılan talep o gece görünür', async () => {
    const list = { ...warehouses, branches: warehouses.branches.map((b) => ({ ...b, ...ist(240) })) };
    const { api } = renderApp('/panel/stok/urun-talepleri', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/warehouses': list, 'GET /stock/categories': { items: [] } } });
    await waitFor(() => expect(api.find('GET', '/stock/product-requests').at(-1)?.query.get('to')).toBe('2027-01-01'));
    await userEvent.setup({ delay: null }).click(await screen.findByRole('button', { name: 'Bugün' }));
    await waitFor(() => expect(api.find('GET', '/stock/product-requests').at(-1)?.query.get('from')).toBe('2026-12-31'));
    expect(api.find('GET', '/stock/product-requests').at(-1)?.query.get('to')).toBe('2027-01-01');
    // Kesimden sonra ve gece yarısı dönen şubede tek gündür.
    vi.setSystemTime(new Date('2027-01-01T01:00:00Z'));
    expect(listDay({ branches: list.branches, branchId: '' })).toBe('2027-01-01');
  });

  it('günü farklı saatte dönen şubeler birlikteyken aralık ikisini de içine alır', () => {
    const [a, b] = warehouses.branches;
    const branches = [{ ...a, ...ist(240) }, { ...a, ...b, id: 'öteki', ...ist(0) }];
    const day = scopeDay({ branches, branchId: '' });
    expect(presetRange('month', day)).toEqual({ from: '2026-12-01', to: '2027-01-01' });
    expect(presetRange('today', day)).toEqual({ from: '2026-12-31', to: '2027-01-01' });
    expect(scopeDay({ branches, branchId: 'öteki' })).toBe('2027-01-01');
  });
});
