/** Arka planda hazırlanan asistan yanıtları: sayfa kapansa da kaydolur, okunmamış sayılır, yeniden denenir. */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AiMessage, AiOverview, AiRun } from '../../lib/ai';
import { ACCOUNT_ID, ownerAccess, reply, signedInRoutes, type FakeRequest, type Route } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const CHAT = 'cccccccc-0000-4000-8000-000000000001';
const model = (key: string, label: string) => ({ key, label, provider: 'claude', providerLabel: 'Claude', speed: 2, creditMultiplier: 1, recommended: false, description: '' });
const overview: AiOverview = {
  greeting: 'Günaydın', driver: 'fake', providerAvailable: true, canManage: true,
  features: { assistant: true, freeText: true, document: true, invoiceRead: false, shiftExplain: false, connections: false },
  models: [model('m-1', 'Birinci'), model('m-2', 'İkinci')],
  balance: { period: '2026-12', balance: 98, monthly: { granted: 100, used: 2, remaining: 98 }, extra: 0, low: false, exhausted: false },
  monthlyCredits: 100, me: { used: 2, limit: null }, retentionDays: 90, settings: null,
  presets: [{ key: 'revenue_today', question: 'Bugünkü ciro ne kadar?', category: 'SALES', categoryLabel: 'Satış', featured: true }],
  categories: [{ key: 'SALES', label: 'Satış' }],
  backgroundAnswers: { pollSeconds: 0.02 },
};
const message = (id: string, role: AiMessage['role'], content: string, over: Partial<AiMessage> = {}): AiMessage => ({
  id, role, content, sources: [], table: null, suggestions: null, intent: null, model: null, credits: 0, attachmentName: null, createdAt: '2026-12-28T07:00:00.000Z', ...over,
});
const question = message('q1', 'USER', 'Menümü sadeleştir');
const answer = message('a1', 'ASSISTANT', 'Üç ürünü çıkarın.', {
  questionId: 'q1', runId: 'r1', model: 'm-1', provider: 'claude', inputTokens: 4120, outputTokens: 380, effort: 'high', durationMs: 8420, credits: 3, attempts: 2, totalCredits: 5,
  reports: [
    { key: 'revenue_today', label: 'Satış özeti', path: '/panel/raporlar/ozet', ok: true, durationMs: 140 },
    { key: 'critical_stock', label: 'Stokta azalan ne var?', path: null, ok: false, durationMs: 5020 },
    { key: 'overdue_tasks', label: 'Görevler', path: null, ok: true, durationMs: 100, partial: { rows: 15, of: 1217 } },
    { key: 'overtime_pending', label: 'Fazla mesai', path: null, ok: true, durationMs: 100, partial: { rows: 15, of: null } },
  ],
});
const run = (over: Partial<AiRun> = {}): AiRun => ({
  id: 'r1', requestId: 'x', conversationId: CHAT, questionId: 'q1', status: 'RUNNING', step: null, reading: null, errorCode: null, error: null,
  credits: 0, attempts: 1, totalCredits: 0, createdAt: '2026-12-28T07:00:00.000Z', startedAt: '2026-12-28T07:00:00.000Z', finishedAt: null, question, answer: null, ...over,
});
const row = (id: string, title: string, over = {}) => ({
  id, title, model: null, topic: 'SALES', archivedAt: null, messageCount: 2, creditsUsed: 0, lastMessageAt: '2026-12-28T07:00:00.000Z', createdAt: '2026-12-28T07:00:00.000Z', unreadCount: 0, running: false, effort: null, ...over,
});
const list = (items: unknown[], unread = 0) => ({ retentionDays: 90, topics: [], archivedCount: 0, unread, items });

function start(extra: Record<string, Route> = {}, path = '/panel') {
  const access = ownerAccess();
  access.permissions.AI_USE = 'ACCOUNT';
  access.permissions.AI_MANAGE = 'ACCOUNT';
  return renderApp(path, {
    accountId: ACCOUNT_ID, token: 'token',
    routes: {
      ...signedInRoutes(access), 'GET /ai': overview, 'GET /ai/unread-count': { unread: 0 }, 'GET /ai/conversations': list([]),
      [`GET /ai/conversations/${CHAT}`]: { id: CHAT, title: 'Menü', effort: 'high', messages: [question], run: null }, ...extra,
    },
  });
}
async function open(extra: Record<string, Route> = {}) {
  const { api } = start(extra);
  await userEvent.click(await screen.findByRole('button', { name: /^Asistanı aç/ }));
  const panel = within(await screen.findByRole('dialog', { name: 'Asistan' }));
  await panel.findByLabelText('Sorunuzu yazın');
  return { api, panel };
}
const type = (panel: ReturnType<typeof within>, text: string) => userEvent.type(panel.getByLabelText('Sorunuzu yazın'), `${text}{Enter}`);

describe('Asistan yanıtı arka planda hazırlanır', () => {
  it('soru hemen görünür, adımı izlenir, hazır olunca yanıt gelir', async () => {
    let state = run();
    let saved = [question];
    const { api, panel } = await open({
      'POST /ai/runs': reply(202, run({ status: 'PENDING', startedAt: null })),
      'GET /ai/runs/r1': () => state,
      [`GET /ai/conversations/${CHAT}`]: () => ({ id: CHAT, title: 'Menü', effort: 'high', messages: saved, run: state.status === 'READY' ? null : state }),
    });
    await type(panel, 'Menümü sadeleştir');
    expect(await panel.findByText('Menümü sadeleştir')).toBeVisible();
    expect(api.find('POST', '/ai/ask')).toHaveLength(0);
    expect(api.find('POST', '/ai/runs')[0].body).toEqual({ text: 'Menümü sadeleştir', effort: 'medium', requestId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect(panel.getByLabelText('Sorunuzu yazın')).toBeDisabled();
    // Beklerken başka sohbete geçilebilir.
    expect(panel.getByRole('button', { name: 'Yeni konuşma' })).toBeEnabled();
    state = run({ step: 'READING', reading: { key: 'revenue_today', label: 'Bugünkü ciro ne kadar?' } });
    expect(await panel.findByText('Rapor okunuyor: Bugünkü ciro ne kadar?')).toBeVisible();
    state = run({ step: 'THINKING' });
    expect(await panel.findByText('Yanıt yazılıyor…')).toBeVisible();
    saved = [question, answer];
    state = run({ status: 'READY', answer });
    expect(await panel.findByText('Üç ürünü çıkarın.')).toBeVisible();
    expect(panel.queryByText('Yanıt yazılıyor…')).toBeNull();
    expect(panel.getAllByTestId('ai-answer')).toHaveLength(1);
    await waitFor(() => expect(panel.getByLabelText('Sorunuzu yazın')).toBeEnabled());
    const polls = api.find('GET', '/ai/runs/r1').length;
    await new Promise((r) => setTimeout(r, 120));
    expect(api.find('GET', '/ai/runs/r1')).toHaveLength(polls);
  });

  it('bağlantı koparsa aynı soru aynı kimlikle, değişen soru yeni kimlikle gider', async () => {
    let round = 0;
    const { api, panel } = await open({ 'POST /ai/runs': () => { if (round++ < 2) throw new TypeError('Failed to fetch'); return reply(202, run()); }, 'GET /ai/runs/r1': run() });
    await type(panel, 'Menümü sadeleştir');
    expect(await panel.findByRole('alert')).toBeVisible();
    expect(panel.getByLabelText('Sorunuzu yazın')).toHaveValue('Menümü sadeleştir');
    await userEvent.click(panel.getByRole('button', { name: 'Gönder' }));
    await waitFor(() => expect(api.find('POST', '/ai/runs')).toHaveLength(2));
    await waitFor(() => expect(panel.getByRole('button', { name: 'Gönder' })).toBeEnabled());
    await type(panel, ' lütfen');
    await waitFor(() => expect(api.find('POST', '/ai/runs')).toHaveLength(3));
    const [a, b, c] = api.find('POST', '/ai/runs').map((r) => r.body.requestId);
    expect(b).toBe(a);
    expect(c).not.toBe(a);
  });

  it('yarım kalan sohbet yeniden açılınca yanıtı beklemeyi sürdürür', async () => {
    let state = run({ step: 'THINKING' });
    let saved = [question];
    const { panel } = await open({
      'GET /ai/conversations': list([row(CHAT, 'Menü', { running: true })]),
      [`GET /ai/conversations/${CHAT}`]: () => ({ id: CHAT, title: 'Menü', effort: null, messages: saved, run: state.status === 'READY' ? null : { ...state, question: undefined } }),
      'GET /ai/runs/r1': () => state,
    });
    await userEvent.click(panel.getByRole('button', { name: 'Konuşma geçmişi' }));
    await userEvent.click(await panel.findByRole('button', { name: /^Menü.*Hazırlanıyor/ }));
    expect(await panel.findByText('Yanıt yazılıyor…')).toBeVisible();
    saved = [question, answer];
    state = run({ status: 'READY', answer });
    expect(await panel.findByText('Üç ürünü çıkarın.')).toBeVisible();
  });

  it('hazırlanamayan yanıt nedeniyle görünür ve soru yinelenmeden yeniden denenir', async () => {
    const failed = run({ status: 'FAILED', errorCode: 'AI_PROVIDER_UNREACHABLE', error: 'Sağlayıcıya ulaşılamadı.' });
    let saved = [question];
    let done = false;
    const { api, panel } = await open({
      'POST /ai/runs': reply(202, run()), 'GET /ai/runs/r1': failed,
      'POST /ai/runs/r1/retry': reply(202, run({ id: 'r2' })),
      'GET /ai/runs/r2': () => { saved = [question, { ...answer, runId: 'r2' }]; done = true; return run({ id: 'r2', status: 'READY', answer: { ...answer, runId: 'r2' } }); },
      [`GET /ai/conversations/${CHAT}`]: () => ({ id: CHAT, title: 'Menü', effort: null, messages: saved, run: done ? null : failed }),
    });
    await type(panel, 'Menümü sadeleştir');
    expect(await panel.findByText('Sağlayıcıya ulaşılamadı.')).toBeVisible();
    await userEvent.click(panel.getByRole('button', { name: 'Yeniden dene' }));
    expect(await panel.findByText('Üç ürünü çıkarın.')).toBeVisible();
    expect(api.find('POST', '/ai/runs/r1/retry')[0].body).toEqual({ requestId: expect.any(String) });
    expect(panel.getAllByTestId('ai-user-message')).toHaveLength(1);
    expect(panel.queryByText('Sağlayıcıya ulaşılamadı.')).toBeNull();
  });

  it('hatanın teknik ayrıntısı kapalı gelir; açılınca kod, işlem no ve deneme sayısı okunur', async () => {
    const failed = run({ status: 'FAILED', errorCode: 'AI_PROVIDER_UNREACHABLE', error: 'Sağlayıcıya ulaşılamadı.', attempts: 2, finishedAt: '2026-12-21T07:31:00.000Z' });
    const { panel } = await open({ 'POST /ai/runs': reply(202, run()), 'GET /ai/runs/r1': failed });
    await type(panel, 'Menümü sadeleştir');
    const open_ = await panel.findByRole('button', { name: 'Teknik ayrıntı' });
    expect(open_).toHaveAttribute('aria-expanded', 'false');
    expect(panel.queryByText('AI_PROVIDER_UNREACHABLE')).toBeNull();
    await userEvent.click(open_);
    expect(open_).toHaveAttribute('aria-expanded', 'true');
    const detail = panel.getByLabelText('Hatanın teknik ayrıntısı');
    expect(detail).toHaveTextContent('Hata koduAI_PROVIDER_UNREACHABLE');
    expect(detail).toHaveTextContent('İşlem nor1');
    expect(detail).toHaveTextContent('Deneme sayısı2');
    expect(detail).toHaveTextContent('Zaman');
  });

  it.each([
    ['AI_CREDITS_EXHAUSTED', 'Kredi bitti.', false],
    ['AI_PROVIDER_CONTEXT_LIMIT', 'Soru modele sığmıyor.', true],
  ])('%s hatasında yalnız işe yarayan yol sunulur', async (errorCode, error, fresh) => {
    const { panel } = await open({ 'POST /ai/runs': reply(202, run()), 'GET /ai/runs/r1': run({ status: 'FAILED', errorCode, error }) });
    await type(panel, 'Menümü sadeleştir');
    const alert = within((await panel.findByText(error)).closest<HTMLElement>('[role=alert]')!);
    expect(alert.queryByRole('button', { name: 'Yeniden dene' })).toBeNull();
    expect(!!alert.queryByRole('button', { name: 'Yeni konuşma aç' })).toBe(fresh);
  });

  it('hazır yanıt başka modelle yeniden denenir; eski yanıt kalır, son iki yanıt karşılaştırılır', async () => {
    const second = message('a2', 'ASSISTANT', 'Beş ürünü çıkarın.', { questionId: 'q1', runId: 'r2', model: 'm-2', attempts: 3, totalCredits: 9 });
    let saved = [question, answer];
    const { api, panel } = await open({
      'GET /ai/conversations': list([row(CHAT, 'Menü')]),
      [`GET /ai/conversations/${CHAT}`]: () => ({ id: CHAT, title: 'Menü', effort: 'high', messages: saved, run: null }),
      'POST /ai/runs/r1/retry': reply(202, run({ id: 'r2' })),
      'GET /ai/runs/r2': () => { saved = [question, answer, second]; return run({ id: 'r2', status: 'READY', answer: second }); },
    });
    await userEvent.click(panel.getByRole('button', { name: 'Konuşma geçmişi' }));
    await userEvent.click(await panel.findByRole('button', { name: /^Menü(?! konuş)/ }));
    await userEvent.click(await panel.findByRole('button', { name: 'Başka modelle dene' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: /İkinci/ }));
    expect(await panel.findByText('Beş ürünü çıkarın.')).toBeVisible();
    expect(api.find('POST', '/ai/runs/r1/retry')[0].body).toEqual({ requestId: expect.any(String), model: 'm-2' });
    expect(panel.getByText('Üç ürünü çıkarın.')).toBeVisible();
    await userEvent.click(await panel.findByRole('button', { name: 'Son iki yanıtı karşılaştır' }));
    const both = within(await screen.findByRole('dialog', { name: 'Son iki yanıtı karşılaştır' }));
    expect(both.getAllByText('Menümü sadeleştir')).toHaveLength(2);
  });

  it('yanıtın süresi, bütün denemelerin kredisi, ayrıntısı ve okunan raporları görünür', async () => {
    const { panel } = await open({
      'GET /ai/conversations': list([row(CHAT, 'Menü')]),
      [`GET /ai/conversations/${CHAT}`]: { id: CHAT, title: 'Menü', effort: 'high', messages: [question, answer], run: null },
    });
    await userEvent.click(panel.getByRole('button', { name: 'Konuşma geçmişi' }));
    await userEvent.click(await panel.findByRole('button', { name: /^Menü(?! konuş)/ }));
    await panel.findByText('Üç ürünü çıkarın.');
    expect(panel.getByTestId('ai-user-message')).toHaveTextContent('8,4 sn · 2 deneme · 5 kredi');
    expect(panel.queryByText('Stokta azalan ne var?')).toBeNull();
    await userEvent.click(panel.getByRole('button', { name: 'Okunan raporlar (4)' }));
    const reports = within(panel.getByRole('list', { name: 'Okunan raporlar' })).getAllByRole('listitem');
    expect(reports[0]).toHaveTextContent('Satış özeti · 0,1 sn');
    expect(within(reports[0]).getByRole('link', { name: 'Satış özeti' })).toHaveAttribute('href', '/panel/raporlar/ozet');
    expect(reports[1]).toHaveTextContent('Stokta azalan ne var? · okunamadı');
    expect(reports[2]).toHaveTextContent('Görevler · 0,1 sn · kısmi görünüm: 1.217 satırın ilk 15 satırı');
    expect(reports[3]).toHaveTextContent('Fazla mesai · 0,1 sn · kısmi görünüm: ilk 15 satır');
    await userEvent.click(panel.getByRole('button', { name: 'Yanıt bilgisi' }));
    const info = await screen.findByRole('dialog', { name: 'Yanıt bilgisi' });
    expect(info).toHaveTextContent('ModelBirinciSağlayıcıClaudeGiren birim4.120Çıkan birim380Yanıt ayrıntısıAyrıntılıSüre8,4 sn');
  });
});

describe('Okunmamış asistan yanıtları', () => {
  it('düğmede nokta çıkar, basınca ilk okunmamış sohbet açılır', async () => {
    let unread = 1;
    const { api } = start({
      'GET /ai/unread-count': () => ({ unread }),
      'GET /ai/conversations': (r: FakeRequest) => list(r.query.get('unread') === '1' ? [row(CHAT, 'Menü', { unreadCount: 1 })] : [], unread),
      [`GET /ai/conversations/${CHAT}`]: () => { unread = 0; return { id: CHAT, title: 'Menü', effort: null, messages: [question, answer], run: null }; },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Asistanı aç, 1 okunmamış yanıt' }));
    const panel = within(await screen.findByRole('dialog', { name: 'Asistan' }));
    expect(await panel.findByText('Üç ürünü çıkarın.')).toBeVisible();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Asistanı aç', hidden: true })).toBeInTheDocument());
    expect(api.find('POST', '/ai/runs')).toHaveLength(0);
  });

  it('sayaç yoksa (eski sunucu) düğme noktasız çalışır', async () => {
    const { panel } = await open({ 'GET /ai/unread-count': reply(404, { message: 'Yok' }) });
    expect(panel.getByRole('button', { name: 'Yeni konuşma' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Asistanı aç', hidden: true })).toBeInTheDocument();
  });

  it('açık sohbete gelen yanıt okunmamış sayılmaz', async () => {
    // Sunucu yanıtı, sohbet yeniden okununca okundu sayar; sayaç ondan önce okunursa 1 döner.
    let ready = false, read = false;
    const { panel } = await open({
      'POST /ai/runs': reply(202, run()), 'GET /ai/runs/r1': () => { ready = true; return run({ status: 'READY', answer }); },
      [`GET /ai/conversations/${CHAT}`]: async () => {
        const done = ready;
        await new Promise((r) => setTimeout(r, 60));
        read ||= done;
        return { id: CHAT, title: 'Menü', effort: null, messages: done ? [question, answer] : [question], run: null };
      },
      'GET /ai/unread-count': () => ({ unread: ready && !read ? 1 : 0 }),
    });
    await type(panel, 'Menümü sadeleştir');
    await panel.findByText('Üç ürünü çıkarın.');
    await new Promise((r) => setTimeout(r, 300));
    expect(screen.getByRole('button', { name: /^Asistanı aç/, hidden: true })).toHaveAccessibleName('Asistanı aç');
  });

  it('çekmece kapanıp açılınca aynı sohbet durur', async () => {
    const { panel } = await open({
      'GET /ai/conversations': list([row(CHAT, 'Menü')]),
      [`GET /ai/conversations/${CHAT}`]: { id: CHAT, title: 'Menü', effort: null, messages: [question, answer], run: null },
    });
    await userEvent.click(panel.getByRole('button', { name: 'Konuşma geçmişi' }));
    await userEvent.click(await panel.findByRole('button', { name: /^Menü(?! konuş)/ }));
    await panel.findByText('Üç ürünü çıkarın.');
    await userEvent.click(panel.getByRole('button', { name: 'Asistanı kapat' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Asistan' })).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Asistanı aç' }));
    expect(await within(await screen.findByRole('dialog', { name: 'Asistan' })).findByText('Üç ürünü çıkarın.')).toBeVisible();
  });

  it('geçmiş okunmamışa göre süzülür; tek ve toplu okundu sayılır', async () => {
    let unread = 2;
    const items = () => [row(CHAT, 'Menü', { unreadCount: unread ? 1 : 0 }), row('c2', 'Ciro', { unreadCount: unread > 1 ? 1 : 0 }), row('c3', 'Stok')];
    const { api, panel } = await open({
      'GET /ai/conversations': (r: FakeRequest) => list(items().filter((c) => r.query.get('unread') !== '1' || c.unreadCount), unread),
      'POST /ai/conversations/c2/read': () => { unread = 1; return { updated: 1, unread }; },
      'POST /ai/conversations/read': () => { unread = 0; return { updated: 1, unread }; },
    });
    await userEvent.click(panel.getByRole('button', { name: 'Konuşma geçmişi' }));
    expect(await panel.findByRole('button', { name: /^Stok(?! konuş)/ })).toBeVisible();
    await userEvent.click(panel.getByRole('button', { name: 'Okunmamış (2)' }));
    await waitFor(() => expect(panel.queryByRole('button', { name: /^Stok(?! konuş)/ })).toBeNull());
    await userEvent.click(panel.getByRole('button', { name: 'Ciro konuşmasını okundu say' }));
    await waitFor(() => expect(panel.queryByRole('button', { name: /^Ciro(?! konuş)/ })).toBeNull());
    await userEvent.click(panel.getByRole('button', { name: 'Tümünü okundu say' }));
    expect(await panel.findByText('Okunmamış yanıt yok.')).toBeVisible();
    expect(api.find('POST', '/ai/conversations/read')).toHaveLength(1);
  });

  it('bildirimdeki bağlantı o sohbeti açar; başka hesabın bağlantısı açmaz', async () => {
    const chat = { [`GET /ai/conversations/${CHAT}`]: { id: CHAT, title: 'Menü', effort: null, messages: [question, answer], run: null } };
    const link = (account: string) => `/panel/yapay-zeka?sekme=asistan&sohbet=${CHAT}&hesap=${account}`;
    const first = start(chat, link(ACCOUNT_ID));
    expect(await screen.findByText('Üç ürünü çıkarın.')).toBeVisible();
    first.unmount();
    const { api } = start(chat, link('99999999-9999-4999-8999-999999999999'));
    expect(await screen.findByLabelText('Sorunuzu yazın')).toBeVisible();
    expect(api.find('GET', `/ai/conversations/${CHAT}`)).toHaveLength(0);
  });

  it('kredi hareketi kendi sohbetine bağlanır, başkasının hareketi bağlanmaz', async () => {
    const use = (id: string, over = {}) => ({ id, createdAt: '2026-12-28T07:00:00.000Z', kind: 'USAGE', kindLabel: 'Kullanım', feature: 'ASSISTANT', featureLabel: 'Asistan', membershipId: null, personName: 'Ayşe', model: 'm-1', amount: -3, balanceAfter: 95, note: null, conversationId: null, conversationTitle: null, ...over });
    start({ 'GET /ai/usage': { from: '2026-12-01', to: '2026-12-28', items: [use('u1', { conversationId: CHAT, conversationTitle: 'Menü' }), use('u2')], truncated: false, totals: { used: 6, granted: 0, expired: 0, count: 2 }, byPerson: [], byFeature: [], people: [] } }, '/panel/yapay-zeka?sekme=kredi');
    const table = within(await screen.findByRole('table', { name: 'Kredi hareketleri' }));
    expect(table.getAllByRole('link')).toHaveLength(1);
    expect(table.getByRole('link', { name: 'Menü' })).toHaveAttribute('href', `/panel/yapay-zeka?sekme=asistan&sohbet=${CHAT}`);
  });
});

const chatWith = (messages: AiMessage[], extra: Record<string, Route> = {}) => open({
  'GET /ai/conversations': list([row(CHAT, 'Menü')]),
  [`GET /ai/conversations/${CHAT}`]: { id: CHAT, title: 'Menü', effort: null, messages, run: null }, ...extra,
});
async function openChat(panel: ReturnType<typeof within>) {
  await userEvent.click(panel.getByRole('button', { name: 'Konuşma geçmişi' }));
  await userEvent.click(await panel.findByRole('button', { name: /^Menü(?! konuş)/ }));
}

describe('Yanıtın kopyalanması ve görünümü', () => {
  const table = { columns: ['Ürün', 'Adet'], rows: Array.from({ length: 15 }, (_, i) => [`Ürün <${i + 1}>`, 100 - i]) as (string | number)[][] };
  const report = message('a1', 'ASSISTANT', 'En çok çay satıldı [K1].', { questionId: 'q1', table, sources: [{ ref: 'K1', label: 'Ürün raporu', path: '/panel/raporlar/urun' }] });
  afterEach(() => vi.unstubAllGlobals());
  /** jsdom'da `Blob.text` yok. */
  const read = (b: Blob) => new Promise<string>((resolve) => { const f = new FileReader(); f.onload = () => resolve(String(f.result)); f.readAsText(b); });

  it('metin, tablo ve kaynak adı birlikte kopyalanır; tablo hücreleri korunur', async () => {
    const items: Record<string, Blob>[] = [];
    vi.stubGlobal('ClipboardItem', class { constructor(d: Record<string, Blob>) { items.push(d); } });
    const { panel } = await chatWith([question, report]);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write: vi.fn().mockResolvedValue(undefined) } });
    await openChat(panel);
    await userEvent.click(await panel.findByRole('button', { name: 'Tablo' }));
    await userEvent.click(await panel.findByRole('button', { name: 'Yanıtı kopyala' }));
    expect(await panel.findByRole('button', { name: 'Kopyalandı' })).toBeVisible();
    const plain = await read(items[0]['text/plain']);
    expect(plain).toContain('En çok çay satıldı (Ürün raporu).');
    expect(plain).toContain('Ürün\tAdet\nÜrün <1>\t100');
    const html = await read(items[0]['text/html']);
    expect(html).toContain('<td>Ürün &lt;1&gt;</td><td>100</td>');
    // Çizilmemiş grafik kopyaya girmez.
    expect(Object.keys(items[0])).toEqual(['text/plain', 'text/html']);
  });

  it('zengin kopya desteklenmiyorsa düz metin kopyalanır; olmazsa söylenir', async () => {
    vi.stubGlobal('ClipboardItem', undefined);
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValue(new Error('izin yok'));
    const { panel } = await chatWith([question, answer]);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    await openChat(panel);
    await userEvent.click(await panel.findByRole('button', { name: 'Yanıtı kopyala' }));
    expect(writeText).toHaveBeenCalledWith('Üç ürünü çıkarın.');
    await userEvent.click(await panel.findByRole('button', { name: 'Kopyalandı' }));
    expect(await panel.findByRole('button', { name: 'Kopyalanamadı. Metni seçip elle kopyalayın.' })).toBeVisible();
  });

  it('yeniden denenen sorunun eski yanıtı "Önceki yanıt" diye ayrılır', async () => {
    const { panel } = await chatWith([question, answer, message('a2', 'ASSISTANT', 'Beş ürünü çıkarın.', { questionId: 'q1', runId: 'r2' })]);
    await openChat(panel);
    const [old, latest] = await panel.findAllByTestId('ai-answer');
    expect(within(old).getByText('Önceki yanıt')).toBeVisible();
    expect(within(latest).queryByText('Önceki yanıt')).toBeNull();
  });

  it('konuşmanın kullandığı birim yazar; uzun konuşmada yeni konuşma önerilir', async () => {
    const long = { ...answer, inputTokens: 21000 };
    const { panel } = await chatWith([question, answer, message('q2', 'USER', 'Peki?'), { ...long, id: 'a2', questionId: 'q2' }]);
    await openChat(panel);
    expect(await panel.findByText(/Bu konuşmada 25\.880 birim kullanıldı \(25\.120 giren, 760 çıkan\)\./)).toBeVisible();
    await userEvent.click(panel.getByRole('button', { name: 'Yeni konuşma aç' }));
    await waitFor(() => expect(panel.queryByText('Peki?')).toBeNull());
  });

  it('grafikte gösterilmeyen satır sayısı yazar', async () => {
    const { panel } = await chatWith([question, report]);
    await openChat(panel);
    await userEvent.click(await panel.findByRole('button', { name: 'Grafik' }));
    expect(panel.getByText('Grafik ilk 12 satırı gösteriyor, 3 satır dışarıda kaldı. Tümü için tabloya geçin.')).toBeVisible();
  });

  it('hazırlanan yanıt sorunun hemen altında durur', async () => {
    const { panel } = await open({ 'POST /ai/runs': reply(202, run({ step: 'THINKING' })), 'GET /ai/runs/r1': run({ step: 'THINKING' }) });
    await type(panel, 'Menümü sadeleştir');
    const step = await panel.findByText('Yanıt yazılıyor…');
    expect(step.compareDocumentPosition(panel.getByText('Kurulum rehberi')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('Kredi ve sağlayıcı yokken yol', () => {
  it('kalan kredinin yaklaşık kaç konuşmaya yeteceği ipucunda yazar; anında yanıtta süre yazmaz', async () => {
    const { panel } = await chatWith([question, message('a1', 'ASSISTANT', 'Ciro ₺0.', { questionId: 'q1', durationMs: 12, attempts: 1 })],
      { 'GET /ai/conversations': list([row(CHAT, 'Menü', { creditsUsed: 4 }), row('c2', 'Stok', { creditsUsed: 10 }), row('c3', 'Hazır')]) });
    await waitFor(() => expect(panel.getByLabelText(/Bu ay kalan: 98 kredi .* · Yaklaşık 14 konuşma yeter\./)).toBeVisible());
    await openChat(panel);
    await panel.findByText('Ciro ₺0.');
    expect(panel.getByTestId('ai-user-message')).not.toHaveTextContent(/ sn/);
  });

  const empty = { ...overview, balance: { ...overview.balance, balance: 0, exhausted: true } };

  it('kredi bitince satın alma ve kendi anahtarını bağlama yolu görünür', async () => {
    const { panel } = await open({ 'GET /ai': empty });
    expect(await panel.findByRole('link', { name: 'Kredi satın al' })).toHaveAttribute('href', '/panel/yapay-zeka?sekme=kredi');
    expect(panel.getByRole('link', { name: 'Kendi anahtarımı kullan' })).toHaveAttribute('href', '/panel/yapay-zeka?sekme=ayarlar');
  });

  it('yetkisi olmayana kime başvuracağı söylenir, düğme gösterilmez', async () => {
    const { panel } = await open({ 'GET /ai': { ...empty, canManage: false } });
    expect(await panel.findByText(/Kredi için hesap sahibine başvurun/)).toBeVisible();
    expect(panel.queryByRole('link', { name: 'Kredi satın al' })).toBeNull();
    expect(panel.queryByRole('link', { name: 'Kendi anahtarımı kullan' })).toBeNull();
  });

  it('sağlayıcı yoksa yönetici ayarlara gider; başkasına düğme çıkmaz', async () => {
    const off = { ...overview, providerAvailable: false, features: { ...overview.features, freeText: false, document: false } };
    const a = await open({ 'GET /ai': off });
    expect(await a.panel.findByRole('link', { name: 'Yapay zekâ ayarlarını aç' })).toHaveAttribute('href', '/panel/yapay-zeka?sekme=ayarlar');
    cleanup();
    const b = await open({ 'GET /ai': { ...off, canManage: false } });
    expect(b.panel.queryByRole('link', { name: 'Yapay zekâ ayarlarını aç' })).toBeNull();
  });
});
