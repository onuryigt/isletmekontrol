import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { fmtDate, fmtMoney, fmtMoneyWhole } from '../../../lib/format';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import type { PriceEffectItem } from './PriceEffects';

const item = (name: string, over: Partial<PriceEffectItem> = {}): PriceEffectItem => ({ menuItemId: name, name, saleUnit: 'PIECE', day: '2026-12-01', oldPrice: 10_000, newPrice: 12_000, branchNames: [], verdict: 'WORSE', change: -40, expectedPerDay: 20, perDay: 12, monthly: -150_000, basis: 'PROFIT', category: 0, tickets: 0, ...over });

function open(answer: object, permissions: object = {}) {
  const a = ownerAccess();
  const access = { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', SALES_VIEW: 'ACCOUNT', ...permissions }, modules: { POS: true } } as MyAccess;
  return renderApp(`/panel/satis-ekrani/katalog?isletme=${BUSINESS_ID}&gorunum=toplu`, {
    token: 'tok',
    accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(access),
      'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Kafe' }],
      'GET /pos/menu': { business: { id: BUSINESS_ID, name: 'Kafe', currency: 'TRY' }, canEditCatalog: true, branches: [{ id: BRANCH_ID, name: 'Kadıköy', editable: true }], productCategories: [], categories: [], items: [] },
      'GET /pos/menu/link-options': { recipes: [], soldProducts: [] },
      'GET /pos/option-groups': { groups: [] },
      'GET /pos/set-slots': { slots: [] },
      'GET /pos/menu/price-effects': answer,
    },
  });
}
const rows = async () => within(await screen.findByRole('region', { name: 'Fiyatı artan ürünlerin satışı' })).getAllByRole('listitem');

describe('fiyatı artan ürünlerin satışı', () => {
  it('fiyatı, adedi ve parayı yazar; kâr bilinmiyorsa ciro der', async () => {
    open({
      currency: 'TRY',
      costKnown: false,
      items: [
        item('Börek', { branchNames: ['Kadıköy', 'Moda'] }),
        item('Kıyma', { basis: 'REVENUE', saleUnit: 'KG', category: -20, expectedPerDay: 4.5, perDay: 3 }),
        item('Çay', { verdict: 'BETTER', monthly: 90_000 }),
        item('Su', { verdict: 'HELD', change: 2, monthly: 40_000, basis: 'REVENUE', category: -40, excused: false }),
        item('Kola', { verdict: 'HELD', change: -3, monthly: -40_000, tickets: -25, category: -30 }),
        item('Künefe', { category: null }),
      ],
    });
    const shown = await rows();
    expect(shown).toHaveLength(3);
    expect(shown[0]).toHaveTextContent(`BörekAyda ${fmtMoneyWhole(-150_000)} kâr farkı`);
    expect(shown[0]).toHaveTextContent(`${fmtDate('2026-12-01')} günü ${fmtMoney(10_000)} iken ${fmtMoney(12_000)} oldu. Kadıköy, Moda`);
    expect(shown[0]).toHaveTextContent('Satışı %40 düştü: günde 20 adet beklenirken 12 adet satıldı. Kazancı da azaldı; fiyatı yeniden düşünün.');
    expect(shown[1]).toHaveTextContent('günde 4,5 kg beklenirken 3 kg satıldı. Cirosu da azaldı. Maliyeti bilinmediği için kâr söylenemiyor. Aynı kategorideki öteki ürünler de %20 düştü; o kadarı zamdan sayılmadı.');
    expect(shown[2]).toHaveTextContent(`Ayda +${fmtMoneyWhole(90_000)} kâr farkı`);
    expect(shown[2]).toHaveTextContent('Yine de daha çok kazandırıyor.');
    await userEvent.click(screen.getByRole('button', { name: 'Tümünü göster (6)' }));
    const rest = (await rows()).slice(3);
    expect(rest[0]).toHaveTextContent(`SuAyda +${fmtMoneyWhole(40_000)} ciro farkı`);
    expect(rest[0]).toHaveTextContent('Satışında zamdan dolayı belirgin bir düşüş yok.');
    // Kendi satışı düşmeyen üründe kategorinin düşüşü hesaba girmemiştir.
    expect(rest[0]).not.toHaveTextContent('öteki ürünler');
    // Düşüş yokken eksi para yazılmaz; azalan adisyon söylenir.
    expect(rest[1]).not.toHaveTextContent('Ayda');
    expect(rest[1]).toHaveTextContent('Zamdan dolayı belirgin bir düşüş yok; günlük adisyon sayısı %25 azaldı. Aynı kategorideki öteki ürünler de %30 düştü; o kadarı zamdan sayılmadı.');
    // Kıyaslanacak ürün yoksa fiyatı geri al denmez.
    expect(rest[2]).toHaveTextContent('Kazancı da azaldı. Kategorisinde kıyaslanacak kadar satış yok: düşüş mevsimden de olabilir.');
    expect(rest[2]).not.toHaveTextContent('yeniden düşünün');
  });

  it('boşken, eski sunucuda ve satışı göremeyen kişide çıkmaz', async () => {
    for (const [answer, permissions] of [[{ currency: 'TRY', costKnown: true, items: [] }, {}], [reply(404, { message: 'Cannot GET' }), {}], [{ currency: 'TRY', costKnown: true, items: [item('Börek')] }, { SALES_VIEW: undefined }]] as const) {
      const { unmount } = open(answer, permissions);
      await screen.findByRole('tab', { name: 'Toplu fiyat', selected: true });
      await new Promise((r) => setTimeout(r, 50));
      expect(screen.queryByText('Fiyatı artan ürünlerin satışı')).toBeNull();
      unmount();
    }
  });
});
