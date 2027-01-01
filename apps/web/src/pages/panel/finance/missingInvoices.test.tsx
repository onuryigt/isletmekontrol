import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const CARD = 'Girilmemiş düzenli faturalar';
const miss = (over: object = {}) => ({
  partyId: 'p1', name: 'Ada Elektrik', phone: '0212 000 00 01', branchId: BRANCH_ID, branchName: 'Kadıköy', everyDays: 30, monthly: false,
  lastDay: '2026-11-01', expectedDay: '2026-12-01', missed: 1, usualAmount: 120_000, amount: 120_000, deliveries: 0, inbox: null, canCreate: true, canDecide: true, ...over,
});
const stop = { partyId: 'p9', name: 'Eski Firma', branchId: BRANCH_ID, branchName: 'Kadıköy', lastDay: '2026-08-01', decidedByName: 'Onur', decidedAt: '2026-12-01T10:00:00Z', canDecide: true };
const owner = ownerAccess();
const access = { ...owner, permissions: { ...owner.permissions, INVOICE_CREATE: 'ACCOUNT', FINANCE_VIEW: 'ACCOUNT', FINANCE_MANAGE: 'ACCOUNT' }, modules: { FINANCE: true } } as MyAccess;
const open = (answer: unknown, routes: object = {}) =>
  renderApp('/panel/finans/faturalar', {
    token: 'tok',
    accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(access),
      'GET /finance/ledger/scope': { items: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Kafe', canView: true, canCreate: true, canApprove: true, canDelete: true, canManage: true }], businesses: [{ id: BUSINESS_ID, name: 'Kafe', canManageDefinitions: true }] },
      'GET /finance/tags': { items: [], canManage: true },
      'GET /finance/invoices': { items: [], truncated: false, canCreate: true, totals: { count: 0, byKind: [] } },
      'GET /finance/invoices/summary': reply(404, { message: 'Yok' }),
      'GET /finance/invoices/missing': answer as object,
      ...routes,
    },
  });
const card = () => screen.findByRole('region', { name: CARD });

describe('girilmemiş düzenli faturalar', () => {
  it('düzeni, beklenen günü, tutarı ve gelen malı yazar; e-fatura kutudaysa oraya götürür', async () => {
    open({ total: 400_000, stopped: [], items: [
      miss({ missed: 2, amount: 240_000, deliveries: 3 }),
      miss({ partyId: 'p2', name: 'Bora Gıda', everyDays: 7, inbox: { id: 'e1', documentNo: 'GIB1', day: '2026-12-02', amount: 90_000 } }),
      miss({ partyId: 'p3', name: 'Cem', everyDays: 15, phone: null, canCreate: false, canDecide: false }),
    ] });
    const [ada, bora, cem] = within(await card()).getAllByRole('listitem');
    expect(ada).toHaveTextContent(`Her ay fatura kesiyor; son fatura ${fmtDate('2026-11-01')}.`);
    expect(ada).toHaveTextContent(`${fmtDate('2026-12-01')} gününden beri 2 fatura eksik. Son faturadan sonra 3 gün mal geldi.`);
    expect(ada).toHaveTextContent(`yaklaşık ${fmtMoney(240_000)}`);
    expect(within(ada).getByRole('link', { name: 'Ada Elektrik kişisini ara' })).toHaveAttribute('href', 'tel:02120000001');
    expect(bora).toHaveTextContent('Her hafta fatura kesiyor');
    expect(within(bora).getByRole('link', { name: 'Bora Gıda: bekleyen e-faturayı aç' })).toHaveAttribute('href', '/panel/finans/e-belge?belge=e1');
    expect(within(bora).queryByRole('button', { name: /faturasını gir/ })).toBeNull();
    expect(cem).toHaveTextContent('Genelde 15 günde bir fatura kesiyor');
    expect(within(cem).queryByRole('button')).toBeNull();
  });

  it('e-fatura başka şubenin olabilirse söyler ve girişi kapatmaz; gider yazılan dönemi ve dövizi yazar', async () => {
    open({ total: 1, stopped: [], items: [miss({ expenseDay: '2026-11-20', smallExpense: { day: '2026-11-28', amount: 4_500 }, smallExpenses: [{ day: '2026-11-28', amount: 4_500 }, { day: '2026-10-28', amount: 4_400 }, { day: '2026-10-27', amount: 4_300 }, { day: '2026-10-26', amount: 4_200 }, { day: '2026-10-25', amount: 4_100 }], inbox: { id: 'e1', documentNo: 'GIB1', day: '2026-12-02', amount: 90_000, currency: 'EUR', shared: true } })] });
    expect(await screen.findByText('ve 2 küçük gider daha yazılmış.')).toBeInTheDocument();
    const [ada] = within(await card()).getAllByRole('listitem');
    expect(ada).toHaveTextContent(`${fmtDate('2026-11-20')} gününde gider olarak yazılmış`);
    expect(ada).toHaveTextContent(fmtMoney(90_000, 'EUR'));
    expect(ada).toHaveTextContent('hangi şubenin olduğuna bakın');
    expect(ada).toHaveTextContent(`${fmtDate('2026-11-28')} gününde ${fmtMoney(4_500)} gider yazılmış. Bu dönemin faturası oysa yeniden girmeyin.`);
    expect(ada).toHaveTextContent(`${fmtDate('2026-10-28')} gününde ${fmtMoney(4_400)} gider yazılmış.`);
    expect(within(ada).getByRole('link', { name: /bekleyen e-faturayı aç/ })).toBeInTheDocument();
    expect(within(ada).getByRole('button', { name: /faturasını gir/ })).toBeInTheDocument();
    expect(within(ada).getByRole('link', { name: /kişisini ara/ })).toBeInTheDocument();
  });

  it('faturayı gir, formu tedarikçisi seçili açar', async () => {
    const user = userEvent.setup();
    open({ total: 1, stopped: [], items: [miss()] }, { 'GET /finance/parties': { items: [], truncated: false } });
    await user.click(within(await card()).getByRole('button', { name: 'Ada Elektrik: faturasını gir' }));
    const form = await screen.findByRole('dialog');
    await waitFor(() => expect(within(form).getByDisplayValue('Ada Elektrik')).toBeInTheDocument());
  });

  it('bu dönem gelmeyecek kaydedilir ve geri alınır', async () => {
    const user = userEvent.setup();
    let hidden = false;
    const { api } = open(() => ({ total: 1, stopped: [], items: hidden ? [] : [miss()] }), {
      'POST /finance/invoices/missing/decision': (r: { body: { decision: string } }) => {
        hidden = r.body.decision !== 'EXPECT';
        return { ok: true };
      },
    });
    await user.click(within(await card()).getByRole('button', { name: 'Ada Elektrik: bu dönem gelmeyecek' }));
    await user.click(await screen.findByRole('button', { name: 'Geri al' }));
    expect(await screen.findByRole('button', { name: 'Ada Elektrik: bu dönem gelmeyecek' })).toBeInTheDocument();
    expect(api.find('POST', '/finance/invoices/missing/decision').map((c) => c.body)).toEqual([
      { branchId: BRANCH_ID, partyId: 'p1', decision: 'SKIP', expectedDay: '2026-12-01' },
      { branchId: BRANCH_ID, partyId: 'p1', decision: 'EXPECT' },
    ]);
  });

  it('artık beklenmeyen tedarikçi kapalı listede durur ve yeniden beklenir', async () => {
    const user = userEvent.setup();
    const { api } = open({ total: 0, items: [], stopped: [stop] }, { 'POST /finance/invoices/missing/decision': { ok: true } });
    const c = await card();
    expect(within(c).queryByText('Eski Firma')).toBeNull();
    await user.click(within(c).getByRole('button', { name: 'Faturası artık beklenmeyenler (1)' }));
    await user.click(within(c).getByRole('button', { name: 'Eski Firma: yeniden bekle' }));
    await waitFor(() => expect(api.find('POST', '/finance/invoices/missing/decision')[0].body).toEqual({ branchId: BRANCH_ID, partyId: 'p9', decision: 'EXPECT' }));
  });

  it('eksik yokken ve eski sunucuda kart çıkmaz', async () => {
    const bos = open({ total: 0, items: [], stopped: [] });
    await screen.findByText('Bu süzgeçlere uyan belge yok');
    expect(screen.queryByRole('region', { name: CARD })).toBeNull();
    bos.unmount();
    open(reply(400, { message: 'Validation failed (uuid is expected)' }));
    await screen.findByText('Bu süzgeçlere uyan belge yok');
    expect(screen.queryByRole('region', { name: CARD })).toBeNull();
  });
});
