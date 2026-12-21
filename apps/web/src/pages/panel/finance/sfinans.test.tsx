/** s-finans: döviz banka hesabı, ekstre satırından gider, dar ekranda KDV grupları ve sabit maliyetler. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { BankAccount, BankLine } from '../../../lib/treasury';
import { fmtFx, parseRate } from '../../../lib/treasury';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, type Route, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

function access(): MyAccess {
  const a = ownerAccess();
  const keys = ['FINANCE_VIEW', 'FINANCE_MANAGE', 'INVOICE_APPROVE', 'INVOICE_CREATE', 'INVOICE_DELETE'];
  return { ...a, permissions: { ...a.permissions, ...Object.fromEntries(keys.map((k) => [k, 'ACCOUNT'])) }, modules: { FINANCE: true } } as MyAccess;
}

const scope = {
  items: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canView: true, canCreate: true, canApprove: true, canDelete: true, canManage: true }],
  businesses: [{ id: BUSINESS_ID, name: 'Yılmaz Kafe', canManageDefinitions: true }],
};

const routes = (extra: Record<string, Route>): Record<string, Route> => ({
  ...signedInRoutes(access()),
  'GET /finance/ledger/scope': scope,
  'GET /finance/tags': { canManage: true, items: [] },
  ...extra,
});

const usd = (over: Partial<BankAccount> = {}): BankAccount => ({
  id: 'usd1', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', branchId: BRANCH_ID, branchName: 'Kadıköy', name: 'Dolar hesabı', bankName: 'Örnek Bank',
  iban: null, currency: 'USD', fxRate: 32.5, fxRateDate: '2026-12-20', openingBalance: 100000, openingDate: '2026-12-01', balance: 100000, balanceTry: 3250000,
  lastLineDate: '2026-12-19', lineCount: 1, openCount: 1, archived: false, canManage: true, canApprove: true, ...over,
});

const fee = (over: Partial<BankLine> = {}): BankLine => ({
  id: 'l9', bankAccountId: 'usd1', bankAccountName: 'Dolar hesabı', branchId: BRANCH_ID, date: '2026-12-19', description: 'SWIFT MASRAFI', amount: -1500, currency: 'USD', amountTry: -48750, fxRate: null,
  balance: null, counterpartyIban: null, counterpartyName: 'Örnek Bank', reference: null, status: 'OPEN', match: null, suggestions: [], ...over,
});

const lines = (items: BankLine[]) => ({ items, totals: { count: items.length, inflow: 0, outflow: 1500, open: 1, matched: 0, ignored: 0 }, truncated: false });

describe('kur yardımcıları', () => {
  it('kuru Türkçe ya da noktalı yazımla okur, sınır dışını reddeder', () => {
    expect(parseRate('32,5')).toBe(32.5);
    expect(parseRate('1.234,5678')).toBe(1234.5678);
    expect(parseRate('36.1234567')).toBe(36.123457);
    expect(parseRate('0')).toBeNull();
    expect(parseRate('abc')).toBeNull();
    expect(parseRate('20000')).toBeNull();
    expect(fmtFx(123456, 'USD')).toBe('1.234,56 USD');
  });
});

describe('döviz hesabı ve satırdan gider', { timeout: 30_000 }, () => {
  it('döviz bakiyesi iki para biriminde, satır tutarı TL karşılığıyla görünür; Gider aç doğru uca kategori ve şubeyle gider', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/finans/banka', {
      ...signedIn,
      routes: routes({
        'GET /finance/bank-accounts': [usd()],
        'GET /finance/bank-lines': lines([fee()]),
        'GET /finance/categories': { canManage: true, items: [{ id: 'cat1', businessId: BUSINESS_ID, name: 'Banka masrafı', builtIn: false, sortOrder: 0, archivedAt: null }] },
        'POST /finance/bank-lines/l9/expense': fee({ status: 'MATCHED' }),
      }),
    });
    expect(await screen.findByText('1.000,00 USD')).toBeInTheDocument();
    expect(screen.getByTestId('bakiye-tl')).toHaveTextContent(/32\.500,00.*kur 32,5/);
    expect(await screen.findByText('-15,00 USD')).toBeInTheDocument();
    expect(screen.getByText(/≈ .*487,50/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'SWIFT MASRAFI satırından gider aç' }));
    const dialog = await screen.findByRole('dialog', { name: 'Satırdan gider kaydı aç' });
    expect(dialog).toHaveTextContent(/güncel kurla ≈ .*487,50/);
    const submit = within(dialog).getByRole('button', { name: 'Gider aç' });
    expect(submit).toBeDisabled();
    await user.click(within(dialog).getByRole('combobox', { name: 'Gider kategorisi' }));
    await user.click(await screen.findByRole('option', { name: 'Banka masrafı' }));
    await user.click(submit);
    await waitFor(() => expect(api.find('POST', '/finance/bank-lines/l9/expense')).toHaveLength(1));
    expect(api.find('POST', '/finance/bank-lines/l9/expense')[0].body).toEqual({ categoryId: 'cat1', branchId: BRANCH_ID, description: 'SWIFT MASRAFI', supplierName: 'Örnek Bank' });
  });

  it('kursuz döviz hesabında TL karşılığı yok uyarısı çıkar, gider açma düğmesi kapalıdır; giriş satırında Gider aç yoktur', async () => {
    const user = userEvent.setup();
    renderApp('/panel/finans/banka', {
      ...signedIn,
      routes: routes({
        'GET /finance/bank-accounts': [usd({ fxRate: null, fxRateDate: null, balanceTry: null })],
        'GET /finance/bank-lines': lines([fee({ amountTry: null }), fee({ id: 'l10', description: 'GELEN SWIFT', amount: 5000 })]),
        'GET /finance/categories': { canManage: true, items: [{ id: 'cat1', businessId: BUSINESS_ID, name: 'Banka masrafı', builtIn: false, sortOrder: 0, archivedAt: null }] },
      }),
    });
    expect(await screen.findByText('Kur girilmedi: TL karşılığı hesaplanmıyor')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'SWIFT MASRAFI satırından gider aç' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'GELEN SWIFT satırından gider aç' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'SWIFT MASRAFI satırından gider aç' }));
    const dialog = await screen.findByRole('dialog', { name: 'Satırdan gider kaydı aç' });
    expect(dialog).toHaveTextContent(/hesapta kur yok/);
    await user.click(within(dialog).getByRole('combobox', { name: 'Gider kategorisi' }));
    await user.click(await screen.findByRole('option', { name: 'Banka masrafı' }));
    expect(within(dialog).getByRole('button', { name: 'Gider aç' })).toBeDisabled();
  });
});

describe('dar ekranda finans tabloları', { timeout: 30_000 }, () => {
  const orig = window.matchMedia;
  const narrow = () => {
    window.matchMedia = ((query: string) => ({ ...orig(query), matches: query.includes('max-width'), media: query })) as typeof window.matchMedia;
  };
  afterEach(() => {
    window.matchMedia = orig;
  });

  it('KDV grupları kart listesi olur; oran öne çıkar, eylemler kartta', async () => {
    narrow();
    renderApp('/panel/finans/kdv-raporlari?sekme=gruplar', {
      ...signedIn,
      routes: routes({
        'GET /finance/vat-groups': { canManage: true, items: [{ id: 'g20', businessId: BUSINESS_ID, name: 'Genel', rate: 20, sortOrder: 0, system: true, archived: false, usage: 4, canManage: true }] },
      }),
    });
    const list = await screen.findByRole('list', { name: 'Ürün KDV grupları' });
    expect(screen.queryByRole('table', { name: 'Ürün KDV grupları' })).toBeNull();
    const genel = within(list).getByRole('listitem', { name: 'Genel' });
    expect(within(genel).getByText('%20')).toBeInTheDocument();
    expect(within(genel).getByText(/4 kalemde/)).toBeInTheDocument();
    expect(within(genel).getByRole('button', { name: 'Genel grubunu düzenle' })).toBeInTheDocument();
  });

  it('sabit maliyet tanımları kart listesi olur; kart ayrıntıya götürür', async () => {
    narrow();
    const user = userEvent.setup();
    const cost = {
      id: 'rc1', businessId: BUSINESS_ID, branchId: BRANCH_ID, branchName: 'Kadıköy', name: 'Kira', categoryId: 'c1', categoryName: 'Kira', supplierName: 'Ev sahibi', supplierId: null,
      amount: 4500000, amountType: 'FIXED', amountTypeLabel: 'Sabit tutar', schedule: 'MONTHLY', scheduleText: 'Her ayın 5’i', monthDays: [5], yearDates: [], nextDue: '2027-01-05',
      paymentMethod: 'BANK_TRANSFER', note: null, archivedAt: null, tags: [], canManage: true,
    };
    renderApp('/panel/finans/sabit-maliyetler', {
      ...signedIn,
      routes: routes({
        'GET /finance/recurring-costs': { items: [cost], monthlyEstimate: 4500000, canCreate: true },
        'GET /finance/recurring-costs/occurrences': { items: [], totals: {}, canManage: true },
        'GET /finance/categories': { canManage: true, items: [] },
      }),
    });
    await user.click(await screen.findByRole('tab', { name: /Tanımlar/ }));
    const list = await screen.findByRole('list', { name: 'Sabit maliyet tanımları' });
    const kira = within(list).getByRole('listitem', { name: 'Kira' });
    expect(within(kira).getByText('Her ayın 5’i')).toBeInTheDocument();
    expect(within(kira).getByRole('button', { name: 'Kira tanımını arşivle' })).toBeInTheDocument();
    await user.click(within(kira).getByRole('button', { name: 'Kira: ayrıntıyı aç' }));
    expect(screen.getByTestId('location')).toHaveTextContent('/panel/finans/sabit-maliyetler/rc1');
  });
});
