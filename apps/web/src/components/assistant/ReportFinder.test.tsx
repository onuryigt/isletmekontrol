import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AiOverview } from '../../lib/ai';
import { ACCOUNT_ID, branch, ownerAccess, reply, signedInRoutes, type FakeRequest, type Route } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const overview: AiOverview = {
  greeting: 'Günaydın', driver: 'fake', providerAvailable: true, canManage: false,
  features: { assistant: true, freeText: true, document: true, invoiceRead: true, shiftExplain: false, connections: false },
  models: [], balance: { period: '2026-12', balance: 98, monthly: { granted: 100, used: 2, remaining: 98 }, extra: 0, low: false, exhausted: false },
  monthlyCredits: 100, me: { used: 2, limit: null }, retentionDays: 90, settings: null, presets: [], categories: [],
};
const title = 'En çok ciro hangi kategoride?';
const SCOPE = 'GET /notifications/preferences';
const REPORT = 'GET /sales-reports/sell-counts';
const scoped = (id: string, name: string, currency?: string) => ({ id, name, businessName: 'Yılmaz Kafe', timezone: 'Europe/Istanbul', cutoffHour: 4, currency });
const kadikoy = scoped('sube-1', 'Kadıköy');
const moda = scoped('sube-2', 'Moda');

/** İstenen aralığı aynen geri veren rapor; en üstteki kategori şubeye göre değişir. */
const report = (req: FakeRequest, extra: Record<string, unknown> = {}) => ({
  slug: 'sell-counts', title: 'Satış adetleri', description: '', paged: false, limit: 100, offset: 0, branchCount: 1,
  generatedAt: '2026-12-21T07:30:00.000Z',
  columns: [{ key: 'label', label: 'Kategori', kind: 'text' }, { key: 'revenue', label: 'Ciro', kind: 'money' }, { key: 'share', label: 'Pay', kind: 'percent' }],
  rows: [{ label: 'Kategori ' + req.query.get('branchId'), revenue: 100, share: 100 }],
  cards: [{ key: 'top', label: 'En çok', value: 'Kart ' + req.query.get('branchId'), kind: 'text' }, { key: 'revenue', label: 'Toplam', value: 100, kind: 'money' }],
  range: { fromDay: req.query.get('from'), toDay: req.query.get('to') },
  ...extra,
});

async function open(branches: ReturnType<typeof scoped>[], extra: Record<string, Route> = {}) {
  const access = ownerAccess();
  access.permissions.AI_USE = 'ACCOUNT';
  const { api } = renderApp('/panel', {
    accountId: ACCOUNT_ID, token: 'token',
    routes: {
      ...signedInRoutes(access),
      // Kişinin gördüğü bütün şubeler: satış ve asistan izninin kesişiminden geniştir.
      'GET /branches': [kadikoy, moda, scoped('yalniz-satis', 'Bostancı')].map((b) => ({ ...branch, id: b.id, name: b.name })),
      'GET /ai': overview,
      'GET /sales-reports': [{ slug: 'sell-counts', title: 'Satış adetleri', group: 'Ürün', description: '', filters: ['range'] }],
      [SCOPE]: { categories: [], assistantBriefBranches: branches },
      [REPORT]: report,
      ...extra,
    },
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Asistanı aç' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Rapor ara' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Satış raporları' }));
  await dialog.findByRole('button', { name: /Satış adetleri/ });
  const requests = () => api.calls.filter((c) => c.path.startsWith('/sales-reports/')).map((c) => c.query.get('branchId'));
  const ask = async (name = title) => userEvent.click(await dialog.findByRole('button', { name }));
  const choose = async (b: { name: string }) => {
    await userEvent.click(dialog.getByRole('combobox', { name: 'Şube' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Yılmaz Kafe · ' + b.name }));
  };
  const period = async (name: string) => {
    await userEvent.click(dialog.getByRole('combobox', { name: 'Tarih aralığı' }));
    await userEvent.click(await screen.findByRole('option', { name }));
  };
  return { api, dialog, requests, ask, choose, period };
}

/** Elle bitirilen yanıtlar: istek sırasını ve geç gelen yanıtı sınar. */
function gates() {
  const waiting = new Map<string, () => void>();
  const route = (req: FakeRequest) => new Promise((resolve) => {
    waiting.set(req.query.get('branchId')!, () => resolve(report(req)));
  });
  const finish = async (id: string) => {
    await waitFor(() => expect(waiting.has(id)).toBe(true));
    await act(async () => {
      waiting.get(id)!();
      // Yanıtın okunup ekrana işlenmesi birkaç adım sürer.
      await new Promise((r) => setTimeout(r, 50));
    });
  };
  return { route, finish };
}

/** İnternet kopup geri gelmiş gibi açık sorguları yeniden kontrol ettirir. */
const reconnect = () => act(async () => {
  window.dispatchEvent(new Event('offline'));
  window.dispatchEvent(new Event('online'));
});

const setNow = (now: string) => vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) });
const catalog = (slug: string) => ({ 'GET /sales-reports': [
  { slug: 'sell-counts', title: 'Satış adetleri', group: 'Ürün', description: '', filters: ['range'] },
  { slug, title: 'Diğer rapor', group: 'Ciro', description: '', filters: ['range'] },
] });

afterEach(() => { vi.useRealTimers(); });

describe('Asistanda rapor sorusu', () => {
  it('yalnız satış ve asistan izninin birlikte geçtiği şubeleri sunar', async () => {
    const { dialog, ask } = await open([kadikoy, moda]);
    await ask();
    await userEvent.click(dialog.getByRole('combobox', { name: 'Şube' }));
    const options = within(await screen.findByRole('listbox')).getAllByRole('option').map((o) => o.textContent);
    expect(options).toEqual(['Yılmaz Kafe · Kadıköy', 'Yılmaz Kafe · Moda']);
  });

  it.each<[string, Route]>([
    ['kesişim boşsa', { categories: [], assistantBriefBranches: [] }],
    ['sunucu kesişimi bildirmiyorsa', { categories: [] }],
    ['kesişim alınamıyorsa', reply(503, { message: 'Alınamadı.' })],
  ])('%s hazır rapor sorusu sunmaz', async (_name, scope) => {
    const { api, dialog, requests } = await open([], { [SCOPE]: scope });
    await waitFor(() => expect(api.find('GET', '/notifications/preferences')).toHaveLength(1));
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(dialog.queryByRole('button', { name: title })).toBeNull();
    expect(requests()).toEqual([]);
  });

  it('birden çok şubede seçim yapılmadan rapor istemez, seçilince yalnız o şubeyi ister', async () => {
    const { dialog, requests, ask, choose } = await open([kadikoy, moda]);
    await ask();
    expect(dialog.getByRole('combobox', { name: 'Tarih aralığı' })).toHaveAttribute('aria-disabled', 'true');
    expect(dialog.queryByRole('link', { name: 'Raporu aç' })).toBeNull();
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(requests()).toEqual([]);
    await choose(moda);
    expect(await dialog.findByText('Kart sube-2')).toBeVisible();
    expect(requests()).toEqual(['sube-2']);
    expect(dialog.getByRole('link', { name: 'Raporu aç' }).getAttribute('href')).toContain('branchId=sube-2');
  });

  it('şube değişince eski yanıtı hemen kaldırır', async () => {
    const { route, finish } = gates();
    const { dialog, ask, choose } = await open([kadikoy, moda], { [REPORT]: route });
    await ask();
    await choose(kadikoy);
    await finish('sube-1');
    expect(dialog.getByText('Kart sube-1')).toBeVisible();
    await choose(moda);
    expect(dialog.queryByText(/sube-1/)).toBeNull();
    await finish('sube-2');
    expect(dialog.getByText('Kart sube-2')).toBeVisible();
    expect(dialog.queryByText(/sube-1/)).toBeNull();
  });

  it('eski şubenin geç gelen yanıtını ne beklerken ne de yeni yanıttan sonra gösterir', async () => {
    const { route, finish } = gates();
    const { dialog, ask, choose, requests } = await open([kadikoy, moda], { [REPORT]: route });
    await ask();
    await choose(kadikoy);
    await choose(moda);
    await waitFor(() => expect(requests()).toEqual(['sube-1', 'sube-2']));
    await finish('sube-1');
    expect(dialog.queryByText(/sube-1/)).toBeNull();
    await finish('sube-2');
    expect(dialog.getByText('Kart sube-2')).toBeVisible();
    expect(dialog.queryByText(/sube-1/)).toBeNull();
  });

  it('yeni şubenin yanıtı geldikten sonra biten eski istek ekranı değiştirmez', async () => {
    const { route, finish } = gates();
    const { dialog, ask, choose } = await open([kadikoy, moda], { [REPORT]: route });
    await ask();
    await choose(kadikoy);
    await choose(moda);
    await finish('sube-2');
    await finish('sube-1');
    expect(dialog.getByText('Kart sube-2')).toBeVisible();
    expect(dialog.queryByText(/sube-1/)).toBeNull();
  });

  it.each<[string, (req: FakeRequest) => Record<string, unknown>]>([
    ['başlangıç günü farklıysa', (req) => ({ range: { fromDay: '2020-01-01', toDay: req.query.get('to') } })],
    ['bitiş günü farklıysa', (req) => ({ range: { fromDay: req.query.get('from'), toDay: '2020-01-31' } })],
    ['tarih aralığı yoksa', () => ({ range: undefined })],
    ['birden çok şube içeriyorsa', () => ({ branchCount: 2 })],
    ['hiç şube içermiyorsa', () => ({ branchCount: 0 })],
  ])('yanıtın %s sonucu göstermez, uyarır', async (_name, extra) => {
    const { dialog, ask, requests } = await open([kadikoy], { [REPORT]: (req: FakeRequest) => report(req, extra(req)) });
    await ask();
    expect(await dialog.findByText('Rapor ve tarih aralığı doğrulanamadı.')).toBeVisible();
    expect(requests()).toEqual(['sube-1']);
    expect(dialog.queryByText(/sube-1/)).toBeNull();
    expect(dialog.queryByRole('table')).toBeNull();
  });
});

describe('Asistanda rapor kapsamının yeniden kontrolü', () => {
  const scope = (branches: ReturnType<typeof scoped>[]) => ({ categories: [], assistantBriefBranches: branches });

  it('bağlantı geri gelince kontrol sürerken ve bittikten sonra şubeyi, tarihi ve yanıtı korur', async () => {
    let finish: (() => void) | undefined;
    let hold = false;
    const { api, dialog, requests, ask, choose, period } = await open([], {
      [SCOPE]: () => hold ? new Promise((resolve) => { finish = () => resolve(scope([kadikoy, moda])); }) : scope([kadikoy, moda]),
    });
    await ask();
    await choose(moda);
    await period('Dün');
    expect(await dialog.findByText('Kart sube-2')).toBeVisible();
    const href = dialog.getByRole('link', { name: 'Raporu aç' }).getAttribute('href');
    const kept = async () => {
      expect(dialog.getByRole('combobox', { name: 'Şube' })).toHaveTextContent('Yılmaz Kafe · Moda');
      expect(dialog.getByRole('combobox', { name: 'Tarih aralığı' })).toHaveTextContent('Dün');
      expect(await dialog.findByText('Kart sube-2')).toBeVisible();
      expect(dialog.getByRole('link', { name: 'Raporu aç' })).toHaveAttribute('href', href);
    };
    hold = true;
    await reconnect();
    await waitFor(() => expect(finish).toBeDefined());
    await kept();
    await act(async () => { finish!(); await new Promise((r) => setTimeout(r, 50)); });
    await kept();
    expect(api.find('GET', '/notifications/preferences')).toHaveLength(2);
    expect(new Set(requests())).toEqual(new Set(['sube-2']));
  });

  it('kapsam alınamazsa hatayı gösterir, tekrar denenince soruları getirir', async () => {
    let fail = true;
    const { api, dialog } = await open([], {
      [SCOPE]: () => fail ? reply(503, { message: 'Şubeler alınamadı.' }) : scope([kadikoy]),
    });
    const alert = await dialog.findByRole('alert');
    expect(alert).toHaveTextContent('Şubeler alınamadı.');
    expect(dialog.queryByRole('button', { name: title })).toBeNull();
    // Raporların kendisi kapsam hatasından etkilenmez.
    expect(dialog.getByRole('button', { name: /Satış adetleri/ })).toBeEnabled();
    fail = false;
    await userEvent.click(within(alert).getByRole('button', { name: 'Tekrar dene' }));
    expect(await dialog.findByRole('button', { name: title })).toBeVisible();
    expect(dialog.queryByRole('alert')).toBeNull();
    expect(api.find('GET', '/notifications/preferences')).toHaveLength(2);
  });

  it('yeniden kontrol başarısızsa eski kapsamla yanıt göstermez, tekrar denenince seçimi geri getirir', async () => {
    let fail = false;
    const { dialog, ask, choose, period } = await open([], {
      [SCOPE]: () => fail ? reply(503, { message: 'Şubeler alınamadı.' }) : scope([kadikoy, moda]),
    });
    await ask();
    await choose(moda);
    await period('Dün');
    expect(await dialog.findByText('Kart sube-2')).toBeVisible();
    fail = true;
    await reconnect();
    const alert = await dialog.findByRole('alert');
    expect(dialog.queryByText(/sube-2/)).toBeNull();
    fail = false;
    await userEvent.click(within(alert).getByRole('button', { name: 'Tekrar dene' }));
    expect(await dialog.findByText('Kart sube-2')).toBeVisible();
    expect(dialog.getByRole('combobox', { name: 'Şube' })).toHaveTextContent('Yılmaz Kafe · Moda');
    expect(dialog.getByRole('combobox', { name: 'Tarih aralığı' })).toHaveTextContent('Dün');
  });

  it.each<[string, (d: Awaited<ReturnType<typeof open>>['dialog']) => Promise<void>]>([
    ['arama yazılmışsa', (d) => userEvent.type(d.getByRole('searchbox', { name: 'Rapor ara' }), 'satış')],
    ['rapor seçilmişse', (d) => userEvent.click(d.getByRole('button', { name: /Satış adetleri/ }))],
  ])('hata sırasında %s kapsam düzelince eski yanıtı geri açmaz', async (_name, work) => {
    let fail = false;
    const { api, dialog, ask, choose } = await open([], {
      [SCOPE]: () => fail ? reply(503, { message: 'Şubeler alınamadı.' }) : scope([kadikoy, moda]),
    });
    await ask();
    await choose(moda);
    expect(await dialog.findByText('Kart sube-2')).toBeVisible();
    fail = true;
    await reconnect();
    await dialog.findByRole('alert');
    await work(dialog);
    fail = false;
    const before = api.find('GET', SCOPE.slice(4)).length;
    await reconnect();
    await waitFor(() => expect(api.find('GET', SCOPE.slice(4)).length).toBeGreaterThan(before));
    await waitFor(() => expect(dialog.queryByRole('alert')).toBeNull());
    expect(dialog.getByRole('searchbox', { name: 'Rapor ara' })).toBeVisible();
    expect(dialog.queryByText('Kart sube-2')).toBeNull();
  });

  it('yetkisi kaldırılan şubeyi başarılı kontrolden sonra yanıtıyla birlikte kaldırır, kalan şubeyi seçtirir', async () => {
    let branches = [kadikoy, moda];
    const { dialog, ask, choose } = await open([], { [SCOPE]: () => scope(branches) });
    await ask();
    await choose(moda);
    expect(await dialog.findByText('Kart sube-2')).toBeVisible();
    branches = [kadikoy];
    await reconnect();
    await waitFor(() => expect(dialog.queryByRole('link', { name: 'Raporu aç' })).toBeNull());
    expect(dialog.queryByText(/sube-2|Moda/)).toBeNull();
    // Kalan tek şube kendiliğinden seçilmez, seçime açık kalır.
    expect(dialog.queryByText(/sube-1/)).toBeNull();
    await userEvent.click(dialog.getByRole('combobox', { name: 'Şube' }));
    const options = within(await screen.findByRole('listbox')).getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['Yılmaz Kafe · Kadıköy']);
    await userEvent.click(options[0]!);
    expect(await dialog.findByText('Kart sube-1')).toBeVisible();
  });
});

describe('Asistanda rapor yanıtının kapsamı', () => {
  const comparison = 'Şube cirosu önceki döneme göre nasıl değişti?';
  const partial = 'Bugünkü satışlar henüz tamamlanmadı. Önceki dönem tam günleri kapsar.';
  const paymentScope = 'Yalnızca satış ödemeleri gösterilir. Cari tahsilatlar ve mobil ödemeler dahil değildir.';
  const missingPayments = 'Ödeme satırı olmayan fişler ve sadakat veya personel puanıyla ödenen tutarlar bu özete dahil değildir.';
  const compared = (req: FakeRequest) => report(req, {
    slug: 'branches', title: 'Şubeler', cards: [], generatedAt: new Date().toISOString(),
    columns: [
      { key: 'branch', label: 'Şube', kind: 'text' }, { key: 'net', label: 'Net ciro', kind: 'money' },
      { key: 'prevNet', label: 'Önceki dönem', kind: 'money' }, { key: 'change', label: 'Değişim', kind: 'percent' },
    ],
    rows: [{ branch: 'Kadıköy', net: 1234500, prevNet: 1000000, change: 23.5 }],
  });

  it('karşılaştırmada iki dönemin günlerini ve tutarlarını yazar, süren günü belirtir', async () => {
    setNow('2026-12-21T09:00:00.000Z');
    const { dialog, ask, period } = await open([kadikoy], { ...catalog('branches'), 'GET /sales-reports/branches': compared });
    await ask(comparison);
    const table = within(await dialog.findByRole('table', { name: comparison }));
    expect(table.getByRole('row', { name: 'Net ciro ₺12.345,00' })).toBeVisible();
    expect(table.getByRole('row', { name: 'Önceki dönem ₺10.000,00' })).toBeVisible();
    expect(table.getByRole('row', { name: 'Değişim %23,5' })).toBeVisible();
    // Önceki dönem, seçimin hemen öncesindeki aynı sayıda gündür.
    expect(dialog.getByText('1 Ara 2026 – 21 Ara 2026')).toBeVisible();
    expect(dialog.getByText('Önceki dönem · 10 Kas 2026 – 30 Kas 2026')).toBeVisible();
    expect(dialog.getByText(partial)).toBeVisible();

    await period('Bugün');
    expect(await dialog.findByText('Önceki dönem · 20 Ara 2026')).toBeVisible();
    expect(dialog.getByText('21 Ara 2026 – 21 Ara 2026')).toBeVisible();
    expect(dialog.getByText(partial)).toBeVisible();

    await period('Dün');
    expect(await dialog.findByText('Önceki dönem · 19 Ara 2026')).toBeVisible();
    expect(dialog.getByText('20 Ara 2026 – 20 Ara 2026')).toBeVisible();
    expect(dialog.queryByText(partial)).toBeNull();
  });

  it('nakit ve kart yanıtında hangi ödemelerin dahil olmadığını yazar, başka soruda yazmaz', async () => {
    const { dialog, ask } = await open([kadikoy], {
      ...catalog('register'),
      'GET /sales-reports/register': (req: FakeRequest) => report(req, {
        slug: 'register', rows: [], columns: [],
        cards: [
          { key: 'cash', label: 'Nakit', value: 5000, kind: 'money' },
          { key: 'card', label: 'Kart', value: 7000, kind: 'money' },
          { key: 'other', label: 'Diğer', value: 0, kind: 'money' },
        ],
      }),
    });
    await ask('Nakit ve kartla ne kadar tahsil edildi?');
    expect(await dialog.findByText('₺50,00')).toBeVisible();
    expect(dialog.getByText('₺70,00')).toBeVisible();
    expect(dialog.getByText(paymentScope)).toBeVisible();
    expect(dialog.getByText(missingPayments)).toBeVisible();
    await userEvent.click(dialog.getByRole('button', { name: 'Geri' }));
    await ask();
    expect(await dialog.findByText('Kart sube-1')).toBeVisible();
    expect(dialog.queryByText(paymentScope)).toBeNull();
    expect(dialog.queryByText(missingPayments)).toBeNull();
  });

  it.each<[string, string | undefined, string]>([
    ['avro kullanan şubede avro', 'EUR', '€1,00'],
    ['para birimi bildirilmeyen şubede lira', undefined, '₺1,00'],
  ])('tutarları %s ile yazar', async (_name, currency, amount) => {
    const { dialog, ask } = await open([scoped('sube-1', 'Kadıköy', currency)]);
    await ask();
    // Biri özet kartında, biri tabloda.
    expect(await dialog.findAllByText(amount)).toHaveLength(2);
    expect(within(dialog.getByRole('table')).getByText(amount)).toBeVisible();
    expect(dialog.queryAllByText(/₺/)).toHaveLength(currency ? 0 : 2);
  });

  it('raporun bütün sütunlarına ait notlarını kısa yanıta taşımaz', async () => {
    const note = 'Servis ücreti fiş toplamına ve ciroya dahildir.';
    const { dialog, ask } = await open([kadikoy], { [REPORT]: (req: FakeRequest) => report(req, { notes: [note] }) });
    await ask();
    expect(await dialog.findByText('Kart sube-1')).toBeVisible();
    expect(dialog.queryByText(note)).toBeNull();
  });

  it('gece yarısından sonra cihazın gününü değil şubenin iş gününü kullanır', async () => {
    // İstanbul'da 21 Aralık 03.30: gün 04.00'te kapandığı için iş günü 20 Aralık.
    setNow('2026-12-21T00:30:00.000Z');
    const { dialog, ask, period } = await open([kadikoy], { ...catalog('branches'), 'GET /sales-reports/branches': compared });
    await userEvent.click(dialog.getByRole('button', { name: /Satış adetleri/ }));
    await period('Bugün');
    expect(dialog.getByText('2026-12-20 – 2026-12-20')).toBeVisible();
    expect(dialog.getByRole('link', { name: 'Raporu aç' }).getAttribute('href')).toContain('?from=2026-12-20&to=2026-12-20');
    // Süren iş günü yanıtta da aynı güne göre belirlenir.
    await ask(comparison);
    await period('Bugün');
    expect(await dialog.findByText('Önceki dönem · 19 Ara 2026')).toBeVisible();
    expect(dialog.getByText(partial)).toBeVisible();
  });
});
