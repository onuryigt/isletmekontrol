/** Zayi sayfasında her hafta aynı gün atılan ürünler: gün, sıklık, öneri, görev ve kayıtlara geçiş. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { BRANCH_ID, reply } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { baseRoutes, signedIn, stockAccess } from './fixtures';
import type { WeekdayWaste } from './WasteWeekdays';

const kg = { id: 'kg', name: 'Kilogram', abbreviation: 'kg', family: 'WEIGHT', ratio: 1000 } satisfies WeekdayWaste['unit'];
const bread: WeekdayWaste = {
  productId: 'p-1', productName: 'Ekmek', branchId: BRANCH_ID, branchName: 'Kadıköy', unit: kg, displayUnit: null, reasonId: 'r-1', reasonName: 'Bozulma', surplus: true, canAssign: true, weeklyCost: 45_000,
  days: [{ weekday: 1, hits: 4, usual: 3.5, least: 2 }, { weekday: 7, hits: 3, usual: 5, least: 4 }],
};
const wastes = { from: '2026-12-01', to: '2026-12-31', page: 1, pageSize: 100, count: 0, items: [], total: { count: 0, cost: 0, unpricedCount: 0 }, groupBy: 'reason', groups: [], reasons: [], canCreate: true, seesCost: true };
const open = (weekdays: unknown) =>
  renderApp('/panel/stok/zayi?durum=ACTIVE', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/wastes': wastes, 'GET /stock/wastes/weekdays': weekdays as object } });
const list = (...items: WeekdayWaste[]) => ({ from: '2026-12-03', to: '2026-12-30', weeks: 4, more: 0, items });
const title = 'Her hafta aynı gün atılanlar';

describe('her hafta aynı gün atılanlar', () => {
  it('günü, sıklığı ve haftalık tutarı yazar; öneri ayrıntıda yerinde açılır', async () => {
    const user = userEvent.setup({ delay: null });
    open(list(bread, { ...bread, productId: 'p-2', productName: 'Bardak', surplus: false, reasonName: 'Kırılma ya da dökülme', weeklyCost: null, canAssign: false }));
    const [first, second] = within(await screen.findByRole('region', { name: title })).getAllByRole('listitem');
    expect(first).toHaveTextContent('Pazartesi: 4 haftanın 4 tanesinde, genelde 3,5 kg');
    expect(first).toHaveTextContent('Pazar: 4 haftanın 3 tanesinde, genelde 5 kg');
    expect(first).toHaveTextContent('Haftada yaklaşık ₺450,00');
    expect(first).not.toHaveTextContent('Kadıköy'); // tek şube varken adı yazmaz
    await user.click(within(first).getByRole('button', { name: /^Ayrıntı/ }));
    expect(first).toHaveTextContent('Pazartesi: atıldığı her hafta en az 2 kg');
    expect(first).toHaveTextContent('en az bu kadar azaltmayı deneyin');
    expect(second).not.toHaveTextContent('Haftada yaklaşık');
    expect(within(second).queryByRole('button', { name: /Görev ver/ })).toBeNull();
    await user.click(within(second).getByRole('button', { name: /^Ayrıntı/ }));
    expect(second).toHaveTextContent('Neden fazlalık değil');
  });

  it('görev günleri ve öneriyi yazar, tutarı yazmaz', async () => {
    const user = userEvent.setup({ delay: null });
    open(list(bread));
    await user.click(await screen.findByRole('button', { name: /^Görev ver: Ekmek/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Görev ver' });
    expect(within(dialog).getByLabelText(/Başlık/)).toHaveValue('Her hafta aynı gün atılan ürün: Ekmek');
    const text = (within(dialog).getByLabelText('Açıklama') as HTMLTextAreaElement).value;
    expect(text).toContain('Pazartesi: 4 haftanın 4 tanesinde');
    expect(text).toContain('Pazartesi: atıldığı her hafta en az 2 kg');
    expect(text.indexOf('en az 2 kg')).toBeLessThan(text.indexOf('en az bu kadar azaltmayı'));
    expect(text).not.toContain('450');
  });

  it('neden güne göre değişiyorsa azaltma yalnız fazlalık gününe önerilir', async () => {
    const user = userEvent.setup({ delay: null });
    const [mon, sun] = bread.days;
    open(list({ ...bread, days: [{ ...mon, reasonName: 'Bozulma', surplus: true }, { ...sun, reasonName: 'Kırılma ya da dökülme', surplus: false }] }));
    await user.click(await screen.findByRole('button', { name: /^Ayrıntı: Ekmek/ }));
    const row = screen.getByRole('region', { name: title });
    expect(row).toHaveTextContent('Pazar: en çok yazılan neden Kırılma ya da dökülme');
    expect(row).toHaveTextContent('Fazla kalan günler: Pazartesi.');
    expect(row).toHaveTextContent('Neden fazlalık değil, önce ne olduğuna bakın: Pazar.');
    expect(row).not.toHaveTextContent('Pazar: atıldığı her hafta en az');
  });

  it('kayıtları göster, listeyi o ürüne ve dört haftaya getirir', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = open(list(bread));
    await user.click(await screen.findByRole('button', { name: /^Ayrıntı: Ekmek/ }));
    await user.click(screen.getByRole('button', { name: 'Bu ürünün kayıtlarını göster' }));
    await waitFor(() => {
      const last = api.find('GET', '/stock/wastes').at(-1)!.query;
      expect([last.get('q'), last.get('from'), last.get('to'), last.get('status')]).toEqual(['Ekmek', '2026-12-03', '2026-12-30', null]);
    });
  });

  it('ürün yoksa ve eski sunucuda bölüm çizilmez', async () => {
    const empty = open(list());
    await screen.findByText('Süzgeçlere uyan zayi kaydı yok');
    expect(screen.queryByRole('region', { name: title })).toBeNull();
    empty.unmount();
    const { api } = open(() => reply(404, { message: 'Cannot GET /stock/wastes/weekdays' }));
    await waitFor(() => expect(api.find('GET', '/stock/wastes/weekdays')).not.toHaveLength(0));
    await screen.findByText('Süzgeçlere uyan zayi kaydı yok');
    expect(screen.queryByRole('region', { name: title })).toBeNull();
    expect(screen.queryByText(/Cannot GET/)).toBeNull();
  });
});
