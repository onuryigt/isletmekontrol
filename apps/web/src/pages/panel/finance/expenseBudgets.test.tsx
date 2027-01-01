import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { notificationTarget } from '../../../components/NotificationBell';
import { fmtMoney } from '../../../lib/format';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const item = (name: string, over: object = {}) => ({ categoryId: `c-${name}`, name, amount: 100_000, spent: 40_000, planned: 0, usual: 90_000, expected: 90_000, left: 60_000, state: 'OK', sure: false, ...over });
const branch = (items: object[], over: object = {}) => ({ branchId: BRANCH_ID, branchName: 'Kadıköy', currency: 'TRY', month: '2027-01-01', daysLeft: 12, canManage: true, items, ...over });
const owner = ownerAccess();
const access = { ...owner, permissions: { ...owner.permissions, FINANCE_VIEW: 'ACCOUNT', FINANCE_MANAGE: 'ACCOUNT' }, modules: { FINANCE: true } } as MyAccess;
const open = (answer: object, more: object = {}) =>
  renderApp('/panel/finans/giderler', {
    token: 'tok',
    accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(access),
      'GET /finance/branch-settings': { items: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Kafe', canManage: true }] },
      'GET /finance/meta': { paymentMethods: [] },
      'GET /finance/categories': { canManage: true, items: [] },
      'GET /finance/tags': { items: [], canManage: true },
      'GET /finance/expenses': { from: '2027-01-01', to: '2027-01-19', items: [], truncated: false, total: { amount: 0, count: 0 }, byCategory: [], byMethod: [], revenue: null, canCreate: true },
      'GET /finance/expense-budgets': answer,
      ...more,
    },
  });
const card = () => screen.findByRole('region', { name: 'Bu ayın gider bütçesi' });

describe('gider bütçesi', () => {
  it('aşan, kesin aşacak, tahminle aşacak ve kalanı olan kalemi sırayla yazar; bütçesiz kalemi yazmaz', async () => {
    open({
      branches: [branch([
        item('Su'),
        item('Temizlik', { state: 'WILL', expected: 130_000 }),
        item('Kira', { state: 'WILL', sure: true, spent: 0, planned: 120_000, left: 100_000 }),
        item('Ambalaj', { state: 'OVER', spent: 115_000, left: -15_000 }),
        item('Bakım', { amount: null, state: null, left: null }),
      ])],
    });
    const box = await card();
    expect(box).toHaveTextContent('Gider bütçesi: Ocak');
    expect(box).toHaveTextContent('Ayın bitmesine 12 gün var.');
    const rows = within(box).getAllByRole('listitem').map((r) => r.textContent);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toContain(`Bütçe ${fmtMoney(15_000)} aşıldı.`);
    expect(rows[1]).toContain(`Önceki aylar gibi giderse ay sonunda yaklaşık ${fmtMoney(130_000)} olur.`);
    expect(rows[2]).toContain(`Günü gelecek sabit ödemelerle ${fmtMoney(120_000)} olur, bütçe yetmez.`);
    expect(rows[3]).toContain(`${fmtMoney(40_000)} harcandı · bütçe ${fmtMoney(100_000)}`);
    expect(rows[3]).toContain(`Kalan ${fmtMoney(60_000)}.`);
  });

  it('alışılan tutar boşlara yazılır; yalnız değişen kalem gönderilir, boşaltılan kaldırılır, geçersiz tutar gönderilmez', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = open({ branches: [branch([item('Su'), item('Temizlik'), item('Bakım', { amount: null, state: null, left: null, usual: 12_345 })])] }, { 'PUT /finance/expense-budgets': { branches: [] } });
    await user.click(within(await card()).getByRole('button', { name: 'Bütçeyi düzenle' }));
    const box = await screen.findByRole('dialog', { name: 'Aylık gider bütçesi: Kadıköy' });
    await user.click(within(box).getByRole('button', { name: 'Boşlara alışılan tutarı yaz' }));
    expect(within(box).getByLabelText('Bakım')).toHaveValue('124');
    await user.clear(within(box).getByLabelText('Su'));
    await user.clear(within(box).getByLabelText('Temizlik'));
    await user.type(within(box).getByLabelText('Temizlik'), 'abc');
    await user.click(within(box).getByRole('button', { name: 'Kaydet' }));
    expect(box).toHaveTextContent('Temizlik için geçerli bir tutar yazın ya da boş bırakın.');
    expect(api.find('PUT', '/finance/expense-budgets')).toHaveLength(0);
    await user.clear(within(box).getByLabelText('Temizlik'));
    await user.type(within(box).getByLabelText('Temizlik'), '1000');
    await user.click(within(box).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.find('PUT', '/finance/expense-budgets').map((c) => c.body)).toEqual([{ branchId: BRANCH_ID, items: [{ categoryId: 'c-Su', amount: null }, { categoryId: 'c-Bakım', amount: 12_400 }] }]);
  });

  it('birden çok şubede yalnız sorunlu kalemler şube adıyla gelir; düzenleme şube seçilince açılır', async () => {
    open({ branches: [branch([item('Su')]), branch([item('Su', { state: 'OVER', spent: 110_000, left: -10_000 })], { branchId: 'b2', branchName: 'Moda' })] });
    const box = await card();
    expect(within(box).getAllByRole('listitem').map((r) => r.textContent)).toEqual([expect.stringContaining('Moda · Su')]);
    expect(within(box).queryByRole('button')).toBeNull();
  });

  it('eski sunucuda ve giriş yetkisi olmayan bütçesiz şubede görünmez', async () => {
    const old = open({}, { 'GET /finance/expense-budgets': reply(404, { message: 'Cannot GET' }) });
    await screen.findByText('Bu aralıkta gider yok');
    expect(screen.queryByRole('region', { name: 'Bu ayın gider bütçesi' })).toBeNull();
    old.unmount();
    open({ branches: [branch([item('Su', { amount: null, state: null })], { canManage: false })] });
    await screen.findByText('Bu aralıkta gider yok');
    expect(screen.queryByRole('region', { name: 'Bu ayın gider bütçesi' })).toBeNull();
  });

  it('bildirim şubenin giderlerini, vade ve vergi hatırlatması kendi sayfasını açar', () => {
    const go = (n: object, v: 'panel' | 'staff' = 'panel') => notificationTarget(n as never, v as never);
    expect(go({ kind: 'FINANCE_EXPENSE_BUDGET', entityType: 'BRANCH', entityId: BRANCH_ID })).toBe(`/panel/finans/giderler?sube=${BRANCH_ID}`);
    expect(go({ kind: 'FINANCE_DUE_REMINDER', link: `/panel/finans/cariler/${BRANCH_ID}` })).toBe(`/panel/finans/cariler/${BRANCH_ID}`);
    expect(go({ kind: 'FINANCE_TAX_DUE', link: '/panel/finans/vergi-takvimi' })).toBe('/panel/finans/vergi-takvimi');
    expect(go({ kind: 'FINANCE_DUE_REMINDER' })).toBe('/panel/finans/tedarikciler');
    expect(go({ kind: 'FINANCE_TAX_DUE' })).toBe('/panel/finans/vergi-takvimi');
    expect(go({ kind: 'FINANCE_CLOSING_MISSING' })).toBe('/panel/finans/kasa-kapanisi');
  });
});
