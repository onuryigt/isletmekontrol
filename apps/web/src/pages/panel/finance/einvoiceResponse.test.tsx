import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { EInvoiceSettings, Incoming, IncomingDetail } from '../../../lib/ebelge';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { remainingText, type ResponseFields } from './EInvoicePage';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const ID = '77777777-7777-4777-8777-777777777777';
const DAY = 86_400_000;

function access(keys = ['FINANCE_VIEW', 'FINANCE_MANAGE', 'INVOICE_CREATE', 'INVOICE_APPROVE']): MyAccess {
  const a = ownerAccess();
  const perms = Object.fromEntries(Object.keys(a.permissions).map((k) => [k, null]));
  return { ...a, permissions: { ...perms, ...Object.fromEntries(keys.map((k) => [k, 'ACCOUNT'])) }, modules: { FINANCE: true, STOCK: false } } as MyAccess;
}

const scope = {
  items: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canView: true, canCreate: true, canApprove: true, canDelete: true, canManage: true }],
  businesses: [{ id: BUSINESS_ID, name: 'Yılmaz Kafe', canManageDefinitions: true }],
};

const settings: EInvoiceSettings = {
  businessId: BUSINESS_ID,
  provider: 'NONE',
  providerAvailable: true,
  providers: [{ key: 'NONE', label: 'Entegratör yok (yalnızca XML yükleme)' }],
  username: null,
  hasSecret: false,
  secretHint: null,
  paymentMappings: [],
  paymentTypes: [{ key: 'CASH', label: 'Nakit' }],
  lastTestAt: null,
  lastTestOk: null,
  lastTestMessage: null,
  lastSyncAt: null,
  lastSyncMessage: null,
  updatedByName: null,
  updatedAt: null,
  canManage: false,
  readerEnabled: false,
};

type Row = Incoming & ResponseFields;

const row = (over: Partial<Row> = {}): Row => ({
  id: ID,
  businessId: BUSINESS_ID,
  source: 'UPLOAD',
  uuid: 'bbbbbbbb-0000-4000-8000-000000000001',
  documentNo: 'TOP2026000000007',
  issueDate: '2026-12-18',
  dueDate: null,
  profile: 'TICARIFATURA',
  typeCode: 'SATIS',
  senderTaxId: '4810058590',
  senderName: 'Toptan Gıda',
  currency: 'TRY',
  lineTotal: 100000,
  taxTotal: 20000,
  payableAmount: 120000,
  paymentMeans: null,
  paymentType: null,
  paymentTypeLabel: null,
  status: 'NEW',
  partyId: null,
  partyName: null,
  invoiceId: null,
  invoiceStatus: null,
  paymentId: null,
  convertedAt: null,
  convertedByName: null,
  ignoredAt: null,
  ignoredByName: null,
  lineCount: 1,
  receivedAt: '2026-12-18T09:00:00.000Z',
  responseStatus: 'NONE',
  respondedAt: null,
  respondedByName: null,
  responseNote: null,
  responseSent: false,
  responseSentAt: null,
  responseProvider: null,
  responseReference: null,
  responseError: null,
  responseApplicable: true,
  responseDeadline: '2026-12-26T09:00:00.000Z',
  responseRemainingMs: 3 * DAY + 4 * 3_600_000,
  acceptBlockedReason: null,
  rejectBlockedReason: null,
  revertBlockedReason: null,
  responseChannel: 'LOCAL',
  ...over,
});

const detailOf = (r: Row): IncomingDetail & ResponseFields => ({ ...r, hasXml: false, note: null, stockEnabled: false, supplier: null, lines: [] });
const list = (items: Row[]) => ({ total: items.length, counts: { NEW: items.length, CONVERTED: 0, IGNORED: 0 }, responseCounts: { NONE: 1, ACCEPTED: 0, REJECTED: 0, AWAITING: 1 }, items });

const routes = (a: MyAccess, items: Row[], extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(a),
  'GET /finance/ledger/scope': scope,
  'GET /finance/e-belge/settings': settings,
  'GET /finance/e-belge/incoming': list(items),
  'GET /finance/parties': { items: [], truncated: false, partialScope: false, cities: [], totals: { count: 0, payable: 0, receivable: 0, overduePayable: 0, overdueReceivable: 0 }, canCreate: true },
  ...extra,
});

describe('yanıt süresi metni', () => {
  it('gün, saat ve dakikayla; dolunca açıkça yazar', () => {
    expect(remainingText(null)).toBeNull();
    expect(remainingText(3 * DAY + 4 * 3_600_000)).toBe('3 gün 4 saat kaldı');
    expect(remainingText(2 * DAY)).toBe('2 gün kaldı');
    expect(remainingText(5 * 3_600_000)).toBe('5 saat kaldı');
    expect(remainingText(30_000)).toBe('1 dakika kaldı');
    expect(remainingText(-1)).toBe('Yanıt süresi doldu');
  });
});

describe('gelen e-faturaya kabul / ret', () => {
  it('satırda yanıt sütunu, kalan süre ve yanıt süzgeci; süzgeç sunucuya gider', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/finans/e-belge', { ...signedIn, routes: routes(access(), [row()]) });
    const table = await screen.findByRole('table', { name: 'Gelen e-Faturalar' });
    expect(within(table).getByRole('columnheader', { name: 'Yanıt' })).toBeInTheDocument();
    expect(within(table).getAllByText('3 gün 4 saat kaldı').length).toBeGreaterThan(0);
    expect(within(table).getByRole('button', { name: 'Toptan Gıda TOP2026000000007 e-Faturasını kabul et' })).toBeInTheDocument();
    expect(screen.getByText('Yanıt bekleyen')).toBeInTheDocument();
    await user.click(screen.getByRole('combobox', { name: 'Yanıt' }));
    await user.click(await screen.findByRole('option', { name: 'Reddedilen' }));
    await waitFor(() => expect(api.find('GET', '/finance/e-belge/incoming').some((c) => c.query.get('response') === 'REJECTED')).toBe(true));
  });

  it('ret gerekçe ister; onay penceresi gerekçeyi gönderir ve "iletilmedi" uyarısını gösterir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/finans/e-belge', {
      ...signedIn,
      routes: routes(access(), [row()], {
        [`POST /finance/e-belge/incoming/${ID}/respond`]: (r: FakeRequest) =>
          reply(201, { incoming: row({ responseStatus: 'REJECTED', responseNote: (r.body as { note: string }).note }), sent: false, message: "Entegratör bağlı değil: yanıt yalnız burada kaydedildi, GİB'e iletilmedi." }),
      }),
    });
    const table = await screen.findByRole('table', { name: 'Gelen e-Faturalar' });
    await user.click(within(table).getByRole('button', { name: 'Toptan Gıda TOP2026000000007 e-Faturasını reddet' }));
    const dialog = await screen.findByRole('dialog', { name: 'e-Faturayı reddet' });
    expect(within(dialog).getByText(/Entegratör bağlı değil: yanıt yalnız burada kaydedilir/)).toBeInTheDocument();
    const send = within(dialog).getByRole('button', { name: 'Reddet' });
    expect(send).toBeDisabled();
    await user.type(within(dialog).getByRole('textbox', { name: /Ret gerekçesi/ }), 'Fiyat yanlış');
    await user.click(send);
    await waitFor(() => expect(api.find('POST', `/finance/e-belge/incoming/${ID}/respond`)).toHaveLength(1));
    expect(api.find('POST', `/finance/e-belge/incoming/${ID}/respond`)[0].body).toEqual({ decision: 'REJECT', note: 'Fiyat yanlış' });
    expect(await within(dialog).findByText(/GİB'e iletilmedi/)).toBeInTheDocument();
  });

  it('kabul onay penceresinden gider; sunucu hatası pencerede görünür', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/finans/e-belge', {
      ...signedIn,
      routes: routes(access(), [row({ responseChannel: 'PROVIDER' })], {
        [`POST /finance/e-belge/incoming/${ID}/respond`]: reply(409, { statusCode: 409, code: 'EINVOICE_RESPONSE_BLOCKED', message: 'Yanıt süresi doldu.' }),
      }),
    });
    const table = await screen.findByRole('table', { name: 'Gelen e-Faturalar' });
    await user.click(within(table).getByRole('button', { name: /kabul et$/ }));
    const dialog = await screen.findByRole('dialog', { name: 'e-Faturayı kabul et' });
    expect(within(dialog).getByText(/GİB'e ulaşan kabul ya da ret geri alınamaz/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Kabul et' }));
    await waitFor(() => expect(api.find('POST', `/finance/e-belge/incoming/${ID}/respond`)[0].body).toEqual({ decision: 'ACCEPT' }));
    expect(await within(dialog).findByText('Yanıt süresi doldu.')).toBeInTheDocument();
  });

  it('ayrıntıda reddedilen fatura aktarılamaz; yanıt geri alınabilir', async () => {
    const user = userEvent.setup();
    const rejected = row({ responseStatus: 'REJECTED', responseNote: 'Eksik teslim', respondedByName: 'Ayşe Yılmaz', respondedAt: '2026-12-19T10:00:00.000Z', responseRemainingMs: null });
    const { api } = renderApp(`/panel/finans/e-belge?belge=${ID}`, {
      ...signedIn,
      routes: routes(access(), [rejected], {
        [`GET /finance/e-belge/incoming/${ID}`]: detailOf(rejected),
        [`POST /finance/e-belge/incoming/${ID}/response/revert`]: reply(201, row()),
      }),
    });
    const dialog = await screen.findByRole('dialog', { name: 'Toptan Gıda · TOP2026000000007' });
    const section = await within(dialog).findByRole('region', { name: 'Kabul ya da ret yanıtı' });
    expect(within(section).getByText(/Ayşe Yılmaz reddetti/)).toBeInTheDocument();
    expect(within(section).getByText(/Gerekçe: Eksik teslim/)).toBeInTheDocument();
    expect(within(section).getByText(/GİB'e iletilmedi/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Alış faturasına aktar' })).not.toBeInTheDocument();
    expect(within(dialog).getByText(/alış faturasına aktarılamaz/)).toBeInTheDocument();
    await user.click(within(section).getByRole('button', { name: /yanıtını geri al/ }));
    const confirm = await screen.findByRole('dialog', { name: 'Yanıtı geri al' });
    await user.click(within(confirm).getByRole('button', { name: 'Yanıtı geri al' }));
    await waitFor(() => expect(api.find('POST', `/finance/e-belge/incoming/${ID}/response/revert`)).toHaveLength(1));
  });

  it('GİB\'e iletilen yanıtta geri alma yok, neden yazar; temel faturada düğme çıkmaz', async () => {
    const sent = row({ responseStatus: 'ACCEPTED', responseSent: true, responseReference: 'YNT-1', revertBlockedReason: "Yanıt entegratör üzerinden GİB'e iletildi. GİB'e ulaşan kabul ya da ret geri alınamaz." });
    const temel = row({ id: '88888888-8888-4888-8888-888888888888', documentNo: 'TML2026000000001', profile: 'TEMELFATURA', responseApplicable: false, responseDeadline: null, responseRemainingMs: null, acceptBlockedReason: 'Temel faturada kabul ya da ret yanıtı yoktur.', rejectBlockedReason: 'Temel faturada kabul ya da ret yanıtı yoktur.' });
    renderApp(`/panel/finans/e-belge?belge=${ID}`, {
      ...signedIn,
      routes: routes(access(), [sent, temel], { [`GET /finance/e-belge/incoming/${ID}`]: detailOf(sent) }),
    });
    const dialog = await screen.findByRole('dialog', { name: 'Toptan Gıda · TOP2026000000007' });
    const section = await within(dialog).findByRole('region', { name: 'Kabul ya da ret yanıtı' });
    expect(within(section).getByText(/geri alınamaz/)).toBeInTheDocument();
    expect(within(section).queryByRole('button', { name: /geri al/ })).not.toBeInTheDocument();
    // Ayrıntı penceresi açıkken liste erişilebilirlik ağacında gizlidir.
    const table = screen.getByRole('table', { name: 'Gelen e-Faturalar', hidden: true });
    expect(within(table).getAllByText('Yanıt verilmez').length).toBeGreaterThan(0);
    expect(within(table).queryByRole('button', { name: /TML2026000000001 e-Faturasını kabul et/, hidden: true })).not.toBeInTheDocument();
    expect(within(table).queryByRole('button', { name: /TOP2026000000007 e-Faturasını kabul et/, hidden: true })).not.toBeInTheDocument();
  });

  it('onay yetkisi olmayan kişi yanıt düğmelerini görmez', async () => {
    renderApp('/panel/finans/e-belge', { ...signedIn, routes: routes(access(['FINANCE_VIEW', 'INVOICE_CREATE']), [row()]) });
    const table = await screen.findByRole('table', { name: 'Gelen e-Faturalar' });
    expect(within(table).queryByRole('button', { name: /kabul et$/ })).not.toBeInTheDocument();
    expect(within(table).getAllByText('Yanıt yok').length).toBeGreaterThan(0);
  });
});
