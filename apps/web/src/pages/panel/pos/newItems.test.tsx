import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { fmtDate, fmtMoneyWhole } from '../../../lib/format';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import type { NewItemRow } from './NewItems';

const item = (name: string, over: Partial<NewItemRow> = {}): NewItemRow => ({ menuItemId: name, name, saleUnit: 'PIECE', categoryName: 'Tatlılar', start: '2026-11-20', verdict: 'GOOD', perDay: 12.5, firstPerDay: 10, sameShopsPerDay: 12.5, change: 25, monthly: 450_000, rank: 2, of: 9, taken: false, ...over });

function open(answer: object, permissions: object = {}) {
  const a = ownerAccess();
  const access = { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', SALES_VIEW: 'ACCOUNT', ...permissions }, modules: { POS: true } } as MyAccess;
  return renderApp(`/panel/satis-ekrani/katalog?isletme=${BUSINESS_ID}`, {
    token: 'tok',
    accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(access),
      'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Kafe' }],
      'GET /pos/menu': { business: { id: BUSINESS_ID, name: 'Kafe', currency: 'TRY' }, canEditCatalog: true, branches: [{ id: BRANCH_ID, name: 'Kadıköy', editable: true }], productCategories: [], categories: [], items: [] },
      'GET /pos/menu/link-options': { recipes: [], soldProducts: [] },
      'GET /pos/option-groups': { groups: [] },
      'GET /pos/set-slots': { slots: [] },
      'GET /pos/menu/new-items': answer,
    },
  });
}
const rows = async () => within(await screen.findByRole('region', { name: 'Yeni ürünler tuttu mu' })).getAllByRole('listitem');

describe('yeni ürünler tuttu mu', () => {
  it('sonucu, günlük satışı ve kategorisindeki yeri yazar', async () => {
    open({
      currency: 'TRY',
      items: [
        item('Ekler', { verdict: 'FADING', perDay: 21, firstPerDay: 20, sameShopsPerDay: 21, tickets: 67 }),
        item('Kıyma', { verdict: 'SLOW', saleUnit: 'KG', perDay: 1.5, firstPerDay: null, sameShopsPerDay: null }),
        item('Tiramisu', { taken: true, tickets: 67 }),
        item('Su', { verdict: 'OK', rank: null, of: 2, perDay: 30, firstPerDay: 20, sameShopsPerDay: 10 }),
      ],
    });
    expect(await rows()).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Tümünü göster (4)' }));
    const shown = await rows();
    expect(shown).toHaveLength(4);
    expect(shown[0]).toHaveTextContent(`EklerAyda ${fmtMoneyWhole(450_000)} ciro`);
    expect(shown[0]).toHaveTextContent('İlgi azaldı. Günde 21 adet satılıyor; ilk iki haftada 20 adet satılıyordu. Günlük adisyon sayısı %67 arttı, ürünün satışı o kadar artmadı.');
    expect(shown[0]).toHaveTextContent(`Satışı ${fmtDate('2026-11-20')} günü başladı. Kategorisindeki 9 ürün içinde 2. sırada. (Tatlılar)`);
    expect(shown[1]).toHaveTextContent('Kategorisine göre az satıyor. Günde 1,5 kg satılıyor.');
    expect(shown[2]).toHaveTextContent('Tuttu. Günde 12,5 adet satılıyor; ilk iki haftada 10 adet satılıyordu. Aynı kategorideki öteki ürünlerin satışı düştü; satışının bir bölümü onlardan gelmiş olabilir.');
    const last = shown[3];
    expect(last).toHaveTextContent('Günde 30 adet satılıyor. En az dört haftadır satıldığı şubelerde günde 10 adet; ilk iki haftada 20 adet satılıyordu.');
    expect(last).not.toHaveTextContent('sırada');
    expect(last).not.toHaveTextContent('Tuttu');
  });

  it('boşken, eski sunucuda ve satışı göremeyen kişide çıkmaz', async () => {
    for (const [answer, permissions] of [[{ currency: 'TRY', items: [] }, {}], [reply(404, { message: 'Cannot GET' }), {}], [{ currency: 'TRY', items: [item('Ekler')] }, { SALES_VIEW: undefined }]] as const) {
      const { unmount } = open(answer, permissions);
      await screen.findByRole('tab', { name: 'Ürünler', selected: true });
      await new Promise((r) => setTimeout(r, 50));
      expect(screen.queryByText('Yeni ürünler tuttu mu')).toBeNull();
      unmount();
    }
  });
});
