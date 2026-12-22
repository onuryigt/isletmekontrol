/**
 * Çekmece kaydı ekranı. `sunucu()` gerçek ucun (`GET /pos/drawer/log`) kurallarını
 * uygular: tanımadığı, boş ya da sınır dışı alana 400 döner; toplamı süzgece uyan
 * bütün satırlardan, seçenekleri yalnız şube ve tarihten hesaplar.
 */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MyAccess } from '../../../../api/types';
import { ACCOUNT_ID, branch, BRANCH_ID, business, BUSINESS_ID, type FakeRequest, ownerAccess, reply, type Route, signedInRoutes } from '../../../../test/fakeApi';
import { loadDictionary } from '../../../../i18n';
import { renderApp } from '../../../../test/render';
import { POS6_PATHS } from '../../../pos/pos6Routes';

const URL_KEY = 'GET /pos/drawer/log';
const LANGUAGES = ['en', 'de', 'fr', 'es', 'ru', 'ar'] as const;
const NOW = '2026-06-11T09:00:00.000Z';
const HOUR = 3_600_000;
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const KADIKOY = BRANCH_ID;
const MERKEZ = uid(1);
const ARSIV = uid(2);
const AYSE = uid(11);
const MEHMET = uid(12);
const KASA_K = uid(21);
const KASA_M = uid(22);
const KASA_E = uid(23);

const branchNames: Record<string, string> = { [KADIKOY]: 'Kadıköy', [MERKEZ]: 'Merkez', [ARSIV]: 'Eski Şube' };
const terminals: Record<string, { name: string; branchId: string }> = {
  [KASA_K]: { name: 'Kasa 1', branchId: KADIKOY },
  [KASA_M]: { name: 'Kasa 1', branchId: MERKEZ },
  [KASA_E]: { name: 'Eski Kasa', branchId: ARSIV },
};
const tillOf: Record<string, string> = { [KADIKOY]: KASA_K, [MERKEZ]: KASA_M, [ARSIV]: KASA_E };

/** Sunucunun satırı: `drawer.service.ts` içindeki `items` alanlarının tamamı. */
type Row = {
  id: string; at: string; branchId: string; branchName: string; reason: string | null; note: string | null; status: string;
  errorCode: string | null; error: string | null; staffId: string | null; staffName: string | null; terminalId: string | null;
  terminalName: string | null; ticketId: string | null; ticketNumber: number | null; saleId: string | null; paymentMethodId: string | null;
};

function row(n: number, over: Partial<Row> = {}): Row {
  const branchId = over.branchId ?? KADIKOY;
  const terminalId = over.terminalId === undefined ? tillOf[branchId] : over.terminalId;
  return {
    id: uid(1000 + n), at: new Date(Date.parse(NOW) - (n + 1) * 60_000).toISOString(), branchId, branchName: branchNames[branchId],
    reason: 'NO_SALE', note: null, status: 'OK', errorCode: null, error: null, staffId: AYSE, staffName: 'Ayşe',
    terminalId, terminalName: terminalId ? terminals[terminalId].name : null, ticketId: null, ticketNumber: null, saleId: null, paymentMethodId: null,
    ...over,
  };
}
const many = (count: number, over: (i: number) => Partial<Row> = () => ({})) => Array.from({ length: count }, (_, i) => row(i, over(i)));

const REASONS = ['SALE', 'NO_SALE', 'REFUND', 'CASH_IN', 'CASH_OUT'];
const WAITING = ['PENDING', 'SENT'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/;
const resultOf = (r: Row) => (r.status === 'OK' ? 'opened' : WAITING.includes(r.status) ? 'waiting' : 'failed');
const badRequest = (message: string | string[]) => reply(400, { message, error: 'Bad Request', statusCode: 400 });
const forbidden = (message: string) => reply(403, { message, error: 'Forbidden', statusCode: 403 });

function summaryOf(rows: Row[]) {
  const n = (test: (r: Row) => boolean) => rows.filter(test).length;
  return {
    total: rows.length, opened: n((r) => r.status === 'OK'), noSale: n((r) => r.reason === 'NO_SALE'),
    noSaleOpened: n((r) => r.reason === 'NO_SALE' && r.status === 'OK'), sale: n((r) => r.reason === 'SALE'), refund: n((r) => r.reason === 'REFUND'),
    cashIn: n((r) => r.reason === 'CASH_IN'), cashOut: n((r) => r.reason === 'CASH_OUT'), failed: n((r) => resultOf(r) === 'failed'),
  };
}

/** Tarih verilmezse iki sürüm de son 24 saati alır. */
function windowOf(q: URLSearchParams) {
  const to = q.has('to') ? Date.parse(q.get('to')!) : Date.now();
  const from = q.has('from') ? Date.parse(q.get('from')!) : to - 24 * HOUR;
  return { from, to };
}

/** Yeni sunucu. `rows` en yeniden eskiye sıralıdır. */
function sunucu(rows: Row[]) {
  return ({ query: q }: FakeRequest) => {
    const known = ['branchId', 'from', 'to', 'reason', 'staffId', 'terminalId', 'result', 'limit', 'offset'];
    const wrong = [
      ...[...q.keys()].filter((k) => !known.includes(k)).map((k) => `property ${k} should not exist`),
      ...['branchId', 'staffId', 'terminalId'].filter((k) => q.has(k) && !UUID.test(q.get(k)!)).map((k) => `${k} must be a UUID`),
      ...['from', 'to'].filter((k) => q.has(k) && !Number.isFinite(Date.parse(q.get(k)!))).map((k) => `${k} must be a valid ISO 8601 date string`),
    ];
    const reason = q.get('reason')?.split(',');
    if (reason?.some((r) => !REASONS.includes(r))) wrong.push('each value in reason must be one of the following values: ' + REASONS.join(', '));
    const result = q.get('result');
    if (result !== null && !['opened', 'failed', 'waiting'].includes(result)) wrong.push('result must be one of the following values: opened, failed, waiting');
    const limit = q.has('limit') ? Number(q.get('limit')) : undefined;
    if (limit !== undefined && !(Number.isInteger(limit) && limit >= 1 && limit <= 200)) wrong.push('limit must not be greater than 200');
    const offset = q.has('offset') ? Number(q.get('offset')) : undefined;
    if (offset !== undefined && !(Number.isInteger(offset) && offset >= 0)) wrong.push('offset must not be less than 0');
    if (wrong.length) return badRequest(wrong);
    const { from, to } = windowOf(q);
    if (from >= to) return badRequest('Başlangıç bitişten önce olmalı.');
    if (to - from > 92 * 24 * HOUR + HOUR) return badRequest('Aralık en fazla 92 gün olabilir.');
    const base = rows.filter((r) => (!q.has('branchId') || r.branchId === q.get('branchId')) && Date.parse(r.at) >= from && Date.parse(r.at) < to);
    const found = base.filter((r) => (!reason || reason.includes(r.reason!)) && (!result || resultOf(r) === result)
      && (!q.has('staffId') || r.staffId === q.get('staffId')) && (!q.has('terminalId') || r.terminalId === q.get('terminalId')));
    const summary = summaryOf(found);
    const start = offset ?? 0;
    const compare = (a: string, b: string) => a.localeCompare(b, 'tr', { numeric: true });
    const staff = new Map(base.filter((r) => r.staffId).reverse().map((r) => [r.staffId!, r.staffName!]));
    const tills = [...new Set(base.flatMap((r) => r.terminalId ?? []))];
    return {
      from: new Date(from).toISOString(), to: new Date(to).toISOString(), total: summary.total, summary,
      options: {
        staff: [...staff].map(([id, name]) => ({ id, name })).sort((a, b) => compare(a.name, b.name)),
        terminals: tills.map((id) => ({ id, name: terminals[id].name, branchName: branchNames[terminals[id].branchId] }))
          .sort((a, b) => compare(a.branchName, b.branchName) || compare(a.name, b.name)),
      },
      items: found.slice(start, start + (limit === undefined && offset === undefined ? 1000 : limit ?? 200)),
    };
  };
}

/** Önceki sürüm: yalnız şube ve tarih; toplam ve seçenek yok, en çok 1.000 satır. */
function eskiSunucu(rows: Row[]) {
  return ({ query: q }: FakeRequest) => {
    const extra = [...q.keys()].filter((k) => !['branchId', 'from', 'to'].includes(k));
    if (extra.length) return badRequest(extra.map((k) => `property ${k} should not exist`));
    if (!UUID.test(q.get('branchId') ?? '')) return badRequest(['branchId must be a UUID']);
    const { from, to } = windowOf(q);
    const found = rows.filter((r) => r.branchId === q.get('branchId') && Date.parse(r.at) >= from && Date.parse(r.at) < to);
    return {
      from: new Date(from).toISOString(), to: new Date(to).toISOString(), summary: summaryOf(found),
      items: found.slice(0, 1000).map((r) => ({
        id: r.id, at: r.at, reason: r.reason, note: r.note, status: r.status, errorCode: r.errorCode, error: r.error,
        staffName: r.staffName, terminalName: r.terminalName, ticketId: r.ticketId, paymentMethodId: r.paymentMethodId,
      })),
    };
  };
}

const units = [
  { id: KADIKOY, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: business.name },
  { id: MERKEZ, name: 'Merkez', businessId: BUSINESS_ID, businessName: business.name },
];

function managerAccess(sales = true): MyAccess {
  const owner = ownerAccess();
  const permissions: MyAccess['permissions'] = { ...owner.permissions, POS_MANAGE: 'ACCOUNT' };
  if (!sales) delete permissions.SALES_VIEW;
  return { ...owner, permissions, modules: { POS: true } } as MyAccess;
}

let calls: FakeRequest[] = [];
function open(log: Route, opts: { access?: MyAccess; routes?: Record<string, Route>; timezone?: string; search?: string } = {}) {
  const { api, ...view } = renderApp(POS6_PATHS.drawerLog + (opts.search ?? ''), {
    accountId: ACCOUNT_ID, token: 'deneme', routes: {
      ...signedInRoutes(opts.access ?? managerAccess()),
      'GET /branches': [{ ...branch, timezone: opts.timezone ?? null }, { ...branch, id: MERKEZ, name: 'Merkez', timezone: opts.timezone ?? null }],
      'GET /me/branches': units,
      [URL_KEY]: log,
      ...opts.routes,
    },
  });
  calls = api.calls;
  return { api, ...view };
}
/** Çekmece ucuna giden sorgular, sırayla. */
const queries = () => calls.filter((c) => c.method === 'GET' && c.path === '/pos/drawer/log').map((c) => Object.fromEntries(c.query));
const last = () => queries().at(-1)!;
const FIRST = { branchId: KADIKOY, limit: '25', offset: '0' };

const field = (label: string) => screen.getByLabelText(label, { selector: '[role="combobox"]' });
async function options(label: string) {
  fireEvent.mouseDown(field(label));
  return within(await screen.findByRole('listbox')).getAllByRole('option');
}
/** Açılır listeden seçer ve liste kapanana dek bekler. */
async function choose(label: string, name: string) {
  const found = (await options(label)).filter((o) => o.textContent === name);
  expect(found).toHaveLength(1);
  fireEvent.click(found[0]);
  await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
}
const totals = (total: number, opened: number, failed: number) => screen.findByText(`${total} istek · ${opened} açılış · ${failed} hata`);
const pageText = (text: string) => screen.findByText(text);
const next = () => fireEvent.click(screen.getByLabelText('Sonraki sayfaya git'));
/** Süren istek bitince Yenile'ye basar (istek sürerken düğme kapalıdır). */
async function refresh() {
  await waitFor(() => expect(screen.getByText('Yenile')).toBeEnabled());
  fireEvent.click(screen.getByText('Yenile'));
}
const bodyRows = () => within(screen.getByRole('table', { name: 'Çekmece kaydı' })).getAllByRole('row').slice(1);
/** Kullanıcı ekranda beklerken geçen süre. */
const wait = (ms: number) => vi.setSystemTime(Date.now() + ms);

/** Elle bırakılan yanıt. */
function gate() {
  let release!: () => void;
  const opened = new Promise<void>((done) => { release = done; });
  return { opened, release };
}

// Sayfalar tembel yüklenir; soğuk başlangıç ilk testin bekleme süresinden yemesin.
beforeAll(async () => {
  await Promise.all([import('../../PanelLayout'), import('./PosDrawerLogPage'), ...LANGUAGES.map(loadDictionary)]);
}, 120_000);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse(NOW) });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  // Sunucu boş `reason=`, `result=`, `branchId=` için 400 döner: hiçbir testte boş alan gitmemeli.
  const empty = queries().filter((q) => Object.values(q).some((v) => v === ''));
  calls = [];
  expect(empty).toEqual([]);
});

/** Her süzgeçten en az bir kayıt: üç şube, iki kişi, bütün nedenler ve sonuçlar. */
const mixed = () => many(60, (i) => {
  const [staffId, staffName] = i % 3 ? [AYSE, 'Ayşe'] : [MEHMET, 'Mehmet'];
  return {
    branchId: i % 6 === 5 ? ARSIV : i % 2 ? MERKEZ : KADIKOY, staffId, staffName,
    reason: REASONS[i % 5], status: ['OK', 'FAILED', 'OK', 'PENDING', 'TIMEOUT', 'OK', 'SENT'][i % 7],
  };
});

describe('süzgeç ve sayfa', () => {
  it('ilk istek seçili şubenin ilk sayfasını ister, süzgeç ve tarih göndermez', async () => {
    open(sunucu(mixed()));
    await totals(30, 14, 8);
    expect(queries()).toEqual([FIRST]);
  });

  it('her neden, sonuç, personel ve terminal seçimi kendi sorgusunu gönderir; Tümü alanı sorgudan çıkarır', async () => {
    open(sunucu(mixed()));
    await totals(30, 14, 8);
    const cases = [
      ['Neden', 'reason', { Satışsız: 'NO_SALE', Satış: 'SALE', İade: 'REFUND', 'Para girişi': 'CASH_IN', 'Para çıkışı': 'CASH_OUT' }],
      ['Sonuç', 'result', { Açıldı: 'opened', Bekliyor: 'waiting', Başarısız: 'failed' }],
      ['Personel', 'staffId', { Ayşe: AYSE, Mehmet: MEHMET }],
      ['Terminal', 'terminalId', { 'Kasa 1': KASA_K }],
    ] as const;
    for (const [label, key, values] of cases) {
      for (const [name, value] of Object.entries(values)) {
        await choose(label, name);
        await waitFor(() => expect(last()).toEqual({ ...FIRST, [key]: value }));
      }
      await choose(label, 'Tümü');
      await waitFor(() => expect(last()).toEqual(FIRST));
    }
  });

  it('süzgeçler birlikte gider; temizle hepsini birden kaldırır', async () => {
    const rows = mixed();
    open(sunucu(rows));
    await totals(30, 14, 8);
    await choose('Neden', 'Satış');
    await choose('Sonuç', 'Açıldı');
    await screen.findByRole('table');
    await choose('Personel', 'Ayşe');
    await screen.findByRole('table');
    await choose('Terminal', 'Kasa 1');
    await waitFor(() => expect(last()).toEqual({ ...FIRST, reason: 'SALE', result: 'opened', staffId: AYSE, terminalId: KASA_K }));
    const count = rows.filter((r) => r.branchId === KADIKOY && r.reason === 'SALE' && r.status === 'OK' && r.staffId === AYSE).length;
    await totals(count, count, 0);
    expect(bodyRows()).toHaveLength(count);
    fireEvent.click(screen.getByText('Süzgeçleri temizle'));
    await waitFor(() => expect(last()).toEqual(FIRST));
    await totals(30, 14, 8);
    expect(screen.queryByText('Süzgeçleri temizle')).toBeNull();
  });

  it.each([
    ['Neden', 'Satışsız', { reason: 'NO_SALE' }],
    ['Sonuç', 'Açıldı', { result: 'opened' }],
    ['Personel', 'Ayşe', { staffId: AYSE }],
    ['Terminal', 'Kasa 1', { terminalId: KASA_K }],
  ])('%s değişince ilk sayfaya döner', async (label, name, extra) => {
    open(sunucu(many(80)));
    await pageText('1–25 / 80');
    next();
    await pageText('26–50 / 80');
    expect(last().offset).toBe('25');
    await choose(label, name);
    await pageText('1–25 / 80');
    expect(last()).toMatchObject({ ...FIRST, ...extra });
  });

  it('sayfa boyu değişince baştan başlar ve yeni sınırı gönderir', async () => {
    open(sunucu(many(120)));
    await pageText('1–25 / 120');
    next();
    await pageText('26–50 / 120');
    await choose('Sayfa başına satır', '50');
    await pageText('1–50 / 120');
    expect(last()).toMatchObject({ limit: '50', offset: '0' });
    next();
    await pageText('51–100 / 120');
    expect(last()).toMatchObject({ limit: '50', offset: '50' });
    expect(bodyRows()).toHaveLength(50);
  });

  it('sonraki sayfa ilk yanıttaki aralığı gönderir; araya giren açılış satır kaydırmaz', async () => {
    const rows = many(60, (i) => ({ note: 'not-' + i }));
    open(sunucu(rows));
    await screen.findByText('not-24');
    wait(5 * 60_000);
    rows.unshift(row(0, { id: uid(9999), at: new Date(Date.now() - 1000).toISOString(), note: 'yeni açılış' }));
    next();
    await screen.findByText('not-25');
    expect(last()).toEqual({ ...FIRST, offset: '25', from: '2026-06-10T09:00:00.000Z', to: NOW });
    expect(screen.queryByText('not-24')).toBeNull();
    // Üçüncü sayfa ve geri dönüş de aynı aralıkta kalır.
    next();
    await screen.findByText('not-50');
    expect(last()).toMatchObject({ offset: '50', from: '2026-06-10T09:00:00.000Z', to: NOW });
    fireEvent.click(screen.getByLabelText('Önceki sayfaya git'));
    await screen.findByText('not-25');
    fireEvent.click(screen.getByLabelText('Önceki sayfaya git'));
    await screen.findByText('not-0');
    expect(last()).toEqual({ ...FIRST, from: '2026-06-10T09:00:00.000Z', to: NOW });
    expect(screen.queryByText('yeni açılış')).toBeNull();
    // Yenile sabit aralığı bırakır, ilk sayfaya döner ve yeni kaydı getirir.
    next();
    await screen.findByText('not-25');
    await refresh();
    await screen.findByText('yeni açılış');
    expect(last()).toEqual(FIRST);
    await pageText('1–25 / 61');
  });

  it('yenilemeden sonra çevrilen sayfa yeni yanıtın aralığını kullanır', async () => {
    open(sunucu(many(60)));
    await pageText('1–25 / 60');
    next();
    await pageText('26–50 / 60');
    wait(10 * 60_000);
    await refresh();
    await pageText('1–25 / 60');
    next();
    await pageText('26–50 / 60');
    expect(last()).toMatchObject({ offset: '25', from: '2026-06-10T09:10:00.000Z', to: '2026-06-11T09:10:00.000Z' });
  });

  it('tarih aralığı değişince sayfa ve sabit aralık sıfırlanır', async () => {
    open(sunucu(many(60)));
    await pageText('1–25 / 60');
    next();
    await pageText('26–50 / 60');
    await choose('Tarih aralığı', 'Bugün');
    await pageText('1–25 / 60');
    expect(last()).toEqual({ ...FIRST, from: '2026-06-10T21:00:00.000Z', to: '2026-06-11T21:00:00.000Z' });
    wait(1000);
    await choose('Tarih aralığı', 'Son 24 saat');
    await waitFor(() => expect(last()).toEqual(FIRST));
  });

  it('toplamlar sayfanın değil sunucunun: 1.100 kayıtta her sayfada aynı', async () => {
    open(sunucu(many(1100, (i) => ({ reason: i % 4 ? 'SALE' : 'NO_SALE', status: i % 10 ? 'OK' : 'TIMEOUT' }))));
    await totals(1100, 990, 110);
    expect(screen.getByText('Satışsız açılış · 220')).toBeVisible();
    expect(bodyRows()).toHaveLength(25);
    // Yeni sunucuda bütün kayıtlar süzülür; "yalnızca son 1.000" uyarısı çıkmaz.
    expect(screen.queryByText(/kaydı tarar/)).toBeNull();
    next();
    await pageText('26–50 / 1100');
    await totals(1100, 990, 110);
    expect(screen.getByText('Satışsız açılış · 220')).toBeVisible();
  });

  it('kayıt azalınca boş sayfada kalmaz, var olan son sayfaya döner', async () => {
    const rows = many(60, () => ({ status: 'PENDING' }));
    open(sunucu(rows));
    await pageText('1–25 / 60');
    await choose('Sonuç', 'Bekliyor');
    await pageText('1–25 / 60');
    next();
    await pageText('26–50 / 60');
    // Bekleyen komutlar bu arada yanıtlanır.
    rows.slice(20).forEach((r) => { r.status = 'OK'; });
    next();
    await pageText('1–20 / 20');
    expect(bodyRows()).toHaveLength(20);
  });

  it('eski süzgecin geç gelen yanıtı yeni süzgecin satırlarını ezmez', async () => {
    const answer = sunucu([row(1, { reason: 'SALE', note: 'satış satırı' }), row(2, { reason: 'REFUND', note: 'iade satırı' })]);
    const slow = gate();
    let released = false;
    open(async (req: FakeRequest) => {
      const body = answer(req);
      if (req.query.get('reason') === 'SALE') { await slow.opened; released = true; }
      return body;
    });
    await screen.findByText('satış satırı');
    await choose('Neden', 'Satış');
    await waitFor(() => expect(last().reason).toBe('SALE'));
    // Yanıt beklenirken önceki süzgecin satırları yeni süzgecinmiş gibi durmaz.
    expect(screen.queryByText('iade satırı')).toBeNull();
    expect(screen.getByRole('status', { name: 'Yükleniyor' })).toBeInTheDocument();
    await choose('Neden', 'İade');
    await screen.findByText('iade satırı');
    await act(async () => { slow.release(); });
    await waitFor(() => expect(released).toBe(true));
    await act(async () => { await new Promise((done) => setTimeout(done, 50)); });
    expect(screen.getByText('iade satırı')).toBeVisible();
    expect(screen.queryByText('satış satırı')).toBeNull();
    await totals(1, 1, 0);
  });
});

describe('şube', () => {
  it('panelde seçili şubeyle açılır; Tüm şubeler şubeyi göndermez ve seçimi bozmaz', async () => {
    localStorage.setItem('secili-sube:' + ACCOUNT_ID, MERKEZ);
    open(sunucu(mixed()));
    await totals(20, 8, 6);
    expect(queries()).toEqual([{ ...FIRST, branchId: MERKEZ }]);
    expect(screen.queryByRole('columnheader', { name: 'Şube' })).toBeNull();

    await choose('Şube', 'Tüm şubeler');
    await totals(60, 26, 17);
    expect(last()).toEqual({ limit: '25', offset: '0' });
    expect(localStorage.getItem('secili-sube:' + ACCOUNT_ID)).toBe(MERKEZ);
    // Arşivdeki şube seçicide yoktur ama kayıtlarında adıyla görünür.
    expect(screen.getByRole('columnheader', { name: 'Şube' })).toBeVisible();
    expect(bodyRows().slice(0, 6).map((r) => within(r).getAllByRole('cell')[1].textContent)).toEqual(['Kadıköy', 'Merkez', 'Kadıköy', 'Merkez', 'Kadıköy', 'Eski Şube']);

    await choose('Şube', 'Yılmaz Kafe · Kadıköy');
    await waitFor(() => expect(last()).toEqual(FIRST));
    await totals(30, 14, 8);
    expect(localStorage.getItem('secili-sube:' + ACCOUNT_ID)).toBe(KADIKOY);
  });

  it('adresteki şube son seçimden önce gelir', async () => {
    localStorage.setItem('secili-sube:' + ACCOUNT_ID, KADIKOY);
    open(sunucu(mixed()), { search: '?sube=' + MERKEZ });
    await totals(20, 8, 6);
    expect(queries()).toEqual([{ ...FIRST, branchId: MERKEZ }]);
  });

  it('tek etkin şubede de Tüm şubeler seçilebilir (arşivdeki şubenin kayıtları için)', async () => {
    open(sunucu(mixed()), { routes: { 'GET /me/branches': units.slice(0, 1) } });
    await totals(30, 14, 8);
    expect((await options('Şube')).map((o) => o.textContent)).toEqual(['Tüm şubeler', 'Yılmaz Kafe · Kadıköy']);
  });

  it('kapsam değişince sayfa, sabit aralık, personel ve terminal seçimi sıfırlanır; neden kalır', async () => {
    open(sunucu(many(80)));
    await pageText('1–25 / 80');
    await choose('Neden', 'Satışsız');
    await pageText('1–25 / 80');
    await choose('Personel', 'Ayşe');
    await pageText('1–25 / 80');
    await choose('Terminal', 'Kasa 1');
    await pageText('1–25 / 80');
    next();
    await pageText('26–50 / 80');
    await choose('Şube', 'Tüm şubeler');
    await pageText('1–25 / 80');
    expect(last()).toEqual({ limit: '25', offset: '0', reason: 'NO_SALE' });
  });

  it('farklı şubelerdeki aynı adlı terminaller şube adıyla ayrılır ve doğru kimlikle süzülür', async () => {
    open(sunucu(mixed()));
    await totals(30, 14, 8);
    await choose('Şube', 'Tüm şubeler');
    await totals(60, 26, 17);
    expect((await options('Terminal')).map((o) => o.textContent)).toEqual(['Tümü', 'Eski Şube · Eski Kasa', 'Kadıköy · Kasa 1', 'Merkez · Kasa 1']);
    fireEvent.click(screen.getByRole('option', { name: 'Merkez · Kasa 1' }));
    await waitFor(() => expect(last()).toEqual({ limit: '25', offset: '0', terminalId: KASA_M }));
    await totals(20, 8, 6);
    // Süzgeç seçiliyken öteki terminaller listeden düşmez.
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    expect(await options('Terminal')).toHaveLength(4);
  });
});

describe('fiş bağlantısı', () => {
  const SALE_K = uid(501);
  const linked = () => [
    row(1, { reason: 'SALE', ticketId: uid(301), ticketNumber: 418, saleId: SALE_K, note: 'fişli' }),
    // Satış kaydı yok ya da o şubede fiş yetkisi yok: numara gelir, fiş gelmez.
    row(2, { reason: 'SALE', ticketId: uid(302), ticketNumber: 9002, note: 'fişsiz' }),
    row(3, { note: 'adisyonsuz' }),
  ];

  it('yalnız sunucunun fiş verdiği satırda çıkar ve o satışı açar', async () => {
    const detail = vi.fn(() => new Promise(() => undefined));
    open(sunucu(linked()), { routes: { ['GET /sales/' + SALE_K]: detail } });
    await screen.findByText('fişsiz');
    const buttons = within(screen.getByRole('table')).getAllByRole('button');
    expect(buttons.map((b) => b.textContent)).toEqual(['Fişi aç #418']);
    expect(within(screen.getByText('fişli').closest('tr')!).getByRole('button', { name: 'Fişi aç #418' })).toBe(buttons[0]);
    fireEvent.click(buttons[0]);
    expect(await screen.findByRole('dialog')).toBeVisible();
    await waitFor(() => expect(detail).toHaveBeenCalledTimes(1));
  });

  it('fiş yetkisi oturum sırasında kalkınca bağlantı ve açık pencere kapanır', async () => {
    let access = managerAccess();
    const answer = sunucu(linked());
    open(answer, { routes: { 'GET /me/access': () => access, ['GET /sales/' + SALE_K]: () => new Promise(() => undefined) } });
    fireEvent.click(await screen.findByRole('button', { name: 'Fişi aç #418' }));
    await screen.findByRole('dialog');
    access = managerAccess(false);
    // Bağlantı kopup gelince bayat yetki yeniden okunur; ekrandaki kayıt yanıtı daha eskidir.
    wait(61_000);
    act(() => { window.dispatchEvent(new Event('offline')); window.dispatchEvent(new Event('online')); });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText('fişli')).toBeInTheDocument();
    expect(screen.queryByText('Fişi aç #418')).toBeNull();
  });
});

describe('boş, bekleyen ve hatalı yanıt', () => {
  it('yanıt gelene kadar yükleniyor, kayıt yoksa sıfır toplam ve Kayıt yok gösterir', async () => {
    const slow = gate();
    open(async (req: FakeRequest) => { await slow.opened; return sunucu([])(req); });
    await waitFor(() => expect(queries()).toHaveLength(1));
    expect(screen.getByRole('status', { name: 'Yükleniyor' })).toBeInTheDocument();
    expect(screen.queryByText('Kayıt yok')).toBeNull();
    slow.release();
    await screen.findByText('Kayıt yok');
    await totals(0, 0, 0);
    expect(screen.queryByRole('status', { name: 'Yükleniyor' })).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByLabelText('Sonraki sayfaya git')).toBeNull();
  });

  it('403 iletisini gösterir ve daha geniş ya da eski biçimde istek denemez', async () => {
    open(() => forbidden('Bu şubenin çekmece kaydını görme yetkiniz yok.'));
    expect(await screen.findByText('Bu şubenin çekmece kaydını görme yetkiniz yok.')).toBeVisible();
    expect(queries()).toEqual([FIRST]);
    expect(screen.queryByText('Kayıt yok')).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('yetki sonradan kalkarsa eski satırları göstermeyi bırakır', async () => {
    let allowed = true;
    const answer = sunucu([row(1, { note: 'gizli satır' })]);
    open((req: FakeRequest) => (allowed ? answer(req) : forbidden('Bu işlem için yetkiniz yok.')));
    await screen.findByText('gizli satır');
    await choose('Şube', 'Tüm şubeler');
    await screen.findByText('gizli satır');
    allowed = false;
    // Aynı sorgu yeniden okunur: elde veri varken gelen 403 de satırları gizler.
    wait(1000);
    act(() => { window.dispatchEvent(new Event('offline')); window.dispatchEvent(new Event('online')); });
    expect(await screen.findByText('Bu işlem için yetkiniz yok.')).toBeVisible();
    expect(screen.queryByText('gizli satır')).toBeNull();
    expect(last()).toEqual({ limit: '25', offset: '0' });
  });

  it('500 iletisini gösterir; Tekrar dene aynı sorguyla kaydı getirir', async () => {
    let broken = true;
    const answer = sunucu([row(1, { note: 'gelen satır' })]);
    open((req: FakeRequest) => (broken ? reply(500, { statusCode: 500, message: 'Internal server error' }) : answer(req)));
    expect(await screen.findByText('Sistemde geçici bir sorun var. Biraz sonra tekrar deneyin.')).toBeVisible();
    expect(queries()).toEqual([FIRST]);
    broken = false;
    fireEvent.click(screen.getByRole('button', { name: 'Tekrar dene' }));
    await screen.findByText('gelen satır');
    expect(queries()).toEqual([FIRST, FIRST]);
  });

  it('yeni sunucunun sonraki sayfada verdiği 400 eski sürüm sayılmaz', async () => {
    let broken = false;
    const answer = sunucu(many(60));
    open((req: FakeRequest) => (broken ? badRequest('Tarih geçersiz.') : answer(req)));
    await pageText('1–25 / 60');
    broken = true;
    next();
    expect(await screen.findByText('Tarih geçersiz.')).toBeVisible();
    expect(queries()).toHaveLength(2);
    expect(last().offset).toBe('25');
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('yeni sunucu ilk sayfada 400 verirse eski biçimdeki 1.000 satırlık yanıt sayfa sanılmaz', async () => {
    const answer = sunucu(many(60));
    open((req: FakeRequest) => (req.query.has('limit') ? badRequest('Tarih geçersiz.') : answer(req)));
    expect(await screen.findByText('Tarih geçersiz.')).toBeVisible();
    expect(screen.queryByRole('table')).toBeNull();
  });
});

describe('eski sunucu', () => {
  const rows = () => many(60, (i) => ({
    note: 'not-' + i, reason: i % 2 ? 'SALE' : 'NO_SALE', status: i % 3 ? 'OK' : 'FAILED', staffName: i < 30 ? 'Ayşe' : 'Mehmet',
  }));

  it('400 alınca yalnız şubeyle yeniden sorar; süzgeç ve sayfa ekranda çalışır, bütün şubeler sunulmaz', async () => {
    open(eskiSunucu(rows()));
    await totals(60, 40, 20);
    expect(queries()).toEqual([FIRST, { branchId: KADIKOY }]);
    expect((await options('Şube')).map((o) => o.textContent)).toEqual(['Yılmaz Kafe · Kadıköy', 'Yılmaz Kafe · Merkez']);
    fireEvent.click(screen.getByRole('option', { name: 'Yılmaz Kafe · Kadıköy' }));
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    expect(screen.queryByLabelText('Personel')).toBeNull();
    next();
    await screen.findByText('not-25');
    await choose('Neden', 'Satışsız');
    await pageText('1–25 / 30');
    expect(screen.getByText('not-0')).toBeVisible();
    await choose('Sonuç', 'Başarısız');
    fireEvent.change(screen.getByRole('searchbox', { name: 'Personel, terminal veya not' }), { target: { value: 'MEHMET' } });
    await waitFor(() => expect(bodyRows()).toHaveLength(5));
    // Özet sunucunun dönem özetidir; eşleşen sayı ayrı yazılır.
    expect(screen.getByText('Dönem özeti değişmez. Eşleşen kayıt sayısı 5.')).toBeVisible();
    await totals(60, 40, 20);
    expect(queries()).toHaveLength(2);
    // Sürüm öğrenildi: yenileme artık 400 almadan tek istekle olur.
    wait(1000);
    await refresh();
    await waitFor(() => expect(queries()).toHaveLength(3));
    expect(last()).toEqual({ branchId: KADIKOY });
  });

  it('1.000 satırı aşan dönemde süzgecin eksik kaldığını söyler', async () => {
    open(eskiSunucu(many(1100)));
    await totals(1100, 1100, 0);
    expect(screen.getByText('Süzgeçler yalnızca son 1000 kaydı tarar. Tüm kayıtları görmek için tarih aralığını daraltın.')).toBeVisible();
    await pageText('1–25 / 1000');
  });

  it('gün seçilince de yalnız şube ve tarih gider; öteki şubede sürüm yeniden denenir', async () => {
    const all = [...rows(), ...many(12, (i) => ({ id: uid(5000 + i), branchId: MERKEZ, note: 'merkez-' + i }))];
    open(eskiSunucu(all));
    await totals(60, 40, 20);
    await choose('Tarih aralığı', 'Dün');
    await screen.findByText('Kayıt yok');
    // İkinci istek 400 almadan, doğrudan eski biçimde gider.
    expect(queries().slice(2)).toEqual([{ branchId: KADIKOY, from: '2026-06-09T21:00:00.000Z', to: '2026-06-10T21:00:00.000Z' }]);
    await choose('Şube', 'Yılmaz Kafe · Merkez');
    await waitFor(() => expect(last()).toMatchObject({ branchId: MERKEZ }));
    await waitFor(() => expect(last()).not.toHaveProperty('limit'));
    expect(screen.queryByText(/should not exist/)).toBeNull();
  });
});

describe('gün aralığı', () => {
  it('Bugün, Dün ve Son 7 gün şubenin gece yarısından başlar', async () => {
    // İstanbul'da 11 Haziran başladı, UTC'de hâlâ 10 Haziran.
    vi.setSystemTime(Date.parse('2026-06-10T21:30:00.000Z'));
    open(sunucu([]));
    await screen.findByText('Kayıt yok');
    const cases = {
      Bugün: ['2026-06-10T21:00:00.000Z', '2026-06-11T21:00:00.000Z'],
      Dün: ['2026-06-09T21:00:00.000Z', '2026-06-10T21:00:00.000Z'],
      'Son 7 gün': ['2026-06-04T21:00:00.000Z', '2026-06-11T21:00:00.000Z'],
    };
    for (const [name, [from, to]] of Object.entries(cases)) {
      await choose('Tarih aralığı', name);
      await waitFor(() => expect(last()).toEqual({ ...FIRST, from, to }));
    }
    expect(screen.getByText('Europe/Istanbul')).toBeVisible();
  });

  it('saat değişen gün 24 saat sayılmaz', async () => {
    vi.setSystemTime(Date.parse('2026-10-26T09:00:00.000Z'));
    open(sunucu([]), { timezone: 'Europe/Berlin' });
    await screen.findByText('Kayıt yok');
    await choose('Tarih aralığı', 'Dün');
    // 25 Ekim 25 saat sürer.
    await waitFor(() => expect(last()).toMatchObject({ from: '2026-10-24T22:00:00.000Z', to: '2026-10-25T23:00:00.000Z' }));
    vi.setSystemTime(Date.parse('2026-03-30T09:00:00.000Z'));
    await choose('Tarih aralığı', 'Bugün');
    await choose('Tarih aralığı', 'Dün');
    // 29 Mart 23 saat sürer.
    await waitFor(() => expect(last()).toMatchObject({ from: '2026-03-28T23:00:00.000Z', to: '2026-03-29T22:00:00.000Z' }));
  });

  it('92 gün saat geri alınsa da kabul edilir; 93 gün istek göndermeden uyarır', async () => {
    vi.setSystemTime(Date.parse('2026-11-05T09:00:00.000Z'));
    open(sunucu([]), { timezone: 'Europe/Berlin' });
    await screen.findByText('Kayıt yok');
    await choose('Tarih aralığı', 'Özel aralık');
    await waitFor(() => expect(last()).toMatchObject({ from: '2026-11-04T23:00:00.000Z', to: '2026-11-05T23:00:00.000Z' }));
    // Bitiş önce geriye alınır; bu arada başlangıç bitişten sonradır.
    fireEvent.change(screen.getByLabelText('Bitiş'), { target: { value: '2026-10-31' } });
    expect(screen.getByRole('alert')).toHaveTextContent('Bitiş tarihi başlangıçtan önce olamaz.');
    let sent = queries().length;
    fireEvent.change(screen.getByLabelText('Başlangıç'), { target: { value: '2026-08-01' } });
    await waitFor(() => expect(last()).toEqual({ ...FIRST, from: '2026-07-31T22:00:00.000Z', to: '2026-10-31T23:00:00.000Z' }));
    await screen.findByText('Kayıt yok');
    expect(queries()).toHaveLength(sent + 1);
    sent = queries().length;
    fireEvent.change(screen.getByLabelText('Başlangıç'), { target: { value: '2026-07-31' } });
    expect(screen.getByRole('alert')).toHaveTextContent('93 gün seçili · En fazla 92 gün');
    expect(screen.getByLabelText('Başlangıç')).toHaveAccessibleDescription('93 gün seçili · En fazla 92 gün');
    expect(screen.queryByText('Kayıt yok')).toBeNull();
    expect(screen.getByRole('button', { name: 'Yenile' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Başlangıç'), { target: { value: '' } });
    expect(screen.getByRole('alert')).toHaveTextContent('Tarih seçin.');
    await act(async () => { await new Promise((done) => setTimeout(done, 50)); });
    expect(queries()).toHaveLength(sent);
  });

  it('özel aralıkta gün değişince sayfa sıfırlanır, sayfa çevirince aynı günler gider', async () => {
    open(sunucu(many(60)));
    await pageText('1–25 / 60');
    await choose('Tarih aralığı', 'Özel aralık');
    await pageText('1–25 / 60');
    next();
    await pageText('26–50 / 60');
    expect(last()).toEqual({ ...FIRST, offset: '25', from: '2026-06-10T21:00:00.000Z', to: '2026-06-11T21:00:00.000Z' });
    fireEvent.change(screen.getByLabelText('Başlangıç'), { target: { value: '2026-06-10' } });
    await waitFor(() => expect(last()).toEqual({ ...FIRST, from: '2026-06-09T21:00:00.000Z', to: '2026-06-11T21:00:00.000Z' }));
  });
});

describe('okunabilirlik', () => {
  it('denetimler, tablo ve sayfa düğmeleri adıyla bulunur; satır bütün alanları gösterir', async () => {
    open(sunucu([
      row(0, { reason: 'CASH_IN', status: 'FAILED', errorCode: 'X', error: 'Açılmadı', note: 'bozuk para' }),
      row(1, { reason: 'SALE', status: 'SENT', staffId: null, staffName: null, terminalId: null }),
      ...many(30).slice(2),
    ]));
    await pageText('1–25 / 30');
    for (const name of ['Şube', 'Tarih aralığı', 'Neden', 'Sonuç', 'Personel', 'Terminal', 'Sayfa başına satır']) {
      expect(screen.getByRole('combobox', { name: new RegExp('^' + name) })).toBeEnabled();
    }
    expect(screen.getByRole('button', { name: 'Sonraki sayfaya git' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Önceki sayfaya git' })).toBeDisabled();
    expect(screen.getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['Tarih', 'Neden', 'Personel', 'Terminal', 'Not', 'Sonuç']);
    const cells = (n: number) => within(bodyRows()[n]).getAllByRole('cell').map((c) => c.textContent);
    expect(cells(0)).toEqual(['11 Haz 2026 11:59:00', 'Para girişi', 'Ayşe', 'Kasa 1', 'bozuk para', 'BaşarısızAçılmadı']);
    expect(cells(1)).toEqual(['11 Haz 2026 11:58:00', 'Satış', '–', '–', '–', 'Bekliyor']);
  });

  it('sunucunun bütün durumları doğru sonuca, nedeni boş kayıt çizgiye çevrilir', async () => {
    // Durumlar sunucudaki PosDeviceCommand kayıtlarından; yalnız OK açılmış, PENDING ve SENT bekleyendir.
    const states = { OK: 'Açıldı', PENDING: 'Bekliyor', SENT: 'Bekliyor', FAILED: 'Başarısız', TIMEOUT: 'Başarısız', NO_BRIDGE: 'Başarısız', UNSUPPORTED: 'Başarısız' };
    open(sunucu(Object.keys(states).map((status, i) => row(i, { status, reason: i ? 'REFUND' : null }))));
    await totals(7, 1, 4);
    expect(bodyRows().map((r) => within(r).getAllByRole('cell').at(-1)!.textContent)).toEqual(Object.values(states));
    expect(bodyRows().map((r) => within(r).getAllByRole('cell')[1].textContent)).toEqual(['–', ...Array(6).fill('İade')]);
  });

  it('telefonda şube, terminal, personel ve not satırın içinde kalır', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((media) => ({
      matches: /max-width/.test(media), media, onchange: null, addListener: () => undefined, removeListener: () => undefined,
      addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => false,
    }) as MediaQueryList);
    open(sunucu([row(0, { branchId: MERKEZ, note: 'bozuk para' })]), { search: '?sube=' + MERKEZ });
    await totals(1, 1, 0);
    await choose('Şube', 'Tüm şubeler');
    await waitFor(() => expect(bodyRows()[0]).toHaveTextContent('Merkez'));
    for (const text of ['Merkez', 'Kasa 1', 'Ayşe', 'bozuk para', 'Açıldı']) expect(bodyRows()[0]).toHaveTextContent(text);
    expect(screen.getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['Tarih', 'Neden', 'Sonuç']);
  });

  it.each([
    ['en', 'Last 24 hours', 'Staff, terminal or note', 'Period totals stay the same. 1000 matching records.', 'Filters only search the latest 1000 records. Select a shorter date range to see all records.'],
    ['de', 'Letzte 24 Stunden', 'Personal, Terminal oder Notiz', 'Die Summen für den Zeitraum bleiben gleich. 1000 passende Einträge.', 'Die Filter durchsuchen nur die letzten 1000 Einträge. Verkürzen Sie den Zeitraum, um alle Einträge zu sehen.'],
    ['fr', 'Dernières 24 heures', 'Employé, terminal ou note', 'Le récapitulatif de la période reste inchangé. 1000 entrées correspondent aux filtres.', 'Les filtres portent uniquement sur les 1000 dernières entrées. Réduisez la période pour voir toutes les entrées.'],
    ['es', 'Últimas 24 horas', 'Personal, terminal o nota', 'El resumen del periodo no cambia. Hay 1000 registros que coinciden.', 'Los filtros solo buscan en los últimos 1000 registros. Acorta el intervalo de fechas para ver todos los registros.'],
    ['ru', 'Последние 24 часа', 'Сотрудник, терминал или примечание', 'Итоги за период не меняются. Найдено записей — 1000.', 'Фильтры применяются только к последним 1000 записям. Выберите более короткий период, чтобы увидеть все записи.'],
    ['ar', 'آخر 24 ساعة', 'الموظف أو الجهاز أو الملاحظة', 'لا يتغير ملخص الفترة. عدد السجلات المطابقة 1000.', 'تشمل التصفية آخر 1000 سجل فقط. اختر فترة أقصر لعرض كل السجلات.'],
  ])('%s dilinde yeni metinler çevrilmiş görünür', async (language, period, search, count, partial) => {
    open(eskiSunucu(many(1001)), { access: { ...managerAccess(), language } });
    expect(await screen.findByText(partial)).toBeVisible();
    expect(screen.getByText(period)).toBeVisible();
    expect(screen.getByRole('searchbox', { name: search })).toBeVisible();
    expect(screen.getByText(count)).toBeVisible();
  });
});
