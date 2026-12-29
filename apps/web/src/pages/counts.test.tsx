import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { CountReport, CountSessionView, CountTemplate, MyCounts } from '../api/types';
import { draftsToEntries, fmtDifference, parseNumber, rowsToItems, newRow, splitMatch } from '../lib/counts';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes, staffAccess } from '../test/fakeApi';
import { renderApp } from '../test/render';
import { visibleCards } from './staff/StaffHome';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const today = '2026-12-12';

const staff = () => {
  const a = staffAccess();
  a.permissions.COUNT_SUBMIT = 'OWN';
  return a;
};

const mine = (counts: MyCounts['branches'][number]['templates'][number]['counts'] = []): MyCounts => ({
  branches: [
    {
      id: BRANCH_ID,
      name: 'Kadıköy',
      businessId: BUSINESS_ID,
      businessName: 'Yılmaz Kafe',
      today,
      dates: [today, '2026-12-11'],
      templates: [
        {
          id: 't1',
          name: 'Kapanış',
          items: [
            { id: 'i-kasa', kind: 'CASH', name: 'Kasa', unit: null },
            { id: 'i-sut', kind: 'ITEM', name: 'Süt', unit: 'lt' },
          ],
          counts,
        },
      ],
    },
  ],
});

const entry = (patch: Partial<CountSessionView['entries'][number]>): CountSessionView['entries'][number] => ({
  id: 'e',
  itemId: 'i',
  kind: 'ITEM',
  name: 'Süt',
  unit: 'lt',
  expectation: 'PREVIOUS',
  counted: 0,
  received: null,
  openingAmount: null,
  cashOutTotal: null,
  cashOuts: [],
  previous: null,
  sales: null,
  expected: null,
  difference: null,
  tolerance: null,
  flagged: false,
  reason: null,
  reasonText: null,
  ...patch,
});

const session: CountSessionView = {
  id: 's1',
  businessId: BUSINESS_ID,
  businessName: 'Yılmaz Kafe',
  branchId: BRANCH_ID,
  branchName: 'Kadıköy',
  templateId: 't1',
  templateName: 'Kapanış',
  businessDate: '2026-12-11',
  countedBy: { id: 'm-staff', name: 'Ayşe Yılmaz' },
  submittedAt: '2026-12-11T20:00:00Z',
  note: 'Kasa açığı var',
  status: 'ACTIVE',
  voided: null,
  entries: [
    entry({
      id: 'e1',
      kind: 'CASH',
      name: 'Kasa',
      unit: null,
      expectation: 'SALES',
      counted: 600,
      openingAmount: 500,
      cashOutTotal: 0,
      sales: { from: '', to: '', value: 170, receipts: 2, missingPayment: 0 },
      expected: 670,
      difference: -70,
      tolerance: 10,
      flagged: true,
    }),
    entry({ id: 'e2', counted: 25, received: 20, previous: { value: 10, at: null }, expected: 30, difference: -5, flagged: true }),
  ],
  summary: { items: 2, flagged: 2, cashDifference: -70 },
};

const report: CountReport = {
  from: '2026-12-06',
  to: today,
  salesModuleOn: true,
  sessions: [session],
  totals: { sessions: 1, flaggedSessions: 1, flaggedItems: 2, cashDifference: -70 },
};

describe('sayım yardımcıları', () => {
  it('Türkçe sayı yazımını okur', () => {
    expect(parseNumber('1.234,50', 'CASH')).toBe(1234.5);
    expect(parseNumber('12.5', 'ITEM')).toBe(12.5);
    expect(parseNumber(' 7 TL ', 'CASH')).toBe(7);
    expect(parseNumber('', 'ITEM')).toBeNull();
    expect(parseNumber('abc', 'ITEM')).toBeNaN();
  });

  it('farkı işaretli yazar', () => {
    expect(fmtDifference('CASH', -70)).toBe('−70,00 TL');
    expect(fmtDifference('ITEM', 2.5, 'lt')).toBe('+2,5 lt');
    expect(fmtDifference('ITEM', null)).toBe('–');
  });

  it('personel girişini doğrular', () => {
    const items = mine().branches[0]!.templates[0]!.items;
    expect(draftsToEntries(items, {}).error).toMatch(/Kasa/);
    expect(
      draftsToEntries(items, {
        'i-kasa': { counted: '600', received: '', cashOuts: [{ amount: '20', note: '' }] },
        'i-sut': { counted: '3', received: '', cashOuts: [] },
      }).error,
    ).toMatch(/ne için/);
    expect(
      draftsToEntries(items, {
        'i-kasa': { counted: '1.250,50', received: '', cashOuts: [{ amount: '20', note: 'Tedarikçi' }, { amount: '', note: '' }] },
        'i-sut': { counted: '0', received: '4', cashOuts: [] },
      }).entries,
    ).toEqual([
      { itemId: 'i-kasa', counted: 1250.5, cashOuts: [{ amount: 20, note: 'Tedarikçi' }] },
      { itemId: 'i-sut', counted: 0, received: 4 },
    ]);
  });

  it('nakitte 1.500 bin beş yüzdür; üründe belirsizdir, kaydedilmeden sorulur', () => {
    const items = mine().branches[0]!.templates[0]!.items;
    const cash = { counted: '1.500', received: '', cashOuts: [{ amount: '1.250', note: 'Tedarikçi' }] };
    expect(draftsToEntries(items, { 'i-kasa': cash, 'i-sut': { counted: '1,500', received: '', cashOuts: [] } }).entries).toEqual([
      { itemId: 'i-kasa', counted: 1500, cashOuts: [{ amount: 1250, note: 'Tedarikçi' }] },
      { itemId: 'i-sut', counted: 1.5 },
    ]);
    const unclear = draftsToEntries(items, { 'i-kasa': cash, 'i-sut': { counted: '1.500', received: '', cashOuts: [] } });
    expect(unclear.entries).toBeUndefined();
    expect(unclear.error).toMatch(/1500 ya da 1,500 yazın\./);
  });

  it('şablon satırlarını doğrular', () => {
    const simit = { ...newRow('ITEM'), name: 'Simit', expectation: 'SALES' as const };
    expect(rowsToItems([simit]).error).toMatch(/ürün adını/);
    expect(rowsToItems([{ ...simit, productMatch: 'Simit, SMT-1', tolerance: '1' }]).items).toEqual([
      { kind: 'ITEM', name: 'Simit', expectation: 'SALES', productMatch: ['Simit', 'SMT-1'], tolerance: 1 },
    ]);
    expect(rowsToItems([{ ...newRow('ITEM'), name: 'A' }, { ...newRow('ITEM'), name: 'a' }]).error).toMatch(/iki kez/);
    expect(splitMatch('a; b\nA')).toEqual(['a', 'b']);
  });
});

describe('personel sayım ekranı', () => {
  it('sayım kartı yalnızca izni olana görünür', () => {
    expect(visibleCards(staffAccess()).map((c) => c.key)).not.toContain('count');
    expect(visibleCards(staff()).map((c) => c.key)).toContain('count');
  });

  it('kalemleri sayar ve gönderir; beklenen değer gösterilmez', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/m/sayim', {
      ...signedIn,
      routes: { ...signedInRoutes(staff()), 'GET /counts/my': mine(), 'POST /counts': { id: 'c1', businessDate: today, submittedAt: '', items: 2 } },
    });
    const kasa = await screen.findByLabelText('Kasa');
    expect(screen.queryByText(/beklenen:/i)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Sayımı gönder/ }));
    expect(await screen.findByText(/Kasa" için saydığınızı yazın/)).toBeInTheDocument();
    expect(api.find('POST', '/counts')).toHaveLength(0);

    await user.type(kasa, '600,50');
    await user.click(screen.getByRole('button', { name: 'Kasadan çıkan para ekle' }));
    await user.type(screen.getByLabelText('Tutar (TL)'), '20');
    await user.type(screen.getByLabelText('Ne için'), 'Tedarikçi');
    await user.type(screen.getByLabelText('Süt'), '12');
    await user.type(screen.getByLabelText('Süt gelen'), '10');
    await user.click(screen.getByRole('button', { name: /Sayımı gönder \(2\/2\)/ }));
    await waitFor(() => expect(api.find('POST', '/counts')).toHaveLength(1));
    expect(api.find('POST', '/counts')[0]!.body).toEqual({
      templateId: 't1',
      branchId: BRANCH_ID,
      businessDate: today,
      entries: [
        { itemId: 'i-kasa', counted: 600.5, cashOuts: [{ amount: 20, note: 'Tedarikçi' }] },
        { itemId: 'i-sut', counted: 12, received: 10 },
      ],
    });
    expect(await screen.findByText(/kaydedildi/)).toBeInTheDocument();
  });

  it('o gün sayılmışsa form yerine bilgi gösterir', async () => {
    renderApp('/m/sayim', {
      ...signedIn,
      routes: {
        ...signedInRoutes(staff()),
        'GET /counts/my': mine([{ id: 'c1', businessDate: today, submittedAt: '2026-12-12T19:00:00Z', countedByName: 'Mehmet', mine: false }]),
      },
    });
    expect(await screen.findByText(/Mehmet tarafından/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Sayımı gönder/ })).not.toBeInTheDocument();
  });

  it('şablon yoksa boş durum', async () => {
    renderApp('/m/sayim', { ...signedIn, routes: { ...signedInRoutes(staff()), 'GET /counts/my': { branches: [] } } });
    expect(await screen.findByText('Sayım tanımlı değil')).toBeInTheDocument();
  });
});

describe('yönetici sayım sayfası', () => {
  const template: CountTemplate = {
    id: 't1',
    businessId: BUSINESS_ID,
    businessName: 'Yılmaz Kafe',
    branchId: null,
    branchName: null,
    name: 'Kapanış',
    canEdit: true,
    items: [
      { id: 'i-kasa', kind: 'CASH', name: 'Kasa', unit: null, expectation: 'SALES', expectationLabel: 'Satıştan', productMatch: [], openingAmount: 500, tolerance: 10 },
    ],
    updatedAt: '',
  };

  it('farkları ve sayım ayrıntısını gösterir, geçersiz sayar', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/sayim', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /counts': report,
        'GET /counts/s1': session,
        'POST /counts/s1/void': { ...session, status: 'VOIDED' },
      },
    });
    expect(await screen.findByText('2 kalemde fark')).toBeInTheDocument();
    await user.click(screen.getByText('Ayşe Yılmaz'));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('670,00 TL')).toBeInTheDocument();
    expect(within(dialog).getByText('−5 lt')).toBeInTheDocument();
    expect(within(dialog).getByText(/nakit satış 170,00 TL \(2 fiş\)/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Kasa açığı var/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Geçersiz say' }));
    await user.type(within(dialog).getByLabelText('Neden geçersiz sayılıyor'), 'Yanlış sayıldı');
    await user.click(within(dialog).getByRole('button', { name: 'Geçersiz say' }));
    await waitFor(() => expect(api.find('POST', '/counts/s1/void')).toHaveLength(1));
    expect(api.find('POST', '/counts/s1/void')[0]!.body).toEqual({ reason: 'Yanlış sayıldı' });
  });

  it('bildirimden gelen sayımı açar', async () => {
    renderApp('/panel/sayim?sayim=s1', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /counts': report, 'GET /counts/s1': session } });
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('şablon oluşturur', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/sayim', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /counts': report, 'GET /counts/templates': [template], 'POST /counts/templates': template },
    });
    await user.click(await screen.findByRole('tab', { name: 'Sayım şablonları' }));
    expect(await screen.findByText(/Kasa · Satıştan/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Yeni şablon' }));
    const dialog = await screen.findByRole('dialog');
    const names = within(dialog).getAllByLabelText('Ad');
    await user.type(names[1]!, 'Ekmek');
    await user.type(within(dialog).getByLabelText('Açılış (TL)'), '300');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/counts/templates')).toHaveLength(1));
    expect(api.find('POST', '/counts/templates')[0]!.body).toEqual({
      businessId: BUSINESS_ID,
      name: 'Gün sonu',
      items: [
        { kind: 'CASH', name: 'Kasa (nakit)', expectation: 'SALES', openingAmount: 300 },
        { kind: 'ITEM', name: 'Ekmek', expectation: 'NONE' },
      ],
    });
  });
});
