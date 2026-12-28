/**
 * Sevkiyat: satır satır teslim alma, teslim farkı özeti, fark raporu,
 * transfer formunda barkodla satır açma ve ürün kartında "talep edilebilir".
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { TransferDetail, TransferDifferences } from '../../../lib/stock2';
import { BRANCH_ID, BUSINESS_ID, type FakeRequest } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { baseRoutes, lookup, product, productList, signedIn, stockAccess, WH_BAR, WH_MAIN } from './fixtures';

const row = {
  id: 't-1',
  documentNo: 'TRF-20261212-001',
  transferDate: '2026-12-12',
  status: 'IN_TRANSIT' as const,
  statusLabel: 'Yolda',
  direction: 'IN' as const,
  sourceBusinessId: BUSINESS_ID,
  sourceBranchId: 'b-merkez',
  sourceBranchName: 'Merkez',
  sourceBusinessName: 'Yılmaz Kafe',
  sourceWarehouseId: WH_BAR,
  sourceWarehouseName: 'Merkez depo',
  targetBusinessId: BUSINESS_ID,
  targetBranchId: BRANCH_ID,
  targetBranchName: 'Kadıköy',
  targetBusinessName: 'Yılmaz Kafe',
  targetWarehouseId: WH_MAIN,
  targetWarehouseName: 'Ana depo',
  crossBusiness: false,
  invoiced: false,
  vatRate: 10,
  totalAmount: 40_000,
  lineCount: 2,
  note: null,
  sentByName: 'Merkez Müdürü',
  createdAt: '2026-12-12T08:00:00Z',
  receivedAt: null,
  receivedByName: null,
  cancelledAt: null,
  cancelledByName: null,
  cancelReason: null,
  hasDifference: false,
};

const line = (id: string, name: string, quantity: number, unit: string, over: Partial<TransferDetail['lines'][number]> = {}): TransferDetail['lines'][number] => ({
  id,
  productId: `p-${id}`,
  productName: name,
  productCode: 'STK',
  targetProductId: `p-${id}`,
  targetProductName: name,
  quantity,
  unitId: 'u',
  unit,
  baseQuantity: quantity,
  baseUnit: unit,
  targetQuantity: quantity,
  targetUnit: unit,
  unitPrice: 1000,
  discountBp: 0,
  lineTotal: quantity * 1000,
  baseCost: 1000,
  receivedQuantity: null,
  damagedQuantity: null,
  differenceReason: null,
  differenceReasonLabel: null,
  differenceNote: null,
  lossAmount: 0,
  ...over,
});

const inTransit = (): TransferDetail => ({
  ...row,
  lines: [line('l-un', 'Un', 10, 'kg'), line('l-sut', 'Süt', 10, 'lt')],
  invoices: [],
  can: { edit: false, receive: true, cancel: false, invoice: false, addPhoto: false },
  photos: [],
  requests: [],
  shortageAction: null,
  shortageActionLabel: null,
  receiveNote: null,
});

const list = (items: object[]) => ({ from: '2026-11-14', to: '2026-12-13', items, groups: null, total: { count: items.length, amount: 0, inTransit: 1 }, canCreate: true });

async function openReceive(routes: Record<string, unknown>) {
  const user = userEvent.setup({ delay: null });
  const { api } = renderApp(`/panel/stok/transfer?sube=${BRANCH_ID}`, {
    ...signedIn,
    routes: { ...baseRoutes(stockAccess()), 'GET /stock/transfers': list([row]), 'GET /stock/transfers/t-1': inTransit(), ...routes },
  });
  await user.click(await screen.findByText('TRF-20261212-001'));
  const detail = await screen.findByRole('dialog', { name: 'Transfer TRF-20261212-001' });
  await user.click(within(detail).getByRole('button', { name: 'Teslim al' }));
  const dialog = await screen.findByRole('dialog', { name: 'Teslim al: TRF-20261212-001' });
  return { user, api, dialog };
}

describe('satır satır teslim alma', () => {
  it('transfer ayrıntısında kuruş altı birim fiyatı yuvarlamaz', async () => {
    const user = userEvent.setup();
    const transfer = inTransit();
    transfer.lines[0].exactUnitPrice = 1000.000001;
    renderApp(`/panel/stok/transfer?sube=${BRANCH_ID}`, {
      ...signedIn,
      routes: { ...baseRoutes(stockAccess()), 'GET /stock/transfers': list([row]), 'GET /stock/transfers/t-1': transfer },
    });
    await user.click(await screen.findByText('TRF-20261212-001'));
    const detail = await screen.findByRole('dialog', { name: 'Transfer TRF-20261212-001' });
    expect(await within(detail).findByText(/10,00000001/)).toBeInTheDocument();
  });

  it('eksik girilince akıbet seçilmeden gönderilmez; seçilince yalnız farklı satırlar gönderilir', async () => {
    const { user, api, dialog } = await openReceive({ 'POST /stock/transfers/t-1/receive': () => ({ ...inTransit(), status: 'RECEIVED' }) });
    const gelen = within(dialog).getByLabelText('1. satır gelen miktar');
    await user.clear(gelen);
    await user.type(gelen, '8');
    await user.type(within(dialog).getByLabelText('1. satır hasarlı miktar'), '1');
    await user.type(within(dialog).getByLabelText('1. satır notu'), 'Paket yırtık');
    expect(within(dialog).getByText('Eksik')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Sayıma göre teslim al' }));
    expect(within(dialog).getByText(/kaynağa geri mi alınacağını/)).toBeInTheDocument();
    expect(api.find('POST', '/stock/transfers/t-1/receive')).toHaveLength(0);

    await user.click(within(dialog).getByLabelText(/Kaynağa geri al/));
    await user.click(within(dialog).getByRole('button', { name: 'Sayıma göre teslim al' }));
    await waitFor(() => expect(api.find('POST', '/stock/transfers/t-1/receive')).toHaveLength(1));
    expect(api.find('POST', '/stock/transfers/t-1/receive')[0].body).toEqual({
      lines: [{ lineId: 'l-un', receivedQuantity: 8, damagedQuantity: 1, note: 'Paket yırtık' }],
      shortageAction: 'RETURN_TO_SOURCE',
    });
  });

  it('hasarlı gelenden çok olamaz', async () => {
    const { user, api, dialog } = await openReceive({});
    await user.type(within(dialog).getByLabelText('2. satır hasarlı miktar'), '12');
    await user.click(within(dialog).getByRole('button', { name: 'Sayıma göre teslim al' }));
    expect(within(dialog).getByText('Süt: hasarlı miktar gelen miktardan çok olamaz.')).toBeInTheDocument();
    expect(api.find('POST', '/stock/transfers/t-1/receive')).toHaveLength(0);
  });

  it('"Hepsi tam geldi" boş gövdeyle eskisi gibi tamamını alır', async () => {
    const { user, api, dialog } = await openReceive({ 'POST /stock/transfers/t-1/receive': () => ({ ...inTransit(), status: 'RECEIVED' }) });
    await user.click(within(dialog).getByRole('button', { name: 'Hepsi tam geldi' }));
    await waitFor(() => expect(api.find('POST', '/stock/transfers/t-1/receive')).toHaveLength(1));
    expect(api.find('POST', '/stock/transfers/t-1/receive')[0].body).toEqual({});
  });

  it('farklı teslim ayrıntıda rozet, fark satırı, kayıp değeri ve talep bağlantısıyla görünür', async () => {
    const received: TransferDetail = {
      ...inTransit(),
      status: 'RECEIVED',
      statusLabel: 'Teslim alındı',
      hasDifference: true,
      receivedAt: '2026-12-12T12:00:00Z',
      receivedByName: 'Kadıköy Müdürü',
      shortageAction: 'WRITE_OFF',
      shortageActionLabel: 'Yolda kayıp sayıldı',
      receiveNote: 'Koli ıslak',
      requests: [{ id: 'r-1', documentNo: 'TLP-20261212-001' }],
      can: { edit: false, receive: false, cancel: true, invoice: false, addPhoto: true },
      lines: [
        line('l-un', 'Un', 10, 'kg', { receivedQuantity: 8, damagedQuantity: 1, differenceReason: 'SHORT', differenceReasonLabel: 'Eksik geldi', lossAmount: 3000 }),
        line('l-sut', 'Süt', 10, 'lt', { receivedQuantity: 10, damagedQuantity: 0 }),
      ],
    };
    const user = userEvent.setup({ delay: null });
    renderApp(`/panel/stok/transfer?sube=${BRANCH_ID}`, {
      ...signedIn,
      routes: { ...baseRoutes(stockAccess()), 'GET /stock/transfers': list([{ ...row, status: 'RECEIVED', statusLabel: 'Teslim alındı', hasDifference: true }]), 'GET /stock/transfers/t-1': received },
    });
    expect(await screen.findByText('Farklı teslim')).toBeInTheDocument();
    await user.click(screen.getByText('TRF-20261212-001'));
    const detail = await screen.findByRole('dialog', { name: 'Transfer TRF-20261212-001' });
    expect(within(detail).getByText(/Eksik: Yolda kayıp sayıldı · Kayıp değeri/)).toBeInTheDocument();
    const diffs = within(detail).getByRole('list', { name: 'Teslim farkları' });
    expect(within(diffs).getAllByRole('listitem')).toHaveLength(1);
    expect(within(diffs).getByText(/Un: gönderilen 10, gelen 8, hasarlı 1 kg · Eksik geldi/)).toBeInTheDocument();
    expect(within(detail).getByText('Teslim notu: Koli ıslak')).toBeInTheDocument();
    expect(within(detail).getByRole('link', { name: 'TLP-20261212-001' })).toHaveAttribute('href', '/panel/stok/urun-talepleri?ara=TLP-20261212-001');
    expect(within(detail).getByRole('button', { name: 'Fotoğraf ekle' })).toBeInTheDocument();
    expect(within(detail).queryByRole('button', { name: 'Teslim al' })).toBeNull();
  });
});

describe('teslim farkları raporu', () => {
  it('toplamları ve satırları gösterir; neden süzgeci sorguya girer', async () => {
    const report: TransferDifferences = {
      from: '2026-11-14',
      to: '2026-12-13',
      items: [
        {
          transferId: 't-1',
          lineId: 'l-un',
          documentNo: 'TRF-20261212-001',
          transferDate: '2026-12-12',
          receivedAt: '2026-12-12T12:00:00Z',
          receivedByName: 'Kadıköy Müdürü',
          source: 'Merkez / Merkez depo',
          target: 'Kadıköy / Ana depo',
          productId: 'p-un',
          productName: 'Un',
          productCode: 'STK-1',
          unit: 'kg',
          sent: 10,
          received: 8,
          damaged: 1,
          difference: -2,
          reason: 'SHORT',
          reasonLabel: 'Eksik geldi',
          note: 'Paket yırtık',
          shortageAction: 'WRITE_OFF',
          shortageActionLabel: 'Yolda kayıp sayıldı',
          lossAmount: 3000,
          photoCount: 2,
        },
      ],
      total: { transfers: 1, lines: 1, short: 1, over: 0, damaged: 1, lossAmount: 3000 },
    };
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(`/panel/stok/transfer?sube=${BRANCH_ID}&gorunum=fark`, {
      ...signedIn,
      routes: { ...baseRoutes(stockAccess()), 'GET /stock/transfers': list([]), 'GET /stock/transfer-differences': report },
    });
    const table = await screen.findByRole('table', { name: 'Teslim farkları' });
    expect(within(table).getByText('Un')).toBeInTheDocument();
    expect(within(table).getByText('-2')).toBeInTheDocument();
    expect(within(table).getByText('2 fotoğraf')).toBeInTheDocument();
    expect(screen.getByText('Farklı transfer')).toBeInTheDocument();
    await user.click(screen.getByLabelText('Fark nedeni'));
    await user.click(await screen.findByRole('option', { name: 'Hasarlı geldi' }));
    await waitFor(() => expect(api.find('GET', '/stock/transfer-differences').at(-1)?.query.get('reason')).toBe('DAMAGED'));
  });
});

describe('transfer formu ve ürün kartı', () => {
  it('ürün kutusuna barkod okutunca ürün seçilir ve yeni satır açılır', async () => {
    const user = userEvent.setup({ delay: null });
    renderApp(`/panel/stok/transfer?sube=${BRANCH_ID}`, {
      ...signedIn,
      routes: {
        ...baseRoutes(stockAccess()),
        'GET /stock/transfers': list([]),
        'GET /stock/transfers/targets': { items: [], financeActive: false },
        'GET /stock/products/lookup': lookup,
      },
    });
    await user.click((await screen.findAllByRole('button', { name: 'Transfer yap' }))[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Depo transferi' });
    expect(within(dialog).getByText(/Barkod okuyucuyla ürün kutusuna okutun/)).toBeInTheDocument();
    const picker = await within(dialog).findByLabelText('1. ürün');
    await user.click(picker);
    await user.paste('STK-0002');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(picker).toHaveValue('Süt'));
    expect(within(dialog).getByLabelText('2. ürün')).toBeInTheDocument();
  });

  it('ürün kartında "Talep edilebilir" anahtarı gövdeye girer', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp('/panel/stok/urunler', {
      ...signedIn,
      routes: {
        ...baseRoutes(stockAccess()),
        'GET /stock/products': productList({ items: [], total: { count: 0, criticalCount: 0, stockValue: 0, unpricedCount: 0, archivedCount: 0 } }),
        'GET /stock/categories': { canManage: true, items: [{ id: 'c-kuru', name: 'Kuru gıda', sortOrder: 0, archived: false, productCount: 0 }] },
        'POST /stock/products': (r: FakeRequest) => ({ ...product(), ...(r.body as object) }),
      },
    });
    await user.click((await screen.findAllByRole('button', { name: 'Ürün ekle' }))[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Ürün kartı ekle' });
    await user.type(within(dialog).getByLabelText(/Ürün adı/), 'Pirinç');
    await user.click(within(dialog).getByLabelText(/Kategori/));
    await user.click(await screen.findByRole('option', { name: 'Kuru gıda' }));
    const stockUnit = within(dialog).getByRole('combobox', { name: /^Stok birimi/ });
    const displayUnit = within(dialog).getByRole('combobox', { name: /^Gösterim birimi/ });
    expect(displayUnit).toHaveTextContent('Stok birimiyle aynı');
    expect(displayUnit).toHaveAttribute('aria-disabled', 'true');
    await user.click(stockUnit);
    await user.click(await screen.findByRole('option', { name: 'Gram (g)' }));
    await user.click(within(dialog).getByLabelText('Talep edilebilir'));
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/stock/products')).toHaveLength(1));
    expect(api.find('POST', '/stock/products')[0].body).toMatchObject({ name: 'Pirinç', requestable: true });
  });
});
