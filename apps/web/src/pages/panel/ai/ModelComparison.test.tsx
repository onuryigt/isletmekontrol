import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { AiOverview, ComparedModel, ModelComparisonData, OwnKeyList, OwnKeyProvider } from '../../../lib/ai';
import { ACCOUNT_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const OPUS = 'claude-opus-5-6', HAIKU = 'claude-haiku-5-5', FABLE = 'claude-fable-5-2';
const key = (over: Partial<OwnKeyProvider> = {}): OwnKeyProvider => ({
  provider: 'claude', label: 'Claude', keyUrl: 'https://example.test/a', modelsUrl: 'https://example.test/m', keyPlaceholder: 'sk', defaultModel: OPUS,
  suggestions: [], readsPdf: true, configured: true, hint: '••••1234', model: OPUS, taskModels: {}, taskEfforts: {}, chatModels: [], maxChatModels: 8, closing: [],
  active: true, status: 'OK', statusLabel: 'Çalışıyor', checkedAt: null, lastUsedAt: null, requestCount: 0, errorCount: 0, inputUnits: 0, outputUnits: 0, lastError: null, cap: null, ...over,
});
const list = (...providers: OwnKeyProvider[]): OwnKeyList => {
  const a = providers.find((p) => p.active);
  return { providers, active: a ? { provider: a.provider, label: a.label, model: a.model!, status: a.status! } : null };
};
const model = (id: string, label: string, over: Partial<ComparedModel> = {}): ComparedModel => ({ id, label, cost: 2, note: null, price: null, chat: null, invoice: null, closing: null, ...over });
const comparison: ModelComparisonData = {
  days: 90, pricesReadOn: '2026-12-30',
  providers: [
    { provider: 'claude', label: 'Claude', priceUrl: 'https://example.test/f', defaultModel: OPUS, models: [
      model(OPUS, 'Opus', { price: { inputUsd: 4, outputUsd: 20 }, chat: { medianMs: 6400, count: 12 }, invoice: { medianMs: 9000, count: 2 } }),
      model(HAIKU, 'Haiku', { cost: 1, price: { inputUsd: 0.1, outputUsd: 0.5, over: { units: 100_000, inputUsd: 0.5, outputUsd: 2.5 } }, chat: { medianMs: 2100, count: 5 } }),
      model(FABLE, 'Fable', { cost: 3, price: { inputUsd: 8, outputUsd: 40 }, chat: { medianMs: 900, count: 1 } }),
    ] },
    { provider: 'openai', label: 'OpenAI', priceUrl: 'https://example.test/o', defaultModel: 'gpt-6.2-sol', models: [model('gpt-6.2-sol', 'Sol'), model('gpt-5', 'gpt-5', { closing: { model: 'gpt-5', on: '2026-12-11', closed: true, replacement: 'gpt-6.2-sol' } })] },
  ],
};
const overview = {
  greeting: 'Merhaba', driver: 'none', providerAvailable: true, canManage: true, ownKey: { provider: 'claude', label: 'Claude', model: OPUS, status: 'OK' },
  features: { assistant: true, freeText: true, document: true, shiftExplain: true, invoiceRead: true, connections: true }, models: [], presets: [], categories: [], retentionDays: 90,
  balance: { period: '2026-12', balance: 480, monthly: { granted: 500, used: 20, remaining: 480 }, extra: 0, low: false, exhausted: false }, monthlyCredits: 0, me: { used: 0, limit: null }, unread: 0, ratings: null,
  settings: { assistantEnabled: true, freeTextEnabled: true, documentEnabled: true, shiftExplainEnabled: true, invoiceReadEnabled: true, connectionsEnabled: true, modelOrder: [], perUserMonthlyLimit: null, warnPercent: 20 },
} as unknown as AiOverview;
const access = () => { const a = ownerAccess(); return { ...a, permissions: { ...a.permissions, AI_USE: 'ACCOUNT' as const, AI_MANAGE: 'ACCOUNT' as const } }; };
const routes = (over: object = {}) => ({ ...signedInRoutes(access()), 'GET /ai': overview, 'GET /ai/own-keys': list(key(), key({ provider: 'openai', label: 'OpenAI', configured: false, active: false, model: null, status: null })), 'GET /ai/own-keys/comparison': comparison, 'GET /ai/conversations': { retentionDays: 90, items: [] }, ...over });
const SETTINGS = '/panel/yapay-zeka?sekme=ayarlar';
const signedIn = { token: 'jeton', accountId: ACCOUNT_ID };
const rows = async () => within(await screen.findByRole('list', { name: 'Modelleri karşılaştırın' })).getAllByRole('listitem');
const pick = async (user: ReturnType<typeof userEvent.setup>, box: RegExp, option: string) => {
  await user.click(screen.getByRole('combobox', { name: box }));
  await user.click(await screen.findByRole('option', { name: option }));
};

describe('model karşılaştırması', () => {
  it('ölçülen süre, fiyat ve rozetler görünür; süreye ve fiyata göre sıralanır', async () => {
    const user = userEvent.setup();
    renderApp(SETTINGS, { ...signedIn, routes: routes() });
    const [opus, haiku, fable] = await rows();
    expect(opus).toHaveTextContent('Önerilen');
    expect(opus).toHaveTextContent('6,4 sn (12 ölçüm)');
    expect(haiku).toHaveTextContent('En hızlı');
    expect(haiku).toHaveTextContent('En ucuz');
    expect(haiku).toHaveTextContent('0,10 $ girdi · 0,50 $ çıktı');
    expect(haiku).toHaveTextContent('100.000 birimden uzun istekte');
    expect(haiku).toHaveTextContent('Ölçülmedi');
    // Tek ölçüm "en hızlı" saydırmaz ama sıralamada yerini alır.
    expect(fable).not.toHaveTextContent('En hızlı');
    await pick(user, /Sıralama/, 'En hızlı yanıt');
    expect((await rows()).map((r) => r.textContent!.slice(0, 5))).toEqual(['Fable', 'Haiku', 'OpusÖ']);
    await pick(user, /Sıralama/, 'En hızlı fatura okuma');
    expect((await rows())[0]).toHaveTextContent('Opus');
    await pick(user, /Sıralama/, 'En düşük fiyat');
    expect((await rows())[0]).toHaveTextContent('Haiku');
  });

  it('model sohbete eklenir ve çıkarılır; asistanın modeli kilitlidir; sunucunun reddi görünür', async () => {
    const user = userEvent.setup();
    let chat: string[] = [HAIKU];
    let refuse = false;
    const { api } = renderApp(SETTINGS, { ...signedIn, routes: routes({
      'GET /ai/own-keys': () => list(key({ chatModels: chat })),
      'PUT /ai/own-keys/claude/chat-models': (r: FakeRequest) => {
        if (refuse) return reply(400, { statusCode: 400, message: 'claude-fable-5-2 eklenemedi: Model bulunamadı.' });
        const b = r.body as { add?: string[]; remove?: string[] };
        chat = [...chat.filter((m) => !b.remove?.includes(m)), ...(b.add ?? [])];
        return list(key({ chatModels: chat }));
      },
    }) });
    expect(await screen.findByRole('checkbox', { name: 'Opus sohbette seçilsin' })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: 'Opus sohbette seçilsin' })).toBeChecked();
    const fable = screen.getByRole('checkbox', { name: 'Fable sohbette seçilsin' });
    refuse = true;
    await user.click(fable);
    expect(await screen.findByText(/eklenemedi/)).toBeVisible();
    expect(fable).not.toBeChecked();
    refuse = false;
    await user.click(fable);
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Fable sohbette seçilsin' })).toBeChecked());
    expect(api.find('PUT', '/ai/own-keys/claude/chat-models').at(-1)!.body).toEqual({ add: [FABLE] });
    await user.click(screen.getByRole('checkbox', { name: 'Haiku sohbette seçilsin' }));
    await waitFor(() => expect(api.find('PUT', '/ai/own-keys/claude/chat-models').at(-1)!.body).toEqual({ remove: [HAIKU] }));
  });

  it('anahtarı olmayan sağlayıcıda seçim yoktur; kapanan model işaretlidir', async () => {
    const user = userEvent.setup();
    renderApp(SETTINGS, { ...signedIn, routes: routes() });
    await rows();
    await pick(user, /^Sağlayıcı/, 'OpenAI');
    const [, old] = await rows();
    expect(old).toHaveTextContent('Sağlayıcı kapattı');
    expect(old).toHaveTextContent('Fiyatı bilinmiyor');
    expect(within(old).queryByRole('checkbox')).toBeNull();
  });

  it('ikinci sağlayıcının modeli de sohbete eklenir; ücreti kimin aldığı ve ana anahtar gerektiği yazar', async () => {
    const user = userEvent.setup();
    const second = (over: Partial<OwnKeyProvider> = {}) => key({ provider: 'openai', label: 'OpenAI', active: false, model: 'gpt-5', ...over });
    let keys = list(key(), second());
    const { api } = renderApp(SETTINGS, { ...signedIn, routes: routes({ 'GET /ai/own-keys': () => keys, 'PUT /ai/own-keys/openai/chat-models': () => (keys = list(key(), second({ chatModels: ['gpt-6.2-sol'] }))) }) });
    await rows();
    expect(within(screen.getByRole('region', { name: 'OpenAI anahtarı' })).queryByText('Sohbette')).toBeNull();
    await pick(user, /^Sağlayıcı/, 'OpenAI');
    expect(screen.getByText(/seçilince ücreti OpenAI alır/)).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Sol sohbette seçilsin' }));
    await waitFor(() => expect(within(screen.getByRole('region', { name: 'OpenAI anahtarı' })).getByText('Sohbette')).toBeInTheDocument());
    expect(api.find('PUT', '/ai/own-keys/openai/chat-models').at(-1)!.body).toEqual({ add: ['gpt-6.2-sol'] });
  });

  it('ana anahtar yokken eklenen modelin sohbette çıkmayacağı söylenir', async () => {
    renderApp(SETTINGS, { ...signedIn, routes: routes({ 'GET /ai/own-keys': list(key({ active: false, chatModels: [HAIKU] })) }) });
    await rows();
    expect(screen.getByText(/önce bir anahtarı "Kullan" ile ana anahtar yapın/)).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Claude anahtarı' })).queryByText('Sohbette')).toBeNull();
  });

  it('kapanan modelin yerine önerilen tek dokunuşla alana yazılır, kaydedince gönderilir; liste fiyatı tavana dolar', async () => {
    const user = userEvent.setup();
    const saved = list(key({ model: HAIKU, taskModels: { INVOICE_READ: 'gpt-5' }, closing: [{ model: 'gpt-5', on: '2026-12-11', closed: true, replacement: OPUS }] }));
    const { api } = renderApp(SETTINGS, { ...signedIn, routes: routes({ 'GET /ai/own-keys': saved, 'PUT /ai/own-keys/claude': saved }) });
    const card = await screen.findByRole('region', { name: 'Claude anahtarı' });
    await user.click(within(card).getByRole('button', { name: 'Yenisini seç' }));
    await user.click(await within(card).findByRole('button', { name: 'Modelin liste fiyatını doldur' }));
    expect(within(card).getByLabelText(/Girdi fiyatı/)).toHaveValue('0.1');
    expect(within(card).getByLabelText(/Çıktı fiyatı/)).toHaveValue('0.5');
    await user.click(within(card).getByRole('button', { name: 'Kaydet ve sına' }));
    await waitFor(() => expect(api.find('PUT', '/ai/own-keys/claude')[0]?.body).toEqual({ model: HAIKU, taskModels: { ASSISTANT: null, INVOICE_READ: OPUS, SHIFT_EXPLAIN: null } }));
  });

  it('kapanan model yalnız sohbet listesindeyse "Yenisini seç" listeyi hemen değiştirir', async () => {
    const user = userEvent.setup();
    const saved = list(key({ model: OPUS, chatModels: ['gpt-5'], closing: [{ model: 'gpt-5', on: '2026-12-11', closed: true, replacement: HAIKU }] }));
    const { api } = renderApp(SETTINGS, { ...signedIn, routes: routes({ 'GET /ai/own-keys': saved, 'PUT /ai/own-keys/claude/chat-models': saved }) });
    const card = await screen.findByRole('region', { name: 'Claude anahtarı' });
    await user.click(within(card).getByRole('button', { name: 'Yenisini seç' }));
    await waitFor(() => expect(api.find('PUT', '/ai/own-keys/claude/chat-models')[0]?.body).toEqual({ add: [HAIKU], remove: ['gpt-5'] }));
  });

  it('ayarlarla açılan sayfada anahtar düzelince sekme değişmez', async () => {
    let status: 'OK' | 'INVALID_KEY' = 'INVALID_KEY';
    const { api, queryClient } = renderApp('/panel/yapay-zeka', { ...signedIn, routes: routes({ 'GET /ai': () => ({ ...overview, ownKey: { ...overview.ownKey!, status } }) }) });
    await screen.findByRole('region', { name: 'Claude anahtarı' });
    status = 'OK';
    const before = api.find('GET', '/ai').length;
    await queryClient.invalidateQueries();
    await waitFor(() => expect(api.find('GET', '/ai').length).toBeGreaterThan(before));
    expect(screen.getByRole('region', { name: 'Claude anahtarı' })).toBeVisible();
  });

  it('anahtar sayfa açıkken bozulursa kişi sohbette kalır, yazdığı soru gitmez', async () => {
    const user = userEvent.setup();
    let status: 'OK' | 'RATE_LIMITED' = 'OK';
    const { api, queryClient } = renderApp('/panel/yapay-zeka', { ...signedIn, routes: routes({ 'GET /ai': () => ({ ...overview, ownKey: { ...overview.ownKey!, status } }) }) });
    const box = await screen.findByRole('textbox');
    await user.type(box, 'Yarım kalan soru');
    status = 'RATE_LIMITED';
    const before = api.find('GET', '/ai').length;
    await queryClient.invalidateQueries();
    await waitFor(() => expect(api.find('GET', '/ai').length).toBeGreaterThan(before));
    expect(screen.getByRole('tab', { name: 'Asistan' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('textbox')).toHaveValue('Yarım kalan soru');
  });

  it('eski sunucuda karşılaştırma istenmez', async () => {
    const { api } = renderApp(SETTINGS, { ...signedIn, routes: routes({ 'GET /ai/own-keys': list(key({ maxChatModels: undefined, chatModels: undefined, closing: undefined })) }) });
    await screen.findByRole('region', { name: 'Claude anahtarı' });
    expect(screen.queryByText('Modelleri karşılaştırın')).toBeNull();
    expect(api.find('GET', '/ai/own-keys/comparison')).toHaveLength(0);
  });

  it('kendi anahtarı duran yöneticide sayfa ayarlarla açılır; sohbete geçilebilir, sohbet bağlantısı sohbeti açar', async () => {
    const user = userEvent.setup();
    const down = { ...overview, ownKey: { ...overview.ownKey!, status: 'INVALID_KEY' as const } };
    const first = renderApp('/panel/yapay-zeka', { ...signedIn, routes: routes({ 'GET /ai': down }) });
    expect(await screen.findByRole('region', { name: 'Claude anahtarı' })).toBeVisible();
    await user.click(screen.getByRole('tab', { name: 'Asistan' }));
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Asistan' })).toHaveAttribute('aria-selected', 'true'));
    first.unmount();
    renderApp('/panel/yapay-zeka?soru=merhaba', { ...signedIn, routes: routes({ 'GET /ai': down }) });
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Asistan' })).toHaveAttribute('aria-selected', 'true'));
    expect(screen.queryByRole('region', { name: 'Claude anahtarı' })).toBeNull();
  });
});
