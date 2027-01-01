import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { AiConnection, AiConnectionList, AiMessage, AiOverview, AskResponse, OwnKeyList, OwnKeyProvider, UsageList } from '../../../lib/ai';
import { claudeCodeCommand, desktopConfig, filterPresets, modelsByProvider, readAttachment } from '../../../lib/ai';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, reply, signedInRoutes, staffAccess } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import type { CreditPacks, CreditPurchase } from './AiCreditPurchase';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

function withAi(a: MyAccess, manage = true): MyAccess {
  return { ...a, permissions: { ...a.permissions, AI_USE: 'ACCOUNT', ...(manage ? { AI_MANAGE: 'ACCOUNT' } : {}) } };
}

const presets = [
  { key: 'late_today', question: 'Bugün kim geç kaldı?', category: 'STAFF' as const, categoryLabel: 'Personel', featured: true },
  { key: 'revenue_yesterday', question: 'Dünkü ciro ne kadardı?', category: 'SALES' as const, categoryLabel: 'Satış ve ürünler', featured: true },
  { key: 'pending_approvals', question: 'Onay bekleyen neler var?', category: 'OPERATIONS' as const, categoryLabel: 'Operasyon', featured: true },
  { key: 'working_now', question: 'Şu an kim çalışıyor?', category: 'STAFF' as const, categoryLabel: 'Personel', featured: true },
  { key: 'expenses_month', question: 'Bu ayın giderleri ne kadar?', category: 'FINANCE' as const, categoryLabel: 'Gelir ve gider', featured: false },
];

const settings = {
  modelOrder: [],
  assistantEnabled: true,
  freeTextEnabled: true,
  documentEnabled: true,
  shiftExplainEnabled: true,
  invoiceReadEnabled: true,
  connectionsEnabled: true,
  perUserMonthlyLimit: null,
  warnPercent: 20,
  warnedPeriod: null,
};

const models = [
  { key: 'fake-dengeli', label: 'Dengeli', provider: 'fake', providerLabel: 'Deneme', speed: 2, creditMultiplier: 1, recommended: true, description: 'Günlük sorular için.' },
  { key: 'fake-hizli', label: 'Hızlı', provider: 'fake', providerLabel: 'Deneme', speed: 3, creditMultiplier: 0.5, recommended: false, description: 'Kısa yanıtlar.' },
  { key: 'fake-derin', label: 'Derin', provider: 'fake', providerLabel: 'Deneme', speed: 1, creditMultiplier: 3, recommended: false, description: 'Uzun belgeler.' },
];

function overview(over: Partial<AiOverview> = {}): AiOverview {
  return {
    greeting: 'Günaydın',
    driver: 'none',
    providerAvailable: false,
    canManage: true,
    features: { assistant: true, freeText: false, document: false, shiftExplain: false, invoiceRead: false, connections: true },
    models: [],
    balance: { period: '2026-12', balance: 480, monthly: { granted: 500, used: 20, remaining: 480 }, extra: 0, low: false, exhausted: false },
    monthlyCredits: 500,
    me: { used: 20, limit: null },
    presets,
    categories: [
      { key: 'SALES', label: 'Satış ve ürünler' },
      { key: 'FINANCE', label: 'Gelir ve gider' },
      { key: 'STAFF', label: 'Personel' },
      { key: 'OPERATIONS', label: 'Operasyon' },
    ],
    retentionDays: 90,
    settings,
    ...over,
  };
}

const msg = (over: Partial<AiMessage>): AiMessage => ({
  id: 'x',
  role: 'ASSISTANT',
  content: '',
  sources: [],
  table: null,
  suggestions: null,
  intent: null,
  model: null,
  credits: 0,
  attachmentName: null,
  createdAt: '2026-12-13T08:00:00Z',
  ...over,
});

const lateAnswer: AskResponse = {
  conversation: { id: 'c-1', title: 'Bugün kim geç kaldı?' },
  messages: [
    msg({ id: 'm1', role: 'USER', content: 'Bugün kim geç kaldı?' }),
    msg({
      id: 'm2',
      content: 'Bugün 1 kişi geç kaldı.',
      table: { columns: ['Kişi', 'Gecikme'], rows: [['Ali Demir', '12 dk']] },
      sources: [{ label: 'Geç kalanlar', path: '/panel/gec-kalanlar' }],
      intent: 'late_today',
    }),
  ],
  credits: 0,
  balance: overview().balance,
};

function ownKey(provider: OwnKeyProvider['provider'], over: Partial<OwnKeyProvider> = {}): OwnKeyProvider {
  const labels = { claude: 'Claude (Anthropic)', openai: 'OpenAI', xai: 'xAI (Grok)', gemini: 'Gemini (Google)' } as const;
  const defaults = { claude: 'claude-opus-5-5', openai: 'gpt-5', xai: 'grok-4', gemini: 'gemini-3.1-pro-preview' } as const;
  return {
    provider,
    label: labels[provider],
    keyUrl: 'https://example.test/anahtar',
    modelsUrl: 'https://example.test/modeller',
    keyPlaceholder: provider === 'claude' ? 'sk-ant-…' : 'anahtar…',
    defaultModel: defaults[provider],
    suggestions: [{ id: defaults[provider], label: defaults[provider], cost: 2, note: 'Genel amaçlı.' }],
    readsPdf: provider !== 'xai',
    configured: false,
    hint: null,
    model: null,
    active: false,
    status: null,
    statusLabel: 'Yapılandırılmadı',
    checkedAt: null,
    lastUsedAt: null,
    requestCount: 0,
    errorCount: 0,
    inputUnits: 0,
    outputUnits: 0,
    lastError: null,
    ...over,
  };
}

function ownKeys(claude: Partial<OwnKeyProvider> = {}): OwnKeyList {
  const providers = [ownKey('claude', claude), ownKey('openai'), ownKey('xai'), ownKey('gemini')];
  const a = providers.find((p) => p.active);
  return { providers, active: a ? { provider: a.provider, label: a.label, model: a.model!, status: a.status! } : null };
}

const conversationRoutes = {
  'GET /ai/conversations': { retentionDays: 90, items: [] },
  'GET /ai/conversations/c-1': { id: 'c-1', title: 'Bugün kim geç kaldı?', model: null, creditsUsed: 0, lastMessageAt: '2026-12-13T08:00:00Z', messages: lateAnswer.messages },
};

const routes = (extra: Record<string, unknown> = {}, access: MyAccess = withAi(ownerAccess())) => ({
  ...signedInRoutes(access),
  'GET /ai': overview(),
  'GET /ai/own-keys': ownKeys(),
  ...conversationRoutes,
  ...extra,
});

describe('yapay zekâ yardımcıları', () => {
  it('modelleri sağlayıcıya göre gruplar, soruları süzer, komutları kurar', async () => {
    expect(modelsByProvider(models)).toEqual([{ provider: 'fake', label: 'Deneme', models }]);
    expect(filterPresets(presets, 'ciro', 'ALL').map((p) => p.key)).toEqual(['revenue_yesterday']);
    expect(filterPresets(presets, '', 'FINANCE').map((p) => p.key)).toEqual(['expenses_month']);
    expect(claudeCodeCommand('https://x.test/api/mcp', 'ikm_abc')).toBe('claude mcp add --transport http isletmekontrol https://x.test/api/mcp --header "Authorization: Bearer ikm_abc"');
    expect(JSON.parse(desktopConfig('https://x.test/api/mcp', 'ikm_abc')).mcpServers.isletmekontrol.args).toContain('Authorization: Bearer ikm_abc');
    await expect(readAttachment({ name: 'resim.png', size: 10, text: async () => 'x' })).rejects.toThrow(/Yalnızca metin belgeleri/);
    await expect(readAttachment({ name: 'buyuk.txt', size: 200_000, text: async () => 'x' })).rejects.toThrow(/100 KB/);
    await expect(readAttachment({ name: 'not.txt', size: 5, text: async () => 'merhaba' })).resolves.toEqual({ name: 'not.txt', text: 'merhaba' });
    const page = '<title>x</title><style>p{}</style><p>Ciro</p><table><tr><td>Çay</td><td>12</td></tr></table><script>kod()</script>';
    await expect(readAttachment({ name: 'rapor.HTML', size: 5, text: async () => page })).resolves.toEqual({ name: 'rapor.HTML', text: 'Ciro\nÇay\t12' });
    await expect(readAttachment({ name: 'bozuk.xlsx', size: 5, text: async () => '', arrayBuffer: async () => new ArrayBuffer(3) })).rejects.toThrow(/Excel dosyası okunamadı/);
  });
});

describe('asistan çekmecesi', () => {
  it('yetkisi olmayan kişi asistan düğmesini ve menüyü görmez', async () => {
    renderApp('/panel', { ...signedIn, routes: routes({}, ownerAccess()) });
    expect(await screen.findByRole('button', { name: 'Kullanıcı menüsü' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Asistanı aç' })).not.toBeInTheDocument();
  });

  it('selamlar, öne çıkan soruyu kredisiz yanıtlar; tablo ve kaynak bağlantısı gösterir', async () => {
    const { api } = renderApp('/panel', { ...signedIn, routes: routes({ 'POST /ai/ask': lateAnswer }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Asistanı aç' }));
    const drawer = await screen.findByRole('dialog', { name: 'Asistan' });
    expect(await within(drawer).findByText('Günaydın, Ayşe')).toBeInTheDocument();
    expect(within(drawer).getByText('480 kredi')).toBeInTheDocument();
    const suggested = within(drawer).getByLabelText('Önerilen sorular');
    expect(within(suggested).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Bugün kim geç kaldı?',
      'Dünkü ciro ne kadardı?',
      'Onay bekleyen neler var?',
      'Şu an kim çalışıyor?',
      'Daha fazla soru',
    ]);
    expect(within(drawer).getByText(/Serbest soru ve belge okuma için bir yapay zekâ sağlayıcısı tanımlı değil/)).toBeInTheDocument();
    expect(within(drawer).queryByLabelText('Model')).not.toBeInTheDocument();

    await userEvent.click(within(suggested).getByRole('button', { name: 'Bugün kim geç kaldı?' }));
    await waitFor(() => expect(api.find('POST', '/ai/ask')).toHaveLength(1));
    expect(api.find('POST', '/ai/ask')[0].body).toEqual({ text: 'Bugün kim geç kaldı?', tool: 'late_today' });
    const answer = await within(drawer).findByTestId('ai-answer');
    expect(within(answer).getByText('Bugün 1 kişi geç kaldı.')).toBeInTheDocument();
    expect(within(within(answer).getByRole('table', { name: 'Yanıt tablosu' })).getByText('Ali Demir')).toBeInTheDocument();
    expect(within(answer).getByRole('link', { name: 'Geç kalanlar' })).toHaveAttribute('href', '/panel/gec-kalanlar');
    expect(within(answer).getByText('Kredi harcanmadı')).toBeInTheDocument();
  });

  it('daha fazla soruda arar ve kategoriye göre süzer', async () => {
    renderApp('/panel', { ...signedIn, routes: routes() });
    await userEvent.click(await screen.findByRole('button', { name: 'Asistanı aç' }));
    const drawer = await screen.findByRole('dialog', { name: 'Asistan' });
    await userEvent.click(await within(drawer).findByRole('button', { name: 'Daha fazla soru' }));
    await userEvent.click(within(drawer).getByRole('button', { name: 'Gelir ve gider' }));
    expect(within(within(drawer).getByLabelText('Bütün sorular')).getAllByRole('button').map((b) => b.textContent)).toEqual(['Bu ayın giderleri ne kadar?']);
    await userEvent.click(within(drawer).getByRole('button', { name: 'Hepsi' }));
    await userEvent.type(within(drawer).getByLabelText('Soru ara'), 'ciro');
    expect(within(within(drawer).getByLabelText('Bütün sorular')).getAllByRole('button').map((b) => b.textContent)).toEqual(['Dünkü ciro ne kadardı?']);
  });

  it('sağlayıcı varken modeli seçtirir, serbest soruyu belgeyle gönderir; kredi bitince söyler', async () => {
    const answer: AskResponse = {
      conversation: { id: 'c-2', title: 'Faturayı özetle' },
      messages: [msg({ id: 'u', role: 'USER', content: 'Faturayı özetle', attachmentName: 'fatura.txt' }), msg({ id: 'a', content: 'Faturada 3 kalem var.', credits: 3, model: 'fake-derin' })],
      credits: 3,
      balance: overview().balance,
    };
    const { api } = renderApp('/panel/yapay-zeka', {
      ...signedIn,
      routes: routes({
        'GET /ai': overview({ providerAvailable: true, driver: 'fake', models, features: { assistant: true, freeText: true, document: true, shiftExplain: true, invoiceRead: true, connections: true } }),
        'POST /ai/ask': answer,
      }),
    });
    const model = await screen.findByRole('combobox', { name: 'Model' });
    expect(model).toHaveValue('Otomatik');
    await userEvent.click(model);
    expect(screen.getByRole('option', { name: 'Dengeli · ×1 · Önerilen' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('option', { name: 'Derin · ×3' }));

    const file = new File(['Tedarikçi: Ece Gıda\nToplam: 1.200 TL'], 'fatura.txt', { type: 'text/plain' });
    // jsdom'un File nesnesinde text() her sürümde yok; tarayıcıdaki davranışı taklit et.
    Object.defineProperty(file, 'text', { value: async () => 'Tedarikçi: Ece Gıda\nToplam: 1.200 TL' });
    await userEvent.upload(screen.getByTestId('ai-file'), file);
    expect(await screen.findByText('Belge: fatura.txt')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Sorunuzu yazın'), 'Faturayı özetle');
    await userEvent.click(screen.getByRole('button', { name: 'Gönder' }));
    await waitFor(() => expect(api.find('POST', '/ai/ask')).toHaveLength(1));
    expect(api.find('POST', '/ai/ask')[0].body).toEqual({
      text: 'Faturayı özetle',
      model: 'fake-derin',
      attachment: { name: 'fatura.txt', text: 'Tedarikçi: Ece Gıda\nToplam: 1.200 TL' },
    });
    expect(await screen.findByText('3 kredi harcandı')).toBeInTheDocument();
    // Sorulan belge sohbetten açılabildiği için adı düğmedir.
    expect(screen.getByText('Eklenen belge:')).toContainElement(screen.getByRole('button', { name: /fatura\.txt/ }));
  });

  it('sunucunun kredi hatasını gösterir', async () => {
    renderApp('/panel/yapay-zeka', {
      ...signedIn,
      routes: routes({
        'GET /ai': overview({ providerAvailable: true, models, features: { assistant: true, freeText: true, document: true, shiftExplain: true, invoiceRead: true, connections: true }, balance: { ...overview().balance, balance: 0, exhausted: true } }),
        'POST /ai/ask': reply(402, { statusCode: 402, code: 'AI_CREDITS_EXHAUSTED', message: 'Bu ayın yapay zekâ kredisi bitti.' }),
      }),
    });
    expect(await screen.findByText(/Hazır sorular kredi harcamadan çalışmaya devam eder/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Sorunuzu yazın'), 'Geçen yılla kıyasla');
    await userEvent.click(screen.getByRole('button', { name: 'Gönder' }));
    expect(await screen.findByText('Bu ayın yapay zekâ kredisi bitti.')).toBeInTheDocument();
  });

  it('geçmişte arar, konuşmayı açar ve onayla siler', async () => {
    const row = { id: 'c-1', title: 'Bugün kim geç kaldı?', model: null, messageCount: 2, creditsUsed: 0, lastMessageAt: '2026-12-13T08:00:00Z', createdAt: '2026-12-13T08:00:00Z' };
    const { api } = renderApp('/panel/yapay-zeka', {
      ...signedIn,
      routes: routes({ 'GET /ai/conversations': { retentionDays: 90, items: [row] }, 'DELETE /ai/conversations/c-1': { ok: true } }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Konuşma geçmişi' }));
    const list = await screen.findByRole('list', { name: 'Konuşma geçmişi' });
    expect(within(list).getByText('2 mesaj', { exact: false })).toBeInTheDocument();
    expect(screen.getByText(/yalnızca size görünür ve son mesajdan sonra 90 gün saklanır/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Geçmişte ara'), 'geç');
    await waitFor(() => expect(api.find('GET', '/ai/conversations').some((c) => c.query.get('q') === 'geç')).toBe(true));

    const searched = await screen.findByRole('list', { name: 'Konuşma geçmişi' });
    await userEvent.click(within(searched).getByRole('button', { name: 'Bugün kim geç kaldı? konuşmasını sil' }));
    const confirm = await screen.findByRole('dialog', { name: 'Konuşma silinsin mi?' });
    expect(api.find('DELETE', '/ai/conversations/c-1')).toHaveLength(0);
    await userEvent.click(within(confirm).getByRole('button', { name: 'Sil' }));
    await waitFor(() => expect(api.find('DELETE', '/ai/conversations/c-1')).toHaveLength(1));

    await userEvent.click(within(await screen.findByRole('list', { name: 'Konuşma geçmişi' })).getByText('Bugün kim geç kaldı?'));
    expect(await screen.findByText('Bugün 1 kişi geç kaldı.')).toBeInTheDocument();
  });
});

describe('yapay zekâ sayfası', () => {
  it('paket fiyatını sunucudan alır ve şube yöneticisini kurulumla ortak kullanım geçmişine yönlendirir', async () => {
    const access = withAi(ownerAccess());
    access.permissions.POS_MANAGE = 'ACCOUNT';
    renderApp('/panel/yapay-zeka', { ...signedIn, routes: routes({
      'GET /modules': [{ key: 'AI', basis: 'TRIAL', enabled: true, monthlyPerBranchKurus: 32112 }],
      'GET /ai': overview({ monthlyCredits: 650, balance: { ...overview().balance, reserved: 12 } }),
      'GET /ai/usage': { items: [], byPerson: [], byFeature: [], people: [], totals: {} },
    }, access) });
    expect(await screen.findByText(/Şube başına aylık liste fiyatı.*321,12/)).toBeVisible();
    expect(screen.getByText(/Aylık 650 kredi/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Aboneliği incele' })).toHaveAttribute('href', '/panel/abonelik?modul=AI');
    expect(screen.getByRole('link', { name: 'Menü ve fotoğraflar' })).toHaveAttribute('href', '/panel/satis-ekrani/katalog?kurulum=1');
    expect(screen.getByRole('link', { name: 'Şube kurulumu' })).toHaveAttribute('href', '/panel/satis-ekrani/kurulum');
    await userEvent.click(screen.getByRole('link', { name: 'Kullanımı incele' }));
    expect(await screen.findByText(/12 kredi ayrıldı/)).toBeVisible();
  });


  it('menüde görünür; yönetici olmayan yalnızca asistan ve bağlantı sekmelerini görür', async () => {
    const manager: MyAccess = withAi({ ...staffAccess(), permissions: { ...staffAccess().permissions, SHIFT_MANAGE: 'BRANCH' } }, false);
    renderApp('/panel/yapay-zeka', { ...signedIn, routes: routes({ 'GET /ai': overview({ canManage: false, settings: null }) }, manager) });
    const tabs = await screen.findByRole('tablist', { name: 'Yapay zekâ bölümleri' });
    expect(screen.queryByRole('link', { name: /Şube kurulumu|Kullanımı incele|Aboneliği incele/ })).toBeNull();
    expect(within(tabs).getAllByRole('tab').map((t) => t.textContent)).toEqual(['Asistan', 'Dış asistan bağlantısı']);
    await userEvent.click(screen.getByRole('button', { name: 'Menüyü aç' }));
    expect(within(await screen.findByRole('navigation', { name: 'Ana menü' })).getByRole('link', { name: 'Yapay zekâ' })).toHaveAttribute('href', '/panel/yapay-zeka');
  });

  it('ayarlar: özelliği kapatır, sınırı kaydeder ve model sırasını değiştirir', async () => {
    const { api } = renderApp('/panel/yapay-zeka?sekme=ayarlar', {
      ...signedIn,
      routes: routes({ 'GET /ai': overview({ providerAvailable: true, models }), 'PUT /ai/settings': settings }),
    });
    expect(await screen.findByRole('region', { name: 'Deneme' })).toHaveTextContent('3 model');
    const table = screen.getByRole('table', { name: 'Model bilgisi' });
    expect(within(table).getAllByRole('row')).toHaveLength(4);
    expect(within(table).getByText('×0,5')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('switch', { name: 'Serbest soru' }));
    await waitFor(() => expect(api.find('PUT', '/ai/settings')).toHaveLength(1));
    expect(api.find('PUT', '/ai/settings')[0].body).toEqual({ freeTextEnabled: false });

    await userEvent.type(screen.getByLabelText('Kişi başı aylık sınır'), '50');
    await userEvent.click(screen.getByRole('button', { name: 'Sınırları kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/ai/settings')).toHaveLength(2));
    expect(api.find('PUT', '/ai/settings')[1].body).toEqual({ perUserMonthlyLimit: 50, warnPercent: 20 });

    await userEvent.click(screen.getByRole('button', { name: 'Model sırasını yönet' }));
    const dialog = await screen.findByRole('dialog', { name: 'Model sırasını yönet' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Derin yukarı' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sırayı kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/ai/settings')).toHaveLength(3));
    expect(api.find('PUT', '/ai/settings')[2].body).toEqual({ modelOrder: ['fake-dengeli', 'fake-derin', 'fake-hizli'] });
  });

  it('kredi: bakiye kutuları, süzgeçler adreste, kişiye inme ve dosya indirme', async () => {
    const usage: UsageList = {
      from: '2026-12-01',
      to: '2026-12-13',
      truncated: false,
      items: [
        { id: 'l2', createdAt: '2026-12-10T09:00:00Z', kind: 'USAGE', kindLabel: 'Kullanım', feature: 'ASSISTANT', featureLabel: 'Asistan', membershipId: 'm-ali', personName: 'Ali Demir', model: 'fake-dengeli', amount: -20, balanceAfter: 480, note: null },
        { id: 'l1', createdAt: '2026-12-01T00:00:00Z', kind: 'MONTHLY_GRANT', kindLabel: 'Aylık kredi', feature: null, featureLabel: null, membershipId: null, personName: null, model: null, amount: 500, balanceAfter: 500, note: 'Aralık 2026' },
      ],
      totals: { used: 20, granted: 500, expired: 0, count: 2 },
      byPerson: [{ membershipId: 'm-ali', personName: 'Ali Demir', credits: 20, count: 1 }],
      byFeature: [{ feature: 'ASSISTANT', label: 'Asistan', credits: 20, count: 1 }],
      people: [{ id: 'm-ali', name: 'Ali Demir' }],
    };
    const { api } = renderApp('/panel/yapay-zeka?sekme=kredi', { ...signedIn, routes: routes({ 'GET /ai/usage': usage }) });
    expect(await screen.findByRole('region', { name: 'Kalan kredi' })).toHaveTextContent('480 kredi');
    expect(screen.getByRole('region', { name: 'Aylık ücretsiz kredi' })).toHaveTextContent('20 / 500');
    const table = await screen.findByRole('table', { name: 'Kredi hareketleri' });
    expect(within(table).getByText('−20')).toBeInTheDocument();
    expect(within(table).getByText('+500')).toBeInTheDocument();
    expect(within(table).getByText('Asistan · fake-dengeli')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('combobox', { name: 'Hareket' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Kullanım' }));
    await waitFor(() => expect(api.find('GET', '/ai/usage').some((c) => c.query.get('kind') === 'USAGE')).toBe(true));

    await waitFor(() => expect(api.find('GET', '/ai/usage').length).toBeGreaterThan(1));
    await userEvent.click(within(await screen.findByRole('table', { name: 'Kredi hareketleri' })).getByRole('button', { name: 'Ali Demir' }));
    await waitFor(() => expect(api.find('GET', '/ai/usage').some((c) => c.query.get('membershipId') === 'm-ali' && c.query.get('kind') === 'USAGE')).toBe(true));

    await userEvent.click(screen.getByRole('button', { name: 'CSV indir' }));
    await waitFor(() => expect(api.find('GET', '/ai/usage/export')).toHaveLength(1));
    const q = api.find('GET', '/ai/usage/export')[0].query;
    expect(q.get('format')).toBe('csv');
    expect(q.get('kind')).toBe('USAGE');
    expect(q.get('membershipId')).toBe('m-ali');
  });

  it('kredi: ek kredi kutusu; dönem ve özellik süzgeçleri adrese ve sorguya yazılır, Excel aynı süzgeçle iner', async () => {
    const usage: UsageList = {
      from: '', to: '', truncated: false, people: [], totals: { used: 20, granted: 0, expired: 0, count: 1 },
      items: [{ id: 'l2', createdAt: '2026-11-10T09:00:00Z', kind: 'USAGE', kindLabel: 'Kullanım', feature: 'ASSISTANT', featureLabel: 'Asistan', membershipId: 'm-ali', personName: 'Ali Demir', model: null, amount: -20, balanceAfter: 1230, note: null }],
      byPerson: [{ membershipId: 'm-ali', personName: 'Ali Demir', credits: 20, count: 3 }],
      byFeature: [{ feature: 'ASSISTANT', label: 'Asistan', credits: 20, count: 3 }],
    };
    const { api } = renderApp('/panel/yapay-zeka?sekme=kredi', {
      ...signedIn,
      routes: routes({ 'GET /ai': overview({ balance: { ...overview().balance, balance: 1230, extra: 750 } }), 'GET /ai/usage': usage }),
    });
    const extra = await screen.findByRole('region', { name: 'Ek kredi' });
    expect(extra).toHaveTextContent('750 kredi');
    expect(extra).toHaveTextContent('Aydan aya devreder');
    expect(await screen.findByRole('row', { name: 'Ali Demir 3 işlem 20 kredi' })).toBeInTheDocument();
    expect(screen.getByRole('row', { name: 'Asistan 3 kez 20 kredi' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('combobox', { name: 'Dönem' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Geçen ay' }));
    await userEvent.click(screen.getByRole('combobox', { name: 'Özellik' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Fatura okuma' }));
    const search = new URLSearchParams(screen.getByTestId('location').getAttribute('data-search') ?? '');
    expect([search.get('donem'), search.get('ozellik')]).toEqual(['gecen-ay', 'INVOICE_READ']);

    await userEvent.click(screen.getByRole('button', { name: 'Excel indir' }));
    await waitFor(() => expect(api.find('GET', '/ai/usage/export')).toHaveLength(1));
    const now = new Date();
    const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const want = { from: day(new Date(now.getFullYear(), now.getMonth() - 1, 1)), to: day(new Date(now.getFullYear(), now.getMonth(), 0)), feature: 'INVOICE_READ' };
    await waitFor(() => expect(Object.fromEntries(api.find('GET', '/ai/usage').at(-1)!.query)).toEqual(want));
    expect(Object.fromEntries(api.find('GET', '/ai/usage/export')[0].query)).toEqual({ ...want, format: 'xlsx' });
  });

  const packs = (over: Partial<CreditPacks> = {}): CreditPacks => ({
    hidden: false, canBuy: true, owner: true, provider: { enabled: true, testMode: false }, usage: { last30Days: 900, monthlyFree: 500 }, recommended: 'M',
    packs: [
      { key: 'S', label: 'Küçük paket', credits: 500, bonus: 0, netKurus: 10_000, taxKurus: 2_000, totalKurus: 12_000, daysCovered: 37 },
      { key: 'M', label: 'Orta paket', credits: 1_500, bonus: 150, netKurus: 25_000, taxKurus: 5_000, totalKurus: 30_000, daysCovered: 124 },
    ],
    ...over,
  });

  it('kredi satın alma: paket fiyatı, hediye, süre ve öneri; sahip alır, geçmiş ve fatura no görünür', async () => {
    let history: CreditPurchase[] = [];
    const { api } = renderApp('/panel/yapay-zeka?sekme=kredi', {
      ...signedIn,
      routes: routes({
        'GET /ai/credit-packs': packs(),
        'GET /ai/credit-packs/purchases': () => history,
        'POST /ai/credit-packs/purchase': () => {
          history = [{ id: 'cp1', pack: 'M', credits: 1_650, status: 'SUCCEEDED', totalKurus: 30_000, failureReason: null, createdAt: '2026-12-13T08:00:00Z', invoice: { status: 'SENT', number: 'IKM2026000000042' } }];
          return { status: 'DONE', credits: 1_650 };
        },
      }),
    });
    const small = await screen.findByRole('region', { name: 'Küçük paket' });
    expect(small).toHaveTextContent('Kullanım hızınızla yaklaşık 37 gün yeter');
    expect(small).not.toHaveTextContent(/hediye|Size önerilen/);
    const medium = screen.getByRole('region', { name: 'Orta paket' });
    for (const text of ['Size önerilen', '1.650 kredi', '150 kredi hediye dahil', '₺300,00 (KDV dahil; KDV hariç ₺250,00)', 'yaklaşık 124 gün yeter']) expect(medium).toHaveTextContent(text);
    expect(screen.queryByRole('table', { name: 'Kredi satın alma geçmişi' })).not.toBeInTheDocument();

    await userEvent.click(within(medium).getByRole('button', { name: '₺300,00 öde' }));
    expect(await screen.findByText('1.650 kredi bakiyenize yüklendi.')).toBeInTheDocument();
    expect(api.find('POST', '/ai/credit-packs/purchase').map((c) => c.body)).toEqual([{ pack: 'M', expectedTotalKurus: 30_000 }]);
    const row = within(await screen.findByRole('table', { name: 'Kredi satın alma geçmişi' })).getByRole('row', { name: /Orta paket/ });
    expect(row).toHaveTextContent(/1\.650₺300,00YüklendiIKM2026000000042$/);
  });

  it('kredi satın alma: hesap sahibi olmayan yönetici paketleri görür ama alamaz', async () => {
    renderApp('/panel/yapay-zeka?sekme=kredi', { ...signedIn, routes: routes({ 'GET /ai/credit-packs': packs({ canBuy: false, owner: false }), 'GET /ai/credit-packs/purchases': [] }) });
    expect(await screen.findByText('Kredi satın almayı yalnız hesap sahibi yapabilir.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '₺120,00 öde' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '₺300,00 öde' })).toBeDisabled();
  });

  it('bağlantı: etkin bağlantı sayısı, üç not ve iki asistanın kurulum adımları sırayla görünür', async () => {
    const list: AiConnectionList = { connectionsEnabled: true, canManage: true, maxActive: 7, maxDays: 45, items: [], totals: { active: 3, revoked: 0, expired: 0, archived: 0 }, recentCalls: [] };
    renderApp('/panel/yapay-zeka?sekme=baglantilar', { ...signedIn, routes: routes({ 'GET /ai/connections': list }) });
    expect(await screen.findByText('3 etkin bağlantı (en çok 7).')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Önce okur, yazmayı siz açarsınız' })).toHaveTextContent('Bağlantı yalnız okuyarak başlar.');
    expect(screen.getByRole('region', { name: 'Sizin yetkinizle' })).toHaveTextContent('görebildiğinden fazlasını göremez');
    expect(screen.getByRole('region', { name: 'Anahtarı paylaşmayın' })).toHaveTextContent('en çok 45 gün geçerlidir');
    const steps = (name: string) => within(within(screen.getByRole('region', { name })).getAllByRole('list')[1]).getAllByRole('listitem').map((li) => li.textContent);
    expect(steps('ChatGPT ile bağlama')).toEqual([
      expect.stringContaining('"Plugins" sayfasına girin'), expect.stringContaining('"Add custom MCP server" seçin'), expect.stringContaining('OAuth seçin'), expect.stringContaining('"Create as a plugin" düğmesine basın'), expect.stringContaining('onay ekranımız'), expect.stringContaining('dünkü ciro ne kadardı?'),
    ]);
    expect(steps('Claude ile bağlama')).toEqual([
      expect.stringContaining('(Connectors) sayfasını açın'), expect.stringContaining('"Add custom connector" seçin'), expect.stringContaining('"Continue" düğmesine basın'), expect.stringContaining('OAuth seçin'), expect.stringContaining('onay ekranımız'), expect.stringContaining('dünkü ciro ne kadardı?'),
    ]);
    expect(screen.getByRole('region', { name: 'ChatGPT ile bağlama' })).toHaveTextContent('Enterprise, EduOkur ve yazar.');
  });

  it('bağlantı: anahtarı bir kez gösterir, iptali onaylatır, son erişimleri listeler', async () => {
    const conn: AiConnection = {
      id: 'k-1', name: 'Telefondaki ChatGPT', prefix: 'ikm_ab12cd', categories: ['SALES'], membershipId: 'm-owner', personName: 'Ayşe Yılmaz', mine: true,
      status: 'ACTIVE', statusLabel: 'Etkin', createdAt: '2026-12-01T08:00:00Z', expiresAt: '2026-12-31T08:00:00Z', daysLeft: 18, lastUsedAt: null, lastTool: null, callCount: 0, revokedAt: null, archivedAt: null,
    };
    const list: AiConnectionList = {
      connectionsEnabled: true, canManage: true, maxActive: 10, maxDays: 90, items: [conn], totals: { active: 1, revoked: 0, expired: 0, archived: 0 },
      recentCalls: [{ id: 'r1', connectionId: 'k-1', connectionName: 'Telefondaki ChatGPT', personName: 'Ayşe Yılmaz', method: 'tools/call', tool: 'revenue_yesterday', ok: true, error: null, durationMs: 42, createdAt: '2026-12-12T10:00:00Z' }],
    };
    const { api } = renderApp('/panel/yapay-zeka?sekme=baglantilar', {
      ...signedIn,
      routes: routes({
        'GET /ai/connections': list,
        'POST /ai/connections': reply(201, { token: 'ikm_gizlianahtar123', connection: { ...conn, id: 'k-2', name: 'Claude' } }),
        'POST /ai/connections/k-1/revoke': reply(201, { ...conn, status: 'REVOKED' }),
      }),
    });
    const table = await screen.findByRole('table', { name: 'Bağlı asistanlar' });
    expect(within(table).getByText('Satış ve ürünler')).toBeInTheDocument();
    expect(within(table).getByText('18 gün kaldı')).toBeInTheDocument();
    expect(within(screen.getByRole('table', { name: 'Son erişimler' })).getByText('revenue_yesterday')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'ChatGPT ile bağlama' })).toBeInTheDocument();
    expect((screen.getByLabelText('Claude Code komutu') as HTMLInputElement).value).toMatch(/^claude mcp add --transport http isletmekontrol \S+\/mcp --header "Authorization: Bearer ANAHTARINIZ"$/);

    await userEvent.click(screen.getByRole('button', { name: 'Asistan bağla' }));
    const dialog = await screen.findByRole('dialog', { name: 'Asistan bağla' });
    await userEvent.type(within(dialog).getByLabelText(/Bağlantı adı/), 'Claude');
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Personel' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Anahtar oluştur' }));
    await waitFor(() => expect(api.find('POST', '/ai/connections')).toHaveLength(1));
    expect(api.find('POST', '/ai/connections')[0].body).toEqual({ name: 'Claude', days: 30, categories: ['STAFF'] });
    const shown = await screen.findByRole('dialog', { name: 'Bağlantı anahtarı hazır' });
    expect(within(shown).getByLabelText('Bağlantı anahtarı')).toHaveValue('ikm_gizlianahtar123');
    expect((within(shown).getByLabelText('Claude Code komutu') as HTMLInputElement).value).toContain('Bearer ikm_gizlianahtar123');
    await userEvent.click(within(shown).getByRole('button', { name: 'Tamam, anahtarı kopyaladım' }));
    await waitFor(() => expect(screen.queryByLabelText('Bağlantı anahtarı')).not.toBeInTheDocument());

    await userEvent.click(await within(await screen.findByRole('table', { name: 'Bağlı asistanlar' })).findByRole('button', { name: 'İptal et' }));
    const confirm = await screen.findByRole('dialog', { name: 'Bağlantı iptal edilsin mi?' });
    expect(api.find('POST', '/ai/connections/k-1/revoke')).toHaveLength(0);
    await userEvent.click(within(confirm).getByRole('button', { name: 'İptal et' }));
    await waitFor(() => expect(api.find('POST', '/ai/connections/k-1/revoke')).toHaveLength(1));
  });

  it('gelişmiş bağlantı: süre seçenekleri 7 ile 90 gün; anahtar, adres, başlık, komut ve Desktop ayarı kopyalanır', async () => {
    const user = userEvent.setup();
    const list = { connectionsEnabled: true, canManage: true, maxActive: 10, maxDays: 90, items: [], totals: { active: 0, revoked: 0, expired: 0, archived: 0 }, recentCalls: [] };
    const { api } = renderApp('/panel/yapay-zeka?sekme=baglantilar', {
      ...signedIn,
      routes: routes({ 'GET /ai/connections': list, 'POST /ai/connections': reply(201, { token: 'ikm_gizli', connection: { id: 'k-9', name: 'Kasa', expiresAt: '2026-12-31T08:00:00Z' } }) }),
    });
    const copied = async (scope: HTMLElement, label: string) => {
      await user.click(within(scope).getByRole('button', { name: `${label} kopyala` }));
      const text = await navigator.clipboard.readText();
      expect(within(scope).getByLabelText(label)).toHaveValue(text);
      return text;
    };
    const url = `${window.location.origin}/api/mcp`;
    const check = async (scope: HTMLElement, key: string) => {
      expect(await copied(scope, 'Sunucu adresi')).toBe(url);
      expect(await copied(scope, 'Yetkilendirme başlığı')).toBe(`Authorization: Bearer ${key}`);
      expect(await copied(scope, 'Claude Code komutu')).toBe(`claude mcp add --transport http isletmekontrol ${url} --header "Authorization: Bearer ${key}"`);
      expect(JSON.parse(await copied(scope, 'Claude Desktop yapılandırması')).mcpServers.isletmekontrol.args).toEqual(['-y', 'mcp-remote', url, '--header', `Authorization: Bearer ${key}`]);
    };
    await check(await screen.findByRole('region', { name: 'Gelişmiş' }), 'ANAHTARINIZ');

    await user.click(screen.getAllByRole('button', { name: 'Asistan bağla' })[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Asistan bağla' });
    await user.type(within(dialog).getByLabelText(/Bağlantı adı/), 'Kasa');
    await user.click(within(dialog).getByLabelText('Geçerlilik'));
    expect((await screen.findAllByRole('option')).map((o) => o.textContent)).toEqual(['7 gün', '30 gün', '60 gün', '90 gün']);
    await user.click(screen.getByRole('option', { name: '7 gün' }));
    await user.click(within(dialog).getByRole('button', { name: 'Anahtar oluştur' }));
    const shown = await screen.findByRole('dialog', { name: 'Bağlantı anahtarı hazır' });
    expect(api.find('POST', '/ai/connections')[0].body).toMatchObject({ name: 'Kasa', days: 7 });
    expect(await copied(shown, 'Bağlantı anahtarı')).toBe('ikm_gizli');
    await check(shown, 'ikm_gizli');
  });

  it('kendi anahtarı: kaydeder ve sınar, anahtarı geri göstermez, kullanır ve onayla kaldırır', async () => {
    const KEY = 'sk-ant-api03-GIZLIANAHTARGIZLIANAHTAR1234';
    const activeList = ownKeys({ configured: true, hint: '••••1234', model: 'claude-opus-5-5', status: 'OK', statusLabel: 'Çalışıyor', active: true, requestCount: 3, inputUnits: 300, outputUnits: 20, lastUsedAt: '2026-12-13T09:00:00Z' });
    let current = ownKeys();
    const { api } = renderApp('/panel/yapay-zeka?sekme=ayarlar', {
      ...signedIn,
      routes: routes({
        'GET /ai/own-keys': () => current,
        'PUT /ai/own-keys/claude': () => ((current = activeList), activeList),
        'POST /ai/own-keys/claude/test': { ok: true, status: 'OK', statusLabel: 'Çalışıyor', message: 'Anahtar ve model çalışıyor.' },
        'DELETE /ai/own-keys/claude': () => ((current = ownKeys()), current),
      }),
    });
    const card = await screen.findByRole('region', { name: 'Claude (Anthropic) anahtarı' });
    expect(within(card).getByText('Yapılandırılmadı')).toBeInTheDocument();
    expect(screen.getByText(/kendi anahtarınız kullanılmıyor/i)).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: /Anahtar al/ })).toHaveAttribute('target', '_blank');
    // Her kartta o sağlayıcının adımları vardır.
    for (const [ad, soz] of [['Claude', 'Create key'], ['OpenAI', 'Create new secret key'], ['xAI', 'API Keys'], ['Gemini', 'Create API key']]) {
      const kart = screen.getByRole('region', { name: new RegExp(`^${ad}.*anahtarı$`) });
      expect(within(kart).getByText('Anahtar nasıl alınır?')).toBeInTheDocument();
      expect(kart.querySelectorAll('ol > li')).toHaveLength(4);
      expect(kart.querySelector('ol')).toHaveTextContent(soz!);
    }

    const field = within(card).getByLabelText('API anahtarı');
    expect(field).toHaveAttribute('type', 'password');
    await userEvent.type(field, KEY);
    await userEvent.click(within(card).getByRole('button', { name: 'Anahtarı göster' }));
    expect(field).toHaveAttribute('type', 'text');
    await userEvent.click(within(card).getByRole('button', { name: 'Kaydet ve sına' }));
    await waitFor(() => expect(api.find('PUT', '/ai/own-keys/claude')).toHaveLength(1));
    // İlk anahtar: model önerilenle dolu, etkin anahtar yoksa hemen kullanıma alınır.
    expect(api.find('PUT', '/ai/own-keys/claude')[0].body).toEqual({ apiKey: KEY, model: 'claude-opus-5-5', activate: true });

    expect(await screen.findByText(/Claude \(Anthropic\) anahtarınızla, claude-opus-5-5 modeliyle/)).toBeInTheDocument();
    const after = screen.getByRole('region', { name: 'Claude (Anthropic) anahtarı' });
    expect(within(after).getByText('Kullanımda')).toBeInTheDocument();
    expect(within(after).getByText(/Kayıtlı anahtar: ••••1234/)).toBeInTheDocument();
    expect(within(after).getByText(/3 istek · 320 jeton/)).toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain(KEY);

    await userEvent.click(within(after).getByRole('button', { name: 'Sına' }));
    expect(await within(after).findByText('Anahtar ve model çalışıyor.')).toBeInTheDocument();

    await userEvent.click(within(after).getByRole('button', { name: 'Kaldır' }));
    const dialog = await screen.findByRole('dialog', { name: 'Claude (Anthropic) anahtarı kaldırılsın mı?' });
    expect(api.find('DELETE', '/ai/own-keys/claude')).toHaveLength(0);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaldır' }));
    await waitFor(() => expect(api.find('DELETE', '/ai/own-keys/claude')).toHaveLength(1));
    expect(await screen.findByText(/kendi anahtarınız kullanılmıyor/i)).toBeInTheDocument();
  });

  it('kendi anahtarı: göreve düşünme derinliği seçilir; model değişmeden yalnız o gider', async () => {
    const saved = ownKeys({ configured: true, hint: '••••1234', model: 'claude-opus-5-5', status: 'OK', statusLabel: 'Çalışıyor', active: true, taskEfforts: { ASSISTANT: 'low' } });
    const { api } = renderApp('/panel/yapay-zeka?sekme=ayarlar', { ...signedIn, routes: routes({ 'GET /ai/own-keys': saved, 'PUT /ai/own-keys/claude': saved }) });
    const card = await screen.findByRole('region', { name: 'Claude (Anthropic) anahtarı' });
    await userEvent.click(within(card).getByText('Görev başına model (isteğe bağlı)'));
    expect(within(card).getByRole('combobox', { name: 'Asistan soruları düşünme derinliği' })).toHaveTextContent('Kısa');
    await userEvent.click(within(card).getByRole('combobox', { name: 'Fatura okuma düşünme derinliği' }));
    await userEvent.click(await screen.findByRole('option', { name: 'En derin' }));
    await userEvent.click(within(card).getByRole('button', { name: 'Kaydet ve sına' }));
    await waitFor(() => expect(api.find('PUT', '/ai/own-keys/claude')[0]?.body).toEqual({ model: 'claude-opus-5-5', taskEfforts: { ASSISTANT: 'low', INVOICE_READ: 'max', SHIFT_EXPLAIN: null } }));
  });

  it('kendi anahtarı: canlı model listesi seçeneklere eklenir; kayıtlı anahtar yenisiyle değiştirilir', async () => {
    const saved = ownKeys({ configured: true, hint: '••••1234', model: 'claude-opus-5-5', status: 'OK', statusLabel: 'Çalışıyor', active: true });
    let current = saved;
    const { api } = renderApp('/panel/yapay-zeka?sekme=ayarlar', {
      ...signedIn,
      routes: routes({
        'GET /ai/own-keys': () => current,
        'GET /ai/own-keys/claude/models': { models: ['claude-opus-5-5', 'claude-canli-model'] },
        'PUT /ai/own-keys/claude': () => (current = ownKeys({ ...saved.providers[0], hint: '••••9876', model: 'claude-canli-model' })),
      }),
    });
    const card = await screen.findByRole('region', { name: 'Claude (Anthropic) anahtarı' });
    await userEvent.click(within(card).getByRole('button', { name: 'Anahtarın modellerini getir' }));
    expect(await within(card).findByText('Anahtarınızla 2 model erişilebilir; listeye eklendi.')).toBeInTheDocument();
    await userEvent.clear(within(card).getByRole('combobox', { name: 'Model' }));
    await userEvent.type(within(card).getByRole('combobox', { name: 'Model' }), 'canli');
    await userEvent.click(await screen.findByRole('option', { name: /claude-canli-model · anahtarınızla erişilebilir/ }));
    await userEvent.type(within(card).getByLabelText('Yeni anahtar (değiştirmek için)'), 'sk-ant-YENIANAHTAR9876');
    await userEvent.click(within(card).getByRole('button', { name: 'Kaydet ve sına' }));
    await waitFor(() => expect(api.find('PUT', '/ai/own-keys/claude').map((c) => c.body)).toEqual([{ apiKey: 'sk-ant-YENIANAHTAR9876', model: 'claude-canli-model' }]));
    expect(await screen.findByText(/Kayıtlı anahtar: ••••9876/)).toBeInTheDocument();
    expect(screen.queryByText(/••••1234/)).not.toBeInTheDocument();
  });

  it('kendi anahtarı: reddedilen etkin anahtar açık uyarı verir, Kullan sınanmamış anahtarda kapalıdır', async () => {
    renderApp('/panel/yapay-zeka?sekme=ayarlar', {
      ...signedIn,
      routes: routes({
        'GET /ai/own-keys': {
          providers: [
            ownKey('claude', { configured: true, hint: '••••1234', model: 'claude-opus-5-5', status: 'INVALID_KEY', statusLabel: 'Anahtar reddedildi', active: true, errorCount: 1, lastError: { code: 'INVALID_KEY', message: 'Sağlayıcı anahtarı reddetti.', at: '2026-12-13T09:00:00Z' } }),
            ownKey('openai', { configured: true, hint: '••••abcd', model: 'gpt-5', status: 'UNTESTED', statusLabel: 'Sınanmadı' }),
            ownKey('xai'),
            ownKey('gemini'),
          ],
          active: { provider: 'claude', label: 'Claude (Anthropic)', model: 'claude-opus-5-5', status: 'INVALID_KEY' },
        },
      }),
    });
    const claude = await screen.findByRole('region', { name: 'Claude (Anthropic) anahtarı' });
    expect(within(claude).getByText('Anahtar reddedildi')).toBeInTheDocument();
    expect(within(claude).getByRole('alert')).toHaveTextContent(/hazır sorular çalışmaya devam eder/);
    const openai = screen.getByRole('region', { name: 'OpenAI anahtarı' });
    expect(within(openai).getByRole('button', { name: 'Kullan' })).toBeDisabled();
    expect(screen.getByRole('region', { name: 'xAI (Grok) anahtarı' })).toHaveTextContent('PDF okunmaz');
  });
});

describe('s-ai: konu sekmeleri, belgeden taslak, görev başına model', () => {
  const topicList = (items: unknown[], archivedCount = 0) => ({
    retentionDays: 90,
    archivedCount,
    topics: [
      { key: 'SALES', label: 'Satış ve ürünler', count: 0 },
      { key: 'FINANCE', label: 'Gelir ve gider', count: 1 },
      { key: 'STAFF', label: 'Personel', count: 0 },
      { key: 'OPERATIONS', label: 'Operasyon', count: 0 },
      { key: 'GENERAL', label: 'Genel', count: 0 },
    ],
    items,
  });
  const row = { id: 'c-9', title: 'Manav faturası', topic: 'FINANCE', archivedAt: null, model: null, messageCount: 2, creditsUsed: 0, lastMessageAt: '2026-12-13T08:00:00Z', createdAt: '2026-12-13T08:00:00Z' };

  it('konu sekmesiyle süzer, yeniden adlandırır, konuyu değiştirir ve arşivler', async () => {
    const { api } = renderApp('/panel/yapay-zeka', {
      ...signedIn,
      routes: routes({
        'GET /ai/conversations': (req: { query: URLSearchParams }) => (req.query.get('archived') === '1' ? topicList([{ ...row, archivedAt: '2026-12-14T08:00:00Z' }], 1) : topicList([row])),
        'PATCH /ai/conversations/c-9': { ...row, title: 'Sebze faturası', topic: 'OPERATIONS' },
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Konuşma geçmişi' }));
    const tabs = await screen.findByRole('tablist', { name: 'Konu sekmeleri' });
    expect(within(tabs).getByRole('tab', { name: 'Hepsi (1)' })).toBeInTheDocument();
    await userEvent.click(within(tabs).getByRole('tab', { name: 'Gelir ve gider (1)' }));
    await waitFor(() => expect(api.find('GET', '/ai/conversations').some((c) => c.query.get('topic') === 'FINANCE')).toBe(true));

    const list = await screen.findByRole('list', { name: 'Konuşma geçmişi' });
    await userEvent.click(within(list).getByRole('button', { name: 'Manav faturası konuşmasını düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Konuşmayı düzenle' });
    const title = within(dialog).getByLabelText('Başlık');
    await userEvent.clear(title);
    await userEvent.type(title, 'Sebze faturası');
    await userEvent.click(within(dialog).getByLabelText('Konu'));
    await userEvent.click(await screen.findByRole('option', { name: 'Operasyon' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/ai/conversations/c-9')[0]?.body).toEqual({ title: 'Sebze faturası', topic: 'OPERATIONS' }));

    await userEvent.click(within(await screen.findByRole('list', { name: 'Konuşma geçmişi' })).getByRole('button', { name: 'Manav faturası konuşmasını arşivle' }));
    await waitFor(() => expect(api.find('PATCH', '/ai/conversations/c-9').some((c) => (c.body as { archived?: boolean }).archived === true)).toBe(true));

    await userEvent.click(within(tabs).getByRole('tab', { name: 'Arşiv (0)' }));
    await waitFor(() => expect(api.find('GET', '/ai/conversations').some((c) => c.query.get('archived') === '1')).toBe(true));
    expect(await screen.findByRole('button', { name: 'Manav faturası konuşmasını arşivden çıkar' })).toBeInTheDocument();
  });

  it('fotoğraftan taslak: tür seçilir, dosya yüklenir, yanıt sohbete düşer', async () => {
    const access = withAi(ownerAccess());
    access.permissions.INVOICE_CREATE = 'ACCOUNT';
    const draft = {
      conversation: { id: 'c-7', title: 'Fatura', topic: 'FINANCE' },
      messages: [msg({ id: 'u7', role: 'USER', content: 'Bu faturadan satış faturası taslağı çıkar.' }), msg({ id: 'a7', content: 'Satış faturası taslağı yazıldı.', sources: [{ label: 'Taslak faturayı aç', path: '/panel/finans/faturalar/i-1' }] })],
      via: 'READER',
      result: { status: 'APPLIED', invoiceId: 'i-1' },
    };
    const { api } = renderApp('/panel/yapay-zeka', {
      ...signedIn,
      routes: routes({ 'GET /ai': overview({ features: { ...overview().features, invoiceRead: true } }), 'POST /ai/invoice-draft': draft }, access),
    });
    await userEvent.upload(await screen.findByTestId('ai-invoice-file'), new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'fis.png', { type: 'image/png' }));
    const box = await screen.findByTestId('ai-invoice-draft');
    expect(within(box).getByText('Fatura: fis.png')).toBeInTheDocument();
    await userEvent.click(within(box).getByRole('button', { name: 'Satış' }));
    await userEvent.click(within(box).getByRole('button', { name: 'Taslak çıkar' }));
    await waitFor(() => expect(api.find('POST', '/ai/invoice-draft')).toHaveLength(1));
    const call = api.find('POST', '/ai/invoice-draft')[0]!;
    expect(call.query.get('kind')).toBe('SALES');
    expect(call.query.get('branchId')).toBe(BRANCH_ID);
    expect(call.body).toBeInstanceOf(FormData);
    expect(await screen.findByText('Satış faturası taslağı yazıldı.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Taslak faturayı aç/ })).toHaveAttribute('href', '/panel/finans/faturalar/i-1');
  });

  it('kendi anahtarda görev başına model yalnız değişince gönderilir', async () => {
    const saved = ownKeys({ configured: true, hint: '••••1234', model: 'claude-opus-5-5', status: 'OK', statusLabel: 'Çalışıyor', active: true });
    const { api } = renderApp('/panel/yapay-zeka?sekme=ayarlar', {
      ...signedIn,
      routes: routes({ 'GET /ai/own-keys': saved, 'PUT /ai/own-keys/claude': saved }),
    });
    const card = await screen.findByRole('region', { name: 'Claude (Anthropic) anahtarı' });
    const tasks = within(card).getByTestId('own-key-tasks-claude');
    await userEvent.click(within(tasks).getByText('Görev başına model (isteğe bağlı)'));
    await userEvent.type(within(tasks).getByLabelText('Fatura okuma'), 'claude-haiku-5-5');
    await userEvent.click(within(card).getByRole('button', { name: 'Kaydet ve sına' }));
    await waitFor(() => expect(api.find('PUT', '/ai/own-keys/claude')).toHaveLength(1));
    expect(api.find('PUT', '/ai/own-keys/claude')[0]!.body).toEqual({ model: 'claude-opus-5-5', taskModels: { ASSISTANT: null, INVOICE_READ: 'claude-haiku-5-5', SHIFT_EXPLAIN: null } });
  });
});

describe('u-ai: kaynak gösterimi ve kendi anahtar tavanı', () => {
  it('yanıttaki [K1] imi kaynağa bağlantı olur; dayanak ve veri anı yazılır; verisiz yanıt uyarılır', async () => {
    const cited: AskResponse = {
      ...lateAnswer,
      conversation: { id: 'c-u1', title: 'Dünkü satış nasıldı?' },
      messages: [
        msg({ id: 'u1', role: 'USER', content: 'Dünkü satış nasıldı?' }),
        msg({
          id: 'a1',
          content: 'Dün ciro arttı [K1].',
          sources: [{ label: 'Satış raporları', path: '/panel/satis-raporlari', ref: 'K1', cited: true }],
          intent: 'free',
          grounding: 'data',
          asOf: '2026-12-13T09:00:00Z',
        }),
      ],
    };
    renderApp('/panel', { ...signedIn, routes: routes({ 'POST /ai/ask': cited, 'GET /ai/conversations/c-u1': { id: 'c-u1', title: 'x', model: null, creditsUsed: 0, lastMessageAt: '2026-12-13T09:00:00Z', messages: cited.messages } }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Asistanı aç' }));
    const drawer = await screen.findByRole('dialog', { name: 'Asistan' });
    await userEvent.click(await within(drawer).findByRole('button', { name: 'Bugün kim geç kaldı?' }));
    const answer = await within(drawer).findByTestId('ai-answer');
    expect(within(answer).getByRole('link', { name: 'Kaynak K1: Satış raporları' })).toHaveAttribute('href', '/panel/satis-raporlari');
    expect(within(answer).getByRole('link', { name: 'K1 · Satış raporları' })).toBeInTheDocument();
    expect(within(answer).getByTestId('ai-grounding')).toHaveTextContent(/Dayanak: panel verisi · .* verisi/);
  });

  it('verisiz serbest yanıt açıkça uyarılır', async () => {
    const free: AskResponse = {
      ...lateAnswer,
      conversation: { id: 'c-u2', title: 'Genel öneri?' },
      messages: [msg({ id: 'u2', role: 'USER', content: 'Genel öneri?' }), msg({ id: 'a2', content: 'Menüyü sadeleştirin.', sources: [], intent: 'free', grounding: 'none' })],
    };
    renderApp('/panel', { ...signedIn, routes: routes({ 'POST /ai/ask': free, 'GET /ai/conversations/c-u2': { id: 'c-u2', title: 'x', model: null, creditsUsed: 0, lastMessageAt: '2026-12-13T09:00:00Z', messages: free.messages } }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Asistanı aç' }));
    const drawer = await screen.findByRole('dialog', { name: 'Asistan' });
    await userEvent.click(await within(drawer).findByRole('button', { name: 'Bugün kim geç kaldı?' }));
    const answer = await within(drawer).findByTestId('ai-answer');
    expect(within(answer).getByTestId('ai-grounding')).toHaveTextContent('Panel verisine dayanmıyor');
  });

  it('tavan: harcama çubuğu, fiyatsız tavan engellenir, kaydedilen değerler doğru gider', async () => {
    const cap = { monthlyCapUsd: 10, inputPricePerMillionUsd: 3, outputPricePerMillionUsd: 15, warnPercent: 80, period: '2026-12', spentUsd: 8.5, percent: 85, reached: false };
    const list = ownKeys({ configured: true, hint: '••••1234', model: 'claude-opus-5-5', status: 'OK', statusLabel: 'Çalışıyor', active: true, cap });
    const { api } = renderApp('/panel/yapay-zeka?sekme=ayarlar', {
      ...signedIn,
      routes: routes({ 'GET /ai/own-keys': list, 'PUT /ai/own-keys/claude/cap': list }),
    });
    const card = await screen.findByRole('region', { name: 'Claude (Anthropic) anahtarı' });
    const section = within(card).getByRole('region', { name: 'Aylık harcama tavanı' });
    expect(within(section).getByText(/8,50 \$ \/ 10,00 \$ \(%85\)/)).toBeInTheDocument();
    expect(within(section).getByRole('progressbar', { name: 'Claude (Anthropic) aylık harcama' })).toHaveAttribute('aria-valuenow', '85');
    const price = within(section).getByLabelText('Girdi fiyatı ($ / 1M birim)');
    await userEvent.clear(price);
    expect(within(section).getByRole('button', { name: 'Tavanı kaydet' })).toBeDisabled();
    expect(within(section).getByText(/Tavan için girdi ve çıktı fiyatını girin/)).toBeInTheDocument();
    await userEvent.type(price, '2,5');
    const limit = within(section).getByLabelText('Aylık tavan ($)');
    await userEvent.clear(limit);
    await userEvent.type(limit, '25');
    await userEvent.click(within(section).getByRole('button', { name: 'Tavanı kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/ai/own-keys/claude/cap')).toHaveLength(1));
    expect(api.find('PUT', '/ai/own-keys/claude/cap')[0].body).toEqual({ monthlyCapUsd: 25, inputPricePerMillionUsd: 2.5, outputPricePerMillionUsd: 15, warnPercent: 80 });
  });
});
