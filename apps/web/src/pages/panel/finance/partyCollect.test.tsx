/** Panelden veresiye tahsilatı: docs/sozlesme/cari-adisyon-secimi.md §7 */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { type OpenTicket, spread } from '../../../lib/accountCollection';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, gate, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const BASE = `/pos-admin/branches/${BRANCH_ID}/accounts`;
const ticket = (id: string, no: number | null, due: number, over: Partial<OpenTicket> = {}): OpenTicket => ({
  id, ticketId: id, ticketNumber: no, at: '2026-12-01T10:00:00Z', amount: due, paid: 0, remaining: due, due, status: 'OPEN', dueAt: null, overdue: false, overdueDays: 0, ...over,
});
const sheet = (over: object = {}) => ({
  items: [ticket('e1', 41, 30_000, { overdue: true, overdueDays: 4 }), ticket('e2', 42, 20_000)],
  truncated: false,
  totals: { remaining: 50_000, unmatched: 0, advance: 0, balance: -50_000, due: 50_000 },
  methods: [{ key: 'EFT', label: 'EFT / havale' }, { key: 'OTHER', label: 'Diğer' }],
  canDiscount: true,
  canReverseCollection: true,
  ...over,
});
const card = {
  id: 'p1', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', name: 'Komşu Ofis', isSupplier: false, isCustomer: true, contactName: null, phone: null, fax: null, email: null, address: null, city: null,
  taxOffice: null, taxId: null, iban: null, paymentTermDays: null, note: null, archived: false, createdByName: null, createdAt: '2026-12-01T09:00:00Z', tags: [], payable: 0, receivable: 0, overduePayable: 0,
  overdueReceivable: 0, overdueCount: 0, lastDocumentDate: null, canManage: true, posAccount: true, partialScope: false, today: '2026-12-13', counts: [], unapproved: { count: 0, amount: 0 }, lastPayment: null,
  recurringCosts: [], directExpenses: { count: 0, amount: 0 }, pos: { enabled: true, balance: -50_000, remainingLimit: null, overdue: false, overdueAmount: 0, lastEntryAt: null, entryCount: 2 },
};
const statement = (rows: object[] = []) => ({
  party: { id: 'p1', name: 'Komşu Ofis', isSupplier: false, isCustomer: true, businessName: 'Yılmaz Kafe' }, side: 'RECEIVABLE', sideLabel: 'Müşteri hesabı', from: null, to: null, opening: 0, debit: 0, credit: 0, closing: 0,
  rows: [], truncated: false, unapproved: { count: 0, amount: 0 }, pos: { opening: 0, debit: 0, credit: 0, closing: -50_000, rows },
});
const scopeRow = { branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canView: true, canCreate: true, canApprove: true, canDelete: true, canManage: true };

function open(routes: Record<string, unknown> = {}, url = '/panel/finans/cariler/p1?sekme=tahsilat', manage = true) {
  const a = ownerAccess();
  const access = { ...a, permissions: { ...a.permissions, FINANCE_VIEW: 'ACCOUNT', FINANCE_MANAGE: 'ACCOUNT', ...(manage ? { POS_ACCOUNT_MANAGE: 'ACCOUNT' } : {}) }, modules: { FINANCE: true, POS: true } } as unknown as MyAccess;
  const all = {
    ...signedInRoutes(access),
      'GET /finance/ledger/scope': { items: [scopeRow], businesses: [{ id: BUSINESS_ID, name: 'Yılmaz Kafe', canManageDefinitions: true }] },
      'GET /finance/tags': { canManage: true, items: [] },
      'GET /finance/invoices': { today: '2026-12-13', items: [], truncated: false, totals: { count: 0, open: 0, byKind: [] }, canCreate: true, canApprove: true },
      'GET /finance/parties/p1': card,
      'GET /finance/parties/p1/statement': statement(),
      [`GET ${BASE}/p1/open-tickets`]: sheet(),
      ...routes,
  } as Record<string, unknown>;
  return { ...renderApp(url, { token: 'tok', accountId: ACCOUNT_ID, routes: all }), routes: all };
}
const pick = (no: number) => screen.findByRole('checkbox', { name: new RegExp(`^#${no} seç`) });
const amount = () => screen.getByRole('textbox', { name: /^Tutar/ });
const collect = () => screen.getByRole('button', { name: 'Tahsil et' });
const done = (over: object = {}) => ({ net: 40_000, entry: { id: 'x' }, matching: { advance: 0, tickets: [{ id: 'e2', ticketNumber: 42, amount: 20_000, remaining: 0, closed: true }, { id: 'e1', ticketNumber: 41, amount: 20_000, remaining: 10_000, closed: false }] }, ...over });

describe('panelden veresiye tahsilatı', () => {
  it('para seçim sırasıyla dağılır, sığmayan tutar reddedilir', () => {
    const rows = [ticket('b', 2, 200), ticket('a', 1, 300, { remaining: 350 })];
    expect(spread(rows, 250)).toEqual([{ id: 'b', amount: 200, remaining: 200 }, { id: 'a', amount: 50, remaining: 350 }]);
    expect(spread(rows, 501)).toBeNull();
  });

  it('adisyon seçilir, bir kısmı kapatılır, sonuç adisyon adisyon yazılır', async () => {
    const user = userEvent.setup();
    const { api, routes } = open({ [`POST ${BASE}/p1/collect`]: done() });
    await user.click(await pick(42));
    await user.click(await pick(41));
    expect(screen.getByText('2 adisyon seçildi: ₺500,00')).toBeInTheDocument();
    await user.clear(amount());
    await user.type(amount(), '400');
    expect(screen.getByText(/Bu tahsilattan ₺200,00/)).toBeInTheDocument();
    await user.click(collect());
    expect(await screen.findByText(/₺400,00 tahsil edildi · #42 kapandı · #41: ₺100,00 kaldı/)).toBeInTheDocument();
    const [sent, ...rest] = api.find('POST', `${BASE}/p1/collect`);
    expect(rest).toHaveLength(0);
    expect(sent.body).toEqual({ clientRequestId: expect.any(String), amount: 40_000, method: 'EFT', expectedBalance: -50_000, tickets: [{ id: 'e2', amount: 20_000, remaining: 20_000 }, { id: 'e1', amount: 20_000, remaining: 30_000 }] });
    expect(await pick(42)).not.toBeChecked();
    routes[`POST ${BASE}/p1/collect`] = reply(502, { message: 'Ağ hatası' }); // i18n-ignore: test verisi
    await user.click(await pick(42));
    await user.click(collect());
    expect(await screen.findByText(/tahsilatın sonucu bilinmiyor/)).toBeInTheDocument();
    expect(screen.queryByText(/tahsil edildi/)).toBeNull();
  });

  it('seçilenden fazlası, borçtan fazlası ve büyük indirim durdurulur', async () => {
    const user = userEvent.setup();
    const { api } = open({ [`POST ${BASE}/p1/collect`]: done() });
    await user.click(await pick(42));
    await user.clear(amount());
    await user.type(amount(), '250');
    expect(screen.getByText(/Tutar seçilen adisyonlardan fazla/)).toBeInTheDocument();
    expect(collect()).toBeDisabled();
    await user.click(await pick(42));
    await user.type(amount(), '600');
    expect(collect()).toBeDisabled();
    await user.type(screen.getByRole('textbox', { name: /^İndirim/ }), '10');
    expect(screen.getByText('İndirimli tahsilat borcu aşamaz.')).toBeInTheDocument();
    await user.clear(screen.getByRole('textbox', { name: /^İndirim/ }));
    await user.click(screen.getByRole('checkbox', { name: /₺100,00 avans olarak kalsın/ }));
    await user.click(collect());
    await waitFor(() => expect(api.find('POST', `${BASE}/p1/collect`)).toHaveLength(1));
    expect(api.find('POST', `${BASE}/p1/collect`)[0].body).toMatchObject({ amount: 60_000, tickets: [] });
  });

  it('borcun tamamı not yazılınca silinir; eski sunucuda kapalıdır, sıfır tahsilat listeden geri alınır', async () => {
    const user = userEvent.setup();
    const zero = { id: 'c9', date: '2026-12-10', createdAt: '2026-12-10T10:00:00Z', kind: 'COLLECTION', kindLabel: 'Tahsilat', methodLabel: 'EFT / havale', ticketNumber: null, saleId: null, branchName: 'Kadıköy', note: 'Uzlaşıldı', byName: 'Ayşe', debit: 0, credit: 0, reversed: false, balance: 0 };
    const { api } = open({ [`GET ${BASE}/p1/open-tickets`]: sheet({ fullDiscount: true }), [`POST ${BASE}/p1/collect`]: done({ net: 0, matching: undefined }), 'GET /finance/parties/p1/statement': statement([zero]) });
    await user.click(await pick(42));
    await user.type(screen.getByRole('textbox', { name: /^İndirim/ }), '200');
    expect(screen.getByText('Para alınmaz, borcun bu kısmı silinir. Nedenini nota yazın.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Borcu sil' })).toBeDisabled();
    await user.type(screen.getByRole('textbox', { name: /^Not/ }), 'Uzlaşıldı');
    await user.click(screen.getByRole('button', { name: 'Borcu sil' }));
    expect(await screen.findByText('Borç silindi, para alınmadı.')).toBeInTheDocument();
    expect(api.find('POST', `${BASE}/p1/collect`)[0].body).toMatchObject({ amount: 20_000, discount: 20_000, note: 'Uzlaşıldı' });
    expect(within(screen.getByRole('list', { name: 'Son tahsilatlar' })).getByRole('button', { name: 'Silinen borcu geri al' })).toBeInTheDocument();
  });

  it('eski sunucuda indirim tutardan küçük olmalıdır', async () => {
    const user = userEvent.setup();
    open();
    await user.click(await pick(42));
    await user.type(screen.getByRole('textbox', { name: /^İndirim/ }), '200');
    expect(screen.getByText('İndirim tutardan küçük olmalı.')).toBeInTheDocument();
    expect(collect()).toBeDisabled();
  });

  it('çift dokunuş tek istek gönderir; geciken yanıtta form kilitlidir', async () => {
    const slow = gate(done());
    const { api } = open({ [`POST ${BASE}/p1/collect`]: slow.route });
    fireEvent.click(await pick(42));
    const button = collect();
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(amount()).toBeDisabled());
    expect(api.find('POST', `${BASE}/p1/collect`)).toHaveLength(1);
    slow.open();
    expect(await screen.findByText(/tahsil edildi/)).toBeInTheDocument();
  });

  it('yanıt kaybolursa önce sonuç sorulur; kayıt yoksa aynı kimlikle yeniden gider', async () => {
    const user = userEvent.setup();
    let tries = 0;
    const routes: Record<string, unknown> = {};
    // Kimlik gönderim anında üretilir; sorgu yolu ilk istekten öğrenilir.
    routes[`POST ${BASE}/p1/collect`] = (r: FakeRequest) => {
      const id = (r.body as { clientRequestId: string }).clientRequestId;
      live[`GET ${BASE}/requests/${id}`] = { recorded: false };
      return ++tries === 1 ? reply(502, { message: 'Ağ hatası' }) : done(); // i18n-ignore: test verisi
    };
    const { api, routes: live } = open(routes);
    await user.click(await pick(42));
    await user.click(collect());
    expect(await screen.findByText(/tahsilatın sonucu bilinmiyor/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Tahsil et' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Yeniden gönder' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Sonucu kontrol et' }));
    await user.click(await screen.findByRole('button', { name: 'Yeniden gönder' }));
    expect(await screen.findByText(/tahsil edildi/)).toBeInTheDocument();
    const [first, second] = api.find('POST', `${BASE}/p1/collect`);
    expect(second.body).toEqual(first.body);
  });

  it('borç silme arkada kaydolup yanıtı kaybolursa yenilenen borç yanlış uyarı göstermez', async () => {
    const user = userEvent.setup();
    const { routes } = open({ [`GET ${BASE}/p1/open-tickets`]: sheet({ fullDiscount: true }) });
    routes[`POST ${BASE}/p1/collect`] = () => {
      routes[`GET ${BASE}/p1/open-tickets`] = sheet({ fullDiscount: true, items: [], totals: { remaining: 0, unmatched: 0, advance: 0, balance: 0, due: 0 } });
      return reply(502, { message: 'Ağ hatası' }); // i18n-ignore: test verisi
    };
    await user.click(await pick(42));
    await user.type(screen.getByRole('textbox', { name: /^İndirim/ }), '200');
    await user.type(screen.getByRole('textbox', { name: /^Not/ }), 'Uzlaşıldı');
    await user.click(screen.getByRole('button', { name: 'Borcu sil' }));
    expect(await screen.findByText(/tahsilatın sonucu bilinmiyor/)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: /#42/ })).toBeNull());
    expect(screen.queryByText('İndirimli tahsilat borcu aşamaz.')).toBeNull();
  });

  it('kesin ret: gün kapanmış iletisi görünür, tutar silinmez; bakiye değişmişse seçim sıfırlanır', async () => {
    const user = userEvent.setup();
    let answer = reply(400, { code: 'DAY_CLOSED', message: 'Bu iş günü kapanmış.' }); // i18n-ignore: test verisi
    const { api } = open({ [`POST ${BASE}/p1/collect`]: () => answer });
    await user.click(await pick(42));
    await user.click(collect());
    expect(await screen.findByText('Bu iş günü kapanmış.')).toBeInTheDocument(); // i18n-ignore: test verisi
    expect(amount()).not.toHaveValue('');
    answer = reply(409, { code: 'BALANCE_CHANGED', message: 'Bakiye değişti.' }); // i18n-ignore: test verisi
    const before = api.find('GET', `${BASE}/p1/open-tickets`).length;
    await user.click(collect());
    expect(await screen.findByText('Bakiye değişti.')).toBeInTheDocument(); // i18n-ignore: test verisi
    expect(amount()).toHaveValue('');
    expect(await pick(42)).not.toBeChecked();
    await waitFor(() => expect(api.find('GET', `${BASE}/p1/open-tickets`).length).toBeGreaterThan(before));
  });

  it('boştaki para borca bağlanır', async () => {
    const { api } = open({
      [`GET ${BASE}/p1/open-tickets`]: sheet({ totals: { remaining: 50_000, unmatched: 5_000, advance: 10_000, balance: -35_000, due: 35_000 } }),
      [`POST ${BASE}/p1/match`]: { matched: 15_000 },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Borca bağla' }));
    expect(await screen.findByText('₺150,00 açık adisyonlara bağlandı.')).toBeInTheDocument();
    expect(api.find('POST', `${BASE}/p1/match`)).toHaveLength(1);
  });

  it.each([['listeden düşünce', false], ['karşılanmış görününce', true]])('seçilen adisyon %s tutar başka borca gitmez: seçim ve tutar silinir', async (_, stays) => {
    const user = userEvent.setup();
    let matched = false;
    const { api } = open({
      [`GET ${BASE}/p1/open-tickets`]: () => (matched ? sheet({ items: [ticket('e1', 41, 30_000), ...(stays ? [ticket('e2', 42, 20_000, { due: 0 })] : [])], totals: { remaining: 30_000, unmatched: 0, advance: 0, balance: -30_000, due: 30_000 } }) : sheet({ totals: { remaining: 50_000, unmatched: 0, advance: 20_000, balance: -30_000, due: 30_000 } })),
      [`POST ${BASE}/p1/match`]: () => { matched = true; return { matched: 20_000 }; },
      [`POST ${BASE}/p1/collect`]: done(),
    });
    await user.click(await pick(42));
    fireEvent.change(screen.getByRole('textbox', { name: /^İndirim/ }), { target: { value: '10' } });
    expect(amount()).toHaveValue('200');
    await user.click(screen.getByRole('button', { name: 'Borca bağla' }));
    expect(await screen.findByText(/Seçtiğiniz adisyon bu arada kapandı/)).toBeInTheDocument();
    expect(amount()).toHaveValue('');
    expect(screen.getByRole('textbox', { name: /^İndirim/ })).toHaveValue('');
    expect(collect()).toBeDisabled();
    await user.click(await pick(41));
    expect(screen.queryByText(/bu arada kapandı/)).toBeNull();
    expect(amount()).toHaveValue('300');
    await user.click(collect());
    await waitFor(() => expect(api.find('POST', `${BASE}/p1/collect`)[0]?.body).toMatchObject({ amount: 30_000, tickets: [{ id: 'e1', amount: 30_000 }] }));
  });

  it('son tahsilat gerekçeyle geri alınır; kasadan alınan ve başka şubeninki listede yoktur', async () => {
    const user = userEvent.setup();
    const row = { id: 'c1', date: '2026-12-10', createdAt: '2026-12-10T10:00:00Z', kind: 'COLLECTION', kindLabel: 'Tahsilat', methodLabel: 'EFT / havale', ticketNumber: null, saleId: null, branchName: 'Kadıköy', note: null, byName: 'Ayşe', debit: 0, credit: 12_000, reversed: false, balance: 0 };
    const { api } = open({
      'GET /finance/parties/p1/statement': statement([row, { ...row, id: 'c2', methodLabel: 'Nakit', credit: 7_000 }, { ...row, id: 'c3', branchName: 'Moda', credit: 8_000 }]),
      [`POST ${BASE}/p1/collections/c1/reverse`]: {},
    });
    const list = await screen.findByRole('list', { name: 'Son tahsilatlar' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    await user.click(within(list).getByRole('button', { name: '₺120,00 tahsilatını geri al' }));
    const dialog = await screen.findByRole('dialog', { name: 'Tahsilat geri alınsın mı?' });
    await user.type(within(dialog).getByRole('textbox', { name: /Gerekçe/ }), 'Yanlış cari');
    await user.click(within(dialog).getByRole('button', { name: 'Tahsilatı geri al' }));
    expect(await screen.findByText('Tahsilat geri alındı.')).toBeInTheDocument();
    expect(api.find('POST', `${BASE}/p1/collections/c1/reverse`)[0].body).toEqual({ reason: 'Yanlış cari' });
  });

  it('eski sunucuda ve yetkisiz kişide sekme yoktur; gerçek hata gizlenmez', async () => {
    const old = open({ [`GET ${BASE}/p1/open-tickets`]: reply(404, { message: 'Cannot GET' }) }, '/panel/finans/cariler/p1');
    await screen.findByRole('tab', { name: 'Cari ekstre' });
    await waitFor(() => expect(old.api.find('GET', `${BASE}/p1/open-tickets`).length).toBeGreaterThan(0));
    expect(screen.queryByRole('tab', { name: 'Veresiye tahsilatı' })).toBeNull();
    old.unmount();
    const none = open({}, '/panel/finans/cariler/p1', false);
    await screen.findByRole('tab', { name: 'Cari ekstre' });
    expect(none.api.find('GET', `${BASE}/p1/open-tickets`)).toHaveLength(0);
    none.unmount();
    open({ [`GET ${BASE}/p1/open-tickets`]: reply(403, { message: 'Bu şubede yetkiniz yok.' }) }); // i18n-ignore: test verisi
    expect(await screen.findByText('Bu şubede yetkiniz yok.')).toBeInTheDocument(); // i18n-ignore: test verisi
  });

  it('işletmede cari kapalıysa hareketsiz caride sekme yoktur, borçluda nedeni yazar', async () => {
    const off = reply(409, { code: 'ACCOUNTS_DISABLED', message: 'Cari hesap kapalı.' }); // i18n-ignore: test verisi
    const first = open({ [`GET ${BASE}/p1/open-tickets`]: off, 'GET /finance/parties/p1': { ...card, pos: { ...card.pos, balance: 0, entryCount: 0 } } });
    await screen.findByRole('tab', { name: 'Cari ekstre' });
    await waitFor(() => expect(first.api.find('GET', `${BASE}/p1/open-tickets`).length).toBeGreaterThan(0));
    await waitFor(() => expect(screen.queryByRole('tab', { name: 'Veresiye tahsilatı' })).toBeNull());
    first.unmount();
    open({ [`GET ${BASE}/p1/open-tickets`]: off });
    expect(await screen.findByText('Cari hesap kapalı.')).toBeInTheDocument(); // i18n-ignore: test verisi
  });
});
