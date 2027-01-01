import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { BillJump } from '../../../lib/finance';
import { fmtMoney } from '../../../lib/format';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const jump = (id: string, over: Partial<BillJump> = {}): BillJump => ({
  id, branchId: BRANCH_ID, branchName: 'Kadıköy', currency: 'TRY', categoryId: 'k1', categoryName: 'Elektrik', supplierName: 'Gediz', description: null, day: '2027-01-05', amount: 1_240_000, usual: 800_000, reason: 'HIGH', gapDays: 30,
  previous: [810, 790, 800, 805, 795].map((a, i) => ({ day: `2026-${12 - i}-05`, amount: a * 1000 })), lastYear: null, sourceLabel: 'Elle girilen', invoiceId: null, createdByName: 'Selin', canManage: true, canEdit: true, ...over,
});
const expense = { id: 'a', businessId: BUSINESS_ID, branchId: BRANCH_ID, branchName: 'Kadıköy', categoryId: 'k1', categoryName: 'Elektrik', businessDate: '2027-01-05', description: null, amount: 1_240_000, paymentMethod: 'CASH', paymentMethodLabel: 'Nakit', supplierName: 'Gediz', source: 'MANUAL', sourceLabel: 'Elle girilen', recurring: null, createdByName: 'Selin', createdAt: '2027-01-05T09:00:00Z', updatedByName: null, updatedAt: '2027-01-05T09:00:00Z', documents: [], canManage: true };
const owner = ownerAccess();
const access = { ...owner, permissions: { ...owner.permissions, FINANCE_VIEW: 'ACCOUNT', FINANCE_MANAGE: 'ACCOUNT' }, modules: { FINANCE: true } } as MyAccess;
const open = (answer: object, day: object[] = [], more: object = {}) =>
  renderApp('/panel/finans/giderler', {
    token: 'tok',
    accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(access),
      'GET /finance/branch-settings': { items: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Kafe', canManage: true }] },
      'GET /finance/meta': { paymentMethods: [] },
      'GET /finance/categories': { canManage: true, items: [] },
      'GET /finance/tags': { items: [], canManage: true },
      'GET /finance/expenses': { from: '2027-01-01', to: '2027-01-19', items: day, truncated: false, total: { amount: 0, count: 0 }, byCategory: [], byMethod: [], revenue: null, canCreate: true },
      'GET /finance/expense-budgets': { branches: [] },
      'GET /finance/expenses/doubles': { items: [] },
      'GET /finance/expenses/jumps': answer,
      ...more,
    },
  });
const card = async () => within(await screen.findByRole('region', { name: /Bu kez yüksek gelen fatura/ }));

describe('bu kez yüksek gelen fatura', () => {
  it('olağanı, farkı, nedeni ve öncekileri yazar; bakılınca görülen tutarla onaylanır', async () => {
    const { api } = open({ items: [jump('a')] }, [], { 'POST /finance/expenses/jumps/ok': { ok: true } });
    const box = await card();
    expect(box.getByText(`Olağanı ${fmtMoney(800_000)}; bu kez ${fmtMoney(440_000)} fazla (%55).`)).toBeInTheDocument();
    expect(box.getByText('Geçen yılın kaydı yok; artış mevsimden de olabilir.')).toBeInTheDocument();
    expect(within(box.getByRole('list', { name: 'Önceki kayıtlar' })).getAllByRole('listitem')).toHaveLength(4);
    await userEvent.click(box.getByRole('button', { name: /^Baktım, doğru/ }));
    await waitFor(() => expect(api.find('POST', '/finance/expenses/jumps/ok').map((c) => c.body)).toEqual([{ id: 'a', amount: 1_240_000 }]));
    await waitFor(() => expect(api.find('GET', '/finance/expenses/jumps').length).toBeGreaterThan(1));
  });

  it('düzelt, giderin kendi penceresini açar; gider silinmişse söyler', async () => {
    open({ items: [jump('a')] }, [expense]);
    await userEvent.click((await card()).getByRole('button', { name: /^Düzelt/ }));
    expect(await screen.findByRole('dialog', { name: 'Gideri düzenle' })).toBeInTheDocument();
  });

  it('gider bu arada silinmişse söyler ve listeyi yeniler', async () => {
    const { api } = open({ items: [jump('a')] });
    await userEvent.click((await card()).getByRole('button', { name: /^Düzelt/ }));
    expect(await screen.findByText('Bu gider değişmiş ya da silinmiş. Liste yenilendi.')).toBeInTheDocument();
    await waitFor(() => expect(api.find('GET', '/finance/expenses/jumps')).toHaveLength(2));
  });

  it('nedenleri ayırır; faturadan doğan faturaya götürür; yetkisi olmayana düğme yok', async () => {
    open({ items: [jump('a', { reason: 'ZERO', canEdit: false, invoiceId: 'f1' }), jump('b', { reason: 'LONG', gapDays: 61, canManage: false, canEdit: false }), jump('c', { lastYear: { day: '2026-01-06', amount: 900_000 } }), jump('d')] });
    const box = await card();
    expect(box.getByText('Tutara fazladan sıfır yazılmış olabilir.')).toBeInTheDocument();
    expect(box.getByText(/^Önceki kayıttan bu yana 61 gün geçmiş/)).toBeInTheDocument();
    expect(box.getByText(`Geçen yıl bu zamanlarda ${fmtMoney(900_000)} idi; artışı mevsim tek başına açıklamıyor.`)).toBeInTheDocument();
    expect(box.getByRole('link', { name: /^Faturayı aç/ })).toHaveAttribute('href', expect.stringContaining('f1'));
    expect(box.getAllByRole('button', { name: /^Baktım, doğru/ })).toHaveLength(2);
    await userEvent.click(box.getByRole('button', { name: 'Tümünü göster (4)' }));
    expect(box.getAllByRole('button', { name: /^Baktım, doğru/ })).toHaveLength(3);
  });

  it('söylenecek bir şey yoksa ya da sunucu eskiyse görünmez', async () => {
    open(reply(404, { message: 'Cannot GET' }));
    await screen.findByText('Bu aralıkta gider yok');
    expect(screen.queryByText(/Bu kez yüksek gelen fatura/)).toBeNull();
  });
});
