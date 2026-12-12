import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { SalesSource, SalesSummary } from '../../api/types';
import { fmtChange, fmtMoney } from '../../lib/format';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { defaultSalesFilters, salesQuery, salesRangeError } from './SalesPage';
import { initialMapping, missingFields, pushEndpoint } from './SalesSourcesPage';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

const totals = (net: number, receipts: number) => ({ gross: net, returns: 0, net, receipts, avgBasket: receipts ? Math.round(net / receipts) : 0, discount: 0, cancelledCount: 0, cancelledTotal: 0, returnCount: 0 });

function summary(): SalesSummary {
  return {
    period: { from: '2026-11-12', to: '2026-12-11', timeZone: 'Europe/Istanbul' },
    totals: { ...totals(1_250_000, 100), returns: 5_000, gross: 1_255_000, cancelledCount: 2, cancelledTotal: 9_000 },
    compare: { kind: 'previous', from: '2026-10-13', to: '2026-11-11', totals: totals(1_000_000, 90), change: { net: 25, gross: 25.5, receipts: 11.1, avgBasket: 12.5 } },
    branches: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', ...totals(1_250_000, 100), previousNet: 1_000_000, change: 25 }],
    businesses: [{ businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', ...totals(1_250_000, 100), previousNet: 1_000_000, change: 25 }],
    days: [{ day: '2026-12-10', net: 30_000, receipts: 3 }, { day: '2026-12-11', net: 50_000, receipts: 4 }],
    hours: Array.from({ length: 24 }, (_, hour) => ({ hour, net: hour === 9 ? 30_000 : 0, receipts: hour === 9 ? 3 : 0 })),
    payments: [{ method: 'CARD', label: 'Kart', amount: 1_000_000, count: 80, share: 80 }],
    products: [{ name: 'Latte', code: null, category: 'Kahve', quantity: 120, revenue: 900_000, receipts: 90 }],
    categories: [{ category: 'Kahve', quantity: 120, revenue: 900_000 }],
  };
}

const source = (over: Partial<SalesSource> = {}): SalesSource => ({
  id: 'src-1', name: 'Kasa raporu', kind: 'FILE', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', branchId: BRANCH_ID, branchName: 'Kadıköy',
  mapping: null, salesCount: 0, lastImport: null, apiKeys: [], createdAt: '2026-12-01T00:00:00Z', ...over,
});

describe('satış yardımcıları', () => {
  it('sorgu, tarih aralığı ve biçimler', () => {
    const f = { ...defaultSalesFilters(new Date(2026, 11, 11)), businessId: 'b1', branchId: 's1' };
    expect(f.from).toBe('2026-11-12');
    expect(salesQuery(f, { table: 'days' })).toBe('from=2026-11-12&to=2026-12-11&branchId=s1&table=days');
    expect(salesQuery({ ...f, branchId: '' })).toBe('from=2026-11-12&to=2026-12-11&businessId=b1');
    expect(salesRangeError({ ...f, from: '2026-12-12' })).toMatch(/sonra olamaz/);
    expect(fmtMoney(123456)).toMatch(/1\.234,56/);
    expect(fmtChange(12.5)).toBe('+%12,5');
    expect(fmtChange(-3)).toBe('-%3');
    expect(fmtChange(null)).toBe('–');
  });

  it('eşleme: kayıtlı eşleme dosyaya uyuyorsa o, uymuyorsa tahmin', () => {
    const table = [['Fiş No', 'Tarih', 'Toplam'], ['1', '11.12.2026', '12.50']];
    const saved = { rowMode: 'RECEIPT' as const, columns: { externalId: 'Fiş No', date: 'Tarih', total: 'Toplam' }, dateOrder: 'DMY' as const, decimalSeparator: ',' as const };
    expect(initialMapping(saved, table)).toEqual(saved);
    const guessed = initialMapping({ ...saved, columns: { externalId: 'Adisyon' } }, table);
    expect(guessed.columns).toEqual({ externalId: 'Fiş No', date: 'Tarih', total: 'Toplam' });
    expect(guessed.decimalSeparator).toBe('.');
    expect(missingFields(guessed, true)).toEqual([]);
    expect(missingFields(guessed, false)).toEqual(['Şube']);
    expect(missingFields({ ...guessed, rowMode: 'ITEM' }, true)).toEqual(['Ürün adı', 'Satır tutarı ya da Birim fiyat']);
    expect(pushEndpoint('https://panel.ornek.com')).toBe('https://panel.ornek.com/api/integrations/sales');
  });
});

describe('satışlar sayfası', () => {
  it('yetkisi olmayan panele döner, menüde görmez', async () => {
    const access = ownerAccess();
    access.role.isOwner = false;
    delete access.permissions.SALES_VIEW;
    delete access.permissions.SALES_MANAGE;
    renderApp('/panel/satislar', { ...signedIn, routes: signedInRoutes(access) });
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/panel$/));
    expect(screen.queryByRole('link', { name: /Satışlar/ })).not.toBeInTheDocument();
  });

  it('özet, şube tablosu, sekmeler ve CSV', async () => {
    const { api } = renderApp('/panel/satislar', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /sales/summary': summary(),
        'GET /sales': { total: 1, rows: [{ id: 's1', externalId: 'A-9', receiptNo: '9', branchId: BRANCH_ID, branchName: 'Kadıköy', soldAt: '2026-12-11T10:00:00Z', type: 'SALE', status: 'CANCELLED', total: 4500, discountTotal: 0, cancelledAt: null, itemCount: 0, payments: [] }] },
        'GET /sales/export': 'x',
      },
    });
    expect(await screen.findByText('Net ciro')).toBeInTheDocument();
    expect(screen.getAllByText(/12\.500,00/).length).toBeGreaterThan(0);
    expect(screen.getAllByText('+%25').length).toBeGreaterThan(0);
    expect(screen.getByRole('region', { name: 'Net ciro' })).toHaveTextContent('önceki döneme göre');
    expect(screen.getByText('Günlere göre net ciro')).toBeInTheDocument();
    await userEvent.hover(screen.getByTestId('bar-2026-12-11'));
    expect(screen.getByRole('tooltip')).toHaveTextContent('₺500,00 · 4 fiş');
    expect(screen.getByRole('cell', { name: 'Kadıköy' })).toBeInTheDocument();
    expect(api.find('GET', '/sales/summary')[0].query.get('compare')).toBe('previous');

    await userEvent.click(screen.getByRole('tab', { name: 'Ürünler' }));
    expect(screen.getByRole('cell', { name: 'Latte' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Saatler' }));
    expect(screen.getByRole('cell', { name: '09:00–10:00' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'CSV indir' }));
    await waitFor(() => expect(api.find('GET', '/sales/export')[0].query.get('table')).toBe('hours'));

    await userEvent.click(screen.getByRole('tab', { name: 'İptal ve iade' }));
    expect(await screen.findByRole('cell', { name: '9' })).toBeInTheDocument();
    expect(api.find('GET', '/sales')[0].query.get('kind')).toBe('CANCELLED');
    expect(screen.getByRole('button', { name: 'CSV indir' })).toBeDisabled();
  });

  it('satış yoksa kaynak sayfasına yönlendirir', async () => {
    const empty = { ...summary(), totals: totals(0, 0), compare: null, branches: [], businesses: [], payments: [], products: [], categories: [] };
    renderApp('/panel/satislar', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /sales/summary': empty } });
    expect(await screen.findByRole('link', { name: 'Satış kaynakları' })).toHaveAttribute('href', '/panel/satis-kaynaklari');
  });
});

describe('satış kaynakları', () => {
  it('dosya yükler: eşleme, ön izleme ve kayıt', async () => {
    const csv = 'Fiş No;Tarih;Saat;Toplam;Ödeme\n1001;11.12.2026;09:15;150,50;Kart\n1002;11.12.2026;10:00;80;Nakit\n';
    const file = new File([csv], 'kasa.csv', { type: 'text/csv' });
    const preview = {
      mapping: {}, rowCount: 2, receiptCount: 2, newCount: 2, duplicateCount: 0, errorCount: 0, errors: [], firstSoldAt: '2026-12-11T06:15:00Z', lastSoldAt: '2026-12-11T07:00:00Z',
      netTotal: 23050, cancelledCount: 0, returnCount: 0,
      sample: [{ row: 2, externalId: '1001', branchName: 'Kadıköy', soldAt: '2026-12-11T06:15:00Z', type: 'SALE', status: 'COMPLETED', total: 15050, itemCount: 0, payment: 'Kart', paymentMethod: 'CARD', duplicate: false }],
    };
    const { api } = renderApp('/panel/satis-kaynaklari', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /sales-sources': [source()],
        'POST /sales-sources/src-1/preview': preview,
        'POST /sales-sources/src-1/imports': { ...preview, importId: 'imp-1', createdCount: 2 },
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Dosya yükle' }));
    await userEvent.upload(screen.getByTestId('file-input'), file);
    expect(await screen.findByText(/kasa\.csv: 2 satır/)).toBeInTheDocument();
    expect(screen.getByLabelText('Fiş / adisyon no')).toHaveTextContent('Fiş No');

    await userEvent.click(screen.getByRole('button', { name: 'Ön izle' }));
    const sent = api.find('POST', '/sales-sources/src-1/preview')[0].body;
    expect(sent.fileName).toBe('kasa.csv');
    expect(sent.rows[1]).toEqual(['1001', '11.12.2026', '09:15', '150,50', 'Kart']);
    expect(sent.mapping.columns).toMatchObject({ externalId: 'Fiş No', date: 'Tarih', time: 'Saat', total: 'Toplam', payment: 'Ödeme' });
    expect(sent.mapping.decimalSeparator).toBe(',');

    expect(await screen.findByText('Yeni fiş')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '2 fişi kaydet' }));
    expect(await screen.findByText(/2 yeni fiş kaydedildi/)).toBeInTheDocument();
    expect(api.find('POST', '/sales-sources/src-1/imports')).toHaveLength(1);
  });

  it('eşleme hatasını gösterir, eksik alanda ön izlemeye izin vermez', async () => {
    renderApp('/panel/satis-kaynaklari', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /sales-sources': [source({ branchId: null, branchName: null })] },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Dosya yükle' }));
    await userEvent.upload(screen.getByTestId('file-input'), new File(['Kod;Tarih;Toplam\n1;11.12.2026;5\n'], 'a.csv'));
    expect(await screen.findByText(/Seçilmesi gereken: Fiş \/ adisyon no, Şube/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ön izle' })).toBeDisabled();
  });

  it('boş dosyayı reddeder', async () => {
    renderApp('/panel/satis-kaynaklari', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /sales-sources': [source()] } });
    await userEvent.click(await screen.findByRole('button', { name: 'Dosya yükle' }));
    await userEvent.upload(screen.getByTestId('file-input'), new File(['Fiş No;Tarih\n'], 'bos.csv'));
    expect(await screen.findByText(/veri yok/)).toBeInTheDocument();
  });

  it('yeni dosya kaynağı ekler', async () => {
    const { api } = renderApp('/panel/satis-kaynaklari', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /sales-sources': [], 'POST /sales-sources': (r: { body: unknown }) => reply(201, { id: 'n', ...(r.body as object) }) },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'İlk kaynağı ekle' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Ad/), 'Merkez kasa');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ekle' }));
    await waitFor(() => expect(api.find('POST', '/sales-sources')).toHaveLength(1));
    expect(api.find('POST', '/sales-sources')[0].body).toEqual({ businessId: BUSINESS_ID, name: 'Merkez kasa', kind: 'FILE' });
  });

  it('kasa anahtarı bir kez gösterilir, anahtar iptal edilir', async () => {
    const apiSource = source({ id: 'src-2', kind: 'API', branchId: null, branchName: null, apiKeys: [{ id: 'k1', name: 'Kasa 1', prefix: 'ikp_AbCdEf', branchId: BRANCH_ID, branchName: 'Kadıköy', lastUsedAt: null, createdAt: '2026-12-01T00:00:00Z' }] });
    const { api } = renderApp('/panel/satis-kaynaklari', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /sales-sources': [apiSource],
        'POST /sales-sources/src-2/keys': reply(201, { id: 'k2', name: 'Kadıköy kasa 2', prefix: 'ikp_Zz', branchId: BRANCH_ID, createdAt: '2026-12-11T00:00:00Z', key: 'ikp_GIZLI_ANAHTAR' }),
        'DELETE /sales-sources/src-2/keys/k1': { ok: true },
      },
    });
    expect(await screen.findByText('Kasa 1 · Kadıköy')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Anahtar oluştur' }));
    await userEvent.type(screen.getByLabelText('Anahtarın adı'), 'Kadıköy kasa 2');
    await userEvent.click(screen.getByRole('button', { name: 'Oluştur' }));
    expect(await screen.findByTestId('api-key')).toHaveValue('ikp_GIZLI_ANAHTAR');
    expect(api.find('POST', '/sales-sources/src-2/keys')[0].body).toEqual({ branchId: BRANCH_ID, name: 'Kadıköy kasa 2' });
    expect(screen.getByText(/integrations\/sales/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Kopyaladım, kapat' }));

    await userEvent.click(screen.getByRole('button', { name: 'İptal et' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'İptal et' }));
    await waitFor(() => expect(api.find('DELETE', '/sales-sources/src-2/keys/k1')).toHaveLength(1));
  });
});
