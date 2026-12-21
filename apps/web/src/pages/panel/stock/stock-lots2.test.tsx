import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { RecallDetail } from '../../../lib/stock-lots';
import { BRANCH_ID, reply } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { baseRoutes, signedIn, stockAccess, WH_MAIN } from './fixtures';
import { fmtSize, type LotListX, type LotX, type RecallDetailX, unconfirmedCountText } from './LotsExtras';

const lot = (over: Partial<LotX> = {}): LotX => ({
  id: 'l-1',
  lotNo: 'A-1',
  expiryDate: '2026-12-25',
  expiryState: 'OK',
  daysLeft: 12,
  product: { id: 'p-sut', name: 'Süt', code: 'STK-0002', unit: 'lt' },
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
  quarantined: false,
  quarantine: null,
  ...over,
});

const list = (items: LotX[], quarantined = 0): LotListX => ({
  today: '2026-12-13',
  soonDays: 7,
  summary: { active: items.length, soon: 0, expired: 0, recalled: 0, quarantined, soonValue: 0, expiredValue: 0 },
  truncated: false,
  items,
  untracked: [],
});

const recall = (over: Partial<RecallDetail['recall']> = {}): RecallDetail['recall'] => ({
  id: 'r-1',
  businessId: 'b',
  product: { id: 'p-sut', name: 'Süt', code: 'STK-0002', unit: 'lt' },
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

const detail = (over: Partial<RecallDetailX> = {}, recallOver: Partial<RecallDetail['recall']> = {}): RecallDetailX => ({
  recall: recall(recallOver),
  lots: [
    {
      ...lot({ recalled: true, remaining: 6 }),
      visible: true,
      usedAfterRecall: 0,
      countStatus: 'PENDING',
      canCount: true,
      count: { id: 'c-1', systemQuantity: 6, countedQuantity: 5, difference: -1, note: 'Bir kutu açık', countedByName: 'Ali Sayan', countedAt: '2026-12-13T09:00:00Z', countedByMe: false, confirmedByName: null, confirmedAt: null, canConfirm: true },
    },
    { ...lot({ id: 'l-2', recalled: true, remaining: 2, warehouse: { id: 'w-bar', name: 'Bar deposu' } }), visible: true, usedAfterRecall: 0, countStatus: 'NOT_COUNTED', canCount: true, count: null },
  ],
  branchCount: 1,
  remaining: 8,
  menuItems: [],
  countSummary: { total: 2, notCounted: 1, pending: 1, confirmed: 0 },
  documents: [{ id: 'd-1', fileName: 'tedarikçi yazısı.pdf', mimeType: 'application/pdf', size: 2048, uploadedByName: 'Müdür', createdAt: '2026-12-13T08:30:00Z' }],
  canAddDocuments: true,
  canRemoveDocuments: true,
  posBlocks: [{ branchId: BRANCH_ID, branchName: 'Merkez', items: [{ menuItemId: 'm-1', name: 'Latte' }] }],
  ...over,
});

describe('parti ikinci tur yardımcıları', () => {
  it('boyut ve onaylanmamış sayım metni', () => {
    expect(fmtSize(2048)).toBe('2 KB');
    expect(fmtSize(3 * 1024 * 1024)).toBe('3 MB');
    expect(unconfirmedCountText(detail())).toBe('Depo sayımı tamamlanmadı: 1 depoda sayım onay bekliyor, 1 depo sayılmadı. Yine de kapatabilirsiniz; durum kayda geçer.');
    expect(unconfirmedCountText(detail({ countSummary: { total: 1, notCounted: 0, pending: 0, confirmed: 1 } }))).toBeNull();
    expect(unconfirmedCountText(detail({ countSummary: undefined }))).toBeNull();
  });
});

describe('parti karantinası', () => {
  it('karantina süzgeci, rozeti, satış ekranı engeli ve karantinaya alma (gerekçe zorunlu)', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(`/panel/stok/partiler?sube=${BRANCH_ID}`, {
      ...signedIn,
      routes: {
        ...baseRoutes(stockAccess()),
        'GET /stock/lots': list([lot(), lot({ id: 'l-2', lotNo: 'K-9', quarantined: true, quarantine: { at: '2026-12-12T10:00:00Z', reason: 'Ambalaj şişkin', byName: 'Müdür' } })], 1),
        'GET /stock/recalls': { openCount: 0, canManage: true, items: [] },
        'GET /stock/lot-blocks': { items: [{ id: 's-1', branchId: BRANCH_ID, branchName: 'Merkez', menuItemId: 'm-1', name: 'Latte', since: '2026-12-13T08:00:00Z' }] },
        'GET /stock/lots/l-1': { lot: lot(), history: [], transfers: [], recall: null, canQuarantine: true },
        'POST /stock/lots/l-1/quarantine': { lot: lot({ quarantined: true }), history: [], transfers: [], recall: null, canQuarantine: true },
      },
    });
    const table = await screen.findByRole('table', { name: 'Partiler' });
    expect(within(table).getByText('Karantinada')).toBeInTheDocument();
    expect(screen.getAllByText('Karantinada').length).toBeGreaterThanOrEqual(2);
    expect(await screen.findByText(/parti engeliyle "tükendi" görünen 1 ürün var: Latte/)).toBeInTheDocument();

    // Süzgeçte karantina seçeneği.
    await user.click(screen.getByRole('combobox', { name: 'Durum' }));
    await user.click(await screen.findByRole('option', { name: 'Karantinadakiler' }));
    await waitFor(() => expect(api.find('GET', '/stock/lots').some((c) => c.query.get('state') === 'QUARANTINE')).toBe(true));

    await user.click(within(table).getByRole('button', { name: 'A-1 partisinin ayrıntısı' }));
    const dialog = await screen.findByRole('dialog', { name: 'Parti A-1' });
    await user.click(await within(dialog).findByRole('button', { name: 'Karantinaya al' }));
    const q = await screen.findByRole('dialog', { name: 'A-1 partisini karantinaya al' });
    await user.click(within(q).getByRole('button', { name: 'Karantinaya al' }));
    expect(within(q).getByText('Gerekçeyi yazın (en az 3 karakter).')).toBeInTheDocument();
    expect(api.find('POST', '/stock/lots/l-1/quarantine')).toHaveLength(0);
    await user.type(within(q).getByRole('textbox', { name: 'Karantina gerekçesi' }), 'Koku var');
    await user.click(within(q).getByRole('button', { name: 'Karantinaya al' }));
    await waitFor(() => expect(api.find('POST', '/stock/lots/l-1/quarantine')).toHaveLength(1));
    expect(api.find('POST', '/stock/lots/l-1/quarantine')[0].body).toEqual({ reason: 'Koku var' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'A-1 partisini karantinaya al' })).toBeNull());
  });

  it('karantinadaki partiyi gerekçesini göstererek çıkarır', async () => {
    const user = userEvent.setup({ delay: null });
    const q = lot({ quarantined: true, quarantine: { at: '2026-12-12T10:00:00Z', reason: 'Ambalaj şişkin', byName: 'Müdür' } });
    const { api } = renderApp(`/panel/stok/partiler?sube=${BRANCH_ID}`, {
      ...signedIn,
      routes: {
        ...baseRoutes(stockAccess()),
        'GET /stock/lots': list([q], 1),
        'GET /stock/recalls': { openCount: 0, canManage: true, items: [] },
        'GET /stock/lot-blocks': { items: [] },
        'GET /stock/lots/l-1': { lot: q, history: [], transfers: [], recall: null, canQuarantine: true },
        'POST /stock/lots/l-1/release': { lot: lot(), history: [], transfers: [], recall: null, canQuarantine: true },
      },
    });
    const table = await screen.findByRole('table', { name: 'Partiler' });
    await user.click(within(table).getByRole('button', { name: 'A-1 partisinin ayrıntısı' }));
    const dialog = await screen.findByRole('dialog', { name: 'Parti A-1' });
    expect(await within(dialog).findByText(/Karantinada: Ambalaj şişkin/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Karantinadan çıkar' }));
    const r = await screen.findByRole('dialog', { name: 'A-1 partisini karantinadan çıkar' });
    expect(within(r).getByText(/Karantina gerekçesi: Ambalaj şişkin/)).toBeInTheDocument();
    await user.click(within(r).getByRole('button', { name: 'Karantinadan çıkar' }));
    await waitFor(() => expect(api.find('POST', '/stock/lots/l-1/release')).toHaveLength(1));
    expect(api.find('POST', '/stock/lots/l-1/release')[0].body).toEqual({ note: null });
  });

  it('yetkisi yoksa karantina düğmesi görünmez', async () => {
    const user = userEvent.setup({ delay: null });
    renderApp(`/panel/stok/partiler?sube=${BRANCH_ID}`, {
      ...signedIn,
      routes: {
        ...baseRoutes(stockAccess()),
        'GET /stock/lots': list([lot()]),
        'GET /stock/recalls': { openCount: 0, canManage: false, items: [] },
        'GET /stock/lot-blocks': { items: [] },
        'GET /stock/lots/l-1': { lot: lot(), history: [], transfers: [], recall: null, canQuarantine: false },
      },
    });
    const table = await screen.findByRole('table', { name: 'Partiler' });
    await user.click(within(table).getByRole('button', { name: 'A-1 partisinin ayrıntısı' }));
    const dialog = await screen.findByRole('dialog', { name: 'Parti A-1' });
    await within(dialog).findByRole('table', { name: 'Parti hareketleri' });
    expect(within(dialog).queryByRole('button', { name: 'Karantinaya al' })).toBeNull();
  });
});

describe('geri çağırma belgeleri ve depo sayımı', () => {
  const open = async (routes: Record<string, unknown>) => {
    const user = userEvent.setup({ delay: null });
    const r = renderApp(`/panel/stok/partiler?sekme=geri-cagirma&sube=${BRANCH_ID}`, {
      ...signedIn,
      routes: {
        ...baseRoutes(stockAccess()),
        'GET /stock/lots': list([lot()]),
        'GET /stock/lot-blocks': { items: [] },
        'GET /stock/recalls': { openCount: 1, canManage: true, items: [{ ...recall(), lotCount: 2, remaining: 8 }] },
        ...routes,
      },
    });
    const table = await screen.findByRole('table', { name: 'Geri çağırmalar' });
    await user.click(within(table).getByRole('button', { name: 'Süt' }));
    const dialog = await screen.findByRole('dialog', { name: 'Geri çağırma: Süt · A-1' });
    return { ...r, user, dialog };
  };

  it('belgeleri listeler, yükler ve onayla kaldırır; satış ekranı engelini gösterir', async () => {
    const { api, user, dialog } = await open({
      'GET /stock/recalls/r-1': detail(),
      'POST /stock/recalls/r-1/documents': { id: 'd-2', fileName: 'lab.pdf', mimeType: 'application/pdf', size: 10, uploadedByName: 'Müdür' },
      'DELETE /stock/recalls/r-1/documents/d-1': reply(204),
    });
    const docs = await within(dialog).findByRole('region', { name: 'Belgeler' });
    expect(within(docs).getByText('tedarikçi yazısı.pdf')).toBeInTheDocument();
    expect(within(docs).getByText(/2 KB · Müdür/)).toBeInTheDocument();
    expect(within(docs).getByRole('button', { name: 'tedarikçi yazısı.pdf belgesini indir' })).toBeInTheDocument();

    const file = new File(['%PDF-1.4'], 'lab.pdf', { type: 'application/pdf' });
    await user.upload(within(docs).getByLabelText('Geri çağırma belgesi seç'), file);
    await waitFor(() => expect(api.find('POST', '/stock/recalls/r-1/documents')).toHaveLength(1));
    const form = api.find('POST', '/stock/recalls/r-1/documents')[0].body as FormData;
    expect((form.get('file') as File).name).toBe('lab.pdf');

    await user.click(within(docs).getByRole('button', { name: 'tedarikçi yazısı.pdf belgesini kaldır' }));
    const confirm = await screen.findByRole('dialog', { name: 'Belgeyi kaldır' });
    await user.click(within(confirm).getByRole('button', { name: 'Kaldır' }));
    await waitFor(() => expect(api.find('DELETE', '/stock/recalls/r-1/documents/d-1')).toHaveLength(1));

    const pos = within(dialog).getByRole('region', { name: 'Satış ekranında kapanan ürünler' });
    expect(pos).toHaveTextContent('Merkez: Latte');
  });

  it('10 MB üstü belgeyi göndermez', async () => {
    const { api, user, dialog } = await open({ 'GET /stock/recalls/r-1': detail() });
    const docs = await within(dialog).findByRole('region', { name: 'Belgeler' });
    const big = new File(['x'], 'buyuk.pdf', { type: 'application/pdf' });
    Object.defineProperty(big, 'size', { value: 11 * 1024 * 1024 });
    await user.upload(within(docs).getByLabelText('Geri çağırma belgesi seç'), big);
    expect(await within(docs).findByText('Belge en fazla 10 MB olabilir.')).toBeInTheDocument();
    expect(api.find('POST', '/stock/recalls/r-1/documents')).toHaveLength(0);
  });

  it('kapanmış geri çağırmada belge silinemez', async () => {
    const { dialog } = await open({ 'GET /stock/recalls/r-1': detail({ canRemoveDocuments: false }, { status: 'CLOSED', canClose: false }) });
    const docs = await within(dialog).findByRole('region', { name: 'Belgeler' });
    expect(within(docs).queryByRole('button', { name: /belgesini kaldır/ })).toBeNull();
    expect(within(docs).getByText(/belge eklenebilir ama belgeler silinemez/)).toBeInTheDocument();
  });

  it('depo sayımı: özet, sayım girişi, onay ve dört göz bilgisi; kapatmada uyarı', async () => {
    const { api, user, dialog } = await open({
      'GET /stock/recalls/r-1': detail(),
      'POST /stock/recalls/r-1/counts': detail(),
      'POST /stock/recalls/r-1/counts/c-1/confirm': detail(),
      'POST /stock/recalls/r-1/close': { ...detail({}, { status: 'CLOSED', canClose: false }), warning: 'Depo sayımı onaylanmadan kapatıldı: 1 depo sayılmadı.' },
    });
    const sec = await within(dialog).findByRole('region', { name: 'Depo sayımı' });
    expect(sec).toHaveTextContent('2 depo: 1 sayılmadı, 1 onay bekliyor, 0 onaylandı.');
    expect(within(sec).getByText('Onay bekliyor')).toBeInTheDocument();
    expect(within(sec).getByText('Sayılmadı')).toBeInTheDocument();
    expect(sec).toHaveTextContent('Sayılan 5 lt');

    await user.click(within(sec).getByRole('button', { name: 'Merkez · Ana depo sayımını onayla' }));
    await waitFor(() => expect(api.find('POST', '/stock/recalls/r-1/counts/c-1/confirm')).toHaveLength(1));

    await user.click(within(sec).getByRole('button', { name: 'Merkez · Bar deposu say' }));
    const form = within(sec).getByRole('group', { name: 'Merkez · Bar deposu sayımı' });
    await user.click(within(form).getByRole('button', { name: 'Sayımı kaydet' }));
    expect(within(form).getByText(/Sayılan miktarı yazın/)).toBeInTheDocument();
    await user.type(within(form).getByLabelText('Merkez · Bar deposu sayılan miktar'), '1,5');
    await user.click(within(form).getByRole('button', { name: 'Sayımı kaydet' }));
    await waitFor(() => expect(api.find('POST', '/stock/recalls/r-1/counts')).toHaveLength(1));
    expect(api.find('POST', '/stock/recalls/r-1/counts')[0].body).toEqual({ lotId: 'l-2', countedQuantity: 1.5, note: null });

    await user.click(within(dialog).getByRole('button', { name: 'Geri çağırmayı sonuçlandır' }));
    expect(within(dialog).getByText(/Depo sayımı tamamlanmadı/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Onayla ve kapat' }));
    expect(await within(dialog).findByText('Depo sayımı onaylanmadan kapatıldı: 1 depo sayılmadı.')).toBeInTheDocument();
  });

  it('sayımı giren kişiye dört göz bilgisini gösterir, onay düğmesi çıkmaz', async () => {
    const base = detail();
    const mine = { ...base, lots: [{ ...base.lots[0], count: { ...base.lots[0].count!, countedByMe: true, canConfirm: false } }], countSummary: { total: 1, notCounted: 0, pending: 1, confirmed: 0 } };
    const { dialog } = await open({ 'GET /stock/recalls/r-1': mine });
    const sec = await within(dialog).findByRole('region', { name: 'Depo sayımı' });
    expect(within(sec).getByText(/Sayımı siz girdiniz; onayı ikinci bir yetkili vermeli/)).toBeInTheDocument();
    expect(within(sec).queryByRole('button', { name: /sayımını onayla/ })).toBeNull();
  });
});
