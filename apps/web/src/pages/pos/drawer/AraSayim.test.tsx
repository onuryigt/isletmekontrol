import { CurrencySummary } from './ForeignCount';
import { CountSummary } from './CountSummary';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PosLanguage } from '../../../lib/posFloor';
import { fakeApi, reply, type FakeRequest } from '../../../test/fakeApi';
import { createPosApi } from '../posApi';
import { ClosingResult, Drawer, type DrawerView } from './Drawer';
import type { Count, SpotCount, State } from './types';

const from = '2026-01-02T02:00:00Z';
const at = '2026-01-02T10:30:00Z';
const control = { open: [], pending: 0, pendingVoid: 0, approvals: 0, issues: 0, manual: 0 };
const state: State = {
  from, to: '2026-01-03T02:00:00Z', timezone: 'Europe/Istanbul', day: '2026-01-02', id: 'd', currency: 'TRY',
  session: { id: 's', opening: 0, cashierId: 'u', cashier: 'Ayşe' }, spotCounts: [], canSpotCount: true,
  closed: false, suggested: 0, canReport: false, canApprove: false, canOpenDrawer: true, control,
  people: [{ id: 'u', name: 'Ayşe' }], terminals: [{ id: 'k1', name: 'Kasa 1' }],
  expenses: [], categories: [{ id: 'cat', name: 'Sarf' }], denominations: [20000, 5], timeline: [],
};
const session = state.session!;
const zero = { cash: 0, card: 0, mobile: 0 };
const result: Count = { ...zero, banks: [], totalDiff: 0, diff: zero,
  system: { ...zero, courier: 0, cashPayout: 0, collections: 0, expenses: 0, flow: 0, refund: 0 } };
const stats = { from, to: state.to, timezone: state.timezone, currency: 'TRY', average: 0, open: [], cards: [], categories: [], staff: [],
  staffDetail: [], operations: [], payments: [] };
const COUNT = '/pos/drawers/d/spot-counts';
const MONEY = 512345;

/** Sunucunun kuralı: aynı istek numarası ikinci kayıt açmaz, ilk kaydı döndürür. `lose`: kayıt yazılır, yanıt yolda kaybolur. */
function till(changes: Partial<State> = {}) {
  const rows: (SpotCount & { request: string })[] = [];
  const server = { waitForState: undefined as Promise<void> | undefined, state: { ...state, ...changes } as State, revenue: 1000 as number | Promise<number>, lose: 0, rows, answer: undefined as undefined | ((r: FakeRequest) => unknown), offline: false };
  const count = (req: FakeRequest) => {
    if (server.answer) return server.answer(req);
    const { clientRequestId, cash, denominations } = req.body;
    let row = rows.find(r => r.request === clientRequestId);
    if (!row) {
      const amount = cash ?? denominations.reduce((n: number, c: { value: number; count: number }) => n + c.value * c.count, 0);
      row = { request: clientRequestId, id: 'c' + rows.length, createdAt: at, actor: 'Ayşe', cash: amount };
      rows.push(row);
    }
    if (server.lose-- > 0) throw new TypeError('Failed to fetch');
    const { request: _, actor: _a, ...answer } = row;
    return { ...answer, ...(server.state.canReport ? { expected: MONEY, diff: row.cash - MONEY, courierOutside: 0 } : { recorded: true }) };
  };
  const view = () => ({ ...server.state, spotCounts: server.state.spotCounts && [...server.state.spotCounts, ...rows.map(({ request: _, ...r }) => r)] });
  const fake = fakeApi({
    'POST /pos/drawers/spot-counts/mid/decision': ({ body }: FakeRequest) => {
      const approval = { ...body, byName: 'Yönetici', at };
      server.state.spotCounts = server.state.spotCounts?.map(r => r.id === 'mid' ? { ...r, approval } : r);
      return { id: 'mid', approval };
    },
    'GET /pos/day-end': async () => { await server.waitForState; return view(); }, ['POST ' + COUNT]: count, 'POST /pos/day-end': result, 'GET /pos/reports/x': async () => ({ ...stats, cards: [{ label: 'Toplam ciro', value: await server.revenue }] }) });
  const fetchImpl: typeof fetch = async (...args) => {
    if (server.offline) throw new TypeError('Failed to fetch');
    return fake.fetchImpl(...args);
  };
  /** Her açılış yeni bir istemciyle gelir: sayfa yenilenince bellekteki her şey gider, sekme deposu kalır. */
  function mount(initial: DrawerView = 'cash', memberId = 'u') {
    const api = createPosApi({ fetchImpl, getDeviceToken: () => 'ipt_x', getSessionToken: () => 'oturum' });
    const ui = render(<Drawer api={api} memberId={memberId} initial={initial} dismiss={vi.fn()} lock={vi.fn()}
      onDayEnd={async request => { const data = await request; ui.rerender(<ClosingResult data={data} dismiss={vi.fn()}/>); }}/>);
    return ui;
  }
  async function open(...args: Parameters<typeof mount>) {
    const ui = mount(...args);
    await screen.findByRole('tab', { name: 'Kasa' });
    await idle();
    return ui;
  }
  return { server, rows, mount, open, find: fake.find, counts: () => fake.find('POST', COUNT).map(c => c.body) };
}
const idle = () => waitFor(() => expect(screen.getByText('Yenile')).toBeEnabled());
const tab = () => screen.queryByRole('tab', { name: 'Ara sayım' });
const spot = () => fireEvent.click(screen.getByRole('tab', { name: 'Ara sayım' }));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const key = (name: string) => fireEvent.click(within(screen.getByLabelText('Tuş takımı')).getByText(name));
const save = () => screen.getByRole('button', { name: /Ara sayımı kaydet/ });
async function send() {
  fireEvent.click(save());
  await idle();
}
const saved = () => screen.queryByText(/Ara sayım kaydedildi/);
/** Yanıtı kaybolan sayım zaten yazılmış: eski kayıt olduğu söylenir, yeni kayıt iletisi çıkmaz. */
const confirmed = () => screen.queryByText(/Önceki sayım doğrulandı/);
const onlyConfirmed = (amount: string) => {
  expect(confirmed()).toHaveTextContent(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} · Önceki sayım doğrulandı\./);
  expect(confirmed()).toHaveTextContent(amount);
  expect(saved()).toBeNull();
};
const changed = 'Kasa oturumu değişti. Yeni sayım için tutarları tekrar girin.';

const stores = { get: Storage.prototype.getItem, set: Storage.prototype.setItem };
beforeEach(() => sessionStorage.clear());
afterEach(() => { vi.restoreAllMocks(); sessionStorage.clear(); });

describe('Ara sayım: kim görür', () => {
  it('rapor yetkisi olmayan kasiyer beklenen tutarı ve farkı hiçbir yerde görmez, "fark yok" gibi de gösterilmez', async () => {
    const { open } = till();
    await open();
    spot();
    type('Sayılan nakit', '5123,45');
    await send();
    expect(saved()).toHaveTextContent('Ara sayım kaydedildi. ₺5.123,45');
    expect(screen.getByText('2026-01-02 13:30').parentElement).toHaveTextContent('2026-01-02 13:30Ayşe₺5.123,45');
    expect(screen.queryByText(/Beklenen|Fark|Kuryedeki/)).toBeNull();
  });

  it('sunucu yanlışlıkla fark gönderse de rapor yetkisi olmayana gösterilmez', async () => {
    const { server, open } = till({ spotCounts: [{ id: 'e', createdAt: from, cash: 100, actor: 'Veli', expected: 700, diff: -600 }] });
    server.answer = () => ({ id: 'c', createdAt: at, cash: 100, expected: 700, diff: -600, courierOutside: 50 });
    await open();
    spot();
    type('Sayılan nakit', '1');
    await send();
    expect(saved()).toBeVisible();
    expect(screen.queryByText(/Beklenen|Fark|Kuryedeki|₺7,00|₺6,00/)).toBeNull();
  });

  it('rapor yetkisi olan kaydın beklenenini, farkını ve kuryedeki nakdi görür; sıfır fark da yazılır', async () => {
    const { server, open } = till({ canReport: true, spotCounts: [{ id: 'e', createdAt: from, cash: 100, actor: 'Veli', expected: 100, diff: 0 }] });
    server.answer = () => ({ id: 'c', createdAt: at, cash: 100, expected: 705, diff: -605, courierOutside: 50 });
    await open();
    spot();
    expect(screen.getByText('Veli').parentElement).toHaveTextContent('Fark ₺0,00');
    type('Sayılan nakit', '1');
    await send();
    expect(saved()).toHaveTextContent('Beklenen nakit ₺7,05 · Fark -₺6,05Kuryedeki nakit ₺0,50');
  });

  it.each<[string, Partial<State>]>([
    ['açık kasa yokken', { session: null, canSpotCount: false }],
    ['kişi bu kasayı sayamıyorken', { canSpotCount: false }],
    ['eski sunucu alanı göndermiyorken', { canSpotCount: undefined }],
    ['eski sunucu ara sayımı bilmiyorken', { canSpotCount: undefined, spotCounts: undefined }],
    ['gün kapanmışken', { closed: true }],
  ])('%s sekme görünmez, kasa ekranı çalışır', async (_, changes) => {
    const { open } = till(changes);
    await open();
    expect(tab()).toBeNull();
    expect(screen.getByRole('tab', { name: 'Kasa' })).toHaveAttribute('aria-selected', 'true');
  });
});

describe('Ara sayım: ekrandaki tutar gönderilen tutardır', () => {
  it('toplam tutar kuruşu kuruşuna, notuyla ve açık vardiyanın kimliğiyle gider', async () => {
    const { open, counts } = till();
    await open();
    spot();
    for (const k of ['5', ',', '2', '9']) key(k);
    expect(screen.getByLabelText('Sayılan nakit')).toHaveValue('5,29');
    type('Not (isteğe bağlı)', '  Öğlen  ');
    expect(save()).toHaveTextContent('Ara sayımı kaydet · ₺5,29');
    await send();
    expect(counts()).toEqual([{ clientRequestId: expect.stringMatching(/^[\da-f-]{36}$/), sessionId: 's', cash: 529, note: 'Öğlen' }]);
    expect(screen.getByLabelText('Sayılan nakit')).toHaveValue('');
    expect(screen.getByLabelText('Not (isteğe bağlı)')).toHaveValue('');
  });

  it('küpürle sayımda ekrandaki toplam gönderilen adetlerin toplamıdır, toplam tutar ayrıca gitmez', async () => {
    const { open, counts, rows } = till({ denominations: [50000, 20000, 5] });
    await open();
    spot();
    type('Sayılan nakit', '77');
    fireEvent.click(screen.getByLabelText('Küpür adediyle say'));
    expect(screen.queryByLabelText('₺500,00 × adet')).toBeNull();
    key('2');
    expect(screen.getByLabelText('₺200,00 × adet')).toHaveValue('2');
    expect(within(screen.getByLabelText('Tuş takımı')).getByText(',')).toBeDisabled();
    type('₺0,05 × adet', '3');
    expect(save()).toHaveTextContent('₺400,15');
    await send();
    expect(counts()).toEqual([{ clientRequestId: expect.any(String), sessionId: 's',
      denominations: [{ value: 20000, count: 2 }, { value: 5, count: 3 }] }]);
    expect(rows[0].cash).toBe(40015);
    expect(saved()).toHaveTextContent('₺400,15');
  });

  it.each(['', '-5', '1.999', '1,234', 'on', '20000000,01'])('"%s" tutarı gönderilemez', async value => {
    const { open, counts } = till();
    await open();
    spot();
    type('Sayılan nakit', value);
    expect(save()).toBeDisabled();
    fireEvent.click(save());
    expect(counts()).toEqual([]);
  });

  it('boş kasa sıfır olarak sayılabilir', async () => {
    const { open, counts } = till();
    await open();
    spot();
    type('Sayılan nakit', '0');
    await send();
    expect(counts()).toMatchObject([{ cash: 0 }]);
  });

  it('işletmenin para birimi gösterilir', async () => {
    const { open } = till({ currency: 'EUR' });
    await open();
    spot();
    type('Sayılan nakit', '12,5');
    expect(save()).toHaveTextContent('€12,50');
  });
});

describe('Ara sayım: reddedilen istek', () => {
  it('kasa kapanıp yeniden açıldıysa eski sayım temizlenir ve yeniden saymak istenir', async () => {
    const { server, open, counts } = till();
    server.answer = () => {
      server.state = { ...server.state, session: { ...session, id: 's2' } };
      server.answer = undefined;
      return reply(409, { code: 'SPOT_COUNT_SESSION_CHANGED', message: 'Parayı yeniden sayın.' });
    };
    await open();
    spot();
    type('Sayılan nakit', '10');
    type('Not (isteğe bağlı)', 'Eski not');
    await send();
    expect(screen.getByText('Parayı yeniden sayın.')).toBeVisible();
    expect(screen.getByText(changed)).toBeVisible();
    expect(saved()).toBeNull();
    spot();
    expect(screen.getByLabelText('Sayılan nakit')).toHaveValue('');
    expect(screen.getByLabelText('Not (isteğe bağlı)')).toHaveValue('');
    type('Sayılan nakit', '10');
    await send();
    const [first, second] = counts();
    expect([first.sessionId, second.sessionId]).toEqual(['s', 's2']);
    expect(second.clientRequestId).not.toBe(first.clientRequestId);
  });

  it.each([
    [403, 'SPOT_COUNT_NOT_ALLOWED', { canSpotCount: false }],
    [409, 'DRAWER_REQUIRED', { session: null, canSpotCount: false }],
  ] as const)('%i %s: sunucunun iletisi görünür, sekme kapanır, kayıt var denmez', async (status, code, after) => {
    const { server, open, counts } = till();
    server.answer = () => {
      server.state = { ...server.state, ...after };
      return reply(status, { code, message: 'Sunucunun iletisi.' });
    };
    await open();
    spot();
    type('Sayılan nakit', '10');
    await send();
    expect(screen.getByText('Sunucunun iletisi.')).toBeVisible();
    expect(tab()).toBeNull();
    expect(saved()).toBeNull();
    expect(counts()).toHaveLength(1);
  });

  it.each<[string, Partial<State>]>([
    ['kasa başka cihazda yeniden açıldıysa', { session: { ...session, id: 's2' } }],
    ['kasa devredildiyse', { session: { ...session, cashierId: 'v', cashier: 'Veli' } }],
    ['iş günü değiştiyse', { day: '2026-01-03' }],
    ['kasa kapandıysa', { session: null, canSpotCount: false }],
  ])('kaydet derken %s sayım hiç gönderilmez, yeniden istenir', async (_, changes) => {
    const { server, open, counts } = till();
    await open();
    spot();
    type('Sayılan nakit', '10');
    server.state = { ...server.state, ...changes };
    await send();
    expect(counts()).toEqual([]);
    expect(screen.getByText(changed)).toBeVisible();
    if (server.state.session) {
      spot();
      expect(screen.getByLabelText('Sayılan nakit')).toHaveValue('');
    }
  });

  it('ret geldikten sonra kasa yeniden okunamazsa da eski sayım formda kalmaz', async () => {
    const { server, open, counts } = till();
    server.answer = () => {
      server.offline = true;
      return reply(409, { code: 'SPOT_COUNT_SESSION_CHANGED', message: 'Parayı yeniden sayın.' });
    };
    await open();
    spot();
    type('Sayılan nakit', '10');
    type('Not (isteğe bağlı)', 'Eski not');
    await send();
    expect(screen.getByText('Parayı yeniden sayın.')).toBeVisible();
    expect(screen.getByText('Liste yenilenemedi.')).toBeVisible();
    expect(screen.getByLabelText('Sayılan nakit')).toHaveValue('');
    expect(screen.getByLabelText('Not (isteğe bağlı)')).toHaveValue('');
    expect(save()).toBeDisabled();
    expect(saved()).toBeNull();
    expect(counts()).toHaveLength(1);
  });

  it.each<[string, Partial<State>, string]>([
    ['para birimi', { currency: 'EUR' }, 'Sayılan nakit'],
    ['küpür listesi', { denominations: [10000, 5] }, '₺0,05 × adet'],
  ])('kaydet derken %s değiştiyse ekrandaki tutar gönderilmez, yeniden sayılır', async (_, changes, label) => {
    const { server, open, counts } = till();
    await open();
    spot();
    if (label !== 'Sayılan nakit') fireEvent.click(screen.getByLabelText('Küpür adediyle say'));
    type(label, '10');
    server.state = { ...server.state, ...changes };
    await send();
    expect(counts()).toEqual([]);
    expect(screen.getByText(changed)).toBeVisible();
    expect(screen.getByLabelText(label)).toHaveValue('');
    expect(save()).toBeDisabled();
  });
});

describe('Ara sayım: kaybolan yanıt', () => {
  it('ön kontrol beklerken ekran kapanırsa sonradan kayıt başlatmaz', async () => {
    const { server, open, find, counts } = till();
    const ui = await open();
    spot();
    type('Sayılan nakit', '111');
    let release!: () => void;
    server.waitForState = new Promise<void>(resolve => { release = resolve; });
    fireEvent.click(save());
    await waitFor(() => expect(find('GET', '/pos/day-end')).toHaveLength(2));
    ui.unmount();
    release();
    await server.waitForState;
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(counts()).toHaveLength(0);
  });

  const lost = /Sunucuya ulaşılamadı/;
  async function loseOnce(value = '10') {
    const t = till();
    t.server.lose = 1;
    const ui = await t.open();
    spot();
    type('Sayılan nakit', value);
    type('Not (isteğe bağlı)', 'Gizli not');
    await send();
    expect(screen.getByText(lost)).toBeVisible();
    expect(saved()).toBeNull();
    return { ...t, ui };
  }

  it('art arda iki dokunuş tek istek gönderir', async () => {
    const { server, open, counts } = till();
    let finish!: (v: unknown) => void;
    server.answer = () => new Promise(done => { finish = done; });
    await open();
    spot();
    type('Sayılan nakit', '10');
    const button = save();
    act(() => { button.click(); button.click(); });
    await waitFor(() => expect(counts()).toHaveLength(1));
    fireEvent.click(button);
    expect(save()).toBeDisabled();
    await act(async () => finish({ id: 'c', createdAt: at, cash: 1000 }));
    await idle();
    expect(counts()).toHaveLength(1);
  });

  it('yeniden deneme aynı numara ve aynı gövdeyle gider, ikinci kayıt oluşmaz', async () => {
    const { counts, rows } = await loseOnce();
    expect(screen.getByLabelText('Sayılan nakit')).toHaveValue('10');
    await send();
    const [first, second] = counts();
    expect(second).toEqual(first);
    expect(rows).toHaveLength(1);
    onlyConfirmed('₺10,00');
  });

  it('sayfa yenilenince de aynı sayım aynı numarayla gider; başarıdan sonraki sayım yeni numara alır', async () => {
    const { ui, open, counts, rows } = await loseOnce();
    ui.unmount();
    await open();
    spot();
    for (let i = 0; i < 2; i++) {
      type('Sayılan nakit', '10');
      type('Not (isteğe bağlı)', 'Gizli not');
      await send();
    }
    const [first, again, fresh] = counts();
    expect(again).toEqual(first);
    expect(fresh.clientRequestId).not.toBe(first.clientRequestId);
    expect(rows).toHaveLength(2);
  });

  it('tutar değişince yeni sayım yazılır; ekranda sunucunun kaydettiği tutar görünür', async () => {
    const { counts, rows, server } = await loseOnce();
    type('Sayılan nakit', '12');
    await send();
    const [first, second] = counts();
    expect(second.clientRequestId).not.toBe(first.clientRequestId);
    expect(rows.map(r => r.cash)).toEqual([1000, 1200]);
    expect(saved()).toHaveTextContent('₺12,00');
    server.answer = () => ({ id: 'c9', createdAt: at, cash: 999 });
    type('Sayılan nakit', '15');
    await send();
    expect(saved()).toHaveTextContent('₺9,99');
    expect(saved()).not.toHaveTextContent('15');
  });

  it.each<[string, string, Partial<State>]>([
    ['başka kasiyer', 'v', {}],
    ['devirden sonraki kasa', 'u', { session: { ...session, cashierId: 'v' } }],
    ['yeni vardiya', 'u', { session: { ...session, id: 's2' } }],
    ['yeni iş günü', 'u', { day: '2026-01-03' }],
  ])('%s bekleyen sayımın numarasını ve tutarını devralmaz', async (_, member, changes) => {
    const { ui, open, counts, server } = await loseOnce();
    ui.unmount();
    server.state = { ...server.state, ...changes };
    await open('cash', member);
    spot();
    expect(screen.getByLabelText('Sayılan nakit')).toHaveValue('');
    expect(screen.getByLabelText('Not (isteğe bağlı)')).toHaveValue('');
    type('Sayılan nakit', '10');
    type('Not (isteğe bağlı)', 'Gizli not');
    await send();
    const [first, second] = counts();
    expect(second.clientRequestId).not.toBe(first.clientRequestId);
  });

  it('cihazda tutar da not da durmaz, sayım bitince iz kalmaz', async () => {
    // Geçerli bir işlem numarasının içinde de tutarın rakamları bulunabilir.
    const id = '94321b5c-0d29-4ac1-be42-bbf2d163441f';
    vi.spyOn(crypto, 'randomUUID').mockReturnValue(id);
    const { ui, counts } = await loseOnce('4321,09');
    const key = async (fields: unknown[]) => {
      const bytes = new TextEncoder().encode(JSON.stringify(fields));
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      return 'pos.spot.pending.' + Array.from(digest, n => n.toString(16).padStart(2, '0')).join('');
    };
    const scope = await key([state.id, session.id, session.cashierId, 'u']);
    const data = await key([state.day, state.currency, { cash: 432109, note: 'Gizli not' }]);
    expect(counts()[0]).toMatchObject({ clientRequestId: id, cash: 432109, note: 'Gizli not' });
    expect(Object.entries(sessionStorage)).toEqual([[scope, data + '|' + id]]);
    expect(localStorage).toHaveLength(0);
    await send();
    onlyConfirmed('₺4.321,09');
    expect(sessionStorage).toHaveLength(0);
    expect(localStorage).toHaveLength(0);
    ui.unmount();
  });

  it.each<[string, () => void]>([
    ['okunamıyorsa', () => vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, k) {
      if (this === sessionStorage) throw new DOMException('kapalı', 'SecurityError');
      return stores.get.call(this, k);
    })],
    ['yazılamıyorsa', () => vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k, v) {
      if (this === sessionStorage) throw new DOMException('dolu', 'QuotaExceededError');
      stores.set.call(this, k, v);
    })],
  ])('sekme deposu %s sayım yine kaydedilir, yeniden deneme aynı numarayı kullanır', async (_, block) => {
    block();
    const { counts, rows } = await loseOnce();
    await send();
    const [first, second] = counts();
    expect(second).toEqual(first);
    expect(rows).toHaveLength(1);
    onlyConfirmed('₺10,00');
  });

  it('depodaki bozuk numara kullanılmaz', async () => {
    const { ui, open, counts } = await loseOnce();
    ui.unmount();
    sessionStorage.setItem(sessionStorage.key(0)!, '{"bozuk":1}');
    await open();
    spot();
    type('Sayılan nakit', '10');
    type('Not (isteğe bağlı)', 'Gizli not');
    await send();
    expect(counts()[1].clientRequestId).toMatch(/^[\da-f]{8}-([\da-f]{4}-){3}[\da-f]{12}$/i);
    expect(saved()).toBeVisible();
  });

  it('bağlantı yokken sayım gönderilmez, yazılan korunur, bağlantı gelince bir kez kaydedilir', async () => {
    const { server, open, counts, rows } = till();
    await open();
    spot();
    type('Sayılan nakit', '10');
    server.offline = true;
    await send();
    expect(screen.getByText(lost)).toBeVisible();
    expect(saved()).toBeNull();
    expect(screen.getByLabelText('Sayılan nakit')).toHaveValue('10');
    server.offline = false;
    await send();
    expect(counts()).toHaveLength(1);
    expect(rows).toHaveLength(1);
  });

  it('kayıttan sonra liste yenilenemezse kayıt başarılı görünür ve sayım yeniden gönderilmeye hazır kalmaz', async () => {
    const { server, open, counts } = till();
    await open();
    spot();
    type('Sayılan nakit', '10');
    server.answer = () => { server.offline = true; return { id: 'c', createdAt: at, cash: 1000 }; };
    await send();
    expect(saved()).toHaveTextContent('₺10,00');
    expect(screen.getByText('Liste yenilenemedi.')).toBeVisible();
    expect(save()).toBeDisabled();
    expect(counts()).toHaveLength(1);
  });
});

describe('Ara sayım ve gün sonu', () => {
  it('ara sayımın tutarı gün sonu sayımına, gün sonununki ara sayıma geçmez', async () => {
    const { open, counts, find } = till();
    await open('close');
    type('₺200,00 × adet', '4');
    spot();
    expect(screen.getByLabelText('Sayılan nakit')).toHaveValue('');
    fireEvent.click(screen.getByLabelText('Küpür adediyle say'));
    expect(screen.getByLabelText('₺200,00 × adet')).toHaveValue('');
    type('₺0,05 × adet', '9');
    await send();
    expect(counts()[0].denominations).toEqual([{ value: 20000, count: 0 }, { value: 5, count: 9 }]);
    fireEvent.click(screen.getByRole('tab', { name: 'Gün sonu' }));
    expect(screen.getByLabelText('₺200,00 × adet')).toHaveValue('4');
    expect(screen.getByLabelText('₺0,05 × adet')).toHaveValue('');
    fireEvent.click(screen.getByText('Sayımı kaydet ve Z al'));
    expect(find('POST', '/pos/day-end')).toHaveLength(0);
    const confirm = screen.getByText('Günü kapat');
    expect(confirm).toBeDisabled();
    await waitFor(() => expect(confirm).toBeEnabled(), { timeout: 2500 });
    fireEvent.click(confirm);
    await screen.findByText(/Toplam fark/);
    expect(find('POST', '/pos/day-end')[0].body.denominations).toEqual([{ value: 20000, count: 4 }, { value: 5, count: 0 }]);
  });

  it('önceki iş gününden açık kalan kasa süresiyle uyarılır; bugünkü ve eski sunucudaki kasa uyarılmaz', async () => {
    const warning = /Kasa önceki iş gününden açık kaldı/;
    const { open } = till({ session: { ...session, overdue: true, openedMinutes: 1530 } });
    const ui = await open();
    expect(screen.getByText(warning)).toHaveTextContent('1530 dk');
    ui.unmount();
    for (const s of [{ ...session, overdue: false, openedMinutes: 60 }, session]) {
      const next = await till({ session: s }).open();
      expect(screen.queryByText(warning)).toBeNull();
      next.unmount();
    }
  });
});

it('yeni iş gününde önceki günün X raporu ve süzgeci taşınmaz, baskı yeni vardiyanın raporu için gider', async () => {
  const t = till({ canReport: true });
  await t.open();
  const asked = () => t.find('GET', '/pos/reports/x').map(c => c.query.toString());
  const report = async (step: () => void, revenue: string) => {
    const before = asked().length;
    step();
    await waitFor(() => expect(asked()).toHaveLength(before + 1));
    expect(await screen.findByText(revenue)).toBeVisible();
    await waitFor(() => expect(screen.getByText('Yazdır')).toBeEnabled());
  };
  const tabs = () => fireEvent.click(screen.getByRole('tab', { name: 'X raporu' }));
  await report(tabs, '₺10,00');
  await report(() => fireEvent.click(screen.getByText('Filtrele')), '₺10,00');
  fireEvent.click(screen.getByRole('tab', { name: 'Kasa' }));
  let arrive!: (value: number) => void;
  t.server.revenue = new Promise(done => { arrive = done; });
  t.server.state = { ...t.server.state, day: '2026-01-03', from: state.to, to: '2026-01-04T02:00:00Z', session: { ...session, id: 's2' } };
  fireEvent.click(screen.getByText('Yenile'));
  expect(await screen.findByText(changed)).toBeVisible();
  await idle();
  await report(() => {
    tabs();
    expect(screen.queryByText('₺10,00')).toBeNull();
    arrive(2000);
  }, '₺20,00');
  await report(() => fireEvent.click(screen.getByText('Yazdır')), '₺20,00');
  await report(() => fireEvent.click(screen.getByText('Filtrele')), '₺20,00');
  const [first, , fresh, print, filtered] = asked();
  expect([first, fresh]).toEqual(['scope=shift', 'scope=shift']);
  expect(print).toBe('scope=shift&print=yes');
  expect(new URLSearchParams(filtered).get('from')).toBe('2026-01-03T05:00');
});

it.each<PosLanguage>(['nl', 'ru', 'uz', 'pl', 'ro', 'sr'])('ara sayım metinleri %s dilinde Türkçe kalmaz', async language => {
  localStorage.setItem('ik.pos.language', language);
  const { server, mount } = till({ canReport: true, session: { ...session, overdue: true } });
  server.answer = () => { server.offline = true; return { id: 'c', createdAt: at, cash: 100, expected: 90, diff: 10, courierOutside: 5 }; };
  mount();
  fireEvent.click((await screen.findAllByRole('tab'))[2]);
  await screen.findByRole('checkbox');
  const page = () => screen.getByRole('dialog').textContent!;
  const amount = document.querySelector('input[inputmode=decimal]')!;
  let text = page();
  fireEvent.change(amount, { target: { value: 'x' } });
  text += page();
  fireEvent.change(amount, { target: { value: '1' } });
  fireEvent.click(screen.getByRole('button', { name: /₺1,00/ }));
  await screen.findByRole('status');
  text += page();
  for (const word of ['Ara sayım', 'önceki iş gününden', 'Kasa açık kalır', 'kaydedildi', 'Beklenen nakit', 'Fark', 'Kuryedeki',
    'Küpür', 'Sayılan', 'kontrol edin', 'isteğe bağlı', 'Liste yenilenemedi']) expect(text).not.toContain(word);
});

describe('Döviz sayımı', () => {
  it('ara sayımda ayrı tuş takımı, sıfır ve boş değer ayrımı', async () => {
    const { open, counts } = till({ foreignCurrencies: ['EUR', 'GBP', 'USD'] });
    await open('spot');
    type('Sayılan nakit', '12,50');
    fireEvent.focus(screen.getByLabelText('Sayılan nakit (EUR)'));
    key('3');
    type('Sayılan nakit (GBP)', '0');
    await send();
    expect(counts()[0]).toMatchObject({ cash: 1250, foreign: [{ code: 'EUR', amount: 300 }, { code: 'GBP', amount: 0 }] });
  });
  it('bozuk, eksi veya sınır dışı döviz tutarı gönderilmez', async () => {
    const { open } = till({ foreignCurrencies: ['EUR'] });
    await open('spot');
    type('Sayılan nakit', '0');
    for (const bad of ['-1', '1,234', '3e2', '20000000.01']) {
      type('Sayılan nakit (EUR)', bad);
      expect(save()).toBeDisabled();
    }
    type('Sayılan nakit (EUR)', '3,01');
    expect(save()).toBeEnabled();
  });
  it('gün sonunda 3 EUR yerel küpürlere eklenmeden gönderilir', async () => {
    const { open, find } = till({ foreignCurrencies: ['EUR'] });
    await open('close');
    type('₺0,05 × adet', '2');
    type('Sayılan nakit (EUR)', '3,00');
    fireEvent.click(screen.getByText('Sayımı kaydet ve Z al'));
    const confirm = screen.getByText('Günü kapat');
    await waitFor(() => expect(confirm).toBeEnabled(), { timeout: 2500 });
    fireEvent.click(confirm);
    await waitFor(() => expect(find('POST', '/pos/day-end')).toHaveLength(1));
    expect(find('POST', '/pos/day-end')[0].body).toMatchObject({
      foreign: [{ code: 'EUR', amount: 300 }], denominations: [{ value: 20000, count: 0 }, { value: 5, count: 2 }],
    });
  });
});

it('kör sayımda beklenen döviz ve fark gizli kalır', () => {
  const rows = [{ code: 'EUR', counted: 300, expected: 700, countedValue: 14500, diff: -400 }];
  const ui = render(<CurrencySummary rows={rows} report={false} currency="TRY"/>);
  expect(screen.getByText(/EUR/)).toHaveTextContent('3,00');
  expect(ui.container).not.toHaveTextContent(/Beklenen|Fark|7,00|145,00/);
  ui.rerender(<CountSummary data={{ ...result, countHidden: true, foreign: rows }}/>);
  expect(ui.container).not.toHaveTextContent(/EUR|7,00|145,00/);
});

it('kısmi sayımın farkını sıfır göstermez, eski kayıtta TL karşılığı uydurmaz', () => {
  const ui = render(<CurrencySummary rows={[{ code: 'EUR', counted: 300, partial: true, diff: null }]} report currency="TRY"/>);
  expect(ui.container).toHaveTextContent('En az bir kasada sayılmadı');
  expect(ui.container).not.toHaveTextContent(/Fark|₺/);
  ui.rerender(<CurrencySummary rows={[{ code: 'EUR', counted: 0, expected: 300, diff: -300 }]} report currency="TRY"/>);
  expect(ui.container).toHaveTextContent(/Beklenen nakit.*3,00.*Fark.*3,00/);
});

it('yenilemede döviz listesi değişirse eski sayımı göndermez', async () => {
  const { open, counts, server } = till({ foreignCurrencies: ['EUR'] });
  await open('spot');
  type('Sayılan nakit', '12');
  type('Sayılan nakit (EUR)', '3');
  server.state = { ...server.state, foreignCurrencies: ['USD'] };
  fireEvent.click(save());
  await screen.findByLabelText('Sayılan nakit (USD)');
  expect(counts()).toEqual([]);
  expect(screen.getByLabelText('Sayılan nakit (USD)')).toHaveValue('');
});

it('ara sayımda geçerli küpür kalmazsa teyitsiz kayıt yapmaz ve toplam alanına döner', async () => {
  const { server, open, counts } = till();
  await open();
  spot();
  fireEvent.click(screen.getByLabelText('Küpür adediyle say'));
  type('₺200,00 × adet', '2');
  server.state = { ...server.state, denominations: [50000] };
  await send();
  expect(counts()).toEqual([]);
  expect(screen.queryByLabelText('₺500,00 × adet')).toBeNull();
  expect(screen.getByLabelText('Sayılan nakit')).toHaveValue('');
  expect(save()).toBeDisabled();
});

describe('ödeme türleriyle ara sayım', () => {
  it('sayılmayanı atlar, sıfırı ve iade fazlasını kuruşla korur', async () => {
    const { open, counts } = till({ spotCountKinds: ['CASH','CARD','MOBILE','ONLINE'] });
    await open('spot');
    type('Sayılan nakit', '20');
    type('Kart', '0');
    type('Mobil ödeme', '1,001');
    expect(save()).toBeDisabled();
    type('Mobil ödeme', '-10,25');
    await send();
    expect(counts()).toEqual([expect.objectContaining({
      cash: 2000, counts: [{ kind: 'CARD', amount: 0 }, { kind: 'MOBILE', amount: -1025 }],
    })]);
  });
  it('sayım ekranı açıkken tür kapatılırsa eski tutarı göndermez', async () => {
    const { open, counts, server } = till({ spotCountKinds: ['CASH','CARD'] });
    await open('spot');
    type('Sayılan nakit', '50');
    type('Kart', '40');
    server.state.spotCountKinds = ['CASH'];
    await send();
    expect(counts()).toEqual([]);
    expect(screen.queryByLabelText('Kart')).toBeNull();
  });
});

describe('ara sayım kararı', () => {
  const row: SpotCount = { id: 'mid', actor: 'Veli', createdAt: at, cash: 100, expected: 100, diff: 0,
    counts: [{ kind: 'CARD', counted: 0, expected: 1050, diff: -1050 },
      { kind: 'MOBILE', counted: null, expected: 7250, diff: null }], totalDiff: -1050 };
  it('kör sayımda sayılmayan türü, farkı, karar notunu ve düğmeleri göstermez', async () => {
    const { open } = till({ spotCounts: [{ ...row, id: 'old', approval: { decision: 'REJECTED', byName: 'Deniz', at, note: 'Gizli bilgi' } }, row],
      canApprove: true, spotCountsToDecide: ['mid'] });
    await open('spot');
    expect(screen.queryByText(/Sayılmadı|Mobil ödeme|Gizli bilgi|10,50|72,50|Sayımı onayla/)).toBeNull();
  });
  it('rapor yetkisi karar listesinin yerini tutmaz', async () => {
    const { open } = till({ spotCounts: [row], canApprove: true, canReport: true, spotCountsToDecide: ['other'] });
    await open('spot');
    expect(screen.getByText('Sayılmadı')).toBeVisible();
    expect(screen.queryByText('Sayımı onayla')).toBeNull();
  });
  it('ret gerekçesi zorunludur ve karar sonrası düğmeler kapanır', async () => {
    const { open, find } = till({ spotCounts: [row], canApprove: true, canReport: true, spotCountsToDecide: ['mid'] });
    await open('spot');
    fireEvent.click(screen.getByText('Sayımı reddet'));
    const button = screen.getByText('Kararı kaydet');
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox', { name: /Ret gerekçesi/ }), { target: { value: '  Eksik slip  ' } });
    fireEvent.click(button);
    await screen.findByText(/Reddedildi.*Yönetici/);
    expect(screen.queryByText('Sayımı reddet')).toBeNull();
    expect(find('POST','/pos/drawers/spot-counts/mid/decision').map(c => c.body)).toEqual([{ decision: 'REJECTED', note: 'Eksik slip' }]);
  });
});
