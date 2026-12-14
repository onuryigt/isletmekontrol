/** D1-4 ve D1-10: panelde ödeme yöntemi sırası (klavyeyle, duyurulur), hızlı ödeme ve kısayol tuşu. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { PosPaymentMethodsResponse } from '../../../lib/pos';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const access = (): MyAccess => {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', POS_SELL: 'ACCOUNT' }, modules: { POS: true } } as MyAccess;
};
const flags = { terminalType: 'NONE' as const, printReceipt: false, openDrawer: false, showChangeCalculator: false, allowCloseWithoutIntegration: true };
const data: PosPaymentMethodsResponse = {
  methods: [
    { id: 'pm1', kind: 'CASH', kindLabel: 'Nakit', name: 'Nakit', sortOrder: 0, archived: false, closingLine: null, ...flags, showChangeCalculator: true },
    { id: 'pm2', kind: 'CARD', kindLabel: 'Kart', name: 'Kredi kartı', sortOrder: 1, archived: false, closingLine: null, ...flags, fastPayment: true, shortcut: 'F3' },
    { id: 'pm3', kind: 'MEAL_CARD', kindLabel: 'Yemek kartı', name: 'Örnek kart', sortOrder: 2, archived: false, closingLine: null, ...flags },
  ],
  closingLines: [],
};
const routes = (extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(access()),
  'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Deneme İşletmesi' }],
  'GET /pos/payment-methods': data,
  ...extra,
});

describe('ödeme yöntemi sırası ve hızlı ödeme (D1-4, D1-10)', () => {
  it('klavyeyle taşınır, duyurulur ve sıra kaydedilir; rozetlerde hızlı ödeme ve tuş', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/odeme-yontemleri', { ...signedIn, routes: routes({ 'PUT /pos/payment-methods/order': { ok: true } }) });
    const table = await screen.findByRole('table', { name: 'Ödeme yöntemleri' });
    expect(within(table).getByText('Hızlı ödeme')).toBeInTheDocument();
    expect(within(table).getByText('Tuş F3')).toBeInTheDocument();
    const handle = within(table).getByRole('button', { name: 'Örnek kart: sırasını değiştir' });
    handle.focus();
    await user.keyboard(' ');
    await user.keyboard('{ArrowUp}{ArrowUp}');
    expect(screen.getByText('Örnek kart: 1. sıra, toplam 3.')).toBeInTheDocument();
    await user.keyboard(' ');
    await waitFor(() => expect(api.find('PUT', '/pos/payment-methods/order')).toHaveLength(1));
    expect(api.find('PUT', '/pos/payment-methods/order')[0].body).toEqual({ businessId: BUSINESS_ID, ids: ['pm3', 'pm1', 'pm2'] });
    expect(screen.getByText(/Satış ekranındaki düğmeler bu sırayla dizilir/)).toBeInTheDocument();
  });

  it('eski F7 atamasını bildirir ve kaydederken iki alandan da kaldırır', async () => {
    const user = userEvent.setup();
    const old = { ...data.methods[2], shortcut: 'F7', shortcutKey: 'F7' };
    const { api } = renderApp('/panel/satis-ekrani/odeme-yontemleri', {
      ...signedIn,
      routes: routes({
        'GET /pos/payment-methods': { ...data, methods: [old] },
        'PATCH /pos/payment-methods/pm3': { ...old, shortcut: null, shortcutKey: null },
      }),
    });
    await user.click(await screen.findByRole('button', { name: 'Örnek kart yöntemini düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ödeme yöntemini düzenle' });
    expect(within(dialog).getByText(/F7 artık ödeme ekranını açıyor/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/pos/payment-methods/pm3')[0]?.body).toMatchObject({ shortcut: null, shortcutKey: null }));
  });

  it('hızlı ödeme ve kısayol kaydedilir; başka yöntemin tuşu seçilemez; sunucunun 409 iletisi gösterilir', async () => {
    const user = userEvent.setup();
    let calls = 0;
    const { api } = renderApp('/panel/satis-ekrani/odeme-yontemleri', {
      ...signedIn,
      routes: routes({
        'PATCH /pos/payment-methods/pm3': (req: FakeRequest) =>
          ++calls === 1 ? reply(409, { statusCode: 409, code: 'POS_SHORTCUT_TAKEN', message: 'F5 tuşu "Havale" yöntemine verilmiş.' }) : { id: 'pm3', ...req.body },
      }),
    });
    await user.click(await screen.findByRole('button', { name: 'Örnek kart yöntemini düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ödeme yöntemini düzenle' });
    await user.click(within(dialog).getByRole('switch', { name: 'Hızlı ödeme' }).closest('label')!.querySelector('input')!);
    await user.click(within(dialog).getByLabelText('Kısayol tuşu'));
    const taken = await screen.findByRole('option', { name: /F3/ });
    expect(taken).toHaveAttribute('aria-disabled', 'true');
    expect(taken).toHaveTextContent('Kredi kartı yönteminde');
    await user.click(screen.getByRole('option', { name: 'F5' }));
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    expect(await within(dialog).findByText('F5 tuşu "Havale" yöntemine verilmiş.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/pos/payment-methods/pm3')).toHaveLength(2));
    expect(api.find('PATCH', '/pos/payment-methods/pm3')[1].body).toMatchObject({ fastPayment: true, shortcut: 'F5' });
  });
});
