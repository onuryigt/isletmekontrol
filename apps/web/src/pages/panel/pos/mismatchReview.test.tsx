import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { parseReportFilters, reportPath, reportPdfPath } from '../../../lib/posPayments';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const TICKET = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
const REVIEW = `/pos-admin/reports/mismatch-count/${TICKET}/review`;

function posAccess(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', POS_SELL: 'ACCOUNT' }, modules: { POS: true } } as MyAccess;
}
const branches = [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }];
const routes = (extra: Record<string, unknown> = {}) => ({ ...signedInRoutes(posAccess()), 'GET /me/branches': branches, ...extra });
const row = (review: unknown = null) => ({
  id: TICKET, ticketId: TICKET, ticketNumber: 42, businessDate: '2026-12-05', branchName: 'Kadıköy', total: 30_500, paid: 30_000, diff: -500,
  side: 'UNDER', sideLabel: 'Eksik ödenmiş', payments: [{ name: 'Nakit', amount: 30_000, status: 'SUCCESS', statusLabel: 'Başarılı' }], review,
});
const page = (rows: unknown[], extra: Record<string, unknown> = {}) => ({
  report: 'mismatch-count', count: rows.length, rows, checked: 10, canReview: true,
  totals: { over: { count: 0, amount: 0 }, under: { count: 1, amount: 500 } },
  reviews: { marked: 0, reviewed: 0, reconciled: 0, stale: 0, open: 1 }, ...extra,
});

describe('tutar hatalı: işaret', () => {
  it('süzgeç adreste; varsayılan bekleyenler, işaretliler ve hepsi sunucuya gider', () => {
    const def = new URLSearchParams(reportPath(parseReportFilters(new URLSearchParams('sekme=tutar-hatali')), BUSINESS_ID).split('?')[1]);
    expect(def.get('review')).toBe('open');
    const marked = parseReportFilters(new URLSearchParams('sekme=tutar-hatali&isaret=marked'));
    expect(marked.review).toBe('marked');
    expect(new URLSearchParams(reportPath(marked, BUSINESS_ID).split('?')[1]).get('review')).toBe('marked');
    expect(parseReportFilters(new URLSearchParams('sekme=tutar-hatali&isaret=yanlis')).review).toBe('');
    // Başka raporlara işaret süzgeci gitmez.
    expect(new URLSearchParams(reportPath(parseReportFilters(new URLSearchParams('sekme=satilan-urunler&isaret=all')), BUSINESS_ID).split('?')[1]).get('review')).toBeNull();
    const pdf = new URLSearchParams(reportPdfPath(parseReportFilters(new URLSearchParams('sekme=gunluk-hesap&bas=2026-12-01&bit=2026-12-07')), BUSINESS_ID).split('?')[1]);
    expect(pdf.get('format')).toBe('pdf');
    expect(pdf.get('limit')).toBeNull();
  });

  it('işaretle: uzlaştırmada not zorunlu, kaydedince liste yenilenir; özet bekleyen sayısını gösterir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/odeme-raporlari?sekme=tutar-hatali', {
      ...signedIn,
      routes: routes({
        'GET /pos-admin/reports/mismatch-count': page([row()]),
        [`POST ${REVIEW}`]: (r: FakeRequest) => ({ ticketId: TICKET, status: r.body.status, statusLabel: 'Uzlaştırıldı', note: r.body.note, byName: 'Sahip', at: '2026-12-06T10:00:00Z', stale: false }),
      }),
    });
    const table = await screen.findByRole('table', { name: 'Tutar hatalı' });
    expect(within(table).getByRole('columnheader', { name: 'İşaret' })).toBeInTheDocument();
    expect(api.find('GET', '/pos-admin/reports/mismatch-count')[0].query.get('review')).toBe('open');
    expect(screen.getByText('İşaretliler gizli')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Özet' })).toHaveTextContent('Bekleyen: 1');

    await user.click(within(table).getByRole('button', { name: 'Fiş 42 için işaret: işaretle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Fiş #42: işaret' });
    await user.click(within(dialog).getByRole('radio', { name: /Uzlaştırıldı/ }));
    const save = within(dialog).getByRole('button', { name: 'Kaydet' });
    expect(save).toBeDisabled();
    expect(within(dialog).getByText(/Uzlaştırmada ne yapıldığını yazın/)).toBeInTheDocument();
    await user.type(within(dialog).getByRole('textbox', { name: /Not/ }), 'Eksik tutar kasadan tamamlandı');
    expect(save).toBeEnabled();
    const gets = api.find('GET', '/pos-admin/reports/mismatch-count').length;
    await user.click(save);
    await waitFor(() => expect(api.find('POST', REVIEW)).toHaveLength(1));
    expect(api.find('POST', REVIEW)[0].body).toEqual({ status: 'RECONCILED', note: 'Eksik tutar kasadan tamamlandı' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(api.find('GET', '/pos-admin/reports/mismatch-count').length).toBeGreaterThan(gets));
  });

  it('işaretli satır: rozet, not, geçersizleşme uyarısı; işareti kaldır; hata gösterilir', async () => {
    const user = userEvent.setup();
    const stale = { status: 'REVIEWED', statusLabel: 'İncelendi', note: 'Kasada sayıldı', byName: 'Mine Müdür', at: '2026-12-05T20:00:00Z', stale: true };
    const { api } = renderApp('/panel/satis-ekrani/odeme-raporlari?sekme=tutar-hatali&isaret=all', {
      ...signedIn,
      routes: routes({
        'GET /pos-admin/reports/mismatch-count': page([row(stale)], { reviews: { marked: 0, reviewed: 0, reconciled: 0, stale: 1, open: 1 } }),
        [`DELETE ${REVIEW}`]: { status: 403, body: { message: 'Tutar hatalı adisyonu işaretleme yetkiniz yok.' } },
      }),
    });
    const table = await screen.findByRole('table', { name: 'Tutar hatalı' });
    expect(within(table).getByText('İncelendi: tutar değişti')).toBeInTheDocument();
    expect(within(table).getByText('Kasada sayıldı')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Özet' })).toHaveTextContent('İşaretten sonra tutarı değişen: 1 (yeniden bekliyor)');

    await user.click(within(table).getByRole('button', { name: 'Fiş 42 için işaret: değiştir' }));
    const dialog = await screen.findByRole('dialog', { name: 'Fiş #42: işaret' });
    expect(within(dialog).getByText(/işaretlendikten sonra tutarı değişti/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'İşareti kaldır' }));
    await waitFor(() => expect(api.find('DELETE', REVIEW)).toHaveLength(1));
    expect(await within(dialog).findByText('Tutar hatalı adisyonu işaretleme yetkiniz yok.')).toBeInTheDocument();
  });

  it('yetkisiz kullanıcı işaret düğmesi görmez; boş bekleyen listesi', async () => {
    renderApp('/panel/satis-ekrani/odeme-raporlari?sekme=tutar-hatali', {
      ...signedIn,
      routes: routes({ 'GET /pos-admin/reports/mismatch-count': page([row()], { canReview: false }) }),
    });
    const table = await screen.findByRole('table', { name: 'Tutar hatalı' });
    expect(within(table).queryByRole('button', { name: /için işaret/ })).toBeNull();
    expect(within(table).queryByRole('columnheader', { name: 'İşlem' })).toBeNull();
  });

  it('günlük hesap: PDF indir düğmesi aynı süzgeçlerle PDF ister', async () => {
    const user = userEvent.setup();
    const row = { businessDate: '2026-12-05', ticketCount: 1, sales: 30_000, collected: 30_000, unpaid: 0, tax: 2_700, net: 27_300, discount: 0, treat: 0, serviceCharge: 0, refunded: 0, voided: 0, waste: 0, methods: { pm1: 30_000 } };
    const { api } = renderApp('/panel/satis-ekrani/odeme-raporlari?sekme=gunluk-hesap&bas=2026-12-01&bit=2026-12-07&sube=' + BRANCH_ID, {
      ...signedIn,
      routes: routes({
        'GET /pos-admin/reports/daily-methods': (r: FakeRequest) =>
          r.query.get('format') ? '%PDF-' : { report: 'daily-methods', count: 1, rows: [row], methods: [{ key: 'pm1', methodId: 'pm1', name: 'Nakit', kind: 'CASH', amount: 30_000, count: 1, share: 100, unpaid: false }], totals: { ...row }, openTickets: 0 },
      }),
    });
    await screen.findByRole('table', { name: 'Günlük hesap' });
    await user.click(screen.getByRole('button', { name: 'PDF indir' }));
    await waitFor(() => expect(api.find('GET', '/pos-admin/reports/daily-methods').some((c) => c.query.get('format') === 'pdf')).toBe(true));
    const call = api.find('GET', '/pos-admin/reports/daily-methods').find((c) => c.query.get('format') === 'pdf')!;
    expect(call.query.get('from')).toBe('2026-12-01');
    expect(call.query.get('to')).toBe('2026-12-07');
    expect(call.query.get('branchId')).toBe(BRANCH_ID);
  });
});
