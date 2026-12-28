import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../api/types';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const access = (): MyAccess => {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, FINANCE_VIEW: 'ACCOUNT', FINANCE_MANAGE: 'ACCOUNT' }, modules: { FINANCE: true } } as MyAccess;
};

async function expenseForm(answer: (n: number, r: FakeRequest) => unknown, upload?: () => unknown) {
  const user = userEvent.setup();
  let n = 0;
  const { api } = renderApp('/panel/finans/giderler', {
    token: 'tok',
    accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(access()),
      'GET /finance/branch-settings': { items: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canManage: true, closingRequired: true, reminderHour: 10, staleAfterHours: 6, closingTolerance: 100, dailyEmailEnabled: false }] },
      'GET /finance/meta': { paymentMethods: [{ key: 'CASH', label: 'Nakit (kasa dışı)' }], lineKinds: [], denominations: [] },
      'GET /finance/expenses': { from: '2026-12-01', to: '2026-12-13', items: [], truncated: false, total: { amount: 0, count: 0 }, byCategory: [], byMethod: [], revenue: null, canCreate: true },
      'GET /finance/categories': { canManage: true, items: [{ id: 'c1', businessId: BUSINESS_ID, name: 'Mutfak', builtIn: true, sortOrder: 0, archivedAt: null }] },
      'POST /finance/expenses': (r: FakeRequest) => answer(++n, r),
      ...(upload ? { 'POST /finance/documents/EXPENSE/e2': upload } : {}),
    },
  });
  await user.click((await screen.findAllByRole('button', { name: 'Gider ekle' }))[0]);
  const dialog = await screen.findByRole('dialog', { name: 'Gider ekle' });
  await user.click(within(dialog).getByRole('combobox', { name: /Kategori/ }));
  await user.click(await screen.findByRole('option', { name: 'Mutfak' }));
  await user.type(within(dialog).getByLabelText(/Tutar/), '250,75');
  const save = async () => {
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Kaydet' })).toBeEnabled());
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
  };
  const bodies = () => api.find('POST', '/finance/expenses').map((c) => c.body as Record<string, unknown>);
  return { user, api, dialog, save, bodies };
}
const lost = () => {
  throw new TypeError('Failed to fetch');
};

describe('gider formu', () => {
  it('yanıt kaybolur: açık ileti; yeniden basınca aynı istek gider ve pencere bir kez başarıyla kapanır', async () => {
    const f = await expenseForm((n, r) => (n === 1 ? lost() : reply(201, { id: 'e2', ...r.body, duplicate: true })));
    await f.save();
    expect(await within(f.dialog).findByText(/Kayıt yapılmış olabilir\. Aynı bilgilerle yeniden kaydedin; ikinci kayıt açılmaz\./)).toBeVisible();
    await f.save();
    await waitFor(() => expect(f.dialog).not.toBeInTheDocument());
    expect(f.bodies()).toHaveLength(2);
    expect(f.bodies()[1]).toEqual(f.bodies()[0]);
    expect(f.bodies()[0].clientRequestId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('belirsiz yanıttan sonra tutar değişse bile ilk kimliği korur', async () => {
    const f = await expenseForm((n) => n === 1 ? lost() : reply(409, { code: 'REQUEST_ID_REUSED', message: 'Çakışma' }));
    await f.save();
    await within(f.dialog).findByText(/Kayıt yapılmış olabilir/);
    await f.user.type(within(f.dialog).getByLabelText(/Tutar/), '{Backspace}');
    await f.save();
    await within(f.dialog).findByText(/Bu formun ilk hali/);
    expect(f.bodies()).toHaveLength(2);
    expect(f.bodies()[1].amount).not.toBe(f.bodies()[0].amount);
    expect(f.bodies()[1].clientRequestId).toBe(f.bodies()[0].clientRequestId);
  });

  it('kesin ret listeyi yeniden okutmaz', async () => {
    const f = await expenseForm(() => reply(409, { code: 'CLOSING_LOCKED', message: 'Kapanış onaylı.' }));
    const before = f.api.find('GET', '/finance/expenses').length;
    await f.save();
    await within(f.dialog).findByText('Kapanış onaylı.');
    expect(f.api.find('GET', '/finance/expenses')).toHaveLength(before);
  });

  it('kesin retten sonra tutar değişince yeni kimlik gider', async () => {
    const f = await expenseForm((n, r) => (n === 1 ? reply(409, { code: 'CLOSING_LOCKED', message: 'Kapanış onaylı.' }) : reply(201, { id: 'e2', ...r.body })));
    await f.save();
    expect(await within(f.dialog).findByText('Kapanış onaylı.')).toBeVisible();
    await f.user.type(within(f.dialog).getByLabelText(/Tutar/), '{Backspace}');
    await f.save();
    await waitFor(() => expect(f.bodies()).toHaveLength(2));
    expect(f.bodies()[1].clientRequestId).not.toBe(f.bodies()[0].clientRequestId);
  });
});
