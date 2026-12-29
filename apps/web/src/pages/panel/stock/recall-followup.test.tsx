import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ApiError } from '../../../api/client';
import { BRANCH_ID, BUSINESS_ID } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { baseRoutes, product, productList, signedIn, stockAccess, WH_BAR, WH_MAIN } from './fixtures';
import { pickedLots, shortLifeOf } from './LotPick';
import type { RecallDetailX, RecallLotX } from './LotsExtras';
import { buildSplit, type ChainLot, chainLevel, splitChange } from './RecallFollowUp';

const lot = (over: Partial<RecallLotX> = {}): RecallLotX =>
  ({
    id: 'l-1', lotNo: 'A-1', expiryDate: '2026-12-25', expiryState: 'OK', daysLeft: 12, product: { id: 'p-sut', name: 'Süt', code: 'S', unit: 'lt' }, warehouse: { id: WH_MAIN, name: 'Ana depo' }, branch: { id: BRANCH_ID, name: 'Merkez' },
    received: 10, remaining: 6, value: null, recalled: true, recallId: 'r-1', transferred: false, sourceType: 'STOCK_ENTRY', createdAt: '2026-12-10T09:00:00Z', visible: true, usedAfterRecall: 0, ...over,
  }) as RecallLotX;
const chainLot = (over: Partial<ChainLot> = {}): ChainLot => ({
  lotId: 'u-1', lotNo: 'U-1', product: { id: 'p-h', name: 'Hamur', unit: 'kg' }, branchName: 'Merkez', warehouseName: 'Ana depo', expiryDate: null, remaining: 2, visible: true, transferred: false, viaLotIds: ['l-1'], workOrders: [{ id: 'w', no: 7 }], inRecall: false, otherRecall: false, canAdd: true, ...over,
});
const detail = (over: Partial<RecallDetailX> = {}, recall = {}): RecallDetailX =>
  ({
    recall: {
      id: 'r-1', businessId: BUSINESS_ID, product: { id: 'p-sut', name: 'Süt', code: 'S', unit: 'lt' }, lotNo: 'A-1', source: 'SUPPLIER', sourceLabel: 'Tedarikçi bildirimi', reason: 'Uyarı', responsibleName: 'Müdür', status: 'OPEN',
      disposition: null, dispositionLabel: null, disposedQuantity: null, openedByName: 'Müdür', openedAt: '2026-12-13T08:00:00Z', closedByName: null, closedAt: null, closeNote: null, canClose: true, openedByMe: false,
      photoRequired: false, reportNo: null, authorityNotifiedOn: null, customersNotifiedOn: null, canEdit: true, ...recall,
    },
    lots: [lot(), lot({ id: 'u-2', lotNo: 'U-2', produced: true, remaining: 3, product: { id: 'p-h', name: 'Hamur', code: 'H', unit: 'kg' }, warehouse: { id: WH_BAR, name: 'Bar deposu' } })],
    branchCount: 1, remaining: 6, menuItems: [], documents: [],
    productionChain: { lots: [chainLot(), chainLot({ lotId: 'g-1', visible: false, branchName: null, warehouseName: null, remaining: null, workOrders: [], transferred: true, viaLotIds: ['u-1'], canAdd: false })], untracked: [{ workOrder: { id: 'w3', no: 3 }, branchName: 'Merkez', product: { id: 'x', name: 'Şurup', unit: 'kg' }, producedQuantity: 1 }] },
    tasks: [{ id: 't-1', title: 'Müşterileri ara', dueOn: '2026-12-01', done: false, doneByName: null, late: true }],
    canManageTasks: true,
    ...over,
  }) as RecallDetailX;

const recalls = { openCount: 1, canManage: true, acceptsSplit: true, items: [{ ...detail().recall, lotCount: 2, remaining: 6, openTaskCount: 1 }] };
const openRecall = async (d: RecallDetailX, more = {}) => {
  const user = userEvent.setup();
  const { api } = renderApp('/panel/stok/partiler?sekme=geri-cagirma', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/recalls': recalls, 'GET /stock/recalls/r-1': d, ...more } });
  await user.click(within(await screen.findByRole('table', { name: 'Geri çağırmalar' })).getByRole('button', { name: 'Süt' }));
  return { user, api, dialog: await screen.findByRole('dialog', { name: /Geri çağırma: Süt/ }) };
};

describe('geri çağırma hesapları', () => {
  it('zincir basamağı', () => {
    const lots = [chainLot(), chainLot({ lotId: 'g', viaLotIds: ['u-1'] }), chainLot({ lotId: 'x', viaLotIds: ['y'] }), chainLot({ lotId: 'y', viaLotIds: ['x'] })];
    expect(chainLevel(lots, 'u-1')).toBe(1);
    expect(chainLevel(lots, 'g')).toBe(2);
    expect(chainLevel(lots, 'x')).toBe(2);
  });

  it('bölme: bir kutu yazılınca öbürü tamamlanır, tutmayan toplam gönderilmez', () => {
    const row = { wasted: '6', returned: '0', released: false };
    expect(splitChange(6, row, 'returned', '2,5')).toEqual({ wasted: '3,5', returned: '2,5', released: false });
    expect(splitChange(6, row, 'returned', '9')).toEqual({ wasted: '6', returned: '9', released: false });
    expect(buildSplit([lot()], { 'l-1': { wasted: '6', returned: '9', released: false } }).error).toContain('A-1');
    expect(buildSplit([lot()], {}).error).toContain('A-1');
    expect(buildSplit([lot({ remaining: 0.3 })], { 'l-1': { wasted: '0,1', returned: '0,2', released: false } }).error).toBeNull();
  });

  it('parti seçimi satır miktarını aşamaz; başka hata kısa ömür sayılmaz', () => {
    expect(pickedLots({ a: '2', b: '', c: '0' }, 3)).toEqual([{ lotId: 'a', quantity: 2 }]);
    expect(pickedLots({ a: '2', b: '1,5' }, 3)).toBeNull();
    expect(pickedLots({ a: 'x' }, 3)).toBeNull();
    expect(shortLifeOf(new ApiError(409, 'x', 'LOT_BLOCKED'))).toBeNull();
    expect(shortLifeOf(new ApiError(409, 'x', 'LOT_SHORT_LIFE', { lotWarnings: [] }))).toEqual([]);
  });
});

describe('geri çağırma takibi', () => {
  it('üretilen parti onayla çekilir; görülmeyen şube ve izsiz üretim söylenir', async () => {
    const { user, api, dialog } = await openRecall(detail(), { 'POST /stock/recalls/r-1/lots': detail() });
    const chain = await within(dialog).findByRole('region', { name: 'Bu malzemeden üretilenler' });
    expect(within(chain).getByText('Göremediğiniz bir şubede')).toBeInTheDocument();
    expect(within(chain).getByText(/Şurup · 1 kg · Merkez · iş emri 3/)).toBeInTheDocument();
    await user.click(within(chain).getByRole('button', { name: 'U-1 partisini kullanımdan çek' }));
    const ask = await screen.findByRole('dialog', { name: 'Üretilen partiler kullanımdan çekilsin mi?' });
    await user.click(within(ask).getByRole('button', { name: 'Kullanımdan çek' }));
    await waitFor(() => expect(api.find('POST', '/stock/recalls/r-1/lots')[0]?.body).toEqual({ lotIds: ['u-1'] }));
  });

  it('yalnız değişen bildirim alanı gider; iş eklenir ve tamamlanır', async () => {
    const { user, api, dialog } = await openRecall(detail(), { 'PATCH /stock/recalls/r-1': detail(), 'POST /stock/recalls/r-1/tasks': {}, 'PATCH /stock/recalls/r-1/tasks/t-1': {} });
    await user.type(await within(dialog).findByLabelText('Tutanak numarası'), 'T-9');
    await user.click(within(dialog).getByRole('button', { name: 'Bildirimi kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/stock/recalls/r-1')[0]?.body).toEqual({ reportNo: 'T-9' }));
    expect(within(dialog).getByText('Günü geçti: 01.12.2026')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('checkbox', { name: 'Müşterileri ara' }));
    await waitFor(() => expect(api.find('PATCH', '/stock/recalls/r-1/tasks/t-1')[0]?.body).toEqual({ done: true }));
    await user.type(within(dialog).getByLabelText('Yapılacak iş'), 'Kargo ayarla');
    await user.click(within(dialog).getByRole('button', { name: 'Ekle' }));
    await waitFor(() => expect(api.find('POST', '/stock/recalls/r-1/tasks')[0]?.body).toEqual({ title: 'Kargo ayarla', dueOn: null }));
  });

  it('kapatırken bölme her parti için gider; açık iş ve eksik fotoğraf uyarılır', async () => {
    const { user, api, dialog } = await openRecall(detail({}, { photoRequired: true }), { 'POST /stock/recalls/r-1/close': detail({}, { status: 'CLOSED' }) });
    await user.click(await within(dialog).findByRole('button', { name: 'Geri çağırmayı sonuçlandır' }));
    expect(within(dialog).getByText(/Bitmemiş 1 iş var/)).toBeInTheDocument();
    expect(within(dialog).getByText(/fotoğraf isteniyor/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('radio', { name: /Bir kısmı imha/ }));
    const first = within(dialog).getByRole('group', { name: /Süt · A-1/ });
    expect(within(first).queryByRole('checkbox')).toBeNull();
    await user.clear(within(first).getByLabelText('İade edilen'));
    await user.type(within(first).getByLabelText('İade edilen'), '4');
    await user.click(within(within(dialog).getByRole('group', { name: /Hamur · U-2/ })).getByRole('checkbox', { name: 'Sorunsuz çıktı, kullanıma aç' }));
    await user.click(within(dialog).getByRole('button', { name: 'Onayla ve kapat' }));
    await waitFor(() =>
      expect(api.find('POST', '/stock/recalls/r-1/close')[0]?.body).toEqual({ disposition: 'SPLIT', note: null, split: [{ lotId: 'l-1', wasted: 2, returned: 4 }, { lotId: 'u-2', wasted: 0, returned: 0, released: true }] }),
    );
  });

  it('kapanıştaki imha ve iade "sonradan çıkan" sayılmaz; depo bir kez sayılır', async () => {
    const lots = [lot({ remaining: 0, usedAfterRecall: 6.5, wastedQuantity: 2, returnedQuantity: 4 }), lot({ id: 'u-2', lotNo: 'U-2', produced: true, remaining: 0, usedAfterRecall: 3, wastedQuantity: 3, returnedQuantity: 0 })];
    const { dialog } = await openRecall(detail({ lots }, { status: 'CLOSED', canClose: false }));
    const rows = within(await within(dialog).findByRole('table', { name: 'Geri çağrılan partiler' })).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('imha 2 lt, iade 4 lt');
    expect(rows[1]).toHaveTextContent('0,5 lt');
    expect(rows[2]).toHaveTextContent(/–$/);
    expect(within(dialog).getByText('Kapsanan depo').parentElement).toHaveTextContent('1');
  });

  it('eski sunucuda yeni bölümler çıkmaz', async () => {
    const { user, dialog } = await openRecall(detail({ productionChain: undefined, tasks: undefined }, { canEdit: undefined }));
    await user.click(await within(dialog).findByRole('button', { name: 'Geri çağırmayı sonuçlandır' }));
    expect(within(dialog).queryByRole('radio', { name: /Bir kısmı imha/ })).toBeNull();
    for (const name of ['Yapılacaklar', 'Bildirim ve tutanak', 'Bu malzemeden üretilenler']) expect(within(dialog).queryByRole('region', { name })).toBeNull();
  });
});

describe('ürün kartında raf ömrü', () => {
  const edit = async (p: object) => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/stok/urunler', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/products': productList({ items: [product({ trackLots: true, ...p })] }), 'GET /stock/categories': { canManage: true, items: [{ id: 'c-kuru', name: 'Kuru gıda', archived: false }] }, 'PATCH /stock/products/p-un': product() } });
    await user.click((await screen.findAllByRole('button', { name: /düzenle/i }))[0]);
    return { user, api, dialog: await screen.findByRole('dialog', { name: 'Ürün kartını düzenle' }) };
  };

  it('sınırlar doğrulanır; boş bırakılan alan boşaltılır', async () => {
    const { user, api, dialog } = await edit({ shelfLifeDays: 30, minShipDays: null, expiryWarnDays: null, priceDeviationPct: 5 });
    const life = within(dialog).getByLabelText('Raf ömrü (gün)');
    await user.clear(life);
    await user.type(life, '0');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    expect(await within(dialog).findByText('Raf ömrü (gün): 1 ile 3650 arasında tam sayı yazın.')).toBeInTheDocument();
    await user.clear(life);
    await user.type(within(dialog).getByLabelText('Sevkte en az kalan gün'), '6');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/stock/products/p-un')[0]?.body).toMatchObject({ shelfLifeDays: null, minShipDays: 6, expiryWarnDays: null, priceDeviationPct: 5 }));
  });

  it('eski sunucuya alan gönderilmez', async () => {
    const { user, api, dialog } = await edit({});
    expect(within(dialog).queryByLabelText('Raf ömrü (gün)')).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/stock/products/p-un')).toHaveLength(1));
    expect(api.find('PATCH', '/stock/products/p-un')[0].body).not.toHaveProperty('shelfLifeDays');
    expect(api.find('PATCH', '/stock/products/p-un')[0].body).not.toHaveProperty('quantityDeviationPct');
  });

  it('fazla teslim sınırı doğrulanır; 0 olduğu gibi gider', async () => {
    const { user, api, dialog } = await edit({ shelfLifeDays: null, quantityDeviationPct: 10 });
    const limit = within(dialog).getByLabelText('Fazla teslim sınırı (%)');
    expect(limit).toHaveValue('10');
    await user.clear(limit);
    await user.type(limit, '501');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    expect(await within(dialog).findByText('Fazla teslim sınırı (%): 0 ile 500 arasında tam sayı yazın.')).toBeInTheDocument();
    await user.clear(limit);
    await user.type(limit, '0');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/stock/products/p-un')[0]?.body).toMatchObject({ quantityDeviationPct: 0 }));
  });

  it('fazla teslim sınırı boşaltılınca null gider', async () => {
    const { user, api, dialog } = await edit({ shelfLifeDays: null, quantityDeviationPct: 10 });
    await user.clear(within(dialog).getByLabelText('Fazla teslim sınırı (%)'));
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/stock/products/p-un')[0]?.body).toMatchObject({ quantityDeviationPct: null }));
  });
});

