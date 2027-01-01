import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { fmtMoneyWhole } from '../../../lib/format';
import { POS_PATHS } from '../../../lib/posPanel';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes, type Route } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import type { LostSalesItem } from './LostSales';

const item = (name: string, over: Partial<LostSalesItem> = {}): LostSalesItem => ({ menuItemId: name, name, saleUnit: 'PIECE', days: 6, quantity: 42, perDay: 7, amount: 210_000, usualStart: '15:30', ...over });
const list = (items: LostSalesItem[]) => ({ from: '2026-12-05', to: '2027-01-01', currency: 'TRY', amount: 300_000, count: items.length, items });
const open = (lost: Route, permissions: object = {}) => {
  const owner = ownerAccess();
  const access = { ...owner, permissions: { ...owner.permissions, POS_MANAGE: 'ACCOUNT', SALES_VIEW: 'ACCOUNT', ...permissions }, modules: { ...owner.modules, POS: true } } as MyAccess;
  return renderApp(POS_PATHS.stockOuts, {
    token: 'tok', accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(access),
      'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }],
      'GET /pos/branch-stock-outs/board': { branch: { id: BRANCH_ID, name: 'Kadıköy', timezone: 'Europe/Istanbul' }, categories: [], items: [{ id: 'x', name: 'Çay', categoryId: null, saleUnit: 'PIECE', groupIds: [] }], optionGroups: [], marks: [] },
      'GET /pos/stock-outs/lost-sales': lost,
    },
  });
};

describe('tükendiği için kaçan satış', () => {
  it('toplamı, ürünleri, eksik adedi ve bittiği saati yazar; gerisi istenince açılır', async () => {
    open(list([item('Börek'), item('Kıyma', { saleUnit: 'KG', quantity: 2.5, perDay: 1.3, days: 2, usualStart: null }), item('Çorba', { days: 1, quantity: 5 }), item('Poğaça', { perDay: 0 })]));
    const card = within(await screen.findByRole('region', { name: /kaçan satış/ }));
    expect(card.getByRole('heading')).toHaveTextContent(`yaklaşık ${fmtMoneyWhole(300_000)}`);
    const rows = card.getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('6 gün tükendi, yaklaşık 42 adet satılamadı. Tükendiği günlerde 7 adet daha hazırlansa yeterdi. Genelde 15:30 civarında bitiyor.');
    expect(rows[1]).toHaveTextContent('yaklaşık 2,5 kg satılamadı. Tükendiği günlerde 1,3 kg daha hazırlansa yeterdi.');
    expect(rows[1]).not.toHaveTextContent('Genelde');
    expect(rows[2]).toHaveTextContent('1 gün tükendi, yaklaşık 5 adet satılamadı.');
    await userEvent.click(card.getByRole('button', { name: 'Tümünü göster (4)' }));
    expect(card.getAllByRole('listitem')[3]).toHaveTextContent(/yaklaşık 42 adet satılamadı\.(?!.*hazırlansa)/); // cihaz arızası: hazırlık yetmezdi
    expect(card.getAllByRole('listitem')).toHaveLength(4);
  });

  it('kaçan satış yoksa ve eski sunucuda görünmez; satış yetkisi olmayana sorulmaz', async () => {
    for (const lost of [list([]), reply(404, { message: 'Cannot GET' })]) {
      const { unmount } = open(lost);
      await screen.findByText('Çay');
      expect(screen.queryByText(/kaçan satış/)).toBeNull();
      unmount();
    }
    const { api } = open(list([item('Börek')]), { SALES_VIEW: undefined });
    await screen.findByText('Çay');
    expect(api.find('GET', '/pos/stock-outs/lost-sales')).toEqual([]);
  });
});
