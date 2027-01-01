import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { DoubleExpense } from '../../../lib/finance';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const entry = (id: string, over: Partial<DoubleExpense['expenses'][number]> = {}) => ({ id, day: '2027-01-05', categoryName: 'Elektrik', supplierName: null, description: null, source: 'MANUAL', sourceLabel: 'Elle girilen', invoiceId: null, createdByName: 'Selin', createdAt: '2027-01-05T09:00:00Z', canRemove: true, ...over });
const pair = (id: string, over: Partial<DoubleExpense> = {}): DoubleExpense => ({ branchId: BRANCH_ID, branchName: 'Kadıköy', currency: 'TRY', amount: 482_350, canManage: true, expenses: [entry(`${id}1`, { source: 'INVOICE', sourceLabel: 'Onaylı faturadan', invoiceId: 'f1', supplierName: 'Gediz Elektrik', day: '2026-12-30', canRemove: false }), entry(`${id}2`)], ...over });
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
      'GET /finance/expense-budgets': { branches: [] },
      'GET /finance/expenses/doubles': answer,
      ...more,
    },
  });
const card = async () => within(await screen.findByRole('region', { name: /İki kez yazılmış olabilecek gider/ }));

describe('iki kez yazılmış olabilecek gider', () => {
  it('iki kaydı yan yana yazar; faturadan doğan faturaya götürür, elle yazılan onayla silinir', async () => {
    const { api } = open({ items: [pair('a')] }, { 'DELETE /finance/expenses/a2': reply(204, undefined) });
    const box = await card();
    expect(box.getByRole('heading')).toHaveTextContent('İki kez yazılmış olabilecek gider: 1');
    expect(box.getByText(`${fmtDate('2026-12-30')} · Onaylı faturadan`)).toBeInTheDocument();
    expect(box.getByText('Gediz Elektrik')).toBeInTheDocument();
    expect(box.getByRole('link', { name: /Faturayı aç/ })).toHaveAttribute('href', expect.stringContaining('f1'));
    expect(box.getAllByRole('button', { name: /^Bunu sil/ })).toHaveLength(1);
    await userEvent.click(box.getByRole('button', { name: /^Bunu sil/ }));
    const d = within(await screen.findByRole('dialog', { name: 'Gideri sil' }));
    expect(d.getByText(`${fmtDate('2027-01-05')} günlü, ${fmtMoney(482_350)} tutarındaki gider silinsin mi? Öteki kayıt kalır.`)).toBeInTheDocument();
    await userEvent.click(d.getByRole('button', { name: 'Sil' }));
    await waitFor(() => expect(api.find('DELETE', '/finance/expenses/a2')).toHaveLength(1));
    expect(api.find('DELETE', '/finance/expenses/a2')[0].query.get('keeps')).toBe('a1');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('ikisi de doğru denir; karar eskimişse söylenir; fazlası istenince açılır', async () => {
    const { api } = open({ items: ['a', 'b', 'c', 'd'].map((x) => pair(x)) }, { 'POST /finance/expenses/doubles/keep': reply(409, { message: 'Liste yenilendi, yeniden bakın.' }) });
    const box = await card();
    expect(box.getAllByRole('listitem')).toHaveLength(3);
    await userEvent.click(box.getByRole('button', { name: 'Tümünü göster (4)' }));
    expect(box.getAllByRole('listitem')).toHaveLength(4);
    await userEvent.click(box.getAllByRole('button', { name: /^İkisi de doğru/ })[1]);
    expect(await box.findByText('Liste yenilendi, yeniden bakın.')).toBeInTheDocument();
    expect(api.find('POST', '/finance/expenses/doubles/keep').map((c) => c.body)).toEqual([{ ids: ['b1', 'b2'] }]);
    await waitFor(() => expect(api.find('GET', '/finance/expenses/doubles').length).toBeGreaterThan(1));
  });

  it('yetkisi olmayana karar düğmesi çıkmaz; şüphe yokken ve eski sunucuda görünmez', async () => {
    const seen = open({ items: [pair('a', { canManage: false, expenses: [entry('1', { canRemove: false }), entry('2', { canRemove: false })] })] });
    expect((await card()).queryByRole('button')).toBeNull();
    seen.unmount();
    for (const answer of [{ items: [] }, reply(404, { message: 'Cannot GET' })]) {
      const { unmount } = open(answer);
      await screen.findByText('Bu aralıkta gider yok');
      expect(screen.queryByText(/İki kez yazılmış/)).toBeNull();
      unmount();
    }
  });
});
