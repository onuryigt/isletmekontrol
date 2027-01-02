/** D1-4 ve D1-10: panelde ödeme yöntemi sırası (klavyeyle, duyurulur), hızlı ödeme ve kısayol tuşu. */
import { act, screen, waitFor, within } from '@testing-library/react';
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

  const card2 = { ...data.methods[1], id: 'pm4', name: 'İkinci banka', sortOrder: 3, fastPayment: false, shortcut: null };
  const withUsage = { ...data, methods: [...data.methods, card2], usage: true };
  const usage = (swap: object | null) => ({ days: 30, total: 300, uses: [{ id: 'pm1', count: 0 }, { id: 'pm2', count: 50 }, { id: 'pm3', count: 0 }, { id: 'pm4', count: 150 }], swap });
  const swap = { reason: 'MAIN', from: 'pm2', to: 'pm4', fromCount: 50, toCount: 150 };

  it('çok kullanılan kart geride kaldıysa yerini değiştirmeyi önerir; kullanım satırlarda yazar', async () => {
    const user = userEvent.setup();
    let moved = false;
    const { api } = renderApp('/panel/satis-ekrani/odeme-yontemleri', { ...signedIn, routes: routes({
      'GET /pos/payment-methods': withUsage,
      'GET /pos/payment-methods/usage': () => usage(moved ? null : swap),
      'PUT /pos/payment-methods/order': () => { moved = true; return { ok: true }; },
    }) });
    expect(await screen.findByRole('heading', { name: 'İkinci banka daha çok kullanılıyor ama geride duruyor' })).toBeInTheDocument();
    expect(screen.getByText(/İkinci banka 150 kez, Kredi kartı 50 kez seçildi\. Yer değiştirirlerse adisyondaki büyük düğme İkinci banka olur/)).toBeInTheDocument();
    expect(screen.getByText('Kasada son 30 günde 150 ödeme (%50)')).toBeInTheDocument();
    expect(screen.getAllByText('Kasada son 30 günde kullanılmadı')).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Yerlerini değiştir' }));
    await waitFor(() => expect(api.find('PUT', '/pos/payment-methods/order')[0]?.body).toEqual({ businessId: BUSINESS_ID, ids: ['pm1', 'pm4', 'pm3', 'pm2'] }));
    const result = await screen.findByText('İkinci banka ile Kredi kartı yer değiştirdi.');
    await waitFor(() => expect(result).toHaveFocus());
    expect(screen.queryByRole('button', { name: 'Yerlerini değiştir' })).toBeNull();
  });

  it('kısayol verilmemiş kartlarda F9 da yeni büyük düğmeye geçer, söylenir', async () => {
    renderApp('/panel/satis-ekrani/odeme-yontemleri', { ...signedIn, routes: routes({
      'GET /pos/payment-methods': { ...withUsage, methods: withUsage.methods.map((m) => ({ ...m, shortcut: null })) },
      'GET /pos/payment-methods/usage': usage(swap),
    }) });
    expect(await screen.findByText(/F9 tuşu da İkinci banka ile öder/)).toBeInTheDocument();
    expect(screen.queryByText(/kısayol tuşları değişmez/)).toBeNull();
  });

  it('kullanım okunamazsa liste yine açılır', async () => {
    renderApp('/panel/satis-ekrani/odeme-yontemleri', { ...signedIn, routes: routes({ 'GET /pos/payment-methods': withUsage, 'GET /pos/payment-methods/usage': reply(500, { statusCode: 500, message: 'x' }) }) });
    expect(await screen.findByRole('table', { name: 'Ödeme yöntemleri' })).toBeInTheDocument();
  });

  it('kullanım yanıtı hiç gelmezse liste birkaç saniyede açılır', async () => {
    renderApp('/panel/satis-ekrani/odeme-yontemleri', { ...signedIn, routes: routes({ 'GET /pos/payment-methods': withUsage, 'GET /pos/payment-methods/usage': () => new Promise(() => undefined) }) });
    expect(await screen.findByRole('table', { name: 'Ödeme yöntemleri' }, { timeout: 5_000 })).toBeInTheDocument();
  });

  it('liste onsuz açıldıysa sonradan gelen kullanım satırları kaydırmaz', async () => {
    let send!: (v: unknown) => void;
    renderApp('/panel/satis-ekrani/odeme-yontemleri', { ...signedIn, routes: routes({ 'GET /pos/payment-methods': withUsage, 'GET /pos/payment-methods/usage': () => new Promise((done) => { send = done; }) }) });
    await screen.findByRole('table', { name: 'Ödeme yöntemleri' }, { timeout: 5_000 });
    await act(async () => { send(usage(swap)); await new Promise((r) => setTimeout(r, 100)); });
    expect(screen.queryByText(/Kasada son 30 günde/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Yerlerini değiştir' })).toBeNull();
  });

  it('ödeme ekranında menüde kalan yöntem için başka cümle; kullanım ucunu tanımayan sunucuya sorulmaz', async () => {
    const view = renderApp('/panel/satis-ekrani/odeme-yontemleri', { ...signedIn, routes: routes({
      'GET /pos/payment-methods': withUsage,
      'GET /pos/payment-methods/usage': usage({ ...swap, reason: 'MENU', from: 'pm3' }),
    }) });
    expect(await screen.findByText(/İkinci banka ödeme ekranında menüyü açmadan seçilir/)).toBeInTheDocument();
    view.unmount();
    const { api } = renderApp('/panel/satis-ekrani/odeme-yontemleri', { ...signedIn, routes: routes() });
    await screen.findByRole('table', { name: 'Ödeme yöntemleri' });
    expect(api.find('GET', '/pos/payment-methods/usage')).toHaveLength(0);
  });
});
