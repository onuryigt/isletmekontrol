import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { notificationTarget } from '../../../components/NotificationBell';
import {
  type Closing,
  type ClosingForm,
  type ClosingList,
  closingPath,
  closingSummary,
  denominationLabel,
  denominationTotal,
  diffLabel,
  type ExpenseList,
  financeQs,
  kurusOf,
  monthStart,
  shiftDay,
  tlInput,
} from '../../../lib/finance';
import { fmtMoney } from '../../../lib/format';
import { isManager } from '../../../lib/permissions';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes, staffAccess } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { visibleCards } from '../../staff/StaffHome';
import { navFor } from '../PanelLayout';
import { businessOf } from './ExpensesPage';
import { parseMonthDays } from './RecurringCostsPage';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const FINANCE_KEYS = ['FINANCE_VIEW', 'FINANCE_MANAGE', 'FINANCE_APPROVE', 'CASH_CLOSE_SUBMIT', 'CASH_CLOSE_EDIT', 'CASH_CLOSE_DELETE'];

/** Hesap sahibi: modül açık, bütün gider ve kasa izinleri var. */
function financeAccess(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, ...Object.fromEntries(FINANCE_KEYS.map((k) => [k, 'ACCOUNT'])) }, modules: { FINANCE: true } } as MyAccess;
}

/** Vardiya sorumlusu: yalnızca kapanış girer; sistem tutarını görmez. */
function submitterAccess(): MyAccess {
  const a = staffAccess();
  return { ...a, role: { ...a.role, name: 'Vardiya Sorumlusu' }, permissions: { ...a.permissions, CASH_CLOSE_SUBMIT: 'BRANCH' }, modules: { FINANCE: true } } as MyAccess;
}

const branchSettings = {
  items: [
    { branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canManage: true, closingRequired: true, reminderHour: 10, staleAfterHours: 6, closingTolerance: 100, dailyEmailEnabled: false },
  ],
};

const meta = {
  paymentMethods: [
    { key: 'CASH_REGISTER', label: 'Kasadan (nakit)' },
    { key: 'CASH', label: 'Nakit (kasa dışı)' },
    { key: 'CARD', label: 'Kart' },
    { key: 'BANK_TRANSFER', label: 'Havale / EFT' },
    { key: 'OTHER', label: 'Diğer' },
  ],
  lineKinds: [
    { key: 'CASH', label: 'Nakit' },
    { key: 'CARD', label: 'Kart' },
  ],
  denominations: [20000, 10000, 5000, 2000, 1000, 500, 100, 50, 25, 10, 5],
};

const submitterPerms = { canSubmit: true, canEdit: false, canApprove: false, canDelete: false, canManageExpenses: false, seesSystem: false };
const approverPerms = { canSubmit: true, canEdit: true, canApprove: true, canDelete: true, canManageExpenses: true, seesSystem: true };

const form = (over: Partial<ClosingForm> = {}): ClosingForm => ({
  branch: { id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' },
  businessDate: '2026-12-12',
  today: '2026-12-13',
  closing: null,
  lines: [
    { lineId: 'l-cash', name: 'Nakit', kind: 'CASH', kindLabel: 'Nakit', archived: false, declared: 0 },
    { lineId: 'l-card', name: 'Kredi kartı', kind: 'CARD', kindLabel: 'Kart', archived: false, declared: 0 },
  ],
  opening: { amount: 50000, source: 'PREVIOUS_CLOSING', previousDate: '2026-12-11' },
  cashExpenses: [{ id: 'e1', categoryId: 'c1', categoryName: 'Mutfak', description: 'Ekmek', supplierName: null, amount: 15000, createdByName: 'Ali Kaya', canManage: true }],
  cashExpensesTotal: 15000,
  expenseCategories: [{ id: 'c1', name: 'Mutfak' }],
  blindCount: null,
  system: null,
  canSaveAsRevenue: false,
  revenueFromClosing: false,
  warnings: [],
  tolerance: 100,
  denominations: meta.denominations,
  permissions: { ...submitterPerms, canWrite: true },
  ...over,
});

const closing = (over: Partial<Closing> = {}): Closing => ({
  id: 'cl-1',
  businessId: BUSINESS_ID,
  branchId: BRANCH_ID,
  branchName: 'Kadıköy',
  businessDate: '2026-12-12',
  status: 'SUBMITTED',
  statusLabel: 'Onay bekliyor',
  openingFloat: 50000,
  denominations: [],
  countedCash: 100000,
  carryOver: 50000,
  handedOver: 50000,
  cashExpenses: 15000,
  cashDeclared: 65000,
  declaredTotal: 190050,
  note: null,
  countSessionId: null,
  createdByName: 'Ali Kaya',
  submittedAt: '2026-12-13T06:10:00Z',
  submittedByName: 'Ali Kaya',
  approvedAt: null,
  approvedByName: null,
  reopenedAt: null,
  reopenedByName: null,
  reopenReason: null,
  staleOverrideReason: null,
  lines: [
    { lineId: 'l-cash', name: 'Nakit', kind: 'CASH', kindLabel: 'Nakit', archived: false, declared: 65000, system: 70000, diff: -5000 },
    { lineId: 'l-card', name: 'Kredi kartı', kind: 'CARD', kindLabel: 'Kart', archived: false, declared: 125050, system: 130000, diff: -4950 },
  ],
  system: { source: 'TILL', sourceLabel: 'Kasa verisi', total: 200000, receipts: 84, unallocated: 0 },
  totalDiff: -9950,
  verdict: 'DIFF',
  verdictLabel: 'Fark var',
  systemChanged: false,
  ...over,
});

const closingList = (perms: typeof submitterPerms, sees: boolean): ClosingList => ({
  from: '2026-11-30',
  to: '2026-12-13',
  items: [
    {
      branchId: BRANCH_ID, branchName: 'Kadıköy', businessDate: '2026-12-12', closingId: 'cl-1', status: 'SUBMITTED', statusLabel: 'Onay bekliyor', countedCash: 100000, cashDeclared: 65000, otherDeclared: 125050,
      declaredTotal: 190050, cashExpenses: 15000, handedOver: 50000, carryOver: 50000, systemTotal: sees ? 200000 : null, systemSource: sees ? 'TILL' : null, totalDiff: sees ? -9950 : null,
      verdict: sees ? 'DIFF' : null, verdictLabel: sees ? 'Fark var' : null, systemChanged: false, enteredByName: 'Ali Kaya', approvedByName: null, tracked: true, missing: false,
    },
    {
      branchId: BRANCH_ID, branchName: 'Kadıköy', businessDate: '2026-12-11', closingId: null, status: 'NOT_ENTERED', statusLabel: 'Girilmedi', countedCash: null, cashDeclared: null, otherDeclared: null,
      declaredTotal: null, cashExpenses: null, handedOver: null, carryOver: null, systemTotal: null, systemSource: null, totalDiff: null, verdict: null, verdictLabel: null, systemChanged: false,
      enteredByName: null, approvedByName: null, tracked: true, missing: true,
    },
  ],
  summary: { entered: 1, missing: 1, pendingApproval: 1, diffDays: sees ? 1 : 0, totalDiff: sees ? -9950 : null },
  branches: [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, today: '2026-12-13', ...perms }],
});

const baseRoutes = (access: MyAccess) => ({
  ...signedInRoutes(access),
  'GET /finance/branch-settings': branchSettings,
  'GET /finance/meta': meta,
});

describe('gider ve kasa yardımcıları', () => {
  it('TL metni kuruşa, kuruş giriş metnine çevrilir', () => {
    expect(kurusOf('1.250,50')).toBe(125050);
    expect(kurusOf('1250.5')).toBe(125050);
    expect(kurusOf('0,29')).toBe(29);
    expect(kurusOf('abc')).toBeNull();
    expect(kurusOf('')).toBeNull();
    expect(kurusOf('-5')).toBeNull();
    expect(tlInput(125050)).toBe('1250,50');
    expect(tlInput(120000)).toBe('1200');
    expect(tlInput(5)).toBe('0,05');
    expect(tlInput(null)).toBe('');
    expect(kurusOf(tlInput(987654))).toBe(987654);
  });

  it('banknot sayımı ve kapanış özeti sunucudaki hesapla aynıdır', () => {
    expect(denominationLabel(20000)).toBe('200 TL');
    expect(denominationLabel(100)).toBe('1 TL');
    expect(denominationLabel(50)).toBe('50 kr');
    expect(denominationTotal({ 20000: '5', 5000: '3', 50: '4', 100: '', 10: 'x' })).toBe(100000 + 15000 + 200);
    // Sayılan 1.000, açılış 500, kasadan ödenen 150 → nakit satış 650.
    expect(closingSummary({ openingFloat: 50000, countedCash: 100000, carryOver: 30000, cashExpenses: 15000, otherLines: [125050, 2000] })).toEqual({
      cashDeclared: 65000,
      otherDeclared: 127050,
      declaredTotal: 192050,
      handedOver: 70000,
    });
    expect(diffLabel(0, fmtMoney)).toBe('Fark yok');
    expect(diffLabel(2500, fmtMoney)).toMatch(/25,00 fazla$/);
    expect(diffLabel(-1000, fmtMoney)).toMatch(/10,00 eksik$/);
    expect(diffLabel(null, fmtMoney)).toBe('–');
  });

  it('gün, sorgu ve adres yardımcıları', () => {
    expect(shiftDay('2026-12-01', -1)).toBe('2026-11-30');
    expect(shiftDay('2026-12-31', 1)).toBe('2027-01-01');
    expect(monthStart('2026-12-13')).toBe('2026-12-01');
    expect(financeQs({ from: '2026-12-01', branchId: '', spread: false, includeArchived: true, q: undefined })).toBe('?from=2026-12-01&includeArchived=true');
    expect(financeQs({})).toBe('');
    expect(closingPath(BRANCH_ID, '2026-12-12')).toBe(`/panel/finans/kasa-kapanisi?sube=${BRANCH_ID}&gun=2026-12-12`);
    expect(parseMonthDays('1, 15')).toEqual([1, 15]);
    expect(parseMonthDays('31 1 1')).toEqual([1, 31]);
    expect(parseMonthDays('0, 5')).toBeNull();
    expect(parseMonthDays('')).toBeNull();
    const branches = [
      { id: 'a', name: 'A', businessId: 'b1', businessName: 'B1', canManage: true },
      { id: 'c', name: 'C', businessId: 'b2', businessName: 'B2', canManage: true },
    ];
    expect(businessOf(branches, 'c')).toBe('b2');
    expect(businessOf(branches, '')).toBeUndefined();
    expect(businessOf(branches.slice(0, 1), '')).toBe('b1');
  });

  it('bildirim kasa kapanışı ekranını şube ve günle açar', () => {
    const link = `/panel/finans/kasa-kapanisi?sube=${BRANCH_ID}&gun=2026-12-12`;
    expect(notificationTarget({ kind: 'FINANCE_CLOSING_MISSING', entityType: 'CASH_CLOSING', link }, 'panel')).toBe(link);
    expect(notificationTarget({ kind: 'FINANCE_CLOSING_SUBMITTED', entityType: 'CASH_CLOSING', link }, 'staff')).toBe(link);
    // Sunucudan beklenmeyen bir adres gelirse yalnızca ekranın kendisi açılır.
    expect(notificationTarget({ kind: 'FINANCE_CLOSING_REOPENED', entityType: 'CASH_CLOSING', link: 'https://ornek.com/x' }, 'panel')).toBe('/panel/finans/kasa-kapanisi');
  });
});

describe('gider ve kasa menüsü', () => {
  const labels = (a: MyAccess) =>
    navFor(a)
      .groups.filter((g) => g.id === 'muhasebe')
      .flatMap((g) => g.items.filter((i) => i.section === 'Gider ve kasa').map((i) => i.label));

  it('izni olan bütün ekranları, kapanış giren yalnızca kasa kapanışını görür', () => {
    expect(labels(financeAccess())).toEqual(['Kasa kapanışı', 'Giderler', 'Sabit maliyetler', 'Diğer ödemeler', 'Elle günlük ciro', 'Gider ve kasa ayarları']);
    // Raporu "Raporlar" grubunda.
    expect(navFor(financeAccess()).groups.find((g) => g.id === 'raporlar')?.items.map((i) => i.label)).toContain('Gider ve kasa raporları');
    expect(labels(submitterAccess())).toEqual(['Kasa kapanışı']);
    expect(isManager(submitterAccess())).toBe(true);
    // Personel ana ekranında da kapanışa giden kart görünür.
    expect(visibleCards(submitterAccess()).map((c) => c.to)).toContain('/panel/finans/kasa-kapanisi');
    expect(visibleCards(staffAccess()).map((c) => c.key)).not.toContain('closing');
    expect(labels(staffAccess())).toEqual([]);
    expect(labels(ownerAccess())).toEqual([]);
  });

  it('modül kapalıyken menüde kilitli görünür, sayfa modülün kapalı olduğunu söyler', async () => {
    const off = { ...ownerAccess(), modules: { FINANCE: false } } as MyAccess;
    const locked = navFor(off).locked.filter((l) => l.module === 'FINANCE');
    expect(locked).toHaveLength(1);
    // Modülü açamayan kişiye kilitli satır gösterilmez.
    expect(navFor({ ...staffAccess(), modules: { FINANCE: false } } as MyAccess).locked).toEqual([]);

    renderApp('/panel/finans/giderler', { ...signedIn, routes: signedInRoutes(off) });
    expect(await screen.findByText(/Gider ve kasa modülü bu hesapta kapalı/)).toBeInTheDocument();
  });
});

describe('kasa kapanışı ekranı', () => {
  it('kapanışta birden fazla şube varken ilk şubeyi kendiliğinden seçmez',async()=>{
    const data=closingList(submitterPerms,false);
    renderApp('/panel/finans/kasa-kapanisi',{...signedIn,routes:{
      ...baseRoutes(submitterAccess()), 'GET /finance/closings':{...data,branches:[...data.branches,{...data.branches[0],id:'other',name:'Alsancak'}]},
    }});
    await userEvent.click(await screen.findByRole('button',{name:'Kapanış gir'}));
    const dialog=within(screen.getByRole('dialog'));
    expect(dialog.getByRole('button',{name:'Formu aç'})).toBeDisabled();
    await userEvent.click(dialog.getByRole('combobox'));
    await userEvent.click(await screen.findByRole('option',{name:'Alsancak'}));
    expect(dialog.getByRole('button',{name:'Formu aç'})).toBeEnabled();
  });

  it('kapanışı giren kişi sistem tutarını görmeden sayar; uyarıyı onaylayıp gönderir', async () => {
    const user = userEvent.setup();
    let puts = 0;
    const { api } = renderApp(`/panel/finans/kasa-kapanisi?sube=${BRANCH_ID}&gun=2026-12-12`, {
      ...signedIn,
      routes: {
        ...baseRoutes(submitterAccess()),
        'GET /finance/closings': { ...closingList(submitterPerms, false), items: closingList(submitterPerms, false).items.slice(1), summary: { entered: 0, missing: 1, pendingApproval: 0, diffDays: 0, totalDiff: null } },
        'GET /finance/closings/form': form({ warnings: [{ code: 'DAY_OPEN', message: 'Bu iş günü henüz bitmedi; satışlar sürüyor olabilir.', blocksApproval: true }] }),
        'PUT /finance/closings': () => {
          puts += 1;
          return puts === 1
            ? reply(409, { statusCode: 409, code: 'CLOSING_WARNINGS', message: 'Bu iş günü henüz bitmedi.', warnings: [{ code: 'DAY_OPEN', message: 'Bu iş günü henüz bitmedi; satışlar sürüyor olabilir.' }] })
            : closing({ system: null, totalDiff: null, verdict: null, verdictLabel: null });
        },
      },
    });

    // Bildirimden gelen adres formu o şube ve günle açar.
    const dialog = await screen.findByRole('dialog', { name: /Kasa kapanışı: Kadıköy/ });
    expect(api.find('GET', '/finance/closings/form')[0].query.get('businessDate')).toBe('2026-12-12');
    expect(within(dialog).getByText('Girilmedi')).toBeInTheDocument();
    expect(within(dialog).getAllByText(/henüz bitmedi/).length).toBeGreaterThan(0);
    // Kör beyan: sistem tutarı ve fark yok.
    expect(within(dialog).getByText(/kapanışı onaylayan yöneticiye gösterilir/)).toBeInTheDocument();
    expect(within(dialog).queryByText(/Sistem toplamı/)).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Onayla' })).toBeNull();
    // Açılış kasası önceki kapanıştan önerilir; günün kasa giderleri hazır gelir.
    expect(within(dialog).getByLabelText('Açılış kasası')).toHaveValue('500');
    expect(within(dialog).getByText('Ekmek')).toBeInTheDocument();

    await user.type(within(dialog).getByLabelText('200 TL adedi'), '5');
    await user.click(within(dialog).getByRole('button', { name: 'Toplam tutar' }));
    expect(within(dialog).getByLabelText('Sayılan nakit')).toHaveValue('1000');
    await user.click(within(dialog).getByRole('button', { name: 'Banknot dökümü' }));
    await user.type(within(dialog).getByLabelText('Kredi kartı'), '1.250,50');
    // Sayılan 1.000 − açılış 500 + kasadan ödenen 150 = nakit satış 650; toplam 1.900,50.
    const summary = within(dialog).getByRole('region', { name: 'Özet' });
    expect(within(summary).getByText(/650,00/)).toBeInTheDocument();
    expect(within(summary).getByText(/1\.900,50/)).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Say ve gönder' }));
    const confirm = await screen.findByRole('dialog', { name: 'Yine de gönderilsin mi?' });
    await user.click(within(confirm).getByRole('button', { name: 'Yine de gönder' }));
    await waitFor(() => expect(api.find('PUT', '/finance/closings')).toHaveLength(2));
    const [first, second] = api.find('PUT', '/finance/closings').map((c) => c.body);
    expect(first).toEqual({
      branchId: BRANCH_ID,
      businessDate: '2026-12-12',
      openingFloat: 50000,
      denominations: [{ value: 20000, count: 5 }],
      carryOver: 50000,
      lines: [{ lineId: 'l-card', declared: 125050 }],
      note: null,
      countSessionId: null,
      submit: true,
    });
    expect(second).toEqual({ ...first, acknowledgeWarnings: true });
    // Gönderince form kapanır; listede girilmeyen gün "eksik" görünür.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText('Girilmedi (eksik gün)')).toBeInTheDocument();
  });

  it('onaylayan sistem tutarını ve farkı görür; bayat veride gerekçeyle onaylar', async () => {
    const user = userEvent.setup();
    let approvals = 0;
    const { api } = renderApp('/panel/finans/kasa-kapanisi', {
      ...signedIn,
      routes: {
        ...baseRoutes(financeAccess()),
        'GET /finance/closings': closingList(approverPerms, true),
        'GET /finance/closings/form': form({ closing: closing(), lines: closing().lines, system: closing().system, permissions: { ...approverPerms, canWrite: true } }),
        'POST /finance/closings/cl-1/approve': (r: FakeRequest) => {
          approvals += 1;
          return approvals === 1
            ? reply(409, { statusCode: 409, code: 'CLOSING_STALE_DATA', message: 'Kasa bağlantısından 9 saattir veri gelmiyor. Yine de onaylamak için gerekçe yazın.' })
            : closing({ status: 'APPROVED', statusLabel: 'Onaylandı', staleOverrideReason: (r.body as { reason: string }).reason });
        },
      },
    });

    const table = await screen.findByRole('table', { name: 'Kasa kapanışları' });
    expect(screen.getByText('1 günde fark var')).toBeInTheDocument();
    expect(within(table).getByText(/99,50 eksik/)).toBeInTheDocument();
    expect(within(table).getByText('Girilmedi (eksik gün)')).toBeInTheDocument();
    expect(api.find('GET', '/finance/closings')[0].query.get('from')).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    await user.click(within(table).getByRole('button', { name: /12 Ara 2026 kapanışını aç/ }));
    const dialog = await screen.findByRole('dialog', { name: /Kasa kapanışı: Kadıköy/ });
    const summary = within(dialog).getByRole('region', { name: 'Özet' });
    expect(within(summary).getByText('Sistem toplamı (Kasa verisi)')).toBeInTheDocument();
    expect(within(summary).getByText(/99,50 eksik/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Sistemde .*1\.300,00 · .*49,50 eksik/)).toBeInTheDocument();
    expect(within(dialog).getByText('Fark var')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Onayla' }));
    const stale = await screen.findByRole('dialog', { name: 'Satış verisi güncel değil' });
    expect(within(stale).getByText(/9 saattir veri gelmiyor/)).toBeInTheDocument();
    const again = within(stale).getByRole('button', { name: 'Yine de onayla' });
    expect(again).toBeDisabled();
    await user.type(within(stale).getByLabelText('Gerekçe'), 'Z raporuyla karşılaştırdım');
    await user.click(again);
    await waitFor(() => expect(api.find('POST', '/finance/closings/cl-1/approve')).toHaveLength(2));
    expect(api.find('POST', '/finance/closings/cl-1/approve').map((c) => c.body)).toEqual([{}, { overrideStale: true, reason: 'Z raporuyla karşılaştırdım' }]);
  });
});

describe('gider ekranları', () => {
  const expenses: ExpenseList = {
    from: '2026-12-01',
    to: '2026-12-13',
    items: [
      {
        id: 'e1', businessId: BUSINESS_ID, branchId: BRANCH_ID, branchName: 'Kadıköy', categoryId: 'c1', categoryName: 'Mutfak', businessDate: '2026-12-12', description: 'Ekmek', amount: 15000,
        paymentMethod: 'CASH_REGISTER', paymentMethodLabel: 'Kasadan (nakit)', supplierName: 'Köşe Fırın', source: 'CLOSING', sourceLabel: 'Kasa kapanışından', recurring: null, createdByName: 'Ali Kaya',
        createdAt: '2026-12-12T18:00:00Z', updatedByName: null, updatedAt: '2026-12-12T18:00:00Z', documents: [], canManage: true,
      },
    ],
    truncated: false,
    total: { amount: 15000, count: 1 },
    byCategory: [{ categoryId: 'c1', name: 'Mutfak', amount: 15000, count: 1, sharePct: 100 }],
    byMethod: [{ method: 'CASH_REGISTER', label: 'Kasadan (nakit)', amount: 15000, count: 1 }],
    revenue: { net: 300000, ratioPct: 5 },
    canCreate: true,
  };

  it('gider listesi ciroya oranı gösterir; yeni gider kuruş olarak gönderilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/finans/giderler', {
      ...signedIn,
      routes: {
        ...baseRoutes(financeAccess()),
        'GET /finance/expenses': expenses,
        'GET /finance/categories': { canManage: true, items: [{ id: 'c1', businessId: BUSINESS_ID, name: 'Mutfak', builtIn: true, sortOrder: 0, archivedAt: null }] },
        'POST /finance/expenses': (r: FakeRequest) => reply(201, { ...expenses.items[0], id: 'e2', ...(r.body as object) }),
      },
    });
    const table = await screen.findByRole('table', { name: 'Giderler' });
    expect(within(table).getByText('Kasa kapanışından')).toBeInTheDocument();
    expect(screen.getByText('%5')).toBeInTheDocument();
    expect(api.find('GET', '/finance/expenses')[0].query.get('to')).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    await user.click(screen.getAllByRole('button', { name: 'Gider ekle' })[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Gider ekle' });
    await user.click(within(dialog).getByRole('combobox', { name: /Kategori/ }));
    await user.click(await screen.findByRole('option', { name: 'Mutfak' }));
    await user.type(within(dialog).getByLabelText(/Tutar/), '250,75');
    await user.type(within(dialog).getByLabelText(/Tedarikçi/), 'Toptancı Hal');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/finance/expenses')).toHaveLength(1));
    expect(api.find('POST', '/finance/expenses')[0].body).toMatchObject({ branchId: BRANCH_ID, categoryId: 'c1', amount: 25075, paymentMethod: 'CASH', supplierName: 'Toptancı Hal', description: null });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('sabit maliyet takvimi: ödendi denince tutar ve gün gönderilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/finans/sabit-maliyetler', {
      ...signedIn,
      routes: {
        ...baseRoutes(financeAccess()),
        'GET /finance/recurring-costs/occurrences': {
          from: '2026-11-13',
          to: '2027-01-27',
          today: '2026-12-13',
          items: [
            {
              id: 'o1', costId: 'rc1', name: 'Kira', supplierName: 'Ev sahibi', categoryName: 'Kira', amountType: 'FIXED', branchId: BRANCH_ID, branchName: 'Kadıköy', dueDate: '2026-12-10', amount: 1500000,
              status: 'PENDING', statusLabel: 'Bekliyor', overdue: true, paymentMethod: 'BANK_TRANSFER', expenseId: null, decidedAt: null, decidedByName: null, note: null, canManage: true,
            },
          ],
          totals: { pending: 1500000, overdue: 1500000, overdueCount: 1, next7Days: 0, paid: 0 },
          overdueBefore: 0,
        },
        'POST /finance/recurring-costs/occurrences/o1/pay': { id: 'o1', status: 'PAID' },
      },
    });
    expect(await screen.findByText('Gecikti')).toBeInTheDocument();
    expect(screen.getByText('1 ödeme')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Kira .* ödendi/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Kira: ödendi' });
    expect(within(dialog).getByLabelText('Ödenen tutar')).toHaveValue('15000');
    await user.click(within(dialog).getByRole('button', { name: 'Ödendi olarak kaydet' }));
    await waitFor(() => expect(api.find('POST', '/finance/recurring-costs/occurrences/o1/pay')).toHaveLength(1));
    expect(api.find('POST', '/finance/recurring-costs/occurrences/o1/pay')[0].body).toEqual({ amount: 1500000, paidDate: '2026-12-10', paymentMethod: 'BANK_TRANSFER', note: null });
  });

  it('elle ciro: kasa verisi olan gün sayılmıyor olarak görünür', async () => {
    renderApp('/panel/finans/elle-ciro', {
      ...signedIn,
      routes: {
        ...baseRoutes(financeAccess()),
        'GET /finance/manual-revenue': {
          from: '2026-12-01',
          to: '2026-12-13',
          items: [
            { id: 'r1', branchId: BRANCH_ID, branchName: 'Kadıköy', businessDate: '2026-12-12', total: 8000000, lines: [], origin: 'MANUAL', originLabel: 'Elle giriş', note: null, enteredByName: 'Ayşe Yılmaz', updatedAt: '2026-12-12T20:00:00Z', ignored: true, tillNet: 1600000, canManage: true },
            { id: 'r2', branchId: BRANCH_ID, branchName: 'Kadıköy', businessDate: '2026-12-11', total: 500000, lines: [], origin: 'MANUAL', originLabel: 'Elle giriş', note: null, enteredByName: 'Ayşe Yılmaz', updatedAt: '2026-12-11T20:00:00Z', ignored: false, tillNet: null, canManage: true },
          ],
          total: 500000,
          ignoredCount: 1,
          salesModuleOn: true,
          canCreate: true,
        },
      },
    });
    const table = await screen.findByRole('table', { name: 'Elle girilen günlük cirolar' });
    expect(within(table).getByText(/Sayılmıyor: kasa verisi var/)).toBeInTheDocument();
    expect(within(table).getByText('Elle giriş')).toBeInTheDocument();
    expect(screen.getByText(/iki kaynak hiçbir zaman toplanmaz/)).toBeInTheDocument();
  });

  it('k4-muhasebe 41: gelir kaynağı dağılımında önceki döneme göre değişim tutar ve yüzdeyle görünür', async () => {
    const user = userEvent.setup();
    const change = (current: number, previous: number, pct: number | null) => ({ current, previous, diff: current - previous, pct });
    renderApp('/panel/finans/raporlar', {
      ...signedIn,
      routes: {
        ...baseRoutes(financeAccess()),
        'GET /finance/reports/daily': { from: '2026-12-01', to: '2026-12-13', branches: [], days: [], byBranch: [], total: { revenue: 0, expenses: 0, net: 0, expenseRatioPct: null, diff: 0 }, sourceLabels: {}, wasteIncluded: false },
        'GET /finance/reports/expenses': {
          total: { amount: 45000, manual: 45000, recurring: 0, closing: 0, ratioPct: 15 },
          sourceLabels: {}, categories: [],
          buckets: [{ key: '2026-12-12', label: '12 Ara', revenue: 300000, total: 45000, ratioPct: 15, revenueBySource: { till: 300000, manual: 0, collection: 20000 } }],
          revenueSources: { till: 300000, manual: 0, collection: 20000 },
          revenueSourceLabels: { till: 'Satış ekranı', manual: 'Elle girilen ciro', collection: 'Cari tahsilat' },
          previousRange: { from: '2026-11-18', to: '2026-11-30' },
          revenueSourceChanges: { till: change(300000, 200000, 50), manual: change(0, 40000, -100), collection: change(20000, 0, null), total: change(320000, 240000, 33.3) },
        },
      },
    });
    await user.click(await screen.findByRole('tab', { name: 'Gider grafiği' }));
    const table = await screen.findByRole('table', { name: 'Gelir kaynağı dağılımı ve önceki döneme göre değişim' });
    const rows = within(table).getAllByRole('row');
    expect(rows[0]).toHaveTextContent('Önceki dönem (18 Kas 2026 – 30 Kas 2026)');
    expect(rows[1]).toHaveTextContent(/Satış ekranı.*3\.000,00.*2\.000,00.*\+₺1\.000,00.*\+%50/);
    expect(rows[2]).toHaveTextContent(/Elle girilen ciro.*-₺400,00.*-%100/);
    expect(rows[3]).toHaveTextContent(/Cari tahsilat.*yeni/);
    expect(rows[4]).toHaveTextContent(/Toplam.*\+%33,3/);
  });

  it('raporlar: günlük özet ve tahmini kâr; kâr görünümü muhasebe olmadığını söyler', async () => {
    const user = userEvent.setup();
    const cell = { branchId: BRANCH_ID, revenue: 300000, revenueSource: 'TILL', receipts: 84, manualIgnored: false, expenses: 45000, cashExpenses: 15000, net: 255000, closingStatus: 'SUBMITTED', closingId: 'cl-1', diff: -9950, verdict: 'DIFF' };
    const { api } = renderApp('/panel/finans/raporlar', {
      ...signedIn,
      routes: {
        ...baseRoutes(financeAccess()),
        'GET /finance/reports/daily': {
          from: '2026-12-01',
          to: '2026-12-13',
          branches: [{ id: BRANCH_ID, name: 'Kadıköy', businessName: 'Yılmaz Kafe' }],
          days: [{ date: '2026-12-12', revenue: 300000, hasRevenue: true, revenueSources: ['TILL'], expenses: 45000, net: 255000, diff: -9950, closingsEntered: 1, branches: [cell] }],
          byBranch: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessName: 'Yılmaz Kafe', revenue: 300000, expenses: 45000, net: 255000, expenseRatioPct: 15, diff: -9950, daysWithRevenue: 1, manualDays: 0, closingsEntered: 1 }],
          total: { revenue: 300000, expenses: 45000, net: 255000, expenseRatioPct: 15, diff: -9950 },
          sourceLabels: { TILL: 'Kasa verisi', MANUAL: 'Elle ciro', NONE: 'Veri yok' },
          wasteIncluded: false,
        },
        'GET /finance/reports/expenses': {
          total: { amount:45000, manual:45000, recurring:0, closing:0, ratioPct:15 },
          sourceLabels:{}, categories:[],
          buckets: [{key:'2026-12-12', label:'12 Ara', revenue:300000, total:45000, ratioPct:15}],
        },
        'GET /finance/reports/profit': {
          from: '2026-12-01',
          to: '2026-12-13',
          today: '2026-12-13',
          groupBy: 'day',
          spread: false,
          rows: [{ key: '2026-12-12', label: '12 Ara', revenue: 300000, expenses: 45000, fixedCosts: 50000, staffCost: null, otherPayments: 0, otherCollections: 0, profit: 205000, marginPct: 68.3, hasManualRevenue: false }],
          total: { revenue: 300000, expenses: 45000, fixedCosts: 50000, staffCost: null, otherPayments: 0, otherCollections: 0, profit: 205000, marginPct: 68.3 },
          staffCostStatus: 'NO_PERMISSION',
          pendingFixedCosts: 50000,
          disclaimer: 'Bu tablo işletme içi bir tahmindir. Muhasebe kaydı değildir.',
        },
      },
    });
    const daily = await screen.findByRole('table', { name: 'Günlük işletme özeti' });
    expect(within(daily).getByText(/2\.550,00/)).toBeInTheDocument();
    expect(screen.getByText(/Fire maliyeti gösterilmiyor: stok modülü kapalı/)).toBeInTheDocument();
    expect(within(daily).queryByText('Fire')).not.toBeInTheDocument();
    await user.click(within(daily).getByRole('button', { name: /şube kırılımı/ }));
    expect(within(daily).getByText('Kasa verisi')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Tahmini kâr' }));
    expect(await screen.findByText('Bu tablo işletme içi bir tahmindir. Muhasebe kaydı değildir.')).toBeInTheDocument();
    expect(screen.getByText(/Personel maliyetini görme yetkiniz olmadığı için/)).toBeInTheDocument();
    await user.click(screen.getByText('Hesaplama ayrıntıları'));
    expect(screen.getByText('Dahil edilmedi')).toBeVisible();
    expect(screen.getByText('Hesaplanan sonuç').parentElement).toHaveTextContent('₺2.050,00');
    expect(within(screen.getByRole('table', { name: 'Tahmini kâr' })).getByText(/2\.050,00/)).toBeInTheDocument();
    expect(api.find('GET', '/finance/reports/profit')[0].query.get('groupBy')).toBe('day');
    expect(api.find('GET', '/finance/reports/profit')[0].query.get('spread')).toBeNull();

    // X-R11/01–05 gelir ile gider aynı dönemi izler.
    await user.click(screen.getByRole('tab', { name:'Gider grafiği' }));
    const chart = await screen.findByRole('img', { name:'Gelir ve gider' });
    expect(chart).toHaveTextContent('Ciro');
    expect(chart).toHaveTextContent('Gider');
    for (const [label, key] of [['Gün','day'],['Hafta','week'],['Ay','month'],['Yıl','year']]) {
      await user.click(screen.getByRole('button', {name:label}));
      await waitFor(() => expect(api.find('GET','/finance/reports/expenses').at(-1)!.query.get('groupBy')).toBe(key));
    }
  });

  it('raporlar: kasa kapanış giderleri kategoriye ve açıklamaya göre, tek tek ve kasa açığıyla görünür; Excel iner', async () => {
    const user = userEvent.setup();
    const item = { branchId: BRANCH_ID, branchName: 'Kadıköy', supplierName: null, createdByName: 'Ali Kaya', closingStatus: 'APPROVED', closingStatusLabel: 'Onaylandı' };
    const { api } = renderApp('/panel/finans/raporlar', {
      ...signedIn,
      routes: {
        ...baseRoutes(financeAccess()),
        'GET /finance/reports/closing-expenses': {
          from: '2026-12-11', to: '2026-12-12',
          items: [
            { ...item, id: 'e1', businessDate: '2026-12-12', categoryName: 'Mutfak', description: 'Ekmek', amount: 15000 },
            { ...item, id: 'e2', businessDate: '2026-12-11', categoryName: 'Temizlik', description: 'Ekmek', amount: 5000 },
          ],
          total: { amount: 20000, count: 2, shortage: 9950, surplus: 1200 },
          byClosing: [
            { branchId: BRANCH_ID, branchName: 'Kadıköy', businessDate: '2026-12-12', expenses: 15000, expenseCount: 1, closingStatus: 'APPROVED', closingStatusLabel: 'Onaylandı', diff: -9950, shortage: 9950, surplus: 0, verdictLabel: 'Fark var' },
            { branchId: BRANCH_ID, branchName: 'Kadıköy', businessDate: '2026-12-11', expenses: 5000, expenseCount: 1, closingStatus: 'APPROVED', closingStatusLabel: 'Onaylandı', diff: 1200, shortage: 0, surplus: 1200, verdictLabel: 'Fark var' },
          ],
          byCategory: [{ name: 'Mutfak', amount: 15000, count: 1 }, { name: 'Temizlik', amount: 5000, count: 1 }],
          byDescription: [{ name: 'Ekmek', amount: 20000, count: 2, categories: ['Mutfak', 'Temizlik'], sharePct: 100 }],
        },
        'GET /finance/reports/closing-expenses/export': 'dosya',
      },
    });
    await user.click(await screen.findByRole('tab', { name: 'Kasa kapanış giderleri' }));
    const days = await screen.findByRole('table', { name: 'Kasa günleri: gider, açık ve fazla' });
    const text = within(days).getAllByRole('row').slice(1).map((r) => r.textContent);
    expect(text).toEqual([
      expect.stringMatching(/12.*Kadıköy₺150,00₺99,50–/),
      expect.stringMatching(/11.*Kadıköy₺50,00–₺12,00/),
      expect.stringMatching(/^Toplam₺200,00₺99,50₺12,00/),
    ]);
    const group = screen.getByRole('region', { name: 'Kategoriye göre' });
    expect(group).toHaveTextContent('Mutfak (1)₺150,00Temizlik (1)₺50,00');
    await user.click(screen.getByRole('tab', { name: 'Açıklamaya göre' }));
    expect(await screen.findByRole('region', { name: 'Açıklamaya göre' })).toHaveTextContent('Ekmek (2)Mutfak, Temizlik₺200,00');
    const single = within(screen.getByRole('table', { name: 'Kasa kapanış giderleri' })).getAllByRole('row').slice(1).map((r) => r.textContent);
    expect(single).toEqual([
      expect.stringMatching(/12.*KadıköyEkmekMutfak · Ali Kaya₺150,00Onaylandı$/),
      expect.stringMatching(/11.*KadıköyEkmekTemizlik · Ali Kaya₺50,00Onaylandı$/),
    ]);

    await user.click(screen.getByRole('button', { name: 'Excel' }));
    await waitFor(() => expect(api.find('GET', '/finance/reports/closing-expenses/export')).toHaveLength(1));
    const { format, ...range } = Object.fromEntries(api.find('GET', '/finance/reports/closing-expenses/export')[0].query);
    expect(format).toBe('xlsx');
    expect(range).toEqual(Object.fromEntries(api.find('GET', '/finance/reports/closing-expenses').at(-1)!.query));
    expect(range.from).toBeTruthy();
  });

  it('raporlar: stok açıkken fire maliyeti özete, şube ve gün satırlarına ve gün dökümüne girer (57. aşama)', async () => {
    const user = userEvent.setup();
    const cell = { branchId: BRANCH_ID, revenue: 300000, revenueSource: 'TILL', receipts: 84, manualIgnored: false, expenses: 45000, cashExpenses: 15000, net: 255000, closingStatus: 'SUBMITTED', closingId: 'cl-1', diff: 0, verdict: 'OK', wasteCost: 12000, wasteCount: 2, wasteUnpriced: 0 };
    renderApp('/panel/finans/raporlar', {
      ...signedIn,
      routes: {
        ...baseRoutes(financeAccess()),
        'GET /finance/reports/daily': {
          from: '2026-12-01',
          to: '2026-12-13',
          branches: [{ id: BRANCH_ID, name: 'Kadıköy', businessName: 'Yılmaz Kafe' }],
          days: [{ date: '2026-12-12', revenue: 300000, hasRevenue: true, revenueSources: ['TILL'], expenses: 45000, net: 255000, diff: 0, closingsEntered: 1, wasteCost: 12000, wasteCount: 2, branches: [cell] }],
          byBranch: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessName: 'Yılmaz Kafe', revenue: 300000, expenses: 45000, net: 255000, expenseRatioPct: 15, diff: 0, daysWithRevenue: 1, manualDays: 0, closingsEntered: 1, wasteCost: 12000, wasteRatioPct: 4, wasteCount: 2 }],
          total: { revenue: 300000, expenses: 45000, net: 255000, expenseRatioPct: 15, diff: 0, wasteCost: 12000, wasteRatioPct: 4, wasteCount: 2, wasteUnpriced: 1 },
          sourceLabels: { TILL: 'Kasa verisi', MANUAL: 'Elle ciro', NONE: 'Veri yok' },
          wasteIncluded: true,
        },
        'GET /finance/reports/daily/day': {
          branchId: BRANCH_ID,
          branchName: 'Kadıköy',
          businessDate: '2026-12-12',
          revenue: { source: 'TILL', sourceLabel: 'Kasa verisi', net: 300000, receipts: 84, manualIgnored: false, lines: [], unallocated: 0 },
          expenseTotal: 45000,
          otherPayments: [],
          closing: null,
          net: 255000,
          expenses: [],
          waste: {
            total: 12000,
            unpriced: 0,
            items: [{ id: 'w1', productName: 'Süt', productCode: null, quantity: 2, unit: 'lt', reasonName: 'Bozulma', warehouseName: 'Ana Depo', costAmount: 12000, note: 'Kesildi', createdByName: 'Ayşe Yılmaz' }],
          },
        },
      },
    });
    const daily = await screen.findByRole('table', { name: 'Günlük işletme özeti' });
    expect(screen.getByText('Fire maliyeti')).toBeInTheDocument();
    expect(screen.getByText(/2 zayi kaydı/)).toBeInTheDocument();
    expect(screen.getByText(/ciro − giderden ayrıca düşülmez/)).toBeInTheDocument();
    expect(screen.getByText(/Alış fiyatı bilinmeyen 1 kayıt/)).toBeInTheDocument();
    expect(within(daily).getByText('Fire')).toBeInTheDocument();
    expect(within(daily).getAllByText(/120,00/).length).toBeGreaterThan(0);
    await user.click(within(daily).getByRole('button', { name: /şube kırılımı/ }));
    await user.click(within(daily).getByRole('button', { name: /ayrıntısı/ }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/Fire: /)).toBeInTheDocument();
    expect(within(dialog).getByText(/Süt · 2 lt/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Bozulma · Ana Depo · Ayşe Yılmaz · Kesildi/)).toBeInTheDocument();
  });
});
