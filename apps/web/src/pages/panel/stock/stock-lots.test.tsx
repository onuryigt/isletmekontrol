import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { expiryText, fmtDay, type Lot, type LotList, type RecallDetail } from '../../../lib/stock-lots';
import { BRANCH_ID, reply } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { baseRoutes, branchManagerAccess, lookup, signedIn, stockAccess, wasteList, wasteOnlyAccess, WH_MAIN } from './fixtures';

const lot = (over: Partial<Lot> = {}): Lot => ({
  id: 'l-1',
  lotNo: 'A-1',
  expiryDate: '2026-12-15',
  expiryState: 'SOON',
  daysLeft: 2,
  product: { id: 'p-sut', name: 'Süt', code: 'STK-0002', unit: 'adet' },
  warehouse: { id: WH_MAIN, name: 'Ana depo' },
  branch: { id: BRANCH_ID, name: 'Merkez' },
  received: 10,
  remaining: 6,
  value: 27000,
  recalled: false,
  recallId: null,
  transferred: false,
  sourceType: 'STOCK_ENTRY',
  createdAt: '2026-12-10T09:00:00Z',
  ...over,
});

const lotList = (over: Partial<LotList> = {}): LotList => ({
  today: '2026-12-13',
  soonDays: 7,
  summary: { active: 2, soon: 1, expired: 1, recalled: 0, soonValue: 27000, expiredValue: 4500 },
  truncated: false,
  items: [lot(), lot({ id: 'l-2', lotNo: 'B-7', expiryDate: '2026-12-10', expiryState: 'EXPIRED', daysLeft: -3, remaining: 1, value: 4500 })],
  untracked: [{ productId: 'p-sut', productName: 'Süt', warehouseId: WH_MAIN, warehouseName: 'Ana depo', quantity: 4, unit: 'adet' }],
  ...over,
});

const recall = (over: Partial<RecallDetail['recall']> = {}): RecallDetail['recall'] => ({
  id: 'r-1',
  businessId: 'b',
  product: { id: 'p-sut', name: 'Süt', code: 'STK-0002', unit: 'adet' },
  lotNo: 'A-1',
  source: 'SUPPLIER',
  sourceLabel: 'Tedarikçi bildirimi',
  reason: 'Tedarikçi kalite uyarısı',
  responsibleName: 'Müdür',
  status: 'OPEN',
  disposition: null,
  dispositionLabel: null,
  disposedQuantity: null,
  openedByName: 'Müdür',
  openedAt: '2026-12-13T08:00:00Z',
  closedByName: null,
  closedAt: null,
  closeNote: null,
  canClose: true,
  openedByMe: false,
  ...over,
});

describe('parti yardımcıları', () => {
  it('son kullanma metni ve gün biçimi', () => {
    expect(expiryText({ expiryState: 'EXPIRED', daysLeft: -3 })).toEqual({ label: '3 gün geçti', tone: 'error' });
    expect(expiryText({ expiryState: 'SOON', daysLeft: 0 })).toEqual({ label: 'Bugün bitiyor', tone: 'warning' });
    expect(expiryText({ expiryState: 'OK', daysLeft: 40 }).tone).toBe('success');
    expect(expiryText({ expiryState: 'NONE', daysLeft: null }).label).toBe('Tarih yok');
    expect(fmtDay('2026-12-24')).toBe('24.12.2026');
    expect(fmtDay(null)).toBe('–');
  });
});

describe('partiler ve geri çağırma', () => {
  it('partileri, son kullanma uyarısını ve parti izini gösterir', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(`/panel/stok/partiler?sube=${BRANCH_ID}`, {
      ...signedIn,
      routes: {
        ...baseRoutes(stockAccess()),
        'GET /stock/lots': lotList(),
        'GET /stock/recalls': { openCount: 1, canManage: true, items: [] },
        'GET /stock/lots/l-1': {
          lot: lot(),
          history: [{ id: 'a-2', at: '2026-12-12T10:00:00Z', day: '2026-12-12', type: 'WASTE', typeLabel: 'Atık / zayi', sourceType: 'WASTE', sourceId: 'w', quantity: -4, balanceAfter: 6, by: 'Ali', note: null }],
          transfers: [{ id: 'l-9', warehouse: { id: 'w-bar', name: 'Bar deposu' }, branchName: 'Merkez', received: 2, remaining: 2 }],
          recall: null,
        },
      },
    });
    const table = await screen.findByRole('table', { name: 'Partiler' });
    expect(within(table).getByText('2 gün kaldı')).toBeInTheDocument();
    expect(within(table).getByText('3 gün geçti')).toBeInTheDocument();
    expect(screen.getByText(/Son kullanma tarihi geçmiş 1 parti/)).toBeInTheDocument();
    expect(screen.getByText(/Partiye dağılmamış miktar/)).toHaveTextContent('Süt · Ana depo: 4 adet');
    expect(screen.getByRole('tab', { name: 'Geri çağırmalar (1)' })).toBeInTheDocument();
    expect(api.find('GET', '/stock/lots')[0].query.get('state')).toBe('ACTIVE');

    await user.click(within(table).getByRole('button', { name: 'A-1 partisinin ayrıntısı' }));
    const dialog = await screen.findByRole('dialog', { name: 'Parti A-1' });
    expect(await within(dialog).findByRole('table', { name: 'Parti hareketleri' })).toHaveTextContent('Atık / zayi');
    expect(within(dialog).getByText(/Bar deposu: 2 adet gitti/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Kapat' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await user.click(screen.getByRole('button', { name: 'Göster' }));
    await waitFor(() => expect(api.find('GET', '/stock/lots').some((c) => c.query.get('state') === 'EXPIRED')).toBe(true));
  });

  it('açan kişi kapatamaz; ikinci yetkili sonuçlandırır', async () => {
    const user = userEvent.setup({ delay: null });
    const detail = (over: Partial<RecallDetail['recall']>): RecallDetail => ({
      recall: recall(over),
      lots: [{ ...lot({ recalled: true, remaining: 6 }), visible: true, usedAfterRecall: 0 }],
      branchCount: 1,
      remaining: 6,
      menuItems: [{ id: 'rc', name: 'Latte', kind: 'MENU' }],
    });
    const { api } = renderApp(`/panel/stok/partiler?sekme=geri-cagirma&sube=${BRANCH_ID}`, {
      ...signedIn,
      routes: {
        ...baseRoutes(stockAccess()),
        'GET /stock/lots': lotList(),
        'GET /stock/recalls': { openCount: 1, canManage: true, items: [{ ...recall(), lotCount: 1, remaining: 6 }] },
        'GET /stock/recalls/r-1': detail({}),
        'POST /stock/recalls/r-1/close': detail({ status: 'CLOSED', disposition: 'WASTED', dispositionLabel: 'Kalan miktar zayi yazıldı', disposedQuantity: 6, canClose: false }),
      },
    });
    const table = await screen.findByRole('table', { name: 'Geri çağırmalar' });
    await user.click(within(table).getByRole('button', { name: 'Süt' }));
    const dialog = await screen.findByRole('dialog', { name: 'Geri çağırma: Süt · A-1' });
    expect(within(dialog).getByText(/Latte/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Geri çağırmayı sonuçlandır' }));
    await user.click(within(dialog).getByRole('button', { name: 'Onayla ve kapat' }));
    await waitFor(() => expect(api.find('POST', '/stock/recalls/r-1/close')).toHaveLength(1));
    expect(api.find('POST', '/stock/recalls/r-1/close')[0].body).toEqual({ disposition: 'WASTED', note: null });
  });

  it('kendi açtığı geri çağırmada dört göz uyarısı gösterir', async () => {
    renderApp(`/panel/stok/partiler?sekme=geri-cagirma&sube=${BRANCH_ID}`, {
      ...signedIn,
      routes: {
        ...baseRoutes(stockAccess()),
        'GET /stock/lots': lotList(),
        'GET /stock/recalls': { openCount: 1, canManage: true, items: [{ ...recall({ canClose: false, openedByMe: true }), lotCount: 1, remaining: 6 }] },
        'GET /stock/recalls/r-1': { recall: recall({ canClose: false, openedByMe: true }), lots: [], branchCount: 0, remaining: 0, menuItems: [] },
      },
    });
    const user = userEvent.setup({ delay: null });
    const table = await screen.findByRole('table', { name: 'Geri çağırmalar' });
    await user.click(within(table).getByRole('button', { name: 'Süt' }));
    const dialog = await screen.findByRole('dialog', { name: 'Geri çağırma: Süt · A-1' });
    expect(await within(dialog).findByText(/ikinci bir yetkili yapmalı/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Geri çağırmayı sonuçlandır' })).toBeNull();
  });

  it('boş durumda ürün kartlarına yönlendirir', async () => {
    renderApp(`/panel/stok/partiler?sube=${BRANCH_ID}`, {
      ...signedIn,
      routes: { ...baseRoutes(stockAccess()), 'GET /stock/lots': lotList({ items: [], untracked: [], summary: { active: 0, soon: 0, expired: 0, recalled: 0, soonValue: 0, expiredValue: 0 } }), 'GET /stock/recalls': { openCount: 0, canManage: true, items: [] } },
    });
    expect(await screen.findByText('Stokta parti yok')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ürün kartlarına git' })).toHaveAttribute('href', '/panel/stok/urunler');
  });
});

describe('stok girişinde parti', () => {
  it('parti takipli ürüne parti numarası ve son kullanma tarihi gönderir', async () => {
    const user = userEvent.setup();
    const tracked = { ...lookup, items: lookup.items.map((p) => (p.id === 'p-sut' ? { ...p, trackLots: true } : p)) };
    const { api } = renderApp(`/panel/stok/giris?sube=${BRANCH_ID}`, {
      ...signedIn,
      routes: {
        ...baseRoutes(branchManagerAccess()),
        'GET /stock/entries': { from: '2026-12-01', to: '2026-12-13', page: 1, pageSize: 100, count: 0, items: [], total: { lineCount: 0, entryCount: 0, amount: 0 }, suppliers: [], canCreate: true },
        'GET /stock/products/lookup': tracked,
        'POST /stock/entries': { id: 'e-9' },
      },
    });
    await screen.findByText('Bu aralıkta stok girişi yok');
    await user.click(screen.getAllByRole('button', { name: 'Stok girişi yap' })[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Stok girişi' });
    const first = await within(dialog).findByLabelText('1. ürün');
    await user.click(first);
    await user.paste('stk-0002');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(first).toHaveValue('Süt'));
    await user.type(within(dialog).getByLabelText('1. satır miktar'), '12');
    await user.type(within(dialog).getByLabelText('1. satır parti no'), 'L-55');
    expect(within(dialog).queryByLabelText('2. satır parti no')).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Girişi kaydet' }));
    await waitFor(() => expect(api.find('POST', '/stock/entries')).toHaveLength(1));
    const body = api.find('POST', '/stock/entries')[0].body as { lines: Record<string, unknown>[] };
    expect(body.lines[0]).toMatchObject({ productId: 'p-sut', quantity: 12, lotNo: 'L-55', expiryDate: null });
  });
});

describe('çıkışta parti seçimi', () => {
  it('elle seçilen parti gönderilir; "Otomatik" seçilince parti gönderilmez, düşüm ilk bitenden yapılır', async () => {
    const user = userEvent.setup();
    let posts = 0;
    const tracked = { ...lookup, items: lookup.items.map((p) => (p.id === 'p-sut' ? { ...p, trackLots: true } : p)) };
    const { api } = renderApp(`/panel/stok/zayi?sube=${BRANCH_ID}&depo=${WH_MAIN}`, {
      ...signedIn,
      routes: {
        ...baseRoutes(wasteOnlyAccess()),
        'GET /stock/wastes': wasteList({ items: [], count: 0, groups: [], total: { count: 0, cost: null, unpricedCount: null } }),
        'GET /stock/products/lookup': tracked,
        'GET /stock/lots': lotList(),
        'GET /stock/waste-reasons': { canManage: false, items: [{ id: 'r-skt', name: 'Son kullanma tarihi geçti', sortOrder: 0, archived: false, builtin: true, wasteCount: 0 }] },
        // İlk kayıt reddedilir: pencere açık kalır, kişi otomatiğe döner.
        'POST /stock/wastes': () => (++posts === 1 ? reply(400, { statusCode: 400, message: 'Partide yeterli miktar yok.' }) : { items: wasteList().items }),
      },
    });
    await user.click((await screen.findAllByRole('button', { name: 'Zayi kaydet' }))[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Zayi kaydı' });
    const first = await within(dialog).findByLabelText('1. ürün');
    await user.click(first);
    await user.paste('stk-0002');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(first).toHaveValue('Süt'));
    await user.type(within(dialog).getByLabelText('1. satır miktar'), '3');
    await user.click(within(dialog).getAllByRole('combobox', { name: /Neden/ })[0]);
    await user.click(await screen.findByRole('option', { name: 'Son kullanma tarihi geçti' }));
    const pickLot = async (option: RegExp) => {
      await user.click(within(dialog).getByRole('combobox', { name: /Parti/ }));
      await user.click(await screen.findByRole('option', { name: option }));
    };
    await pickLot(/^B-7/);
    await user.click(within(dialog).getByRole('button', { name: 'Zayi kaydet' }));
    expect(await within(dialog).findByText('Partide yeterli miktar yok.')).toBeInTheDocument();
    await pickLot(/^Otomatik/);
    await user.click(within(dialog).getByRole('button', { name: 'Zayi kaydet' }));
    await waitFor(() => expect(api.find('POST', '/stock/wastes')).toHaveLength(2));
    const sent = api.find('POST', '/stock/wastes').map((c) => (c.body as { lines: Record<string, unknown>[] }).lines[0]);
    expect(sent[0]).toMatchObject({ productId: 'p-sut', quantity: 3, lotId: 'l-2' });
    expect(sent[1]).toMatchObject({ productId: 'p-sut', quantity: 3 });
    expect(sent[1]).not.toHaveProperty('lotId');
  });
});
