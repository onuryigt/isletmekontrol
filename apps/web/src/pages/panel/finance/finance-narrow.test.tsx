import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { Party } from '../../../lib/ledger';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

// 360–390 px: MUI `sm` altı. useMediaQuery max-width sorgularına evet der.
const orig = window.matchMedia;
beforeEach(() => {
  window.matchMedia = ((query: string) => ({ ...orig(query), matches: query.includes('max-width'), media: query })) as typeof window.matchMedia;
});
afterEach(() => {
  window.matchMedia = orig;
});

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

function ledgerAccess(): MyAccess {
  const a = ownerAccess();
  const keys = ['FINANCE_VIEW', 'FINANCE_MANAGE', 'INVOICE_CREATE', 'INVOICE_APPROVE', 'INVOICE_DELETE'];
  return { ...a, permissions: { ...a.permissions, ...Object.fromEntries(keys.map((k) => [k, 'ACCOUNT'])) }, modules: { FINANCE: true } } as MyAccess;
}

const scope = {
  items: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canView: true, canCreate: true, canApprove: true, canDelete: true, canManage: true }],
  businesses: [{ id: BUSINESS_ID, name: 'Yılmaz Kafe', canManageDefinitions: true }],
};

const party = (over: Partial<Party>): Party =>
  ({
    id: 'p1',
    businessId: BUSINESS_ID,
    businessName: 'Yılmaz Kafe',
    name: 'Toptancı',
    isSupplier: true,
    isCustomer: false,
    contactName: null,
    phone: null,
    fax: null,
    email: null,
    address: null,
    city: null,
    taxOffice: null,
    taxId: null,
    iban: null,
    paymentTermDays: null,
    note: null,
    archived: false,
    createdByName: 'Ayşe',
    createdAt: '2026-12-01T09:00:00.000Z',
    tags: [],
    payable: 0,
    receivable: 0,
    overduePayable: 0,
    overdueReceivable: 0,
    overdueCount: 0,
    lastDocumentDate: null,
    canManage: true,
    ...over,
  }) as Party;

const parties = [
  party({ id: 'a', name: 'Akdeniz Gıda', payable: 50_000, lastDocumentDate: '2026-12-01', phone: '0212 000 00 00' }),
  party({ id: 'b', name: 'Bereket Un', payable: 900_000, overduePayable: 100_000, lastDocumentDate: '2026-12-12' }),
  party({ id: 'c', name: 'Çınar Süt' }),
];

const routes = () => ({
  ...signedInRoutes(ledgerAccess()),
  'GET /finance/ledger/scope': scope,
  'GET /finance/tags': { canManage: true, items: [] },
  'GET /finance/parties': { items: parties, truncated: false, partialScope: false, cities: [], totals: { count: 3, payable: 950_000, receivable: 0, overduePayable: 100_000, overdueReceivable: 0 }, canCreate: true },
  'GET /finance/vat-groups': { canManage: true, items: [] },
  'GET /finance/categories': { canManage: true, items: [] },
});

describe('muhasebe listeleri dar ekranda', { timeout: 30_000 }, () => {
  it('tedarikçiler kart listesi olur; bakiye öne çıkar, eylemler ve cari bağlantısı kartta', async () => {
    renderApp('/panel/finans/tedarikciler', { ...signedIn, routes: routes() });
    const list = await screen.findByRole('list', { name: 'Tedarikçiler' });
    expect(screen.queryByRole('table', { name: 'Tedarikçiler' })).toBeNull();
    const bereket = within(list).getByRole('listitem', { name: 'Bereket Un' });
    expect(within(bereket).getByRole('link', { name: 'Bereket Un' })).toHaveAttribute('href', '/panel/finans/cariler/b');
    expect(within(bereket).getByText('Vadesi geçen')).toBeInTheDocument();
    expect(within(bereket).getByRole('link', { name: 'Bereket Un belgelerini gör' })).toHaveAttribute('href', '/panel/finans/faturalar?cari=b');
    expect(within(bereket).getByRole('button', { name: 'Bereket Un kartını düzenle' })).toBeInTheDocument();
    // Belgesiz kartta belge bağlantısı yok.
    expect(within(within(list).getByRole('listitem', { name: 'Çınar Süt' })).queryByRole('link', { name: 'Çınar Süt belgelerini gör' })).toBeNull();
  });

  it('dar ekranda sıralama seçimi başlık sıralamasıyla aynı sonucu verir', async () => {
    const user = userEvent.setup();
    renderApp('/panel/finans/tedarikciler', { ...signedIn, routes: routes() });
    const list = await screen.findByRole('list', { name: 'Tedarikçiler' });
    const names = () => within(screen.getByRole('list', { name: 'Tedarikçiler' })).getAllByRole('listitem').map((li) => li.getAttribute('aria-label'));
    expect(names()).toEqual(['Akdeniz Gıda', 'Bereket Un', 'Çınar Süt']);
    expect(list).toBeInTheDocument();
    await user.click(screen.getByRole('combobox', { name: 'Sırala' }));
    await user.click(await screen.findByRole('option', { name: 'Borcumuz' }));
    expect(names()).toEqual(['Bereket Un', 'Akdeniz Gıda', 'Çınar Süt']);
    await user.click(screen.getByRole('button', { name: 'Sıralama yönü: azalan. Değiştir' }));
    expect(names()).toEqual(['Çınar Süt', 'Akdeniz Gıda', 'Bereket Un']);
  });
});
