import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { fmtDate, fmtMoney } from '../../../lib/format';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import type { MyAccess } from '../../../api/types';
import { renderApp } from '../../../test/render';

const late = (over: object = {}) => ({
  id: 'p1', name: 'Ada Ofis', contactName: 'Derya', phone: '0532 000 00 01', usualDays: 10, settled: 6, count: 1, amount: 120_000, promise: null, canManage: true,
  oldest: { id: 'i1', documentNo: 'SF-9', day: '2026-11-06', dueDate: null, daysOpen: 25 }, ...over,
});
const owner = ownerAccess();
const access = { ...owner, permissions: { ...owner.permissions, INVOICE_CREATE: 'ACCOUNT', FINANCE_VIEW: 'ACCOUNT', FINANCE_MANAGE: 'ACCOUNT' }, modules: { FINANCE: true } } as MyAccess;
const open = (answer: unknown, path = '/panel/finans/musteri-isletmeler') =>
  renderApp(path, {
    token: 'tok',
    accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(access),
      'GET /finance/ledger/scope': { items: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Kafe', canView: true, canCreate: true, canApprove: true, canDelete: true, canManage: true }], businesses: [{ id: BUSINESS_ID, name: 'Kafe', canManageDefinitions: true }] },
      'GET /finance/tags': { items: [], canManage: true },
      'GET /finance/parties': { items: [], truncated: false, partialScope: false, cities: [], totals: { count: 0, payable: 0, receivable: 0, overduePayable: 0, overdueReceivable: 0 }, canCreate: true },
      'GET /finance/parties/late-payers': answer as object,
    },
  });

describe('bu kez geç kalan müşteriler', () => {
  it('alışkanlığı, açık faturayı ve telefonu gösterir; söz verene yeniden söz yazdırmaz', async () => {
    const { api } = open({ total: 170_000, items: [late(), late({ id: 'p2', name: 'Bora Ltd.', contactName: null, phone: null, count: 2, amount: 50_000, promise: { day: '2026-12-05', amount: 30_000 } })] });
    const card = await screen.findByRole('region', { name: 'Bu kez geç kalan müşteriler' });
    expect(api.find('GET', '/finance/parties/late-payers')[0].query.get('businessId')).toBe(BUSINESS_ID);
    const [ada, bora] = within(card).getAllByRole('listitem');
    expect(ada).toHaveTextContent(`Genelde 10 günde öder; ${fmtDate('2026-11-06')} faturası 25 gündür açık.`);
    expect(within(ada).getByText(fmtMoney(120_000))).toBeInTheDocument();
    expect(within(ada).getByRole('link', { name: 'Derya kişisini ara' })).toHaveAttribute('href', 'tel:05320000001');
    expect(within(ada).getByRole('link', { name: 'Ada Ofis: en eski açık faturayı aç' })).toHaveAttribute('href', '/panel/finans/faturalar?belge=i1');
    expect(within(ada).getByRole('link', { name: 'Ada Ofis: ödeme sözleri' })).toHaveAttribute('href', '/panel/finans/cariler/p1?sekme=sozler');
    expect(bora).toHaveTextContent('Böyle 2 faturası var.');
    expect(bora).toHaveTextContent(`${fmtDate('2026-12-05')} için ${fmtMoney(30_000)} ödeme sözü verdi.`);
    expect(within(bora).queryByRole('link', { name: /kişisini ara|ödeme sözleri/ })).toBeNull();
  });

  it('ilk üçü görünür, kalanı düğmeyle açılır', async () => {
    const user = userEvent.setup();
    open({ total: 4, items: [1, 2, 3, 4].map((n) => late({ id: `p${n}`, name: `Firma ${n}` })) });
    const card = await screen.findByRole('region', { name: 'Bu kez geç kalan müşteriler' });
    expect(within(card).getAllByRole('listitem')).toHaveLength(3);
    await user.click(within(card).getByRole('button', { name: 'Tümünü göster (4)' }));
    expect(within(card).getAllByRole('listitem')).toHaveLength(4);
  });

  it('eski sunucuda ve tedarikçi sayfasında kart çıkmaz', async () => {
    const eski = open(reply(404, { message: 'Yok' }));
    await screen.findByText('Henüz müşteri işletme kartı yok');
    expect(screen.queryByRole('region', { name: 'Bu kez geç kalan müşteriler' })).toBeNull();
    eski.unmount();
    const { api } = open({ total: 1, items: [late()] }, '/panel/finans/tedarikciler');
    await screen.findByText('Henüz tedarikçi kartı yok');
    expect(api.find('GET', '/finance/parties/late-payers')).toHaveLength(0);
  });
});
