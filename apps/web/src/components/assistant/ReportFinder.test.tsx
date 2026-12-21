import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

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
const scoped = (id: string, name: string) => ({ id, name, businessName: 'Yılmaz Kafe', timezone: 'Europe/Istanbul', cutoffHour: 4 });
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
  const ask = async () => userEvent.click(await dialog.findByRole('button', { name: title }));
  const choose = async (b: { name: string }) => {
    await userEvent.click(dialog.getByRole('combobox', { name: 'Şube' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Yılmaz Kafe · ' + b.name }));
  };
  return { api, dialog, requests, ask, choose };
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
