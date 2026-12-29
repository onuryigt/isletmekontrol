import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { linesDrillSearch, parseReportFilters, paymentsDrillSearch, reportPath, reportSearch } from '../../../lib/posPayments';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const SALE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9';

function posAccess(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', POS_SELL: 'ACCOUNT' }, modules: { POS: true } } as MyAccess;
}
const branches = [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }];
const routes = (extra: Record<string, unknown> = {}) => ({ ...signedInRoutes(posAccess()), 'GET /me/branches': branches, ...extra });
const search = () => new URLSearchParams(screen.getByTestId('location').getAttribute('data-search') ?? '');

describe('adisyon raporları: yardımcılar', () => {
  it('yeni süzgeçler adrese yazılır, adresten okunur ve yalnız kendi raporuna gider', () => {
    const f = parseReportFilters(new URLSearchParams('sekme=satilan-urunler&ikram=yes&iptal=no&atik=belki&ekleyen=Ali&ara=keb&bas=2026-12-01&bit=2026-12-02'));
    expect(f).toMatchObject({ tab: 'sold-lines', treat: 'yes', voided: 'no', waste: '', staff: 'Ali', q: 'keb' });
    expect(reportSearch(f).toString()).toContain('ikram=yes');
    const path = new URLSearchParams(reportPath(f, BUSINESS_ID).split('?')[1]);
    expect(path.get('treat')).toBe('yes');
    expect(path.get('voided')).toBe('no');
    expect(path.get('staff')).toBe('Ali');
    expect(path.get('limit')).toBe('50');
    expect(path.get('side')).toBeNull();

    const m = parseReportFilters(new URLSearchParams('sekme=tutar-hatali&taraf=under&tolerans=20&ikram=yes'));
    const mp = new URLSearchParams(reportPath(m, BUSINESS_ID).split('?')[1]);
    expect(mp.get('side')).toBe('under');
    expect(mp.get('tolerance')).toBe('20');
    expect(mp.get('treat')).toBeNull();
    expect(parseReportFilters(new URLSearchParams('sekme=tutar-hatali&tolerans=7')).tolerance).toBe('');

    expect(paymentsDrillSearch('2026-12-05', 'pm1', '')).toBe('?bas=2026-12-05&bit=2026-12-05&yontem=pm1');
    expect(paymentsDrillSearch('2026-12-05', null, 'b1')).toBe('?bas=2026-12-05&bit=2026-12-05&sube=b1');
    expect(parseReportFilters(new URLSearchParams(linesDrillSearch('2026-12-05', 'waste', 'b1')))).toMatchObject({ tab: 'sold-lines', from: '2026-12-05', to: '2026-12-05', branchId: 'b1', waste: 'yes', voided: '' });
  });
});

describe('adisyon raporları: sayfa', () => {
  it('günlük hesap: yöntem sütunları, toplam ve pay, hücreden o günün ödemelerine iniş, XLSX', async () => {
    const user = userEvent.setup();
    const methods = [
      { key: 'pm2', methodId: 'pm2', name: 'Kredi kartı', kind: 'CARD', amount: 60_000, count: 2, share: 75, unpaid: false },
      { key: 'pm1', methodId: 'pm1', name: 'Nakit', kind: 'CASH', amount: 20_000, count: 1, share: 25, unpaid: false },
      { key: 'pm9', methodId: 'pm9', name: 'Ödenmez', kind: 'UNPAID', amount: 3_000, count: 1, share: 0, unpaid: true },
    ];
    const row = { businessDate: '2026-12-05', ticketCount: 4, sales: 83_000, collected: 80_000, unpaid: 3_000, tax: 7_545, net: 75_455, discount: 1_000, treat: 2_000, serviceCharge: 0, refunded: 0, voided: 3_000, waste: 0, methods: { pm2: 60_000, pm1: 20_000, pm9: 3_000 } };
    const { api } = renderApp('/panel/satis-ekrani/odeme-raporlari?sekme=gunluk-hesap&bas=2026-12-01&bit=2026-12-07', {
      ...signedIn,
      routes: routes({
        'GET /pos-admin/reports/daily-methods': (r: FakeRequest) =>
          r.query.get('format') ? 'x' : { report: 'daily-methods', count: 1, rows: [row], methods, totals: { ...row, methods: undefined }, openTickets: 2 },
      }),
    });
    const table = await screen.findByRole('table', { name: 'Günlük hesap' });
    const head = within(table).getAllByRole('columnheader').map((c) => c.textContent);
    expect(head.slice(0, 6)).toEqual(['İş günü', 'Adisyon', 'Satış', 'Kredi kartı', 'Nakit', 'Ödenmeztahsilata girmez']);
    const cardCell = within(table).getByRole('link', { name: /Kredi kartı ödemeleri/ });
    expect(cardCell).toHaveAttribute('href', '/panel/satis-ekrani/odeme-raporlari?bas=2026-12-05&bit=2026-12-05&yontem=pm2');
    expect(within(table).getByText('%75')).toBeInTheDocument();
    expect(screen.getByText('2 (kapanınca iş gününe yazılır)')).toBeInTheDocument();
    expect(api.find('GET', '/pos-admin/reports/daily-methods')[0].query.get('limit')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'XLSX indir' }));
    await waitFor(() => expect(api.find('GET', '/pos-admin/reports/daily-methods').some((c) => c.query.get('format') === 'xlsx' && c.query.get('from') === '2026-12-01')).toBe(true));

    // Silinen tutar o günün silinen kalemlerine iner; atık olmayan günde bağlantı yoktur.
    expect(within(table).getByRole('link', { name: /İptal edilen kalem ayrıntısı/ })).toHaveAttribute('href', '/panel/satis-ekrani/odeme-raporlari?sekme=satilan-urunler&bas=2026-12-05&bit=2026-12-05&iptal=yes');
    expect(within(table).queryByRole('link', { name: /Atık/ })).toBeNull();

    await user.click(cardCell);
    await waitFor(() => expect(search().get('yontem')).toBe('pm2'));
    expect(search().get('sekme')).toBeNull();
  });

  it('satılan ürünler: durum rozeti, sebep, seçenekler; evet/hayır ve personel süzgeçleri adreste ve sunucuda', async () => {
    const user = userEvent.setup();
    const lines = [
      { id: 'l1', createdAt: '2026-12-05T10:00:00.000Z', ticketNumber: 7, saleId: SALE, tableName: 'Bahçe 3', name: 'Kebap', categoryName: 'Ana yemek', options: ['Acılı'], quantity: 1, unitPrice: 30_000, amount: 30_000, discount: 3_000, net: 27_000, state: 'SOLD', stateLabel: 'Satıldı', reason: 'Sadık müşteri', addedByName: 'Deniz Kaya', removedByName: null },
      { id: 'l2', createdAt: '2026-12-05T10:05:00.000Z', ticketNumber: 7, saleId: SALE, name: 'Ayran', quantity: 1, unitPrice: 3_000, amount: 3_000, discount: 0, net: 0, state: 'VOID', stateLabel: 'İptal edildi', reason: 'Yanlış giriş', addedByName: 'Deniz Kaya', removedByName: 'Mine Müdür', removedAt: '2026-12-05T10:06:00.000Z' },
    ];
    const { api } = renderApp('/panel/satis-ekrani/odeme-raporlari?sekme=satilan-urunler&bas=2026-12-01&bit=2026-12-07', {
      ...signedIn,
      routes: routes({
        'GET /pos-admin/reports/sold-lines': { report: 'sold-lines', count: 2, rows: lines, totals: { count: 2, quantity: 2, amount: 33_000, treat: { count: 0, amount: 0 }, voided: { count: 1, amount: 3_000 }, waste: { count: 0, amount: 0 } }, options: { staff: ['Deniz Kaya'], removers: ['Mine Müdür'] } },
      }),
    });
    const table = await screen.findByRole('table', { name: 'Satılan ürünler' });
    expect(within(table).getByText('İptal edildi')).toBeInTheDocument();
    expect(within(table).getByText('Yanlış giriş')).toBeInTheDocument();
    expect(within(table).getByText('Ana yemek · Seçenekler: Acılı')).toBeInTheDocument();
    expect(within(table).getAllByRole('link', { name: 'Fiş 7 ayrıntısı' })[0]).toHaveAttribute('href', `/panel/fisler?fis=${SALE}`);
    expect(screen.getByText('1 kalem · ₺30,00')).toBeInTheDocument();

    await user.click(screen.getByLabelText('İptal edildi'));
    await user.click(await screen.findByRole('option', { name: 'Evet' }));
    await user.click(screen.getByLabelText('Silen personel'));
    await user.click(await screen.findByRole('option', { name: 'Mine Müdür' }));
    await waitFor(() => {
      expect(search().get('iptal')).toBe('yes');
      expect(search().get('silen')).toBe('Mine Müdür');
    });
    await waitFor(() => expect(api.find('GET', '/pos-admin/reports/sold-lines').some((c) => c.query.get('voided') === 'yes' && c.query.get('removedBy') === 'Mine Müdür')).toBe(true));
    await user.type(screen.getByLabelText('Ürün ara'), 'ay');
    await waitFor(() => expect(api.find('GET', '/pos-admin/reports/sold-lines').some((c) => c.query.get('q') === 'ay')).toBe(true));

    await user.click(screen.getByRole('button', { name: 'CSV indir' }));
    await waitFor(() => expect(api.find('GET', '/pos-admin/reports/sold-lines').some((c) => c.query.get('format') === 'csv' && c.query.get('voided') === 'yes' && !c.query.get('limit'))).toBe(true));
  });

  it('tutar hatalı: fazla/eksik özeti, ödemeler listesi, tür ve yok sayılan fark süzgeçleri; boş durum', async () => {
    const user = userEvent.setup();
    const row = { id: 't1', ticketId: 't1', ticketNumber: 12, saleId: SALE, businessDate: '2026-12-05', branchName: 'Kadıköy', tableName: 'Salon 4', closedAt: '2026-12-05T21:00:00.000Z', closedByName: 'Mine Müdür', total: 50_000, paid: 45_000, diff: -5_000, discount: 0, side: 'UNDER', sideLabel: 'Eksik ödenmiş', payments: [{ name: 'Nakit', amount: 45_000, status: 'SUCCESS', statusLabel: 'Başarılı' }, { name: 'Kredi kartı', amount: 5_000, status: 'VOIDED', statusLabel: 'Silindi' }] };
    const { api } = renderApp('/panel/satis-ekrani/odeme-raporlari?sekme=tutar-hatali&bas=2026-12-01&bit=2026-12-07', {
      ...signedIn,
      routes: routes({
        'GET /pos-admin/reports/mismatch-count': (r: FakeRequest) =>
          r.query.get('side') === 'over'
            ? { report: 'mismatch-count', count: 0, rows: [], checked: 30, totals: { over: { count: 0, amount: 0 }, under: { count: 1, amount: 5_000 } } }
            : { report: 'mismatch-count', count: 1, rows: [row], checked: 30, totals: { over: { count: 0, amount: 0 }, under: { count: 1, amount: 5_000 } } },
      }),
    });
    const table = await screen.findByRole('table', { name: 'Tutar hatalı' });
    expect(within(table).getByText('Eksik ödenmiş')).toBeInTheDocument();
    expect(within(table).getByText('Salon 4')).toBeInTheDocument();
    expect(within(table).getByText('Kredi kartı ₺50,00 · Silindi')).toBeInTheDocument();
    expect(screen.getByText('1 adisyon · ₺50,00')).toBeInTheDocument();
    expect(screen.getByText('30')).toBeInTheDocument();

    await user.click(screen.getByLabelText('Yok sayılan fark'));
    await user.click(await screen.findByRole('option', { name: '0,20 TL üstü' }));
    await waitFor(() => expect(api.find('GET', '/pos-admin/reports/mismatch-count').some((c) => c.query.get('tolerance') === '20')).toBe(true));
    await user.click(screen.getByLabelText('Tür'));
    await user.click(await screen.findByRole('option', { name: 'Fazla ödenmiş' }));
    expect(await screen.findByText('Tutar hatalı: kayıt yok')).toBeInTheDocument();
    expect(search().get('taraf')).toBe('over');
    expect(search().get('tolerans')).toBe('20');
  });

  it('sekmeler: yeni üç sekme listede ve sekme değişince eski süzgeçler temizlenir', async () => {
    const user = userEvent.setup();
    renderApp('/panel/satis-ekrani/odeme-raporlari?sekme=satilan-urunler&ikram=yes', {
      ...signedIn,
      routes: routes({
        'GET /pos-admin/reports/sold-lines': { report: 'sold-lines', count: 0, rows: [], totals: {} },
        'GET /pos-admin/reports/mismatch-count': { report: 'mismatch-count', count: 0, rows: [], checked: 0, totals: { over: { count: 0, amount: 0 }, under: { count: 0, amount: 0 } } },
      }),
    });
    expect(await screen.findByText('Satılan ürünler: kayıt yok')).toBeInTheDocument();
    for (const name of ['Günlük hesap', 'Satılan ürünler', 'Tutar hatalı']) expect(screen.getByRole('tab', { name })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Tutar hatalı' }));
    await waitFor(() => expect(search().get('sekme')).toBe('tutar-hatali'));
    expect(search().get('ikram')).toBeNull();
  });
});
