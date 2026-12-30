/**
 * Rapor aboneliği (`docs/sozlesme/rapor-aboneligi.md`) ve raporun dosya
 * seçimleri (`docs/sozlesme/rapor-suzgec-sutun-pdf.md`).
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { savedReportParams, scheduleText } from '../../../lib/reportDelivery';
import { visibleColumns, withColumns } from '../../../lib/salesReports';
import { ACCOUNT_ID, BRANCH_ID, gate, ownerAccess, reply, type Route, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { regionChoices } from '../sales-reports/BranchFilters';

const signedIn = { token: 'oturum', accountId: ACCOUNT_ID };
const SUBS = '/panel/raporlar/dosyalar?sekme=abonelikler';
const REGION = 'aaaaaaaa-0000-4000-8000-0000000000a1';
const AREA = 'aaaaaaaa-0000-4000-8000-0000000000a2';
const OUT = 'aaaaaaaa-0000-4000-8000-0000000000b2';

const catalog = {
  sections: [{ key: 'totals', label: 'Ciro özeti', description: 'Net ciro' }, { key: 'stockCritical', label: 'Kritik stok', description: 'Azalan ürünler' }],
  weekdays: [{ value: 1, label: 'Pazartesi' }],
  defaultTimeZone: 'Europe/Istanbul',
  maxRecipients: 30,
  frequencies: ['DAILY', 'WEEKLY', 'MONTHLY'],
  reports: [{ slug: 'ledger', title: 'Gün defteri', group: 'Kayıtlar', description: '', filters: ['orderType'] }, { slug: 'sell-counts', title: 'Satış sayıları', group: 'Ürün', description: '', filters: [] }],
  reportFormats: ['csv', 'xlsx', 'pdf'],
  deliveryFiles: true,
  fileTtlDays: 35,
  mailEnabled: false,
};
const people = [
  { id: 'm-owner', name: 'Ayşe Yılmaz', email: 'ayse@ornek.com', role: 'Hesap Sahibi', canSeeSales: true, canSeeStock: true },
  { id: 'm-depo', name: 'Ali Depo', email: 'ali@ornek.com', role: 'Depo', canSeeSales: false, canSeeStock: true },
];
const sub = {
  id: 's1', name: 'Aylık defter', sections: [], frequency: 'MONTHLY', weekday: null, monthDay: 31, sendHour: 8, timeZone: 'Europe/Istanbul', scheduleLabel: 'Her ayın son günü 08:00',
  businessId: null, branchId: null, memberIds: ['m-owner'], emails: [], active: true, attachXlsx: true, report: { slug: 'ledger', title: 'Gün defteri', format: 'pdf', params: { orderType: 'DELIVERY' } },
  ownerUserId: 'u1', ownerName: 'Ayşe Yılmaz', nextRunAt: null, lastRunAt: null, lastStatus: null, editable: true,
};
const routes = (extra: Record<string, Route> = {}): Record<string, Route> => ({
  ...signedInRoutes(ownerAccess()), 'GET /report-subscriptions/catalog': catalog, 'GET /report-subscriptions/recipients': people, 'GET /report-subscriptions': [sub], 'GET /sales-reports/options': {}, ...extra,
});

let saved: string[];
beforeEach(() => {
  saved = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    if (this.download) saved.push(this.download);
  });
  Object.assign(URL, { createObjectURL: () => 'blob:rapor', revokeObjectURL: () => undefined });
});
afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(URL, 'createObjectURL');
  // revokeObjectURL kalır: indirme onu bir saniye sonra, test bittikten sonra da çağırabilir.
});

describe('abonelik penceresi', () => {
  it('yalnız rapor eklenen aylık abonelik kurulur; bölüm zorunlu değildir', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(SUBS, { ...signedIn, routes: routes({ 'GET /report-subscriptions': [], 'POST /report-subscriptions': reply(201, sub) }) });
    await user.click(await screen.findByRole('button', { name: 'Yeni abonelik' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/E-posta gönderimi kapalı/)).toBeInTheDocument();
    await user.click(await within(dialog).findByLabelText(/Ciro özeti/));
    await user.click(within(dialog).getByLabelText('İşletme kullanıcıları'));
    await user.click(await screen.findByRole('option', { name: /Ayşe Yılmaz/ }));
    // Varsayılan bölümlerin listede olmayanları da kalkınca içerik kalmaz.
    await user.click(within(dialog).getByLabelText('Dosya olarak eklenecek rapor'));
    await user.click(await screen.findByRole('option', { name: 'Gün defteri' }));
    await user.click(within(dialog).getByLabelText('Biçim'));
    await user.click(await screen.findByRole('option', { name: 'PDF' }));
    await user.click(within(dialog).getByLabelText('Sıklık'));
    await user.click(await screen.findByRole('option', { name: 'Aylık (önceki ay)' }));
    await user.click(within(dialog).getByLabelText('Ayın günü'));
    await user.click(await screen.findByRole('option', { name: 'Son gün' }));
    expect(within(dialog).getByText('Ay kısaysa son gün gönderilir.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/report-subscriptions')).toHaveLength(1));
    expect(api.find('POST', '/report-subscriptions')[0].body).toMatchObject({ frequency: 'MONTHLY', monthDay: 31, weekday: null, report: { slug: 'ledger', format: 'pdf', params: {} } });
  });

  it('kayıtlı süzgeç çipte görünür ve kaldırılır; rapor değişmediyse gönderilmez', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(SUBS, { ...signedIn, routes: routes({ 'PUT /report-subscriptions/s1': sub }) });
    expect(await screen.findByText(/Rapor: Gün defteri \(PDF\)/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Aylık defter aboneliğini düzenle' }));
    let dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Kaydet' })).toBeEnabled());
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/report-subscriptions/s1')).toHaveLength(1));
    expect(api.find('PUT', '/report-subscriptions/s1')[0].body).not.toHaveProperty('report');
    expect(api.find('PUT', '/report-subscriptions/s1')[0].body).toMatchObject({ monthDay: 31, sections: [] });

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(screen.getByRole('button', { name: 'Aylık defter aboneliğini düzenle' }));
    dialog = await screen.findByRole('dialog');
    const chip = (await within(dialog).findByText('Satış türü: DELIVERY')).closest('.MuiChip-root')!;
    await user.click(within(chip as HTMLElement).getByTestId('CancelIcon'));
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/report-subscriptions/s1')).toHaveLength(2));
    expect(api.find('PUT', '/report-subscriptions/s1')[1].body).toMatchObject({ report: { slug: 'ledger', format: 'pdf', params: {} } });
  });

  it('yalnız stok gören kişi ancak stok bölümü seçiliyken alıcı olur', async () => {
    const user = userEvent.setup({ delay: null });
    renderApp(SUBS, { ...signedIn, routes: routes() });
    await user.click(await screen.findByRole('button', { name: 'Yeni abonelik' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByLabelText('İşletme kullanıcıları'));
    expect(await screen.findByRole('option', { name: /Ali Depo.*satışları göremez/ })).toHaveAttribute('aria-disabled', 'true');
    await user.keyboard('{Escape}');
    await user.click(await within(dialog).findByLabelText(/Kritik stok/));
    await user.click(within(dialog).getByLabelText('İşletme kullanıcıları'));
    expect(await screen.findByRole('option', { name: /Ali Depo.*yalnız stok bölümlerini alır/ })).toHaveAttribute('aria-disabled', 'false');
  });

  it('eski sunucuda aylık gönderim ve rapor çıkmaz, alanları gönderilmez', async () => {
    const user = userEvent.setup({ delay: null });
    const { reports: _r, reportFormats: _f, mailEnabled: _m, ...old } = catalog;
    const { api } = renderApp(SUBS, { ...signedIn, routes: routes({ 'GET /report-subscriptions/catalog': old, 'GET /report-subscriptions': [], 'POST /report-subscriptions': reply(201, sub) }) });
    await user.click(await screen.findByRole('button', { name: 'Yeni abonelik' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByLabelText('İşletme kullanıcıları'));
    await user.click(await screen.findByRole('option', { name: /Ayşe Yılmaz/ }));
    expect(within(dialog).queryByLabelText('Dosya olarak eklenecek rapor')).toBeNull();
    await user.click(within(dialog).getByLabelText('Sıklık'));
    expect(screen.queryByRole('option', { name: /Aylık/ })).toBeNull();
    await user.click(await screen.findByRole('option', { name: 'Günlük (dünün özeti)' }));
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/report-subscriptions')).toHaveLength(1));
    for (const key of ['report', 'monthDay']) expect(api.find('POST', '/report-subscriptions')[0].body).not.toHaveProperty(key);
  });

  it('kayıt sürerken form kilitlenir', async () => {
    const user = userEvent.setup({ delay: null });
    const answer = gate(sub);
    renderApp(SUBS, { ...signedIn, routes: routes({ 'PUT /report-subscriptions/s1': answer.route }) });
    await user.click(await screen.findByRole('button', { name: 'Aylık defter aboneliğini düzenle' }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Kaydet' })).toBeEnabled());
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(dialog.querySelector('.MuiDialogContent-root')).toHaveAttribute('inert'));
    expect(within(dialog).getByRole('button', { name: 'Vazgeç' })).toBeDisabled();
    answer.open();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

const sent = { id: 'd1', createdAt: '2026-12-01T05:00:00Z', recipient: 'ayse@ornek.com', memberId: 'm-owner', status: 'SENT', error: null, subject: 'Aylık', isTest: false, periodFrom: '2026-11-01', periodTo: '2026-11-30' };
const attached = (over: object = {}) => ({ id: 'f1', fileName: 'satis-ledger.pdf', mime: 'application/pdf', sizeBytes: 5120, expiresAt: '2027-01-05T05:00:00Z', downloadable: true, ...over });

describe('gönderilen dosyalar', () => {
  it('teslim kaydından iner; belirsiz gönderim hata sayılmaz, hazırlanamayan gönderim adressizdir', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(SUBS, {
      ...signedIn,
      routes: routes({
        'GET /report-subscriptions/s1/deliveries': [
          { ...sent, files: [attached()] },
          { ...sent, id: 'd2', status: 'FAILED', uncertain: true, error: 'Gönderim yarıda kaldı.', files: [attached({ id: 'f2', fileName: 'gizli.csv', downloadable: false })] },
          { ...sent, id: 'd3', recipient: '-', status: 'FAILED', error: 'İki para birimi var.' },
        ],
        'GET /report-deliveries/files/f1/download': 'dosya',
      }),
    });
    await user.click(await screen.findByRole('button', { name: 'Teslim kaydı' }));
    const list = await screen.findByRole('list', { name: 'Teslim kaydı' });
    expect(within(list).getByText('Sonucu bilinmiyor')).toBeInTheDocument();
    expect(within(list).getAllByText('Hata')).toHaveLength(1);
    expect(within(list).getByText('Bütün alıcılar')).toBeInTheDocument();
    expect(within(list).getByRole('button', { name: 'gizli.csv dosyasını indir' })).toBeDisabled();
    await user.click(within(list).getByRole('button', { name: 'satis-ledger.pdf dosyasını indir' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(api.find('GET', '/report-deliveries/files/f1/download')).toHaveLength(1);
  });

  it('satış izni olmayan alıcı kendisine geleni açar; erişimi değiştiyse sunucunun nedeni görünür', async () => {
    const user = userEvent.setup({ delay: null });
    const access = ownerAccess();
    access.role = { ...access.role, isOwner: false, name: 'Depo' };
    access.permissions = { STOCK_VIEW: access.permissions.SALES_VIEW } as typeof access.permissions;
    renderApp('/panel/raporlar/gelen', {
      ...signedIn,
      routes: {
        ...signedInRoutes(access),
        'GET /report-deliveries/received': { ttlDays: 35, items: [{ id: 'd1', name: 'Stok özeti', subject: 'x', isTest: false, createdAt: '2026-12-01T05:00:00Z', periodFrom: '2026-11-01', periodTo: '2026-11-30', files: [attached()] }] },
        'GET /report-deliveries/files/f1/download': reply(403, { statusCode: 403, code: 'REPORT_ACCESS_CHANGED', message: 'Artık görme izniniz olmayan bilgiler içeriyor.' }),
      },
    });
    const list = await screen.findByRole('list', { name: 'Bana gelen raporlar' });
    expect(within(list).getByText('Stok özeti')).toBeInTheDocument();
    await user.click(within(list).getByRole('button', { name: 'satis-ledger.pdf dosyasını indir' }));
    expect(await within(list).findByText('Artık görme izniniz olmayan bilgiler içeriyor.')).toBeInTheDocument();
    expect(saved).toHaveLength(0);
  });
});

describe('rapor sayfası', () => {
  const entry = { slug: 'ledger', title: 'Gün defteri', group: 'Kayıtlar', description: '', filters: ['range', 'orderType'], exportFormats: ['csv', 'xlsx', 'pdf'] };
  const report = {
    ...entry, currency: 'TRY', count: 1, range: { fromDay: '2026-12-01', toDay: '2026-12-07' },
    columns: [{ key: 'branch', label: 'Şube', kind: 'text' }, { key: 'net', label: 'Net', kind: 'number' }, { key: 'pf_a,b', label: 'Getir, Yemek', kind: 'number' }],
    rows: [{ branch: 'Moda', net: 11, 'pf_a,b': 22 }], totals: { net: 11, 'pf_a,b': 22 },
    appliedUnits: { regions: ['Marmara'], formats: [], excluded: ['İzmir'] }, notes: ['Bölge: Marmara'],
  };
  const options = {
    staff: [], categories: [], devices: [], channels: [], tables: [], groups: [], methods: [],
    regions: [{ value: REGION, label: 'Marmara', parentId: null }, { value: AREA, label: 'Anadolu', parentId: REGION }], formats: [],
    branches: [{ value: BRANCH_ID, label: 'Moda', business: 'Kafe', archived: false }, { value: OUT, label: 'İzmir', business: 'Kafe', archived: false }],
  };
  const page = (search = '', e: object = entry) => ({
    user: userEvent.setup({ delay: null }),
    ...renderApp(`/panel/satis-raporlari/ledger?from=2026-12-01&to=2026-12-07${search}`, {
      ...signedIn,
      routes: routes({ 'GET /sales-reports': [e], 'GET /sales-reports/options': options, 'GET /sales-reports/ledger': report, 'GET /sales-reports/ledger/export': 'dosya', 'POST /report-files': reply(201, {}), 'POST /report-subscriptions': reply(201, sub) }),
    }),
  });

  it('bölge ve çıkarılan şube rapora gider; toplam satırı eksik olduğunu söyler', async () => {
    const { user, api } = page();
    await user.click(await screen.findByLabelText('Bölge'));
    await user.click(await screen.findByRole('option', { name: 'Anadolu · Marmara' }));
    await user.keyboard('{Escape}');
    await user.click(await screen.findByLabelText('Rapordan çıkar'));
    await user.click(await screen.findByRole('option', { name: 'İzmir' }));
    await waitFor(() => {
      const q = api.find('GET', '/sales-reports/ledger').at(-1)!.query;
      expect([q.get('regions'), q.get('excludeBranches')]).toEqual([AREA, OUT]);
    });
    expect(await screen.findByText('Toplam (çıkarılan şubeler hariç)')).toBeInTheDocument();
    expect(screen.getByText('Rapordan çıkarılan: İzmir')).toBeInTheDocument();
  });

  it('seçilen sütun tabloya, dosyaya ve aboneliğe uygulanır; rapor yeniden istenmez', async () => {
    const { user, api } = page(`&branchId=${BRANCH_ID}&orderType=DELIVERY`);
    await user.click(await screen.findByRole('button', { name: 'Sütunlar' }));
    const pick = await screen.findByRole('dialog', { name: 'Sütunları seçin' });
    expect(within(pick).getByLabelText('Şube')).toBeDisabled();
    await user.click(within(pick).getByLabelText('Net'));
    await user.click(within(pick).getByRole('button', { name: 'Uygula' }));
    await waitFor(() => expect(screen.queryByRole('columnheader', { name: 'Net' })).toBeNull());
    expect(screen.getByRole('columnheader', { name: 'Getir, Yemek' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sütunlar (2/3)' })).toBeInTheDocument();
    expect(api.find('GET', '/sales-reports/ledger')).toHaveLength(1);
    expect(screen.queryByLabelText('Rapordan çıkar')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'PDF indir' }));
    await waitFor(() => expect(api.find('GET', '/sales-reports/ledger/export')).toHaveLength(1));
    const q = api.find('GET', '/sales-reports/ledger/export')[0].query;
    expect([q.get('format'), q.get('columns')]).toEqual(['pdf', 'branch,pf_a%2Cb']);

    await user.click(screen.getByRole('button', { name: 'Düzenli gönder' }));
    const dialog = await screen.findByRole('dialog', { name: 'Yeni e-posta aboneliği' });
    expect(within(dialog).getByLabelText(/Abonelik adı/)).toHaveValue('Gün defteri');
    expect(await within(dialog).findByText(/2 sütun seçili/)).toBeInTheDocument();
    await user.click(within(dialog).getByLabelText('İşletme kullanıcıları'));
    await user.click(await screen.findByRole('option', { name: /Ayşe Yılmaz/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/report-subscriptions')).toHaveLength(1));
    expect(api.find('POST', '/report-subscriptions')[0].body).toMatchObject({ sections: [], businessId: null, branchId: BRANCH_ID, report: { slug: 'ledger', format: 'xlsx', params: { orderType: 'DELIVERY', columns: 'branch,pf_a%2Cb' } } });
    expect(await screen.findByText('Rapor aboneliği kuruldu.')).toBeInTheDocument();
  });

  it('sütun seçimi rapor menüden yeniden açılınca geri gelir; tümü seçilince unutulur', async () => {
    const first = page();
    await first.user.click(await screen.findByRole('button', { name: 'Sütunlar' }));
    await first.user.click(within(await screen.findByRole('dialog', { name: 'Sütunları seçin' })).getByLabelText('Net'));
    await first.user.click(screen.getByRole('button', { name: 'Uygula' }));
    await screen.findByRole('button', { name: 'Sütunlar (2/3)' });
    first.unmount();

    const second = page();
    expect(await screen.findByRole('button', { name: 'Sütunlar (2/3)' })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Net' })).toBeNull();
    // Dosya da ekrandaki sütunlarla iner; rapor yeniden istenmez.
    await second.user.click(screen.getByRole('button', { name: 'PDF indir' }));
    await waitFor(() => expect(second.api.find('GET', '/sales-reports/ledger/export')[0]?.query.get('columns')).toBe('branch,pf_a%2Cb'));
    expect(second.api.find('GET', '/sales-reports/ledger')).toHaveLength(1);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sütunlar (2/3)' })).toBeEnabled());
    await second.user.click(screen.getByRole('button', { name: 'Sütunlar (2/3)' }));
    await second.user.click(await screen.findByRole('button', { name: 'Tümünü seç' }));
    await second.user.click(screen.getByRole('button', { name: 'Uygula' }));
    expect(await screen.findByRole('columnheader', { name: 'Net' })).toBeInTheDocument();
    second.unmount();

    page();
    expect(await screen.findByRole('columnheader', { name: 'Net' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sütunlar' })).toBeInTheDocument();
  });

  it('adresteki sütun seçimi hatırlanandan önce gelir; raporda artık olmayan sütun istenmez', async () => {
    const key = () => Object.keys(localStorage).find((k) => k.startsWith('panel.rapor.sutun.'))!;
    const first = page();
    await first.user.click(await screen.findByRole('button', { name: 'Sütunlar' }));
    await first.user.click(within(await screen.findByRole('dialog', { name: 'Sütunları seçin' })).getByLabelText('Net'));
    await first.user.click(screen.getByRole('button', { name: 'Uygula' }));
    await screen.findByRole('button', { name: 'Sütunlar (2/3)' });
    first.unmount();

    const linked = page('&columns=branch,net');
    expect(await screen.findByRole('columnheader', { name: 'Net' })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Getir, Yemek' })).toBeNull();
    linked.unmount();

    localStorage.setItem(key(), 'branch,eski');
    page();
    expect(await screen.findByRole('columnheader', { name: 'Net' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sütunlar' })).toBeInTheDocument();
  });

  it('eski sunucuda yeni seçimlerin hiçbiri çıkmaz', async () => {
    const { exportFormats: _e, ...old } = entry;
    page('', old);
    expect(await screen.findByRole('button', { name: 'Excel' })).toBeInTheDocument();
    expect(await screen.findByRole('columnheader', { name: 'Net' })).toBeInTheDocument();
    for (const name of ['PDF indir', 'Sütunlar', 'Düzenli gönder']) expect(screen.queryByRole('button', { name })).toBeNull();
    expect(screen.queryByLabelText('Bölge')).toBeNull();
  });
});

it('yardımcılar: saklanan süzgeç, sütun ve bölge sırası', () => {
  expect(savedReportParams('ledger', { from: '2026-12-01', to: '2026-12-02', day: 'x', branchId: 'b', limit: '50', q: 'a', columns: 'net' })).toEqual({ q: 'a', columns: 'net' });
  // Personel tablosunun sütunları sıra numarasıdır, saklanmaz.
  expect(savedReportParams('staff-matrix', { columns: 'c_0', q: 'a' })).toEqual({ q: 'a' });
  const plan = { weekday: null, monthDay: null, sendHour: 8, scheduleLabel: '' };
  expect([scheduleText({ ...plan, frequency: 'WEEKLY', weekday: 1 }), scheduleText({ ...plan, frequency: 'WEEKLY', weekday: 7 }), scheduleText({ ...plan, frequency: 'MONTHLY', monthDay: 5 }), scheduleText({ ...plan, frequency: 'MONTHLY', monthDay: 31 })]).toEqual(['Her Pazartesi 08:00', 'Her Pazar 08:00', 'Her ayın 5. günü 08:00', 'Her ayın son günü 08:00']);
  const cols = ['a', 'b', 'c'].map((key) => ({ key, label: key, kind: 'text' as const }));
  expect(visibleColumns(cols, 'c,yok').map((c) => c.key)).toEqual(['a', 'c']);
  expect(visibleColumns(cols, null)).toBe(cols);
  expect(withColumns('q=a', null)).toBe('q=a');
  expect(regionChoices([{ value: '2', label: 'Alan', parentId: '1' }, { value: '3', label: 'Yetim', parentId: '9' }, { value: '1', label: 'Bölge', parentId: null }]).map((r) => [r.label, r.note])).toEqual([['Yetim', undefined], ['Bölge', undefined], ['Alan', 'Bölge']]);
});
