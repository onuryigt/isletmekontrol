/**
 * Muhasebe denetimleri (u-muhasebe): KDV beyanname kilidi, denetim eşikleri,
 * eşleşme önerisinin toplu kabulü, itiraz cevap sayfası.
 */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { vatPeriodOptions } from '../../../lib/controls';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const KEYS = ['FINANCE_VIEW', 'FINANCE_MANAGE', 'FINANCE_APPROVE', 'INVOICE_CREATE', 'INVOICE_APPROVE', 'INVOICE_DELETE', 'STOCK_VIEW', 'STOCK_ENTRY'];
function access(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, ...Object.fromEntries(KEYS.map((k) => [k, 'ACCOUNT'])) }, modules: { FINANCE: true, STOCK: true } } as MyAccess;
}
const scope = {
  items: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canView: true, canCreate: true, canApprove: true, canDelete: true, canManage: true }],
  businesses: [{ id: BUSINESS_ID, name: 'Yılmaz Kafe', canManageDefinitions: true }],
};
const settings = { priceDeviationPct: 15, costJumpPct: 10, vatCadence: 'MONTHLY', dueReminderDays: 1, updatedByName: null, updatedAt: null, canManage: true };
const preview = (over: object = {}) => ({
  start: '2026-11-01',
  end: '2026-11-30',
  label: 'Kasım 2026',
  cadence: 'MONTHLY',
  pendingInvoices: 0,
  locked: false,
  totals: { output: 200000, input: 50000, invoiceCount: 4, byRate: [] },
  closes: [{ month: '2026-11', label: 'Kasım 2026', closed: true }],
  ...over,
});
const lock = { id: 'lock-1', cadence: 'MONTHLY', label: 'Ekim 2026', periodStart: '2026-10-01', periodEnd: '2026-10-31', outputVat: 100000, inputVat: 30000, payable: 70000, note: 'Tahakkuk 123', lockedByName: 'Ayşe', lockedAt: '2026-11-20T09:00:00Z', unlockedAt: null, unlockedByName: null, unlockReason: null };

const base = () => ({
  ...signedInRoutes(access()),
  'GET /finance/ledger/scope': scope,
  'GET /finance/control-settings': settings,
});

describe('KDV beyanname kilidi', () => {
  it('tevkif edilen KDV satışta ve alışta ayrı açıklanır', async () => {
    renderApp('/panel/finans/kdv-raporlari?sekme=beyanname', {
      ...signedIn,
      routes: { ...base(), 'GET /finance/vat-locks': { cadence: 'MONTHLY', canManage: true, locks: [], preview: preview({ totals: { output: 200000, input: 50000, invoiceCount: 4, byRate: [], withheldSales: 30000, withheldPurchases: 0 } }) } },
    });
    expect(await screen.findByText(/Satışta tevkif edilen KDV/)).toBeInTheDocument();
    expect(screen.queryByText(/Alışta sizin tevkif ettiğiniz/)).toBeNull();
  });

  it('dönem özetini gösterir, kilitler ve gerekçeyle kilidi kaldırır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/finans/kdv-raporlari?sekme=beyanname', {
      ...signedIn,
      routes: {
        ...base(),
        'GET /finance/vat-locks': { cadence: 'MONTHLY', canManage: true, locks: [lock], preview: preview() },
        'POST /finance/vat-locks': { ...lock, id: 'lock-2', label: 'Kasım 2026' },
        'POST /finance/vat-locks/lock-1/unlock': { ...lock, unlockedAt: '2026-12-01T10:00:00Z' },
        'PUT /finance/control-settings': { ...settings, priceDeviationPct: 20 },
      },
    });
    expect(await screen.findByText(/Kasım 2026 · /)).toBeInTheDocument();
    expect(screen.getByText('Ödenecek KDV')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Dönemi kilitle' }));
    await waitFor(() => expect(api.find('POST', '/finance/vat-locks')).toHaveLength(1));
    expect(api.find('POST', '/finance/vat-locks')[0].body).toMatchObject({ businessId: BUSINESS_ID });

    await user.click(screen.getAllByRole('button', { name: 'Kilidi kaldır' })[0]);
    const confirm = screen.getAllByRole('button', { name: 'Kilidi kaldır' }).at(-1)!;
    expect(confirm).toBeDisabled();
    await user.type(screen.getByLabelText(/Gerekçe/), 'Düzeltme beyannamesi');
    await user.click(confirm);
    await waitFor(() => expect(api.find('POST', '/finance/vat-locks/lock-1/unlock')).toHaveLength(1));
    expect(api.find('POST', '/finance/vat-locks/lock-1/unlock')[0].body).toEqual({ reason: 'Düzeltme beyannamesi' });
  });

  it('onay bekleyen fatura varken kilit düğmesi kapalıdır', async () => {
    renderApp('/panel/finans/kdv-raporlari?sekme=beyanname', {
      ...signedIn,
      routes: { ...base(), 'GET /finance/vat-locks': { cadence: 'MONTHLY', canManage: true, locks: [], preview: preview({ pendingInvoices: 2 }) } },
    });
    expect(await screen.findByText(/onaylanmamış 2 fatura/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Dönemi kilitle' })).toBeDisabled();
  });

  it('denetim eşikleri kaydedilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/finans/kdv-raporlari?sekme=beyanname', {
      ...signedIn,
      routes: { ...base(), 'GET /finance/vat-locks': { cadence: 'MONTHLY', canManage: true, locks: [], preview: preview() }, 'PUT /finance/control-settings': settings },
    });
    const field = await screen.findByLabelText('Fiyat sapması eşiği (%)');
    await user.clear(field);
    await user.type(field, '25');
    await user.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/finance/control-settings')).toHaveLength(1));
    expect(api.find('PUT', '/finance/control-settings')[0].body).toMatchObject({ businessId: BUSINESS_ID, priceDeviationPct: 25, vatCadence: 'MONTHLY' });
  });

  it('dönem seçenekleri aylık ve üç aylık üretilir', () => {
    const today = new Date(2026, 11, 21);
    expect(vatPeriodOptions('MONTHLY', today)[0].value).toBe('2026-11');
    expect(vatPeriodOptions('QUARTERLY', today)[0].value).toBe('2026-07');
  });
});

describe('eşleşme önerisi toplu kabul', () => {
  it('seçilen önerileri tek istekle kaydeder; kullanılmayan eşleşmeler için uyarı verir', async () => {
    const user = userEvent.setup();
    const suggestion = { productId: 'p-seker', productName: 'Şeker', productCode: 'STK-0004', unitId: 'u-kg', unitName: 'Kilogram' };
    const { api } = renderApp('/panel/finans/fatura-eslesmeleri?gorunum=eslenmemis', {
      ...signedIn,
      routes: {
        ...base(),
        'GET /stock/warehouses': { branches: [], items: [] },
        'GET /finance/line-matches': { total: 0, unused: 0, unusedDays: 90, items: [] },
        'GET /finance/line-matches/unmatched': {
          total: 2,
          items: [
            { name: 'Şeker 5 kg', supplierTaxId: '4810058590', supplierName: 'Toptancı Ahmet', barcode: null, code: null, count: 3, lastDate: '2026-12-10', suggestion },
            { name: 'Bilinmeyen', supplierTaxId: '4810058590', supplierName: 'Toptancı Ahmet', barcode: null, code: null, count: 1, lastDate: '2026-12-10', suggestion: null },
          ],
        },
        'POST /finance/line-matches/accept-suggestions': { created: 1, skipped: [] },
      },
    });
    const accept = await screen.findByRole('button', { name: /Seçili önerileri kabul et/ });
    expect(accept).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: 'Şeker 5 kg önerisini seç' }));
    expect(screen.queryByRole('checkbox', { name: 'Bilinmeyen önerisini seç' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Seçili önerileri kabul et (1)' }));
    await waitFor(() => expect(api.find('POST', '/finance/line-matches/accept-suggestions')).toHaveLength(1));
    expect(api.find('POST', '/finance/line-matches/accept-suggestions')[0].body).toEqual({ businessId: BUSINESS_ID, items: [{ name: 'Şeker 5 kg', supplierTaxId: '4810058590', barcode: null, code: null }] });
    expect(await screen.findByText(/1 eşleşme kaydedildi/)).toBeInTheDocument();
  });

  it('kullanılmayan eşleşmeleri listeleyip toplu arşivler', async () => {
    const user = userEvent.setup();
    const match = { id: 'm1', businessId: BUSINESS_ID, supplierTaxId: null, supplierName: null, lineText: 'eski un', barcode: null, supplierCode: null, productId: 'p1', productName: 'Un', productCode: 'STK-1', productArchived: false, unitId: 'u1', unitName: 'Kilogram', multiplier: 1, source: 'MANUAL', useCount: 0, lastUsedAt: null, archivedAt: null, createdByName: null, updatedAt: '2026-01-01T00:00:00Z', unused: true };
    const { api } = renderApp('/panel/finans/fatura-eslesmeleri?kullanilmayan=1', {
      ...signedIn,
      routes: {
        ...base(),
        'GET /stock/warehouses': { branches: [], items: [] },
        'GET /finance/line-matches': { total: 1, unused: 1, unusedDays: 90, items: [match] },
        'GET /finance/line-matches/unmatched': { total: 0, items: [] },
        'POST /finance/line-matches/archive-unused': { archived: 1 },
      },
    });
    expect(await screen.findByText('Kullanılmıyor')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Listelenenleri arşivle (1)' }));
    await waitFor(() => expect(api.find('POST', '/finance/line-matches/archive-unused')).toHaveLength(1));
    expect(api.find('POST', '/finance/line-matches/archive-unused')[0].body).toEqual({ businessId: BUSINESS_ID, ids: ['m1'] });
    expect(api.find('GET', '/finance/line-matches').some((r) => r.query.get('unused') === 'true')).toBe(true);
  });
});

describe('fatura itirazı cevap sayfası', () => {
  const dispute = { businessName: 'Yılmaz Kafe', partyName: 'Toptancı Ahmet', documentNo: 'ABC2026000001', documentDate: '2026-12-01', invoiceTotal: 120000, amount: 20000, reason: 'Eksik teslim', reply: null, replyNote: null, repliedAt: null, answerable: true, closedReason: null };

  it('oturumsuz açılır; kabul etmeme açıklama ister ve cevap gönderilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/itiraz/tok123', {
      routes: { 'GET /public/itiraz/tok123': dispute, 'POST /public/itiraz/tok123/answer': { ...dispute, reply: 'REJECTED', replyNote: 'Tam teslim edildi', answerable: false } },
    });
    expect(await screen.findByText(/Eksik teslim/)).toBeInTheDocument();
    await user.click(screen.getByLabelText('Kabul etmiyoruz'));
    await user.type(screen.getByLabelText(/Adınız soyadınız/), 'Ahmet Yıldız');
    const send = screen.getByRole('button', { name: 'Cevabı gönder' });
    expect(send).toBeDisabled();
    await user.type(screen.getByLabelText(/Açıklama/), 'Tam teslim edildi');
    await user.click(send);
    await waitFor(() => expect(api.find('POST', '/public/itiraz/tok123/answer')).toHaveLength(1));
    expect(api.find('POST', '/public/itiraz/tok123/answer')[0].body).toEqual({ reply: 'REJECTED', name: 'Ahmet Yıldız', note: 'Tam teslim edildi' });
  });
});

describe('k4-muhasebe B13: borçluya vade hatırlatması', () => {
  it('kanal anahtarları varsayılan kapalıdır, açılıp kaydedilir; gönderim geçmişi görünür', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/finans/kdv-raporlari?sekme=beyanname', {
      ...signedIn,
      routes: {
        ...base(),
        'GET /finance/vat-locks': { cadence: 'MONTHLY', canManage: true, locks: [], preview: preview() },
        'PUT /finance/control-settings': { ...settings, dueReminderEmail: true, dueReminderSms: false },
        'GET /finance/due-reminder-sends': {
          items: [
            { id: 's1', partyId: 'p1', partyName: 'Müşteri Ayşe', kind: 'PROMISE', dueDate: '2026-12-20', channel: 'EMAIL', recipient: 'ayse@example.com', amount: 150000, status: 'SENT', error: null, createdAt: '2026-12-20T06:00:00Z', sentAt: '2026-12-20T06:00:01Z' },
            { id: 's2', partyId: 'p1', partyName: 'Müşteri Ayşe', kind: 'PROMISE', dueDate: '2026-12-20', channel: 'SMS', recipient: '90532*****67', amount: 150000, status: 'FAILED', error: 'SMS gönderimi kapalı.', createdAt: '2026-12-20T06:00:00Z', sentAt: null },
          ],
        },
      },
    });
    const email = await screen.findByRole('switch', { name: 'E-postayla gönder' });
    const sms = screen.getByRole('switch', { name: 'SMS ile gönder' });
    expect(email).not.toBeChecked();
    expect(sms).not.toBeChecked();
    await user.click(email);
    await user.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/finance/control-settings')).toHaveLength(1));
    expect(api.find('PUT', '/finance/control-settings')[0].body).toMatchObject({ businessId: BUSINESS_ID, dueReminderEmail: true, dueReminderSms: false });

    const table = await screen.findByRole('table', { name: 'Vade hatırlatması gönderim geçmişi' });
    expect(table).toHaveTextContent('ayse@example.com');
    expect(table).toHaveTextContent('Gönderildi');
    expect(table).toHaveTextContent('Gönderilemedi');
  });
});
