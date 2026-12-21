import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { Party } from '../../../lib/ledger';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { baseRoutes as stockRoutes, signedIn as stockSignedIn, stockAccess } from '../stock/fixtures';
import { filterTags, invoiceListCopy, invoicesPath, kindFromParam, searchKey, sortParties, vatReportPath } from './listViews';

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

const tagRow = (id: string, name: string, direction: 'BOTH' | 'INCOME' | 'EXPENSE', usage: number) => ({
  id,
  name,
  color: 'green',
  direction,
  directionLabel: direction === 'BOTH' ? 'Gelir ve gider' : direction === 'INCOME' ? 'Gelir' : 'Gider',
  archived: false,
  businessId: BUSINESS_ID,
  usage,
  canManage: true,
});
const tags = { canManage: true, items: [tagRow('t1', 'Hammadde', 'EXPENSE', 3), tagRow('t2', 'Kurumsal satış', 'INCOME', 0), tagRow('t3', 'Şirket içi', 'BOTH', 1)] };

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
  party({ id: 'a', name: 'Akdeniz Gıda', payable: 50_000, overduePayable: 0, lastDocumentDate: '2026-12-01' }),
  party({ id: 'b', name: 'Bereket Un', payable: 900_000, overduePayable: 100_000, lastDocumentDate: '2026-12-12' }),
  party({ id: 'c', name: 'Çınar Süt', payable: 0, overduePayable: 0, lastDocumentDate: null }),
];
const partyList = { items: parties, truncated: false, partialScope: false, cities: [], totals: { count: 3, payable: 950_000, receivable: 0, overduePayable: 100_000, overdueReceivable: 0 }, canCreate: true };

const summary = {
  today: '2026-12-13',
  dueSoonDays: 7,
  awaitingApproval: 0,
  counts: { draft: 0, pending: 0, approved: 0, rejected: 0, cancelled: 0 },
  payable: 0,
  receivable: 0,
  overduePayable: { count: 0, amount: 0 },
  overdueReceivable: { count: 0, amount: 0 },
  soonPayable: { count: 0, amount: 0 },
  soonReceivable: { count: 0, amount: 0 },
};

const routes = () => ({
  ...signedInRoutes(ledgerAccess()),
  'GET /finance/ledger/scope': scope,
  'GET /finance/tags': tags,
  'GET /finance/parties': partyList,
  'GET /finance/invoices/summary': summary,
  'GET /finance/invoices': { today: '2026-12-13', items: [], truncated: false, totals: { count: 0, open: 0, byKind: [] }, canCreate: true, canApprove: true },
  'GET /finance/vat-groups': { canManage: true, items: [] },
  'GET /finance/categories': { canManage: true, items: [] },
});

describe('finans liste görünümü yardımcıları', () => {
  it('bağlantıdaki türü Türkçe kısa adla da sunucu anahtarıyla da tanır', () => {
    expect(kindFromParam('alis')).toBe('PURCHASE');
    expect(kindFromParam('satis')).toBe('SALES');
    expect(kindFromParam('COLLECTION')).toBe('COLLECTION');
    expect(kindFromParam('bilinmeyen')).toBe('');
    expect(kindFromParam(null)).toBe('');
    expect(invoiceListCopy('PURCHASE').title).toBe('Alış faturaları');
    expect(invoiceListCopy('SALES').title).toBe('Satış faturaları');
    expect(invoiceListCopy('').title).toBe('Faturalar');
  });

  it('hazır süzgeçli yolları kurar', () => {
    expect(invoicesPath()).toBe('/panel/finans/faturalar');
    expect(invoicesPath({ tur: 'SALES', etiket: 't1' })).toBe('/panel/finans/faturalar?tur=SALES&etiket=t1');
    expect(invoicesPath({ cari: 'p1', durum: 'APPROVED' })).toBe('/panel/finans/faturalar?durum=APPROVED&cari=p1');
    expect(vatReportPath('SUPPLIER')).toBe('/panel/finans/kdv-raporlari?sekme=tedarikci');
    expect(vatReportPath('CUSTOMER')).toBe('/panel/finans/kdv-raporlari?sekme=musteri');
  });

  it('etiketleri Türkçe harf ve büyük harf farkı gözetmeden arar; iki yönlü etiket her yönde çıkar', () => {
    expect(searchKey('  ŞİRKET İçi ')).toBe('sirket ici');
    expect(filterTags(tags.items, 'sirket', '').map((t) => t.id)).toEqual(['t3']);
    expect(filterTags(tags.items, '', 'INCOME').map((t) => t.id)).toEqual(['t2', 't3']);
    expect(filterTags(tags.items, '', 'EXPENSE').map((t) => t.id)).toEqual(['t1', 't3']);
    expect(filterTags(tags.items, 'kurumsal', 'EXPENSE')).toEqual([]);
  });

  it('carileri bakiyeye, vadesi geçene ve son belgeye göre sıralar; belgesiz kart sonda kalır', () => {
    const ids = (k: Parameters<typeof sortParties>[2], d: 'asc' | 'desc') => sortParties(parties, 'SUPPLIER', k, d).map((p) => p.id);
    expect(ids('balance', 'desc')).toEqual(['b', 'a', 'c']);
    expect(ids('balance', 'asc')).toEqual(['c', 'a', 'b']);
    expect(ids('overdue', 'desc')).toEqual(['b', 'a', 'c']);
    expect(ids('name', 'desc')).toEqual(['c', 'b', 'a']);
    expect(ids('lastDocument', 'desc')).toEqual(['b', 'a', 'c']);
    expect(ids('lastDocument', 'asc')).toEqual(['a', 'b', 'c']);
    // Müşteri tarafında alacak tutarı esas alınır.
    const customers = [party({ id: 'x', name: 'X', receivable: 10 }), party({ id: 'y', name: 'Y', receivable: 99, payable: 0 })];
    expect(sortParties(customers, 'CUSTOMER', 'balance', 'desc').map((p) => p.id)).toEqual(['y', 'x']);
  });
});

describe('finans liste ekranları', () => {
  it('etiketlerde ada göre arar, yöne göre süzer ve kullanılan etiketin belgelerine bağlanır', async () => {
    const user = userEvent.setup();
    renderApp('/panel/finans/etiketler', { ...signedIn, routes: routes() });
    const table = await screen.findByRole('table', { name: 'Etiketler' });
    expect(within(table).getAllByRole('row')).toHaveLength(4);
    // Kullanılan etiketin belgelerine bağlantı var; hiç kullanılmamışta yok.
    expect(within(table).getByRole('link', { name: 'Hammadde etiketli belgeleri gör' })).toHaveAttribute('href', '/panel/finans/faturalar?etiket=t1');
    expect(within(table).queryByRole('link', { name: 'Kurumsal satış etiketli belgeleri gör' })).toBeNull();

    await user.type(screen.getByLabelText('Ara'), 'HAMMAD');
    expect(within(screen.getByRole('table', { name: 'Etiketler' })).getAllByRole('row')).toHaveLength(2);
    await user.clear(screen.getByLabelText('Ara'));
    await user.type(screen.getByLabelText('Ara'), 'olmayan');
    expect(await screen.findByText('Süzgeçlere uyan etiket yok')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Süzgeçleri temizle' }));

    await user.click(screen.getByLabelText('Yön'));
    await user.click(await screen.findByRole('option', { name: 'Gelir' }));
    const rows = within(screen.getByRole('table', { name: 'Etiketler' })).getAllByRole('row');
    expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining('Etiket'), expect.stringContaining('Kurumsal satış'), expect.stringContaining('Şirket içi')]);
  });

  it('tedarikçileri başlığa tıklayınca bakiyeye göre sıralar; KDV raporuna ve carinin belgelerine bağlanır', async () => {
    const user = userEvent.setup();
    renderApp('/panel/finans/tedarikciler', { ...signedIn, routes: routes() });
    const table = await screen.findByRole('table', { name: 'Tedarikçiler' });
    const names = () => within(screen.getByRole('table', { name: 'Tedarikçiler' })).getAllByRole('link').filter((a) => a.getAttribute('href')?.startsWith('/panel/finans/cariler/')).map((a) => a.textContent);
    expect(names()).toEqual(['Akdeniz Gıda', 'Bereket Un', 'Çınar Süt']);

    await user.click(within(table).getByRole('button', { name: 'Borcumuz' }));
    expect(names()).toEqual(['Bereket Un', 'Akdeniz Gıda', 'Çınar Süt']);
    await user.click(within(screen.getByRole('table', { name: 'Tedarikçiler' })).getByRole('button', { name: 'Borcumuz' }));
    expect(names()).toEqual(['Çınar Süt', 'Akdeniz Gıda', 'Bereket Un']);

    expect(screen.getByRole('link', { name: 'KDV raporu' })).toHaveAttribute('href', '/panel/finans/kdv-raporlari?sekme=tedarikci');
    expect(screen.getByRole('link', { name: 'Bereket Un belgelerini gör' })).toHaveAttribute('href', '/panel/finans/faturalar?cari=b');
    // Hiç belgesi olmayan kartta belge bağlantısı gösterilmez.
    expect(screen.queryByRole('link', { name: 'Çınar Süt belgelerini gör' })).toBeNull();
  });

  it('faturalar bağlantıdaki tür, etiket ve cariyle açılır; başlık ve ekleme düğmesi türe uyar', async () => {
    const { api } = renderApp('/panel/finans/faturalar?tur=alis&etiket=t1&cari=b', { ...signedIn, routes: routes() });
    expect(await screen.findByRole('heading', { name: 'Alış faturaları' })).toBeVisible();
    expect(await screen.findByRole('button', { name: 'Alış faturası ekle' })).toBeVisible();
    await waitFor(() => expect(api.find('GET', '/finance/invoices').length).toBeGreaterThan(0));
    const q = api.find('GET', '/finance/invoices').at(-1)!.query;
    expect(q.get('kind')).toBe('PURCHASE');
    expect(q.get('tagId')).toBe('t1');
    expect(q.get('partyId')).toBe('b');
  });

  it('süzgeç değişince bağlantıya yazılır; tür kaldırılınca genel başlığa döner', async () => {
    const user = userEvent.setup();
    renderApp('/panel/finans/faturalar?tur=SALES', { ...signedIn, routes: routes() });
    expect(await screen.findByRole('heading', { name: 'Satış faturaları' })).toBeVisible();
    await user.click(screen.getByLabelText('Belge türü'));
    await user.click(await screen.findByRole('option', { name: 'Bütün türler' }));
    expect(await screen.findByRole('heading', { name: 'Faturalar' })).toBeVisible();
    const search = () => screen.getByTestId('location').getAttribute('data-search') ?? '';
    await waitFor(() => expect(search()).not.toContain('tur='));
    await user.click(screen.getByRole('tab', { name: 'Onaylı' }));
    await waitFor(() => expect(search()).toContain('durum=APPROVED'));
  });
});

describe('birim maliyetler', () => {
  it('maliyet üzerine kâr sütununu gösterir ve ona göre sıralar', async () => {
    const user = userEvent.setup();
    const row = (id: string, name: string, cost: number, salePrice: number) => ({
      id,
      name,
      kind: 'MENU',
      category: 'Sıcak',
      cost,
      costMin: cost,
      costMax: cost,
      salePrice,
      grossProfit: salePrice - cost,
      margin: Math.round(((salePrice - cost) / salePrice) * 1000) / 10,
      markup: Math.round(((salePrice - cost) / cost) * 1000) / 10,
      incomplete: false,
      lastChangeAt: null,
      lastChangeReason: null,
      previousCost: null,
    });
    renderApp('/panel/stok/maliyet', {
      ...stockSignedIn,
      routes: {
        ...stockRoutes(stockAccess()),
        'GET /stock/costs': { items: [row('a', 'Çay', 1_000, 4_000), row('b', 'Kahve', 3_000, 6_000)], total: { count: 2, incomplete: 0, averageMargin: 62.5, lowMargin: 1 }, canManage: true },
      },
    });
    const table = await screen.findByRole('table', { name: 'Birim maliyetler' });
    expect(within(table).getByText('Maliyet üzerine kâr')).toBeVisible();
    expect(within(table).getByText('%300')).toBeVisible();
    expect(within(table).getByText('%100')).toBeVisible();
    const first = () => within(screen.getByRole('table', { name: 'Birim maliyetler' })).getAllByRole('row')[1].textContent;
    await user.click(within(table).getByText('Maliyet üzerine kâr'));
    const a = first();
    await user.click(within(screen.getByRole('table', { name: 'Birim maliyetler' })).getByText('Maliyet üzerine kâr'));
    expect(first()).not.toBe(a);
    expect([a, first()].some((t) => t?.includes('Çay'))).toBe(true);
  });
});
