import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { costRows, parseMoney, previousMonthRange, type PeriodDetail, type PeriodList, type PeriodPreview, validAccountCode } from '../../../lib/accounting';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { changedMaps } from './MapsTab';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const access = (): MyAccess => {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, FINANCE_VIEW: 'ACCOUNT', FINANCE_MANAGE: 'ACCOUNT', FINANCE_APPROVE: 'ACCOUNT' }, modules: { FINANCE: true } } as MyAccess;
};
const scope = {
  items: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canView: true, canCreate: true, canApprove: true, canDelete: true, canManage: true }],
  businesses: [{ id: BUSINESS_ID, name: 'Yılmaz Kafe', canManageDefinitions: true }],
};
const figures = { opening: 100_000, purchases: 50_000, cogs: 40_000, waste: 5_000, countDiff: -1_000, adjustment: 0, other: 0, closing: 104_000 };
const snapshot = {
  byBranch: [],
  topProducts: [{ productId: 'p1', name: 'Un', code: 'UN', unit: 'kg', quantity: 52, unitCost: 2_000, value: 104_000 }],
  topCogs: [],
  missingCost: 0,
  pendingInvoices: 2,
  journal: { entries: 3, counts: {}, trial: [{ code: '153', name: 'Ticari mallar', debit: 50_000, credit: 45_000, balance: 5_000 }, { code: '621', name: 'SMM', debit: 40_000, credit: 0, balance: 40_000 }], warnings: [] },
  previousClosed: true,
};
const periods: PeriodList = {
  today: '2026-12-21',
  canClose: true,
  months: [
    { period: '2026-12', label: 'Aralık 2026', status: 'RUNNING', closeId: null, closingValue: null, cogsValue: null, closedAt: null, closedByName: null },
    { period: '2026-11', label: 'Kasım 2026', status: 'OPEN', closeId: null, closingValue: null, cogsValue: null, closedAt: null, closedByName: null },
    { period: '2026-10', label: 'Ekim 2026', status: 'CLOSED', closeId: 'c10', closingValue: 100_000, cogsValue: 30_000, closedAt: '2026-11-02T09:00:00.000Z', closedByName: 'Ayşe' },
  ],
  history: [],
};
const preview: PeriodPreview = { period: '2026-11', label: 'Kasım 2026', start: '2026-11-01', end: '2026-11-30', ...figures, snapshot, closable: true, closedId: null, canClose: true };
const detail: PeriodDetail = {
  id: 'c10',
  businessId: BUSINESS_ID,
  period: '2026-10',
  label: 'Ekim 2026',
  start: '2026-10-01',
  end: '2026-10-31',
  status: 'CLOSED',
  ...figures,
  note: null,
  closedByName: 'Ayşe',
  closedAt: '2026-11-02T09:00:00.000Z',
  reopenedByName: null,
  reopenedAt: null,
  reopenReason: null,
  snapshot: { ...snapshot, pendingInvoices: 0 },
  lateMovements: 2,
  canClose: true,
};
const base = () => ({
  ...signedInRoutes(access()),
  'GET /finance/ledger/scope': scope,
  'GET /accounting/periods': periods,
  'GET /accounting/periods/preview': preview,
  'GET /accounting/periods/c10': detail,
});

describe('muhasebe kapanışı yardımcıları', () => {
  it('kapanış tablosu dönem başından dönem sonuna sırayla gider', () => {
    const rows = costRows(figures);
    expect(rows[0].label).toBe('Dönem başı stok değeri');
    expect(rows.at(-1)).toMatchObject({ label: 'Dönem sonu stok değeri', value: 104_000, strong: true });
  });
  it('tutar ve hesap kodu doğrulaması', () => {
    expect(parseMoney('1.250,75')).toBe(125_075);
    expect(parseMoney('12.5')).toBe(1_250);
    expect(parseMoney('abc')).toBeNull();
    expect(validAccountCode('191.20')).toBe(true);
    expect(validAccountCode('62;1')).toBe(false);
    expect(validAccountCode('')).toBe(true);
    expect(previousMonthRange('2026-03-15')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
  });
  it('yalnız değişen eşlemeler kaydedilir; boş kod silme anlamına gelir', () => {
    const items = [
      { sourceType: 'SYSTEM' as const, sourceKey: 'CASH', label: 'Kasa', group: 'Temel', accountCode: '100', accountName: '', suggestedCode: '100', suggestedName: 'Kasa' },
      { sourceType: 'TAG' as const, sourceKey: 't1', label: 'Ambalaj', group: 'Etiket', accountCode: '', accountName: '', suggestedCode: '', suggestedName: '' },
    ];
    expect(changedMaps(items, { 'SYSTEM:CASH': { accountCode: '100', accountName: '' }, 'TAG:t1': { accountCode: ' 760.05 ', accountName: '' } })).toEqual([
      { sourceType: 'TAG', sourceKey: 't1', accountCode: '760.05', accountName: null },
    ]);
    expect(changedMaps(items, { 'SYSTEM:CASH': { accountCode: '', accountName: '' } })[0].accountCode).toBe('');
  });
});

describe('muhasebe kapanışı sayfası', () => {
  it('açık ay önizlenir; onay bekleyen belge varken kapatma onay kutusu ister', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/finans/muhasebe-kapanisi', { ...signedIn, routes: { ...base(), 'POST /accounting/periods/close': (r: FakeRequest) => ({ status: 201, body: { ...detail, id: 'c11', period: '2026-11', body: r.body } }) } });
    const months = await screen.findByRole('list', { name: 'Aylar' });
    expect(within(months).getByRole('button', { name: 'Ekim 2026, Kapalı' })).toBeInTheDocument();
    await user.click(within(months).getByRole('button', { name: 'Kasım 2026, Açık' }));
    expect(await screen.findByRole('table', { name: 'Maliyet kapanışı tablosu' })).toHaveTextContent('Dönem sonu stok değeri');
    expect(screen.getAllByText(/onay bekleyen 2 belge/).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'Dönemi kapat' }));
    const dialog = await screen.findByRole('dialog', { name: 'Kasım 2026 dönemini kapat' });
    const submit = within(dialog).getByRole('button', { name: 'Dönemi kapat' });
    expect(submit).toBeDisabled();
    await user.click(within(dialog).getByRole('checkbox', { name: /bilerek kapat/ }));
    await user.click(submit);
    await waitFor(() => expect(api.find('POST', '/accounting/periods/close')).toHaveLength(1));
    expect(api.find('POST', '/accounting/periods/close')[0].body).toMatchObject({ businessId: BUSINESS_ID, period: '2026-11', acceptPending: true });
  });

  it('kapalı ay donmuş tabloyu, geç hareketi gösterir; geri açma en az 10 karakter gerekçe ister', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/finans/muhasebe-kapanisi?donem=2026-10', { ...signedIn, routes: { ...base(), 'POST /accounting/periods/c10/reopen': { ...detail, status: 'REOPENED' } } });
    expect(await screen.findByText(/2 stok hareketi düştü/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Excel' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Geri aç' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ekim 2026 dönemini geri aç' });
    const ok = within(dialog).getByRole('button', { name: 'Geri aç' });
    await user.type(within(dialog).getByRole('textbox', { name: /Gerekçe/ }), 'kısa');
    expect(ok).toBeDisabled();
    await user.type(within(dialog).getByRole('textbox', { name: /Gerekçe/ }), ' değil, fatura geç geldi');
    await user.click(ok);
    await waitFor(() => expect(api.find('POST', '/accounting/periods/c10/reopen')).toHaveLength(1));
    expect(api.find('POST', '/accounting/periods/c10/reopen')[0].body).toEqual({ reason: 'kısa değil, fatura geç geldi' });
  });

  it('yevmiye sekmesi dengeyi ve fişleri gösterir; boş aralıkta boş durum', async () => {
    const journal = {
      from: '2026-11-01',
      to: '2026-11-30',
      layouts: [{ key: 'GENEL', label: 'Genel yevmiye' }, { key: 'LUCA', label: 'Luca fiş aktarımı' }],
      counts: {},
      warnings: ['1 etiketin hesap kodu yok; varsayılan gider hesabına yazıldı.'],
      truncated: false,
      totals: { debit: 12_000, credit: 12_000 },
      entryCount: 1,
      entries: [{ no: 1, date: '2026-11-05', source: 'PURCHASE', sourceLabel: 'Alış faturası', documentNo: 'A-1', description: 'Ekipman AŞ', branchName: 'Kadıköy', partyName: 'Ekipman AŞ', lines: [{ account: { code: '770', name: 'Genel yönetim giderleri' }, debit: 10_000, credit: 0, text: 'Peçete' }, { account: { code: '191.20', name: 'İndirilecek KDV %20' }, debit: 2_000, credit: 0, text: 'KDV' }, { account: { code: '320', name: 'Satıcılar' }, debit: 0, credit: 12_000, text: 'Ekipman AŞ' }] }],
      trial: [],
    };
    renderApp('/panel/finans/muhasebe-kapanisi?sekme=aktarim', { ...signedIn, routes: { ...base(), 'GET /accounting/journal': journal } });
    expect(await screen.findByRole('table', { name: 'Fiş 1 satırları' })).toHaveTextContent('191.20');
    expect(screen.getByText('Dengeli')).toBeInTheDocument();
    expect(screen.getByText(/etiketin hesap kodu yok/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'CSV' })).toBeEnabled();
    // s-finans: program düzeni seçilince "denenmedi" notu korunur; genel düzende yok.
    expect(screen.queryByTestId('duzen-denenmedi')).not.toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox', { name: 'Dosya düzeni' }));
    await user.click(await screen.findByRole('option', { name: /Luca/ }));
    expect(await screen.findByTestId('duzen-denenmedi')).toHaveTextContent(/Denenmedi.*Luca/);
  });

  it('yalnız yeni belgeler seçilir, işaretleme kapatılabilir ve çıkarılacak belgeler yazılır', async () => {
    const user = userEvent.setup();
    const journal = {
      from: '2026-11-01', to: '2026-11-30', layouts: [{ key: 'GENEL', label: 'Genel yevmiye' }], counts: {}, warnings: [], truncated: false, totals: { debit: 1, credit: 1 }, entryCount: 1, entries: [], trial: [],
      exportCounts: { none: 4, exported: 31, changed: 1, removed: 1 },
      removedDocuments: [{ id: 'd1', documentNo: 'ABC-7', documentDate: '2026-11-11', grandTotal: 12000, status: 'CANCELLED', deleted: false, exportedAt: '2026-11-20T09:00:00.000Z' }],
    };
    const { api } = renderApp('/panel/finans/muhasebe-kapanisi?sekme=aktarim', {
      ...signedIn,
      routes: { ...base(), 'GET /accounting/journal': journal, 'GET /accounting/journal/export': {}, 'GET /accounting/journal/batches': { items: [{ batchId: 'b1', layout: 'LOGO', exportedAt: '2026-11-20T09:00:00.000Z', exportedByName: 'Ayşe', documentCount: 12, from: '2026-11-01', to: '2026-11-30' }], canUnmark: true } },
    });
    expect(await screen.findByText(/4 geçmedi, 31 geçti, 1 yeniden aktarılmalı, 1 çıkarılmalı/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'ABC-7' })).toBeInTheDocument();
    await user.click(screen.getByRole('combobox', { name: 'Dosyaya girecekler' }));
    await user.click(await screen.findByRole('option', { name: /Yalnız yeni/ }));
    await user.click(screen.getByRole('checkbox', { name: /muhasebeye geçti say/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'CSV' })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: 'CSV' }));
    await waitFor(() => expect(api.find('GET', '/accounting/journal/export')).toHaveLength(1));
    expect(Object.fromEntries(api.find('GET', '/accounting/journal/export')[0].query)).toMatchObject({ documents: 'NEW', mark: 'false' });
    await user.click(await screen.findByRole('button', { name: /dosyasını yeniden indir/ }));
    await waitFor(() => expect(api.find('GET', '/accounting/journal/export')).toHaveLength(2));
    expect(Object.fromEntries(api.find('GET', '/accounting/journal/export')[1].query)).toMatchObject({ batchId: 'b1', layout: 'LOGO', from: '2026-11-01', to: '2026-11-30' });
  });

  it('demirbaş sekmesi boşken yönlendirir ve faturadan açma düğmesini gösterir', async () => {
    const assets = { today: '2026-12-21', canManage: true, manageBranches: [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID }], categories: [{ key: 'KITCHEN', label: 'Mutfak ekipmanı', years: 5 }], methods: [{ key: 'STRAIGHT_LINE', label: 'Normal' }], summary: { count: 0, cost: 0, netBookValue: 0, yearDepreciation: 0, unassigned: 0 }, truncated: false, items: [] };
    renderApp('/panel/finans/muhasebe-kapanisi?sekme=demirbas', { ...signedIn, routes: { ...base(), 'GET /accounting/fixed-assets': assets } });
    expect(await screen.findByText('Henüz demirbaş yok')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Faturadan' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Excel' })).toBeDisabled();
  });
});
