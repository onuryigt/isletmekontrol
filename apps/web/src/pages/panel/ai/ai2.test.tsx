import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { AnswerChart, AnswerLine } from '../../../components/assistant/AssistantPanel';
import type { MyAccess } from '../../../api/types';
import type { AiConnection, AiConnectionList, AiOverview, AiWriteAction, AiWriteActionList } from '../../../lib/ai';
import { chartable, parseTrNumber, partyDiff, recommendedOrder, speechRecognitionCtor, writeQuery } from '../../../lib/ai';
import { ACCOUNT_ID, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { readConsentParams } from './OAuthConsentPage';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const withAi = (a: MyAccess): MyAccess => ({ ...a, permissions: { ...a.permissions, AI_USE: 'ACCOUNT', AI_MANAGE: 'ACCOUNT' } });

const models = [
  { key: 'm-dengeli', label: 'Dengeli', provider: 'fake', providerLabel: 'Deneme', speed: 2, creditMultiplier: 1, recommended: true, description: '' },
  { key: 'm-derin', label: 'Derin', provider: 'fake', providerLabel: 'Deneme', speed: 1, creditMultiplier: 3, recommended: false, description: '' },
];

function overview(over: Partial<AiOverview> = {}): AiOverview {
  return {
    greeting: 'Günaydın',
    driver: 'fake',
    providerAvailable: true,
    canManage: true,
    features: { assistant: true, freeText: true, document: true, shiftExplain: true, invoiceRead: true, connections: true },
    models,
    balance: { period: '2026-12', balance: 480, monthly: { granted: 500, used: 20, remaining: 480 }, extra: 0, low: false, exhausted: false },
    monthlyCredits: 500,
    me: { used: 20, limit: null },
    presets: [],
    categories: [],
    retentionDays: 90,
    settings: {
      modelOrder: [],
      taskModelOrder: { INVOICE_READ: ['m-derin'] },
      assistantEnabled: true,
      freeTextEnabled: true,
      documentEnabled: true,
      shiftExplainEnabled: true,
      invoiceReadEnabled: true,
      connectionsEnabled: true,
      perUserMonthlyLimit: null,
      warnPercent: 20,
      warnedPeriod: null,
    },
    ratings: { up: 3, down: 1, byModel: [{ model: 'm-dengeli', up: 3, down: 1 }] },
    ...over,
  };
}

const action = (over: Partial<AiWriteAction>): AiWriteAction => ({
  id: 'w1',
  source: 'MCP',
  connectionId: 'k-1',
  connectionName: 'Claude',
  personName: 'Ayşe',
  membershipId: 'm-owner',
  tool: 'fatura_taslagi_yaz',
  kind: 'INVOICE_DRAFT',
  kindLabel: 'Fatura taslağı',
  status: 'APPLIED',
  statusLabel: 'Yazıldı',
  summary: 'Alış faturası taslağı, 1 satır',
  payload: {},
  before: null,
  entityId: 'inv-1',
  path: '/panel/finans/faturalar/inv-1/duzenle',
  error: null,
  decidedBy: null,
  decidedAt: null,
  undoneBy: null,
  undoneAt: null,
  createdAt: '2026-12-20T10:00:00Z',
  ...over,
});

describe('yardımcılar (ai2)', () => {
  it('Türkçe sayıları okur, sayı olmayanı reddeder', () => {
    expect(parseTrNumber('1.234,56 ₺')).toBe(1234.56);
    expect(parseTrNumber('%12')).toBe(12);
    expect(parseTrNumber('12 dk')).toBe(12);
    expect(parseTrNumber(7)).toBe(7);
    expect(parseTrNumber('Ali')).toBeNull();
    expect(parseTrNumber('')).toBeNull();
  });

  it('grafiğe uygun tabloyu bulur; tek satır ya da sayısız tablo grafiğe dönmez', () => {
    expect(chartable({ columns: ['Şube', 'Ciro'], rows: [['Merkez', '1.200 ₺'], ['Kadıköy', '800 ₺']] })).toEqual({
      column: 'Ciro',
      points: [
        { label: 'Merkez', value: 1200, text: '1.200 ₺' },
        { label: 'Kadıköy', value: 800, text: '800 ₺' },
      ],
    });
    expect(chartable({ columns: ['Kişi', 'Not'], rows: [['A', 'geç'], ['B', 'yok']] })).toBeNull();
    expect(chartable({ columns: ['Kişi', 'Gecikme'], rows: [['A', '12 dk']] })).toBeNull();
    expect(chartable(null)).toBeNull();
    expect(chartable({ columns: ['Şube', 'Zayi'], rows: [['A', '0 ₺'], ['B', '0,00 ₺']] })).toBeNull();
  });

  it('cari önerisinde önce/sonra; önerilen sıra; sorgu; onay ekranı parametreleri; konuşma tanıma yoksa null', () => {
    expect(partyDiff({ payload: { paymentTermDays: 45, isSupplier: true }, before: { paymentTermDays: null, isSupplier: false } })).toEqual([
      { field: 'paymentTermDays', label: 'Vade (gün)', before: '—', after: '45' },
      { field: 'isSupplier', label: 'Tedarikçi', before: 'Hayır', after: 'Evet' },
    ]);
    expect(recommendedOrder([models[1], { ...models[1], key: 'm-hizli', speed: 3, creditMultiplier: 0.5 }, models[0]])).toEqual(['m-dengeli', 'm-hizli', 'm-derin']);
    expect(writeQuery({ all: true, status: 'PENDING', page: 2 })).toContain('status=PENDING');
    expect(writeQuery({})).toBe('');
    expect(readConsentParams('?client_id=c&redirect_uri=https%3A%2F%2Fa.com&code_challenge=x&state=s')).toEqual({ clientId: 'c', redirectUri: 'https://a.com', codeChallenge: 'x', state: 's' });
    expect(readConsentParams('?client_id=c')).toBeNull();
    expect(speechRecognitionCtor({})).toBeNull();
    class Fake {}
    expect(speechRecognitionCtor({ webkitSpeechRecognition: Fake })).toBe(Fake);
  });

  it('yanıt grafiği erişilebilir adla çizilir', () => {
    render(<AnswerChart data={{ column: 'Ciro', points: [{ label: 'Merkez', value: 1200 }, { label: 'Kadıköy', value: -5 }] }} />);
    const img = screen.getByRole('img', { name: 'Ciro grafiği' });
    expect(within(img as unknown as HTMLElement).getByText('Merkez')).toBeInTheDocument();
    expect(img.querySelectorAll('rect')).toHaveLength(2);
    // Neyin çizildiği yalnız ekran okuyucuya değil, herkese yazılır.
    expect(screen.getByText('Ciro')).toBeVisible();
  });

  it('çizgi grafik her satıra nokta koyar, en yükseği tablodaki yazılışıyla yazar', () => {
    render(<AnswerLine data={{ column: 'Ciro', points: [{ label: '1 Ara', value: 100, text: '₺100' }, { label: '2 Ara', value: 300, text: '₺300' }, { label: '3 Ara', value: -20, text: '-₺20' }] }} />);
    const img = screen.getByRole('img', { name: 'Ciro grafiği' });
    expect([...img.querySelectorAll('circle title')].map((x) => x.textContent)).toEqual(['1 Ara: ₺100', '2 Ara: ₺300', '3 Ara: -₺20']);
    expect([...img.querySelectorAll('text')].map((x) => x.textContent)).toEqual(['₺300', '1 Ara', '2 Ara', '3 Ara']);
    expect(screen.getByText('Ciro')).toBeVisible();
  });

  it('çizgide adlar sığmazsa uçlar yazılır; noktaya dokununca o satır okunur', async () => {
    const points = ['Izgara Köfte Porsiyon', 'Adana Kebap Porsiyon', 'Mercimek Çorbası', 'Künefe'].map((label, i) => ({ label, value: 10 - i, text: String(10 - i) }));
    render(<AnswerLine data={{ column: 'Net miktar', points }} />);
    const img = screen.getByRole('img', { name: 'Net miktar grafiği' });
    expect([...img.querySelectorAll('text')].map((x) => x.textContent)).toEqual(['10', 'Izgara Köfte Pors…', 'Künefe']);
    await userEvent.click(img.querySelectorAll('[data-point]')[1]!);
    expect(screen.getByRole('status')).toHaveTextContent('Adana Kebap Porsiyon: 9');
  });
});

describe('dış asistan yazma ve günlük', () => {
  const conn: AiConnection = {
    id: 'k-1', name: 'Claude', prefix: 'ikm_ab12cd', categories: [], membershipId: 'm-owner', personName: 'Ayşe', mine: true,
    status: 'ACTIVE', statusLabel: 'Etkin', createdAt: '2026-12-01T08:00:00Z', expiresAt: '2026-12-31T08:00:00Z', daysLeft: 18, lastUsedAt: null, lastTool: null, callCount: 0, revokedAt: null, archivedAt: null,
    writeEnabled: false, clientKind: 'TOKEN',
  };
  const oauthConn: AiConnection = { ...conn, id: 'k-2', name: 'ChatGPT', clientKind: 'OAUTH', oauthRedirectHost: 'chatgpt.com', writeEnabled: true };
  const list: AiConnectionList = { connectionsEnabled: true, canManage: true, maxActive: 10, maxDays: 90, items: [conn, oauthConn], totals: { active: 2, revoked: 0, expired: 0, archived: 0 }, recentCalls: [] };
  const writes: AiWriteActionList = {
    items: [
      action({}),
      action({ id: 'w2', kind: 'PARTY_UPDATE', kindLabel: 'Cari kart güncelleme', status: 'PENDING', statusLabel: 'Onay bekliyor', summary: 'Cari kart güncelleme önerisi: 1 alan', payload: { paymentTermDays: 45 }, before: { paymentTermDays: 15 }, entityId: 'p-1', path: null }),
    ],
    total: 2,
    page: 1,
    pageSize: 20,
    pending: 1,
    canManage: true,
  };

  it('yazmayı onayla açar, kapatmayı hemen yapar; OAuth bağlantısını ayırır', async () => {
    const { api } = renderApp('/panel/yapay-zeka?sekme=baglantilar', {
      ...signedIn,
      routes: {
        ...signedInRoutes(withAi(ownerAccess())),
        'GET /ai': overview(),
        'GET /ai/connections': list,
        'GET /ai/write-actions': writes,
        'PUT /ai/connections/k-1/write': { ok: true, writeEnabled: true },
        'PUT /ai/connections/k-2/write': { ok: true, writeEnabled: false },
      },
    });
    const table = await screen.findByRole('table', { name: 'Bağlı asistanlar' });
    expect(within(table).getByText(/Onay ekranıyla bağlandı · chatgpt.com/)).toBeInTheDocument();
    await userEvent.click(within(table).getByRole('switch', { name: 'Claude yazma izni' }));
    const dlg = await screen.findByRole('dialog', { name: 'Bu bağlantıda yazma açılsın mı?' });
    expect(api.find('PUT', '/ai/connections/k-1/write')).toHaveLength(0);
    await userEvent.click(within(dlg).getByRole('button', { name: 'Yazmayı aç' }));
    await waitFor(() => expect(api.find('PUT', '/ai/connections/k-1/write')[0].body).toEqual({ enabled: true }));
    await userEvent.click(await screen.findByRole('switch', { name: 'ChatGPT yazma izni' }));
    await waitFor(() => expect(api.find('PUT', '/ai/connections/k-2/write')[0].body).toEqual({ enabled: false }));
  });

  it('günlük: bekleyen uyarısı, önce/sonra, onay ve geri alma onaylatılır', async () => {
    const { api } = renderApp('/panel/yapay-zeka?sekme=baglantilar', {
      ...signedIn,
      routes: {
        ...signedInRoutes(withAi(ownerAccess())),
        'GET /ai': overview(),
        'GET /ai/connections': list,
        'GET /ai/write-actions': writes,
        'POST /ai/write-actions/w2/approve': reply(200, { ok: true, entityId: 'p-1', path: '/panel/finans/cariler/p-1' }),
        'POST /ai/write-actions/w1/undo': reply(200, { ok: true }),
      },
    });
    const log = await screen.findByRole('table', { name: 'Son yazma işlemleri' });
    expect(screen.getByText('1 öneri onayınızı bekliyor.')).toBeInTheDocument();
    expect(within(log).getByText(/Vade \(gün\): 15 →/)).toBeInTheDocument();
    expect(within(log).getByRole('link', { name: 'Aç' })).toHaveAttribute('href', '/panel/finans/faturalar/inv-1/duzenle');
    await userEvent.click(within(log).getByRole('button', { name: 'Onayla' }));
    const ok = await screen.findByRole('dialog', { name: 'Öneri onaylansın mı?' });
    await userEvent.click(within(ok).getByRole('button', { name: 'Onayla' }));
    await waitFor(() => expect(api.find('POST', '/ai/write-actions/w2/approve')).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await userEvent.click(within(await screen.findByRole('table', { name: 'Son yazma işlemleri' })).getByRole('button', { name: 'Geri al' }));
    const undo = await screen.findByRole('dialog', { name: 'İşlem geri alınsın mı?' });
    expect(within(undo).getByText(/Onaya gönderilmiş ya da onaylanmış belge geri alınamaz/)).toBeInTheDocument();
    await userEvent.click(within(undo).getByRole('button', { name: 'Geri al' }));
    await waitFor(() => expect(api.find('POST', '/ai/write-actions/w1/undo')).toHaveLength(1));
  });
});

describe('ayarlar (ai2)', () => {
  it('sıradaki satıra ad ve düşünme derinliği yazılır; yalnız modelin düzeyleri sunulur', async () => {
    const base = overview();
    const rows = { INVOICE_READ: { 'm-derin': { name: 'Dikkatli', effort: 'high' as const } } };
    const { api } = renderApp('/panel/yapay-zeka?sekme=ayarlar', {
      ...signedIn,
      routes: {
        ...signedInRoutes(withAi(ownerAccess())),
        'GET /ai': overview({ models: [models[0]!, { ...models[1]!, efforts: ['off', 'low', 'medium', 'high'] }] as AiOverview['models'], settings: { ...base.settings!, modelRows: rows } }),
        'GET /ai/own-keys': { providers: [], active: null },
        'PUT /ai/settings': base.settings,
      },
    });
    expect(await screen.findByText('1. Dikkatli (Ayrıntılı)')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Fatura okuma sırasını düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Fatura okuma sırası' });
    const name = within(dialog).getByRole('textbox', { name: 'Derin satır adı' });
    expect(name).toHaveValue('Dikkatli');
    await userEvent.clear(name);
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Derin düşünme derinliği' }));
    expect(screen.getAllByRole('option').map((x) => x.textContent)).toEqual(['Varsayılan', 'Düşünmeden', 'Kısa', 'Dengeli', 'Ayrıntılı']);
    await userEvent.click(screen.getByRole('option', { name: 'Düşünmeden' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sırayı kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/ai/settings')[0]?.body).toEqual({ taskModelOrder: { INVOICE_READ: ['m-derin'] }, modelRows: { INVOICE_READ: { 'm-derin': { effort: 'off' } } } }));
  });

  it('görev başına sıra kurulur, önerilen uygulanır, boşaltılınca genel sıraya döner; puan özeti görünür', async () => {
    const { api } = renderApp('/panel/yapay-zeka?sekme=ayarlar', {
      ...signedIn,
      routes: {
        ...signedInRoutes(withAi(ownerAccess())),
        'GET /ai': overview(),
        'GET /ai/own-keys': { providers: [], active: null },
        'PUT /ai/settings': overview().settings,
      },
    });
    expect(await screen.findByText('3 yararlı · 1 yararlı değil')).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Görev başına model' });
    expect(within(list).getByText('1. Derin')).toBeInTheDocument();
    const sent = () => api.find('PUT', '/ai/settings').map((r) => r.body);
    // Boş sıraya öneri uygulanır.
    await userEvent.click(screen.getByRole('button', { name: 'Asistan ve belge soruları sırasını düzenle' }));
    let dialog = await screen.findByRole('dialog', { name: 'Asistan ve belge soruları sırası' });
    expect(within(dialog).getByText('Bu iş genel sırayı izler.')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Önerilen sırayı uygula' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sırayı kaydet' }));
    await waitFor(() => expect(sent()).toEqual([{ taskModelOrder: { ASSISTANT: ['m-dengeli', 'm-derin'] } }]));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Var olan sıraya yedek eklenir, sonra ilk model çıkarılır.
    await userEvent.click(screen.getByRole('button', { name: 'Fatura okuma sırasını düzenle' }));
    dialog = await screen.findByRole('dialog', { name: 'Fatura okuma sırası' });
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Sıraya model ekle' }));
    await userEvent.click(await screen.findByRole('option', { name: /^Dengeli/ }));
    expect(within(dialog).getAllByRole('listitem').map((x) => x.textContent)).toEqual([expect.stringContaining('1. Derin'), expect.stringContaining('2. Dengeli')]);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Derin modelini çıkar' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Dengeli modelini çıkar' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sırayı kaydet' }));
    await waitFor(() => expect(sent()[1]).toEqual({ taskModelOrder: { INVOICE_READ: [] } }));
  });
});

describe('OAuth onay ekranı', () => {
  const q = '?client_id=ikc_x&redirect_uri=https%3A%2F%2Fchatgpt.com%2Fcb&code_challenge=' + 'a'.repeat(43) + '&state=s1';
  const request = { clientName: 'ChatGPT', redirectHost: 'chatgpt.com', connectionsEnabled: true, maxDays: 90, categories: ['SALES', 'FINANCE', 'STAFF', 'OPERATIONS'], canWrite: true, denyUrl: 'https://chatgpt.com/cb?error=access_denied' };

  it('eksik istek uyarı verir', async () => {
    renderApp('/baglan/yapay-zeka?client_id=x', { ...signedIn, routes: signedInRoutes(withAi(ownerAccess())) });
    expect(await screen.findByText(/Bağlantı isteği eksik/)).toBeInTheDocument();
  });

  it('oturum yoksa girişe yönlendirir ve isteği saklar', async () => {
    sessionStorage.clear();
    renderApp(`/baglan/yapay-zeka${q}`, { routes: {} });
    await userEvent.click(await screen.findByRole('button', { name: 'Giriş yap' }));
    expect(sessionStorage.getItem('ai-oauth-pending')).toBe(q);
  });

  it('kapsam, yazma ve süre seçilip onaylanır', async () => {
    const { api } = renderApp(`/baglan/yapay-zeka${q}`, {
      ...signedIn,
      routes: {
        ...signedInRoutes(withAi(ownerAccess())),
        [`GET /ai/oauth/request`]: request,
        'POST /ai/oauth/approve': reply(200, { redirectTo: 'about:blank' }),
      },
    });
    expect(await screen.findByRole('heading', { name: 'ChatGPT hesabınıza bağlanmak istiyor' })).toBeInTheDocument();
    expect(screen.getByText(/chatgpt.com adresine gönderilir/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Satış ve ürünler' }));
    await userEvent.click(screen.getByRole('switch', { name: 'Taslak yazmaya izin ver' }));
    await userEvent.click(screen.getByRole('button', { name: 'Onayla ve bağlan' }));
    await waitFor(() => expect(api.find('POST', '/ai/oauth/approve')).toHaveLength(1));
    expect(api.find('POST', '/ai/oauth/approve')[0].body).toEqual({ clientId: 'ikc_x', redirectUri: 'https://chatgpt.com/cb', codeChallenge: 'a'.repeat(43), state: 's1', categories: ['SALES'], write: true, days: 30 });
  });
});
