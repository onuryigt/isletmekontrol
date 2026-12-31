/** Teslim farkları ekranında tekrar eden eksik ve hasar: yol, sıklık, kayıp, sorunun yeri, görev. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { BRANCH_ID, reply } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { baseRoutes, signedIn, stockAccess } from './fixtures';
import type { TransferRepeat } from './TransferRepeats';

const base: TransferRepeat = {
  productId: 'p-1', productName: 'Domates', unit: 'kg', sourceWarehouseId: 'w-1', targetBranchId: BRANCH_ID,
  source: { branchId: 'b-merkez', branchName: 'Merkez', warehouseName: 'Ana depo' }, target: { branchId: BRANCH_ID, branchName: 'Kadıköy' },
  shipments: 6, badShipments: 4, shortShipments: 4, damagedShipments: 0, sent: 60, short: 7.5, damaged: 0, lossAmount: 45_000, reason: 'SHORT',
  lastDay: '2026-12-10', lastTransferId: 't-9', origin: 'ROUTE', others: { shipments: 5, badShipments: 0 }, task: { branchId: BRANCH_ID, allowed: true },
};
const empty = { from: '2026-11-14', to: '2026-12-13', items: [], total: { transfers: 0, lines: 0, short: 0, over: 0, damaged: 0, lossAmount: 0 } };
const open = (repeats: unknown, access = stockAccess()) =>
  renderApp(`/panel/stok/transfer?sube=${BRANCH_ID}&gorunum=fark`, {
    ...signedIn,
    routes: {
      ...baseRoutes(access),
      'GET /stock/transfers': { items: [], total: 0, page: 1, pageSize: 50 },
      'GET /stock/transfer-differences': empty,
      'GET /stock/transfer-differences/repeats': repeats as object,
    },
  });
const list = (...items: TransferRepeat[]) => ({ from: '2026-11-14', to: '2026-12-13', limited: false, items });

describe('tekrar eden eksik ve hasar', () => {
  it('yolu, sıklığı, kaybı ve sorunun yerini söyler; ayrıntı yerinde açılır', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = open(list(base, { ...base, productId: 'p-2', productName: 'Süt', damaged: 2, damagedShipments: 1, origin: 'SOURCE', others: { shipments: 4, badShipments: 3 }, lossAmount: null, task: { branchId: 'b-merkez', allowed: false } }));
    const part = await screen.findByRole('region', { name: 'Tekrar eden eksik ve hasar' });
    const [tomato, milk] = within(part).getAllByRole('listitem');
    expect(tomato).toHaveTextContent('Merkez / Ana depo → Kadıköy');
    expect(tomato).toHaveTextContent(/6 sevkiyatın 4 tanesi eksik geldi · kayıp .*450/);
    expect(tomato).toHaveTextContent('Sorun yalnız bu şubede');
    expect(milk).toHaveTextContent('6 sevkiyatın 4 tanesi eksik ya da hasarlı geldi');
    expect(milk).not.toHaveTextContent('kayıp');
    expect(milk).toHaveTextContent('Sorun gönderen depoda');
    expect(within(milk).queryByRole('button', { name: /Görev ver/ })).toBeNull();
    await user.click(within(milk).getByRole('button', { name: /^Ayrıntı: Süt/ }));
    expect(milk).toHaveTextContent('Gönderilen 60 kg, eksik 7,5 kg, hasarlı 2 kg');
    expect(milk).toHaveTextContent('giden 4 sevkiyatın 3 tanesi sorunlu');
    expect(milk).toHaveTextContent('Önce gönderen depoda');
    expect(api.find('GET', '/stock/transfer-differences/repeats')[0].query.get('branchId')).toBe(BRANCH_ID);
  });

  it('görev dolu açılır, kayıp tutarını yazmaz', async () => {
    const user = userEvent.setup({ delay: null });
    open(list(base));
    await user.click(await screen.findByRole('button', { name: /^Görev ver: Domates/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Görev ver' });
    expect(within(dialog).getByLabelText(/Başlık/)).toHaveValue('Sevkiyatta tekrar eden sorun: Domates');
    const text = (within(dialog).getByLabelText('Açıklama') as HTMLTextAreaElement).value;
    expect(text).toContain('6 sevkiyatın 4 tanesi eksik geldi');
    expect(text).toContain('giden 5 sevkiyat tam ve sağlam geldi');
    expect(text).toContain('Önce taşımaya');
    expect(text).not.toContain('450');
  });

  it('kıyas yoksa sorunun yerini uydurmaz; üçten çoğu istenince açılır', async () => {
    const user = userEvent.setup({ delay: null });
    open(list(...['A', 'B', 'C', 'D'].map((n) => ({ ...base, productId: n, productName: `Ürün ${n}`, origin: null, others: { shipments: 0, badShipments: 0 } }))));
    const part = await screen.findByRole('region', { name: 'Tekrar eden eksik ve hasar' });
    expect(within(part).queryByText(/Sorun gönderen depoda|Sorun yalnız/)).toBeNull();
    expect(within(part).getAllByRole('listitem')).toHaveLength(3);
    await user.click(within(part).getByRole('button', { name: 'Hepsini göster (4)' }));
    expect(within(part).getAllByRole('listitem')).toHaveLength(4);
    await user.click(within(part).getByRole('button', { name: /^Ayrıntı: Ürün D/ }));
    expect(part).toHaveTextContent('sorunun yeri söylenemiyor');
  });

  it('eski sunucuda ve tekrar yokken bölüm hiç çizilmez', async () => {
    const { api } = open(reply(404, { statusCode: 404, message: 'Cannot GET' }));
    await screen.findByText('Bu aralıkta teslim farkı yok');
    await waitFor(() => expect(api.find('GET', '/stock/transfer-differences/repeats').length).toBeGreaterThan(0));
    expect(screen.queryByText('Tekrar eden eksik ve hasar')).toBeNull();
    expect(screen.queryByText('Cannot GET')).toBeNull();
  });

  it('süzgeç değişince eski satırlar kalmaz; ilk süzgeçte tekrar yoksa sonraki yine gelir', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = open(({ query }: { query: URLSearchParams }) => (query.get('branchId') ? list(base) : list({ ...base, productId: 'p-9', productName: 'Biber' })));
    expect(await screen.findByRole('region', { name: 'Tekrar eden eksik ve hasar' })).toHaveTextContent('Domates');
    await user.click(screen.getByRole('combobox', { name: 'Şube' }));
    await user.click(await screen.findByRole('option', { name: 'Bütün şubeler' }));
    await waitFor(() => expect(screen.getByRole('region', { name: 'Tekrar eden eksik ve hasar' })).toHaveTextContent('Biber'));
    expect(screen.getByRole('region', { name: 'Tekrar eden eksik ve hasar' })).not.toHaveTextContent('Domates');
    expect(api.find('GET', '/stock/transfer-differences/repeats').at(-1)!.query.get('branchId')).toBeNull();
  });

  it('öteki şubeleri göremeyene "gitmemiş" denmez; sınıra takılan boş liste söylenir', async () => {
    const user = userEvent.setup({ delay: null });
    const first = open(list({ ...base, origin: null, others: { shipments: 0, badShipments: 0, hidden: true } }));
    await user.click(await screen.findByRole('button', { name: /^Ayrıntı: Domates/ }));
    expect(screen.getByText('Öteki şubelere gidenleri görme yetkiniz yok; sorunun yeri söylenemiyor.')).toBeInTheDocument();
    first.unmount();
    open({ ...list(), limited: true });
    expect(await screen.findByText(/Tekrar eden eksik ya da hasar bulunmadı/)).toBeInTheDocument();
  });
});
