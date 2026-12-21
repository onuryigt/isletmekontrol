import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { fmtMoney } from '../../../lib/format';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { presetRange } from './loyaltyRange';

const owner = ownerAccess();
const access = { ...owner, modules: { POS: true, LOYALTY: true }, permissions: { ...owner.permissions, POS_MANAGE: 'ACCOUNT', LOYALTY_MANAGE: 'ACCOUNT' } } as MyAccess;
const businessId = BUSINESS_ID;
const card = (name: string, balance: number, visitCount: number) => ({
  id: name, name, code: '0000000' + visitCount, balance, visitCount, lastVisitAt: null, createdAt: '2026-03-04T10:00:00Z', archivedAt: null, posWallet: null,
});
const routes = {
  ...signedInRoutes(access),
  'GET /me/branches': [{ id: BRANCH_ID, name: 'Şube', businessId, businessName: 'Deneme' }],
  'GET /loyalty/scope': { businesses: [{ id: businessId, name: 'Deneme' }], items: [] },
  'GET /loyalty/program': { businessId, type: 'POINTS', name: 'Üyelik', active: true, stampThreshold: 10, earnRateBp: 500, discountRateBp: 1000, codeFormat: 'QR' },
  'GET /pos-admin/loyalty': { items: [], canEdit: true, qr: 'data:image/png;base64,AA==', methods: [], count: 2, balance: 10, qrTopUp: false },
  'GET /pos-admin/loyalty/records': (r: FakeRequest) => r.query.get('view') === 'products'
    ? {
      categories: [{ id: 'k1', name: 'Tatlılar' }],
      total: r.query.get('categoryId') ? 3000 : 4500,
      items: [
        { itemId: 'u1', name: 'Ödül tatlı', category: 'Tatlılar', quantity: 1, uses: 1, discount: 3000 },
        ...(r.query.get('categoryId') ? [] : [{ itemId: null, name: 'Adisyon geneli', category: null, quantity: 0, uses: 2, discount: 1500 }]),
      ],
    }
    : { items: r.query.get('view') === 'cards' ? [card('Az gelen', 5, 1), card('Sık gelen', 50, 9)] : [] },
  'GET /pos-admin/loyalty/records/export': 'Müşteri;Telefon\r\n',
};
const setup = () => renderApp('/panel/sadakat/kasa', { token: 'oturum', accountId: ACCOUNT_ID, routes });

describe('Kasada sadakat kayıtları', () => {
  it('hazır tarih aralıkları yerel gün sınırlarına çevrilir', () => {
    const now = new Date(2026, 11, 21, 15, 30);
    expect(presetRange('today', now)).toEqual({ from: new Date(2026, 11, 21).toISOString(), to: new Date(2026, 11, 22).toISOString() });
    expect(presetRange('lastMonth', now)).toEqual({ from: new Date(2026, 10, 1).toISOString(), to: new Date(2026, 11, 1).toISOString() });
    expect(presetRange('7d', now).from).toBe(new Date(2026, 11, 15).toISOString());
    expect(presetRange('', now)).toEqual({});
  });

  it('ürünler sekmesi ürün bazında indirimi, toplamı ve kategori süzgecini gösterir', async () => {
    const user = userEvent.setup();
    const { api } = setup();
    await user.click(await screen.findByRole('tab', { name: 'Ürünler' }));
    const table = await screen.findByRole('table', { name: 'Ürün bazında sadakat indirimi' });
    expect(within(table).getByText('Ödül tatlı')).toBeVisible();
    expect(within(table).getByText('Adisyon geneli')).toBeVisible();
    expect(within(table).getByText(fmtMoney(4500))).toBeVisible();
    expect(screen.getByText(/ürüne dağıtılmadan/)).toBeVisible();
    // Varsayılan aralık son 30 gün.
    expect(api.find('GET', '/pos-admin/loyalty/records').some((r) => r.query.get('view') === 'products' && !!r.query.get('from'))).toBe(true);
    await user.click(screen.getByRole('combobox', { name: 'Kategori' }));
    await user.click(await screen.findByRole('option', { name: 'Tatlılar' }));
    await waitFor(() => expect(api.find('GET', '/pos-admin/loyalty/records').some((r) => r.query.get('categoryId') === 'k1')).toBe(true));
    // Süzgeç sonrası "Adisyon geneli" düşer; satır ve toplam aynı tutarı gösterir.
    await waitFor(() => expect(screen.queryByText('Adisyon geneli')).toBeNull());
    expect(screen.getAllByText(fmtMoney(3000), { selector: 'td' })).toHaveLength(2);
  }, 20000);

  it('hareketlerde tür ve tarih, kartlarda sıralama ve izinli dışa aktarma', async () => {
    const user = userEvent.setup();
    const { api } = setup();
    await user.click(await screen.findByRole('tab', { name: 'Hareketler' }));
    await user.click(await screen.findByRole('combobox', { name: 'Tür' }));
    await user.click(await screen.findByRole('option', { name: 'Kazanım' }));
    await user.click(screen.getByRole('combobox', { name: 'Tarih' }));
    await user.click(await screen.findByRole('option', { name: 'Bu ay' }));
    await waitFor(() => expect(api.find('GET', '/pos-admin/loyalty/records').some((r) => r.query.get('kind') === 'EARN' && !!r.query.get('from') && !!r.query.get('to'))).toBe(true));
    expect(await screen.findByText('Bu süzgeçlere uyan hareket yok.')).toBeVisible();

    await user.click(screen.getByRole('tab', { name: 'Kartlar' }));
    const table = await screen.findByRole('table', { name: 'Sadakat kartları' });
    expect(within(table).getByRole('columnheader', { name: 'Ziyaret' })).toBeVisible();
    expect(within(table).getByRole('columnheader', { name: 'Kayıt' })).toBeVisible();
    await user.click(within(table).getByRole('button', { name: 'Ziyaret' }));
    await waitFor(() => expect(api.find('GET', '/pos-admin/loyalty/records').some((r) => r.query.get('sort') === 'visits' && r.query.get('dir') === 'desc')).toBe(true));
    await user.click(within(await screen.findByRole('table', { name: 'Sadakat kartları' })).getByRole('button', { name: 'Ziyaret' }));
    await waitFor(() => expect(api.find('GET', '/pos-admin/loyalty/records').some((r) => r.query.get('sort') === 'visits' && r.query.get('dir') === 'asc')).toBe(true));
    expect(screen.getByText(/yalnız kampanya izni veren/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Dışa aktar' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Excel (.xlsx)' }));
    await waitFor(() => expect(api.find('GET', '/pos-admin/loyalty/records/export')).toHaveLength(1));
    const exported = api.find('GET', '/pos-admin/loyalty/records/export')[0];
    expect(exported.query.get('view')).toBe('cards');
    expect(exported.query.get('format')).toBe('xlsx');
    expect(exported.query.get('sort')).toBe('visits');
    expect(exported.query.get('offset')).toBeNull();
  }, 20000);
});
