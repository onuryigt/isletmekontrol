/** Banka hesapları, çek ve senet, hazine ve vergi takvimi sayfaları. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { BankAccount, BankLine, ChequeDetail, TaxCalendar, Treasury } from '../../../lib/treasury';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, type Route, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

function access(keys: string[] = ['FINANCE_VIEW', 'FINANCE_MANAGE', 'INVOICE_APPROVE']): MyAccess {
  const a = ownerAccess();
  const permissions = Object.fromEntries(Object.entries(a.permissions).filter(([k]) => !k.startsWith('FINANCE') && !k.startsWith('INVOICE')));
  return { ...a, permissions: { ...permissions, ...Object.fromEntries(keys.map((k) => [k, 'ACCOUNT'])) }, modules: { FINANCE: true } } as MyAccess;
}

const scope = {
  items: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canView: true, canCreate: true, canApprove: true, canDelete: true, canManage: true }],
  businesses: [{ id: BUSINESS_ID, name: 'Yılmaz Kafe', canManageDefinitions: true }],
};

const routes = (extra: Record<string, Route>, a: MyAccess = access()): Record<string, Route> => ({
  ...signedInRoutes(a),
  'GET /finance/ledger/scope': scope,
  ...extra,
});

const account = (over: Partial<BankAccount> = {}): BankAccount => ({
  id: 'ba1', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', branchId: BRANCH_ID, branchName: 'Kadıköy', name: 'İş Bankası vadesiz', bankName: 'İş Bankası',
  iban: 'TR330006100519786457841326', currency: 'TRY', openingBalance: 100000, openingDate: '2026-12-01', balance: 250000, lastLineDate: '2026-12-10', lineCount: 4, openCount: 1,
  archived: false, canManage: true, canApprove: true, ...over,
});

const line = (over: Partial<BankLine> = {}): BankLine => ({
  id: 'l1', bankAccountId: 'ba1', bankAccountName: 'İş Bankası vadesiz', branchId: BRANCH_ID, date: '2026-12-10', description: 'HAVALE GELEN DENİZ GIDA', amount: 150000, balance: 250000,
  counterpartyIban: 'TR330006100519786457841326', counterpartyName: 'Deniz Gıda', reference: 'D-1', status: 'OPEN', match: null,
  suggestions: [
    {
      key: 's1', kind: 'PARTY', score: 95, confidence: 'HIGH', reasons: ['Bilinen IBAN', 'Tutar faturanın açık tutarına eşit'],
      partyId: 'p1', partyName: 'Deniz Gıda', partyRole: 'CUSTOMER', invoiceId: 'inv1', invoiceNo: 'F-12', invoiceOpen: 150000, invoiceDueDate: '2026-12-15',
    },
  ],
  ...over,
});

const lines = (items: BankLine[]) => ({ items, totals: { count: items.length, inflow: 150000, outflow: 0, open: 1, matched: 0, ignored: 0 }, truncated: false });

describe('banka hesapları', () => {
  it('öneri çipini ve nedenini gösterir; Onayla doğru uca eşleme gönderir', async () => {
    const { api } = renderApp('/panel/finans/banka', {
      ...signedIn,
      routes: routes({
        'GET /finance/bank-accounts': [account()],
        'GET /finance/bank-lines': lines([line()]),
        'POST /finance/bank-lines/l1/match': line({ status: 'MATCHED', suggestions: [] }),
      }),
    });
    expect(await screen.findByRole('heading', { name: 'Banka hesapları' })).toBeInTheDocument();
    expect(await screen.findByText('TR33 0006 1005 1978 6457 8413 26')).toBeInTheDocument();
    const chip = await screen.findByRole('button', { name: /Öneri: Tahsilat · Deniz Gıda · F-12, güçlü güven/ });
    await userEvent.click(chip);
    expect(await screen.findByText('Bilinen IBAN')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Onayla: Tahsilat · Deniz Gıda · F-12' }));
    await waitFor(() => expect(api.find('POST', '/finance/bank-lines/l1/match')).toHaveLength(1));
    expect(api.find('POST', '/finance/bank-lines/l1/match')[0].body).toEqual({ kind: 'PARTY', partyId: 'p1', invoiceIds: ['inv1'] });
    expect(api.find('GET', '/finance/bank-lines')[0].query.get('status')).toBe('OPEN');
  });

  it('güçlü önerili satırlar toplu onaylanır', async () => {
    const { api } = renderApp('/panel/finans/banka', {
      ...signedIn,
      routes: routes({
        'GET /finance/bank-accounts': [account()],
        'GET /finance/bank-lines': lines([line(), line({ id: 'l2', description: 'POS KOMİSYON', amount: -500, suggestions: [] })]),
        'POST /finance/bank-lines/confirm': { confirmed: 1, skipped: [] },
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: /Güçlü önerilerin hepsini seç \(1\)/ }));
    await userEvent.click(screen.getByRole('button', { name: /Seçilenleri onayla \(1\)/ }));
    await waitFor(() => expect(api.find('POST', '/finance/bank-lines/confirm')).toHaveLength(1));
    expect(api.find('POST', '/finance/bank-lines/confirm')[0].body).toEqual({ lineIds: ['l1'], rememberIban: true });
    expect(await screen.findByText(/1 satır onaylandı/)).toBeInTheDocument();
  });

  it('hesap yokken ne yapılacağını anlatır; yalnız görme yetkisinde düğme yok', async () => {
    renderApp('/panel/finans/banka', { ...signedIn, routes: routes({ 'GET /finance/bank-accounts': [] }) });
    expect(await screen.findByText('Henüz banka hesabı yok')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Hesap ekle' }).length).toBeGreaterThan(0);
  });

  it('yalnız görme yetkisi: onay ve yok say düğmeleri gizli', async () => {
    const viewer = access(['FINANCE_VIEW']);
    renderApp('/panel/finans/banka', {
      ...signedIn,
      routes: {
        ...routes({ 'GET /finance/bank-accounts': [account({ canManage: false, canApprove: false })], 'GET /finance/bank-lines': lines([line()]) }, viewer),
        'GET /finance/ledger/scope': { items: [{ ...scope.items[0], canCreate: false, canApprove: false, canDelete: false, canManage: false }], businesses: [{ ...scope.businesses[0], canManageDefinitions: false }] },
      },
    });
    await screen.findByRole('button', { name: /Öneri: Tahsilat/ });
    expect(screen.queryByRole('button', { name: /^Onayla/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /yok say$/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hesap ekle' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ekstre içe aktar' })).not.toBeInTheDocument();
  });
});

const cheque = (over: Partial<ChequeDetail> = {}): ChequeDetail => ({
  id: 'c1', businessId: BUSINESS_ID, branchId: BRANCH_ID, branchName: 'Kadıköy', direction: 'RECEIVED', instrument: 'CHEQUE', status: 'PORTFOLIO', statusLabel: 'Portföyde',
  partyId: 'p1', partyName: 'Deniz Gıda', serialNo: 'C-100', bankName: 'Ziraat', drawerName: null, amount: 500000, issueDate: '2026-11-01', dueDate: '2026-12-01', daysToDue: -3,
  endorsedToId: null, endorsedToName: null, bankAccountId: null, bankAccountName: null, note: null, createdByName: 'Ayşe Yılmaz', createdAt: '2026-11-01T09:00:00Z',
  next: [
    { to: 'COLLECTED', label: 'Tahsil edildi', needs: ['bankAccount'] },
    { to: 'BOUNCED', label: 'Karşılıksız', needs: ['reason'] },
  ],
  canApprove: true,
  history: [{ from: null, to: 'PORTFOLIO', label: 'Portföye alındı', note: null, actorName: 'Ayşe Yılmaz', at: '2026-11-01T09:00:00Z', documentNo: 'T-7', documentId: 'd7', effect: 'Müşteri borcu 5.000 TL azaldı' }],
  ...over,
});

describe('çek ve senet', () => {
  it('vadesi geçmiş çek takvimde ayrı; ayrıntıda geçiş düğmeleri ve karşılıksızda gerekçe zorunlu', async () => {
    const { history: _h, ...row } = cheque();
    const { api } = renderApp('/panel/finans/cekler', {
      ...signedIn,
      routes: routes({
        'GET /finance/cheques': { items: [row], totals: { receivedPortfolio: 500000, receivedPortfolioCount: 1, endorsed: 0, issuedOutstanding: 0, issuedOutstandingCount: 0, overdueCount: 1, dueThisWeek: 0 } },
        'GET /finance/cheques/c1': cheque(),
        'GET /finance/bank-accounts': [account()],
        'POST /finance/cheques/c1/transition': cheque({ status: 'BOUNCED', statusLabel: 'Karşılıksız', next: [] }),
      }),
    });
    const overdue = await screen.findByRole('region', { name: 'Vadesi geçmiş' });
    await userEvent.click(within(overdue).getByRole('button', { name: /Çek C-100, Deniz Gıda.*ayrıntı/ }));
    const detail = await screen.findByRole('dialog', { name: 'Çek C-100' });
    expect(await within(detail).findByText('Portföye alındı')).toBeInTheDocument();
    expect(within(detail).getByText(/Cari etkisi: Müşteri borcu/)).toBeInTheDocument();
    const actions = within(detail).getByRole('group', { name: 'Durum değiştir' });
    expect(within(actions).getByRole('button', { name: 'Tahsil edildi' })).toBeInTheDocument();
    await userEvent.click(within(actions).getByRole('button', { name: 'Karşılıksız' }));

    const step = await screen.findByRole('dialog', { name: 'Karşılıksız' });
    const confirm = within(step).getByRole('button', { name: 'Karşılıksız' });
    expect(confirm).toBeDisabled();
    await userEvent.type(within(step).getByRole('textbox', { name: /Gerekçe/ }), 'Bankadan karşılıksız döndü');
    expect(confirm).toBeEnabled();
    await userEvent.click(confirm);
    await waitFor(() => expect(api.find('POST', '/finance/cheques/c1/transition')).toHaveLength(1));
    expect(api.find('POST', '/finance/cheques/c1/transition')[0].body).toMatchObject({ to: 'BOUNCED', note: 'Bankadan karşılıksız döndü' });
  });
});

const treasury = (): Treasury => ({
  asOf: '2026-12-21',
  businessId: BUSINESS_ID,
  cash: { total: 100000, branches: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', amount: 100000, date: '2026-12-20' }] },
  banks: { total: 200000, accounts: [{ id: 'ba1', name: 'İş Bankası vadesiz', balance: 200000, lastLineDate: '2026-12-20' }] },
  cheques: { receivedPortfolio: 0, receivedCount: 0, issuedOutstanding: 0, issuedCount: 0 },
  receivables: { open: 50000, overdue: 0 },
  payables: { open: 900000, overdue: 0 },
  position: 300000,
  overdue: { inflow: 0, outflow: 0 },
  weeks: [
    { start: '2026-12-21', end: '2026-12-27', label: '21–27 Ara', inflow: { invoices: 50000, cheques: 0, total: 50000 }, outflow: { invoices: 100000, cheques: 0, recurring: 0, taxes: 0, total: 100000 }, net: -50000, closing: 250000 },
    { start: '2026-12-28', end: '2027-01-03', label: '28 Ara–3 Oca', inflow: { invoices: 0, cheques: 0, total: 0 }, outflow: { invoices: 800000, cheques: 0, recurring: 0, taxes: 0, total: 800000 }, net: -800000, closing: -550000 },
  ],
  items: [{ date: '2026-12-28', direction: 'OUT', source: 'INVOICE', label: 'F-90 ödemesi', partyName: 'Un Tedarik', amount: 800000, link: '/panel/finans/faturalar?belge=i90' }],
  lowestClosing: { week: '28 Ara–3 Oca', amount: -550000 },
});

describe('hazine', () => {
  it('eksi kapanan haftayı uyarıyla gösterir', async () => {
    renderApp('/panel/finans/hazine', { ...signedIn, routes: routes({ 'GET /finance/treasury': treasury() }) });
    expect(await screen.findByText(/28 Ara–3 Oca haftasında .* ile eksiye düşüyor/)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Net pozisyon' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'F-90 ödemesi' })).toHaveAttribute('href', '/panel/finans/faturalar?belge=i90');
    expect(screen.getAllByLabelText(/28 Ara–3 Oca.*bakiye eksi/).length).toBeGreaterThan(0);
  });
});

const tax = (): TaxCalendar => ({
  year: 2026,
  kinds: [
    { kind: 'KDV', label: 'KDV beyannamesi', description: 'Her ayın 28’i' },
    { kind: 'CUSTOM', label: 'Diğer', description: '' },
  ],
  entries: [
    {
      id: 't1', businessId: BUSINESS_ID, kind: 'KDV', kindLabel: 'KDV beyannamesi', period: '2026-11', periodLabel: 'Kasım 2026', title: 'KDV beyannamesi (Kasım)', dueDate: '2026-12-01',
      originalDueDate: '2026-11-28', status: 'OPEN', state: 'OVERDUE', daysLeft: -20, amount: 300000, paidAmount: null, note: null, doneByName: null, doneAt: null, canManage: true,
    },
    {
      id: 't2', businessId: BUSINESS_ID, kind: 'KDV', kindLabel: 'KDV beyannamesi', period: '2026-12', periodLabel: 'Aralık 2026', title: 'KDV beyannamesi (Aralık)', dueDate: '2027-01-28',
      originalDueDate: '2027-01-28', status: 'OPEN', state: 'LATER', daysLeft: 38, amount: null, paidAmount: null, note: null, doneByName: null, doneAt: null, canManage: true,
    },
  ],
  summary: { overdue: 1, soon: 0, open: 2, done: 0 },
});

describe('vergi takvimi', () => {
  it('gecikmiş kaydı vurgular; tamamlandı işaretleme doğru uca gider', async () => {
    const { api } = renderApp('/panel/finans/vergi-takvimi', {
      ...signedIn,
      routes: routes({ 'GET /finance/tax-calendar': tax(), 'POST /finance/tax-calendar/t1/done': { ...tax().entries[0], status: 'DONE', state: 'DONE' } }),
    });
    const late = await screen.findByRole('listitem', { name: /KDV beyannamesi \(Kasım\).*Gecikti/ });
    expect(within(late).getByText('20 gün gecikti')).toBeInTheDocument();
    expect(screen.getByText(/1 yükümlülüğün son günü geçti/)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Aralık 2026' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Takvime ekle (.ics)' })).toBeInTheDocument();

    await userEvent.click(within(late).getByRole('button', { name: /tamamlandı işaretle/ }));
    const dlg = await screen.findByRole('dialog', { name: 'Tamamlandı olarak işaretle' });
    await userEvent.click(within(dlg).getByRole('button', { name: 'Tamamlandı' }));
    await waitFor(() => expect(api.find('POST', '/finance/tax-calendar/t1/done')).toHaveLength(1));
    expect(api.find('POST', '/finance/tax-calendar/t1/done')[0].body).toEqual({ paidAmount: 300000 });
  });
});
