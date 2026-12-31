/** Karta ilk bakiye yüklemesinde hediye ürün: Sadakat programı sayfasındaki ayar. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const KEY = '/loyalty/first-load-gift';
const settings = { businessId: BUSINESS_ID, programSaved: true, programType: 'POINTS', giftProductId: null, minAmount: 0, giftProducts: [{ id: 'g1', name: 'Cheesecake' }] };
async function open(over: object | null | (() => object) = {}) {
  const sent: unknown[] = [];
  const a = ownerAccess();
  const access = { ...a, permissions: { ...a.permissions, LOYALTY_MANAGE: 'ACCOUNT', LOYALTY_OPERATE: 'ACCOUNT' }, modules: { ...(a as { modules?: object }).modules, LOYALTY: true } } as MyAccess;
  renderApp('/panel/sadakat/program', {
    token: 'tok', accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(access),
      'GET /loyalty/scope': { items: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Kafe', canManage: true }], businesses: [{ id: BUSINESS_ID, name: 'Kafe', canManage: true, programActive: true, programType: 'POINTS', programName: 'Puan' }], smsEnabled: true },
      'GET /loyalty/program': { businessId: BUSINESS_ID, saved: true, type: 'POINTS', typeLabel: 'Para puan', active: true, name: 'Puan', stampThreshold: 10, stampReward: 'Kahve', earnRateBp: 500, minSpend: 0, discountRateBp: 1000, discountCap: null, discountFrequency: 'UNLIMITED', discountFrequencyLabel: 'Sınırsız', expiryDays: null, codeFormat: 'QR', cardTitle: null, updatedByName: null, updatedAt: null, canEdit: true, smsEnabled: true },
      ...(typeof over === 'function' ? { [`GET ${KEY}`]: () => ({ ...settings, ...over() }), 'PUT /loyalty/program': ({ body }: FakeRequest) => body } : over ? { [`GET ${KEY}`]: { ...settings, ...over } } : { [`GET ${KEY}`]: () => reply(404, { statusCode: 404, message: 'Cannot GET' }) }),
      [`PUT ${KEY}`]: (r: FakeRequest) => { sent.push(r.body); return reply(200, {}); },
    },
  });
  await screen.findAllByText('Sadakat programı');
  return sent;
}
const save = () => screen.getByRole('button', { name: 'Hediye ayarını kaydet' });

it('hediye ve en az tutar kuruş olarak kaydedilir', async () => {
  const sent = await open();
  const gift = await screen.findByRole('combobox', { name: 'İlk yüklemede verilecek hediye' });
  expect(screen.queryByLabelText('En az yükleme')).toBeNull();
  await userEvent.click(gift);
  await userEvent.click(within(screen.getByRole('listbox')).getByText('Cheesecake'));
  await userEvent.type(screen.getByLabelText('En az yükleme'), '250,50');
  await userEvent.click(save());
  await waitFor(() => expect(sent).toEqual([{ businessId: BUSINESS_ID, giftProductId: 'g1', minAmount: 25_050 }]));
  expect(await screen.findByText('Hediye ayarı kaydedildi.')).toBeVisible();
});

it('kayıtlı ayar açılır; okunamayan tutar gönderilmez, hediye kaldırılınca tutar da sıfırlanır', async () => {
  const sent = await open({ giftProductId: 'g1', minAmount: 20_000 });
  const min = await screen.findByLabelText('En az yükleme');
  expect(min).toHaveValue('200,00');
  await userEvent.clear(min);
  await userEvent.type(min, 'abc');
  expect(save()).toBeDisabled();
  await userEvent.click(screen.getByRole('combobox', { name: 'İlk yüklemede verilecek hediye' }));
  await userEvent.click(within(screen.getByRole('listbox')).getByText('Hediye yok'));
  await userEvent.click(save());
  await waitFor(() => expect(sent).toEqual([{ businessId: BUSINESS_ID, giftProductId: null, minAmount: 0 }]));
});

it('indirim programında ayar yerine nedeni yazar', async () => {
  await open({ programType: 'DISCOUNT' });
  expect(await screen.findByText('Yüzde indirim programında hediye verilmez.')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Hediye ayarını kaydet' })).toBeNull();
});

it('program kaydedilince hediye ayarı sayfa yenilenmeden açılır', async () => {
  let saved = false;
  await open(() => { const now = saved; saved = true; return { programSaved: now }; });
  await userEvent.click(await screen.findByRole('button', { name: 'Programı kaydet' }));
  expect(await screen.findByRole('combobox', { name: 'İlk yüklemede verilecek hediye' })).toBeVisible();
});
