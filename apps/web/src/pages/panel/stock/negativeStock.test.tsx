/** Eksiye düşen malzeme: neden, düzeltme düğmesi, izinler, süren sayım, eski sunucu (docs/sozlesme/eksi-stok-nedeni.md). */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { reply } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { baseRoutes, signedIn, stockAccess } from './fixtures';
import type { NegativeItem } from './NegativeStock';

const status = {
  business: { id: 'biz' }, businesses: [{ id: 'biz', name: 'Kafe' }], categories: [], warehouses: [], items: [], truncated: false,
  total: { stockValue: 0, unpricedCount: 0, criticalCount: 0, zeroCount: 0, negativeCount: 0, levelMissingCount: 0 },
};
const item = (name: string, reasons: NegativeItem['reasons'], extra: Partial<NegativeItem> = {}): NegativeItem => ({
  product: { id: `p-${name}`, name, unitId: 'u-kg', unit: 'kg' }, warehouse: { id: 'w-1', name: 'Mutfak' }, branch: { id: 'b-1', name: 'Moda', businessId: 'biz' },
  quantity: -4, value: 12_000, since: '2026-12-28', lastIn: { day: '2026-12-20', quantity: 10 }, lastCount: null, countId: null, reasons, ...extra,
});
const show = (items: unknown, access: object = {}) => renderApp('/panel/stok/durum', { ...signedIn, routes: { ...baseRoutes({ ...stockAccess(), ...access } as never), 'GET /stock/levels': status, 'GET /stock/levels/negative': items, 'POST /stock/counts': { results: [{ countId: 'c-9' }] } } });

describe('eksiye düşen malzemeler', () => {
  it('nedeni ve düzeltilecek yeri yazar; ilk üçü görünür, ötekiler açılır', async () => {
    show({ count: 5, items: [
      item('Süt', [{ kind: 'order', covers: true, more: 1, id: 'o-1', no: 'S-00012', supplierName: 'Toptan', quantity: 20, expectedDate: '2026-12-27' }, { kind: 'warehouse', covers: false, id: 'w-2', name: 'Ana depo', quantity: 2.5 }]),
      item('Un', [{ kind: 'recipe', id: 'r-1', name: 'Poğaça', perPortion: 100, usualEntry: 50 }]),
      item('Tuz', [], { value: null, lastIn: null, countId: 'c-1' }),
      item('Sos', [{ kind: 'transfer', covers: true, more: 0, id: 't-1', no: 'TR-0004', from: 'Merkez · Depo', quantity: 6, day: '2026-12-26' }]),
    ] });
    const box = await screen.findByRole('region', { name: 'Eksiye düşen 5 malzeme' });
    expect(within(box).getByText('S-00012 siparişi teslim alınmamış görünüyor: Toptan, 20 kg, beklenen gün 27 Ara 2026. Böyle 1 kayıt daha var.')).toBeInTheDocument();
    expect(within(box).getByRole('link', { name: 'Siparişten teslim al: Süt' })).toHaveAttribute('href', '/panel/stok/satin-alma?sekme=teslim&siparis=o-1');
    expect(within(box).getByText('Ayrıca: Mal başka depoda duruyor: Ana depo, 2,5 kg. Taşındıysa transferi yazılmamış. Yazılsa da eksiği tek başına kapatmaz.')).toBeInTheDocument();
    expect(within(box).getByText(/bir porsiyon 100 kg harcıyor; genelde bir alışta 50 kg geliyor/)).toBeInTheDocument();
    expect(within(box).getByRole('link', { name: 'Reçeteyi kontrol et: Un' })).toHaveAttribute('href', '/panel/stok/receteler?isletme=biz&malzeme=p-Un');
    expect(within(box).getByText(/Kayıtlarda nedeni görünmüyor/)).toBeInTheDocument();
    expect(within(box).getByRole('link', { name: 'Süren sayımı aç: Tuz' })).toHaveAttribute('href', '/panel/stok/sayim/c-1');
    expect(within(box).queryByText('Sos')).toBeNull();
    await userEvent.setup({ delay: null }).click(within(box).getByRole('button', { name: 'Hepsini göster (4)' }));
    expect(within(box).getByRole('link', { name: 'Sevkiyatı aç: Sos' }).getAttribute('href')).toContain('durum=IN_TRANSIT&bas=2026-12-26&bit=2026-12-26&ara=TR-0004');
    expect(within(box).getByText('1 ürün daha var; şube ya da depo seçerek daraltın.')).toBeInTheDocument();
  });

  it('"Bunu say" yalnız o malzemeyle sayım açar', async () => {
    const { api } = show({ count: 1, items: [item('Süt', [])] });
    await userEvent.setup({ delay: null }).click(await screen.findByRole('button', { name: 'Bunu say: Süt' }));
    await waitFor(() => expect(api.find('POST', '/stock/counts')[0]?.body).toEqual({ warehouseIds: ['w-1'], productIds: ['p-Süt'] }));
  });

  it('yalnız görme izni olan nedeni okur, düğme görmez', async () => {
    show({ count: 1, items: [item('Süt', [{ kind: 'neverIn' }], { lastIn: null })] }, { permissions: { STOCK_VIEW: 'ALL' } });
    const box = await screen.findByRole('region', { name: 'Eksiye düşen 1 malzeme' });
    expect(within(box).getByText('Bu depoya hiç giriş yazılmamış.')).toBeInTheDocument();
    expect(within(box).queryAllByRole('link')).toHaveLength(0);
    expect(within(box).queryAllByRole('button')).toHaveLength(0);
  });

  it('eksi yoksa ve eski sunucuda bölüm çıkmaz', async () => {
    const { api } = show(() => reply(404, { statusCode: 404, message: 'Cannot GET' }));
    await waitFor(() => expect(api.find('GET', '/stock/levels/negative')).not.toHaveLength(0));
    expect(await screen.findByText('Sıfır bakiye')).toBeInTheDocument();
    expect(screen.queryByText(/Eksiye düşen/)).toBeNull();
  });
});
