import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AiOverview } from '../../lib/ai';
import { ACCOUNT_ID, branch, ownerAccess, signedInRoutes, type FakeRequest } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const overview: AiOverview = {
  greeting: 'Günaydın', driver: 'fake', providerAvailable: true, canManage: false,
  features: { assistant: true, freeText: true, document: true, invoiceRead: true, shiftExplain: false, connections: false },
  models: [], balance: { period: '2026-12', balance: 98, monthly: { granted: 100, used: 2, remaining: 98 }, extra: 0, low: false, exhausted: false },
  monthlyCredits: 100, me: { used: 2, limit: null }, retentionDays: 90, settings: null, presets: [], categories: [],
};

const scoped = (id: string, name: string, cutoffHour = 4, timezone = 'Europe/Istanbul') => ({ id, name, businessName: 'Yılmaz Kafe', timezone, cutoffHour });
const kadikoy = scoped('sube-1', 'Kadıköy');
const moda = scoped('sube-2', 'Moda');

const CIRO = { title: 'En çok ciro hangi kategoride?', slug: 'sell-counts' };
const SAAT = { title: 'En yoğun saat hangisi?', slug: 'matrix' };
const SILINEN = { title: 'Hangi ürünler adisyondan silindi?', slug: 'removed' };
const ZAYI = { title: 'Adisyondan hangi ürünler zayi olarak silindi?', slug: 'removed' };

/** İstenen şube ve aralığı aynen geri veren rapor. */
const report = (slug: string) => (req: FakeRequest) => ({
  slug, title: 'Rapor', description: '', paged: false, limit: 100, offset: 0, branchCount: 1,
  generatedAt: '2026-12-21T09:00:00.000Z', columns: [], rows: [],
  cards: ['top', 'best', 'lines'].map((key) => ({ key, label: 'Sonuç', value: 'Yanıt ' + req.query.get('branchId'), kind: 'text' })),
  range: { fromDay: req.query.get('from'), toDay: req.query.get('to') },
});

const setNow = (now: string) => vi.setSystemTime(new Date(now));
/** Gitmemesi gereken isteğin gerçekten gitmediğini görmek için kısa bir süre tanır. */
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 50)); });

async function openPanel(branches = [kadikoy]) {
  const access = ownerAccess();
  access.permissions.AI_USE = 'ACCOUNT';
  const slugs = ['sell-counts', 'matrix', 'removed'];
  const { api } = renderApp('/panel', {
    accountId: ACCOUNT_ID, token: 'token',
    routes: {
      ...signedInRoutes(access),
      'GET /branches': branches.map((b) => ({ ...branch, id: b.id, name: b.name })),
      'GET /ai': overview,
      'GET /sales-reports': slugs.map((slug) => ({ slug, title: 'Rapor ' + slug, group: 'Satış', description: '', filters: ['range'] })),
      'GET /notifications/preferences': { categories: [], assistantBriefBranches: branches },
      ...Object.fromEntries(slugs.map((slug) => ['GET /sales-reports/' + slug, report(slug)])),
    },
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Asistanı aç' }));
  await screen.findByRole('button', { name: 'Rapor ara' });
  return api;
}

async function open(question: { title: string }, branches = [kadikoy]) {
  const api = await openPanel(branches);
  await userEvent.click(screen.getByRole('button', { name: 'Rapor ara' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Satış raporları' }));
  await userEvent.click(await dialog.findByRole('button', { name: question.title }));

  const calls = () => api.calls.filter((c) => c.path.startsWith('/sales-reports/'));
  const pick = async (field: string, option: string) => {
    await userEvent.click(dialog.getByRole('combobox', { name: field }));
    await userEvent.click(await screen.findByRole('option', { name: option }));
  };
  const field = (key: 'Başlangıç' | 'Bitiş') => dialog.getByLabelText<HTMLInputElement>(key);
  return {
    dialog, field,
    /** Rapor istekleri: "şube başlangıç bitiş". */
    requests: () => calls().map((c) => ['branchId', 'from', 'to'].map((k) => c.query.get(k)).join(' ')),
    lastQuery: () => calls().at(-1)!.path + '?' + calls().at(-1)!.query.toString(),
    period: (name: string) => pick('Tarih aralığı', name),
    choose: (b: { name: string }) => pick('Şube', 'Yılmaz Kafe · ' + b.name),
    periods: async () => {
      await userEvent.click(dialog.getByRole('combobox', { name: 'Tarih aralığı' }));
      return within(await screen.findByRole('listbox')).getAllByRole('option').map((o) => o.textContent);
    },
    dates: (from: string, to: string) => {
      fireEvent.change(field('Başlangıç'), { target: { value: from } });
      fireEvent.change(field('Bitiş'), { target: { value: to } });
    },
    apply: () => dialog.getByRole('button', { name: 'Uygula' }),
    answer: (b = kadikoy) => dialog.findByText('Yanıt ' + b.id),
    /** Onay beklerken ne eski rakam ne de eski rapora giden bağlantı görünür. */
    expectWaiting: () => {
      expect(dialog.queryByText(/^Yanıt /)).toBeNull();
      expect(dialog.queryByRole('link', { name: 'Raporu aç' })).toBeNull();
      expect(dialog.getByRole('button', { name: 'Uygula' })).toBeVisible();
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  setNow('2026-12-21T09:00:00Z');
});
afterEach(() => { vi.useRealTimers(); });

describe('Rapor sorusunda uzun dönemler', () => {
  it.each([
    ['Son 6 ay', '2026-06-22'],
    ['Son 1 yıl', '2025-12-22'],
    ['Son 2 yıl', '2024-12-22'],
    ['Bu yıl', '2026-01-01'],
  ])('%s seçilince onay beklemeden doğru günleri ister ve aynı raporu açar', async (name, from) => {
    const r = await open(CIRO);
    await r.answer();
    await r.period(name);
    await r.answer();
    expect(r.requests()).toEqual(['sube-1 2026-12-01 2026-12-21', `sube-1 ${from} 2026-12-21`]);
    expect(r.dialog.queryByRole('button', { name: 'Uygula' })).toBeNull();
    expect('/panel' + r.lastQuery().replace('/sales-reports', '/satis-raporlari'))
      .toBe(r.dialog.getByRole('link', { name: 'Raporu aç' }).getAttribute('href'));
  });

  it('sınırı bir yıl olan soruda iki yıllık dönemi sunmaz', async () => {
    const r = await open(SAAT);
    const periods = await r.periods();
    expect(periods).toEqual(expect.arrayContaining(['Son 6 ay', 'Son 1 yıl', 'Bu yıl', 'Özel aralık']));
    expect(periods).not.toContain('Son 2 yıl');
  });

  // 21 Aralık'ta son üç ay 91 gündür.
  it.each([SILINEN, ZAYI])('$title sorusunda yalnız 90 güne sığan dönemleri sunar', async (question) => {
    const r = await open(question);
    expect(await r.periods()).toEqual(['Bugün', 'Dün', 'Son 7 gün', 'Son 30 gün', 'Bu ay', 'Geçen ay', 'Son 2 ay', 'Özel aralık']);
  });
});

describe('Rapor sorusunda özel tarih aralığı', () => {
  it('Uygula düğmesine basılana kadar hiçbir istek göndermez, basılınca yalnız seçilen aralığı ister', async () => {
    const r = await open(CIRO);
    await r.answer();
    const before = ['sube-1 2026-12-01 2026-12-21'];
    await r.period('Özel aralık');
    // Eski dönem taslak olarak gelir ama onaylı sayılmaz.
    expect([r.field('Başlangıç').value, r.field('Bitiş').value]).toEqual(['2026-12-01', '2026-12-21']);
    await settle();
    r.expectWaiting();
    expect(r.requests()).toEqual(before);

    fireEvent.change(r.field('Başlangıç'), { target: { value: '2026-10-05' } });
    await settle();
    fireEvent.change(r.field('Bitiş'), { target: { value: '2026-11-12' } });
    await settle();
    r.expectWaiting();
    expect(r.requests()).toEqual(before);

    await userEvent.click(r.apply());
    expect(await r.answer()).toBeVisible();
    await settle();
    expect(r.requests()).toEqual([...before, 'sube-1 2026-10-05 2026-11-12']);
    expect(r.dialog.getByRole('link', { name: 'Raporu aç' }))
      .toHaveAttribute('href', '/panel/satis-raporlari/sell-counts?from=2026-10-05&to=2026-11-12&branchId=sube-1&groupBy=category');
  });

  it.each([
    ['Başlangıç', '2026-10-06', 'sube-1 2026-10-06 2026-11-12'],
    ['Bitiş', '2026-11-13', 'sube-1 2026-10-05 2026-11-13'],
  ] as const)('onaydan sonra %s değişince eski yanıtı gizler ve yeniden onay ister', async (key, value, request) => {
    const r = await open(CIRO);
    await r.answer();
    await r.period('Özel aralık');
    r.dates('2026-10-05', '2026-11-12');
    await userEvent.click(r.apply());
    await r.answer();
    const before = r.requests();
    fireEvent.change(r.field(key), { target: { value } });
    r.expectWaiting();
    await settle();
    expect(r.requests()).toEqual(before);
    await userEvent.click(r.apply());
    await r.answer();
    expect(r.requests()).toEqual([...before, request]);
  });

  it('hazır döneme geçip özel aralığa dönünce yeniden onay ister', async () => {
    const r = await open(CIRO);
    await r.answer();
    await r.period('Özel aralık');
    r.dates('2026-10-05', '2026-11-12');
    await userEvent.click(r.apply());
    await r.answer();
    await r.period('Dün');
    await r.answer();
    const before = r.requests();
    expect(before.at(-1)).toBe('sube-1 2026-12-20 2026-12-20');
    await r.period('Özel aralık');
    await settle();
    r.expectWaiting();
    expect(r.requests()).toEqual(before);
  });

  it('şube değişince ve eski şubeye dönülünce aynı aralık için yeniden onay ister', async () => {
    const r = await open(CIRO, [kadikoy, moda]);
    await r.choose(kadikoy);
    await r.answer();
    await r.period('Özel aralık');
    r.dates('2026-10-05', '2026-11-12');
    await userEvent.click(r.apply());
    await r.answer();
    const expected = ['sube-1 2026-12-01 2026-12-21', 'sube-1 2026-10-05 2026-11-12'];
    expect(r.requests()).toEqual(expected);

    for (const b of [moda, kadikoy]) {
      await r.choose(b);
      await settle();
      r.expectWaiting();
      // Seçilen günler kaybolmaz, yalnız onayı düşer.
      expect([r.field('Başlangıç').value, r.field('Bitiş').value]).toEqual(['2026-10-05', '2026-11-12']);
      expect(r.requests()).toEqual(expected);
      await userEvent.click(r.apply());
      expect(await r.answer(b)).toBeVisible();
      expected.push(b.id + ' 2026-10-05 2026-11-12');
      expect(r.requests()).toEqual(expected);
      expect(r.dialog.getByRole('link', { name: 'Raporu aç' }).getAttribute('href')).toContain('branchId=' + b.id);
    }
  });

  it.each([
    ['ters sıralı', '2026-12-10', '2026-12-09', 'Bitiş tarihi başlangıçtan önce olamaz.'],
    ['gelecekteki', '2026-12-10', '2026-12-22', 'En geç 21 Ara 2026 seçilebilir.'],
    ['başlangıcı boş', '', '2026-12-09', 'Tarih seçin.'],
    ['bitişi boş', '2026-12-10', '', 'Tarih seçin.'],
  ])('%s aralığı açıklar ve uygulatmaz', async (_name, from, to, message) => {
    const r = await open(CIRO);
    await r.answer();
    await r.period('Özel aralık');
    r.dates(from, to);
    expect(r.dialog.getByRole('alert')).toHaveTextContent(message);
    expect(r.apply()).toBeDisabled();
    fireEvent.click(r.apply());
    await settle();
    r.expectWaiting();
    expect(r.requests()).toHaveLength(1);
    // Düzeltilince engel kalkar.
    r.dates('2026-12-10', '2026-12-10');
    expect(r.dialog.queryByRole('alert')).toBeNull();
    expect(r.apply()).toBeEnabled();
  });

  it.each([
    [SILINEN.title, 90, '2026-09-23', '2026-09-22'],
    [ZAYI.title, 90, '2026-09-23', '2026-09-22'],
    [SAAT.title, 366, '2025-12-21', '2025-12-20'],
    [CIRO.title, 731, '2024-12-21', '2024-12-20'],
  ])('%s sorusunda %i günü kabul eder, bir gün fazlasını uygulatmaz', async (title, cap, last, over) => {
    const r = await open({ title });
    await r.answer();
    await r.period('Özel aralık');
    r.dates(over, '2026-12-21');
    expect(r.dialog.getByRole('alert')).toHaveTextContent(`${cap + 1} gün seçili · En fazla ${cap} gün`);
    expect(r.apply()).toBeDisabled();
    r.dates(last, '2026-12-21');
    expect(r.dialog.queryByRole('alert')).toBeNull();
    await userEvent.click(r.apply());
    await r.answer();
    expect(r.requests().slice(1)).toEqual([`sube-1 ${last} 2026-12-21`]);
  });
});

describe('Rapor sorusunda şubenin iş günü', () => {
  // İstanbul'da 21 Aralık 03:30: gün 04:00'te değişen şubede hâlâ 20 Aralık sürer.
  const night = '2026-12-21T00:30:00Z';

  it('gün değişim saatinden önce en geç süren iş gününe izin verir', async () => {
    setNow(night);
    const r = await open(CIRO);
    await r.answer();
    expect(r.requests()).toEqual(['sube-1 2026-12-01 2026-12-20']);
    await r.period('Son 6 ay');
    await waitFor(() => expect(r.requests().at(-1)).toBe('sube-1 2026-06-21 2026-12-20'));
    await r.period('Özel aralık');
    expect(r.field('Başlangıç')).toHaveAttribute('max', '2026-12-20');
    expect(r.field('Bitiş')).toHaveAttribute('max', '2026-12-20');
    r.dates('2026-12-10', '2026-12-21');
    expect(r.dialog.getByRole('alert')).toHaveTextContent('En geç 20 Ara 2026 seçilebilir.');
    expect(r.apply()).toBeDisabled();
    r.dates('2026-12-10', '2026-12-20');
    expect(r.apply()).toBeEnabled();
  });

  it.each([
    ['gün değişim saati', scoped('sube-3', 'Gece', 4)],
    ['saat dilimi', scoped('sube-3', 'New York', 0, 'America/New_York')],
  ])('%s farklı şubeye geçince sınırı o şubenin iş gününe göre denetler', async (_name, late) => {
    setNow(night);
    const early = scoped('sube-1', 'Kadıköy', 0);
    const r = await open(CIRO, [early, late]);
    await r.choose(early);
    await r.answer();
    await r.period('Özel aralık');
    r.dates('2026-12-10', '2026-12-21');
    await userEvent.click(r.apply());
    await r.answer();
    const before = r.requests();
    expect(before.at(-1)).toBe('sube-1 2026-12-10 2026-12-21');
    await r.choose(late);
    expect(r.dialog.getByRole('alert')).toHaveTextContent('En geç 20 Ara 2026 seçilebilir.');
    expect(r.apply()).toBeDisabled();
    await settle();
    expect(r.requests()).toEqual(before);
  });
});

describe('Asistan başlığındaki ipuçları', () => {
  // Alt satırdaki "Rapor ara" düğmesini örtmesin, üstünden geçen tıklamayı yutmasın.
  it.each([
    ['Yeni konuşma', 'Yeni konuşma'],
    ['Konuşma geçmişi', 'Geçmiş'],
  ])('%s ipucu yanda açılır ve tıklamayı engellemez', async (button, hint) => {
    await openPanel();
    await userEvent.hover(screen.getByRole('button', { name: button }));
    const tooltip = await screen.findByRole('tooltip', { name: hint });
    await waitFor(() => expect(tooltip).toHaveAttribute('data-popper-placement', 'left'));
    expect(tooltip).toHaveStyle({ pointerEvents: 'none' });
  });
});

describe('İnceleme sonrası düzeltmeler', () => {
  it('kredi ipucu "Rapor ara" düğmesini örtmez ve tıklamayı engellemez', async () => {
    await openPanel();
    await userEvent.hover(screen.getByText('98 kredi'));
    const tooltip = await screen.findByRole('tooltip', { name: /Bu ay kalan/ });
    expect(tooltip).toHaveStyle({ pointerEvents: 'none' });
    await waitFor(() => expect(tooltip.getAttribute('data-popper-placement')).toMatch(/^(left|right|top)/));
  });

  it('klavyeyle Uygula seçilince odak pencerenin içinde kalır', async () => {
    const r = await open(CIRO);
    await r.answer();
    await r.period('Özel aralık');
    r.apply().focus();
    await userEvent.keyboard('{Enter}');
    await r.answer();
    expect(screen.getByRole('dialog', { name: CIRO.title })).toContainElement(document.activeElement as HTMLElement);
  });

  it('hatalı aralıkta tarih alanları hatalı işaretlenir ve açıklamaya bağlanır', async () => {
    const r = await open(CIRO);
    await r.period('Özel aralık');
    r.dates('2026-12-10', '2026-12-09');
    for (const key of ['Başlangıç', 'Bitiş'] as const) {
      expect(r.field(key)).toBeInvalid();
      expect(r.field(key)).toHaveAccessibleDescription('Bitiş tarihi başlangıçtan önce olamaz.');
    }
  });

  it('yılı yarım yazılmış tarihi gün sayısı olarak okumaz', async () => {
    const r = await open(CIRO);
    await r.period('Özel aralık');
    fireEvent.change(r.field('Başlangıç'), { target: { value: '0002-02-10' } });
    expect(r.dialog.getByRole('alert')).toHaveTextContent('Tarih seçin.');
    expect(r.apply()).toBeDisabled();
  });

  it('seçili dönem yeni şubenin iş gününde sınırı aşınca dönem alanı açıklamasız boş kalmaz', async () => {
    // Kadıköy'de 29 Mayıs sürer: son üç ay 90 gün. Moda'da 30 Mayıs başlamıştır: 91 gün.
    setNow('2027-05-30T00:30:00Z');
    const early = scoped('sube-2', 'Moda', 0);
    const r = await open(SILINEN, [kadikoy, early]);
    await r.choose(kadikoy);
    await r.period('Son 3 ay');
    await r.answer();
    await r.choose(early);
    await settle();
    expect(r.dialog.getByRole('combobox', { name: 'Tarih aralığı' })).toHaveTextContent(/[a-zığüşöç]/i);
    expect(r.dialog.queryByText('Yanıt sube-2') ?? r.dialog.queryByRole('alert')).not.toBeNull();
  });
});
