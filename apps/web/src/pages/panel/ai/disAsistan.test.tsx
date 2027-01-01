import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { AiConnection, AiConnectionList, AiOverview, AiWriteAction, AiWriteActionList } from '../../../lib/ai';
import { VIEW_KEY } from '../../../lib/session';
import { ACCOUNT_ID, type FakeRequest, ownerAccess, reply, type Route, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const withAi = (a: MyAccess): MyAccess => ({ ...a, permissions: { ...a.permissions, AI_USE: 'ACCOUNT', AI_MANAGE: 'ACCOUNT' } });
const writeTools = [
  { name: 'fatura_taslagi_yaz', title: 'Fatura taslağı yaz', description: 'Taslak açar.', kind: 'INVOICE_DRAFT' as const, needsApproval: false },
  { name: 'stok_kalemi_oner', title: 'Yeni stok kartı öner', description: 'Önce kayit_ara ile bakın.', kind: 'STOCK_ITEM' as const, needsApproval: true },
];
const overview = (canConnect = true): AiOverview => ({
  greeting: 'Günaydın', driver: 'fake', providerAvailable: true, canManage: true,
  features: { assistant: true, freeText: true, document: true, shiftExplain: true, invoiceRead: true, connections: true },
  models: [], balance: { period: '2026-12', balance: 480, monthly: { granted: 500, used: 20, remaining: 480 }, extra: 0, low: false, exhausted: false },
  monthlyCredits: 500, me: { used: 20, limit: null }, presets: [], categories: [], retentionDays: 90, settings: null,
  externalAssistants: { canConnect, writeTools },
});
const conn: AiConnection = {
  id: 'k-1', name: 'Depo', prefix: 'ikm_ab12cd', categories: ['OPERATIONS'], allCategories: false, membershipId: 'm-owner', personName: 'Ayşe', mine: true,
  status: 'ACTIVE', statusLabel: 'Etkin', createdAt: '2026-12-01T08:00:00Z', expiresAt: '2026-12-31T08:00:00Z', daysLeft: 18, lastUsedAt: null, lastTool: null,
  callCount: 0, revokedAt: null, archivedAt: null, writeEnabled: true, writeTools: ['fatura_taslagi_yaz'], clientKind: 'TOKEN',
  approvedBy: { membershipId: 'm-owner', name: 'Ayşe', at: '2026-12-01T08:00:00Z' },
};
const list: AiConnectionList = { connectionsEnabled: true, canManage: true, maxActive: 10, maxDays: 90, items: [conn], totals: { active: 1, revoked: 0, expired: 0, archived: 0 }, recentCalls: [] };
const match: AiWriteAction = {
  id: 'w1', source: 'MCP', connectionId: 'k-1', connectionName: 'Depo', personName: 'Ayşe', membershipId: 'm-owner', tool: 'satir_eslemesi_oner',
  kind: 'LINE_MATCH', kindLabel: 'Fatura satırı eşlemesi', status: 'PENDING', statusLabel: 'Onay bekliyor', summary: 'Eşleme önerisi', target: 'Yılmaz Kafe · Kadıköy', payload: {}, before: null,
  entityId: null, path: null, error: null, decidedBy: null, decidedAt: null, undoneBy: null, undoneAt: null, createdAt: '2026-12-20T10:00:00Z',
  details: [{ field: 'lineText', label: 'Fatura satırı', value: 'UN TİP 550' }, { field: 'supplierPartyId', label: 'Tedarikçi', value: 'Bütün tedarikçiler' }],
};
const writes: AiWriteActionList = {
  items: [match], total: 1, page: 1, pageSize: 20, pending: 1, canManage: true,
  kinds: [{ key: 'LINE_MATCH', label: 'Fatura satırı eşlemesi' }], deciders: [{ id: 'm-2', name: 'Deniz' }],
};
const calls = {
  from: '2026-11-29', to: '2026-12-28', page: 1, pageSize: 50, total: 3, errors: 1,
  days: [{ day: '2026-12-27', calls: 0, errors: 0 }, { day: '2026-12-28', calls: 3, errors: 1 }],
  items: [{ id: 'c1', connectionId: 'k-1', connectionName: 'Depo', personName: 'Ayşe', method: 'tools/call', tool: 'critical_stock', ok: false, error: 'Araç hata döndürdü', durationMs: 41, createdAt: '2026-12-28T09:00:00Z' }],
};

function open(over: Record<string, Route> = {}) {
  return renderApp('/panel/yapay-zeka?sekme=baglantilar', {
    ...signedIn,
    routes: {
      ...signedInRoutes(withAi(ownerAccess())), 'GET /ai': overview(), 'GET /ai/connections': list, 'GET /ai/write-actions': writes,
      'GET /ai/connections/calls': calls, ...over,
    },
  });
}

describe('dış asistan izinleri', () => {
  beforeEach(() => sessionStorage.clear());

  it('yenilikler: yeni araç hangi bağlantıda kapalıysa oradan açılır, öteki seçimler korunur', async () => {
    const user = userEvent.setup({ delay: null });
    const changes = [
      { key: 'STOCK_WRITES', at: '2026-12-31', tools: [{ name: 'stok_kalemi_oner', title: 'Yeni stok kartı öner', needsApproval: true }] },
      { key: 'REPORT_CHOICE', at: '2026-12-31', tools: [] },
      { key: 'BILINMEYEN', at: '2026-12-31', tools: [] },
      { key: 'FIRST_WRITES', at: '2026-11-21', tools: [{ name: 'fatura_taslagi_yaz', title: 'Fatura taslağı yaz', needsApproval: false }] },
    ];
    const { api } = open({ 'GET /ai/connections': { ...list, changes }, 'PUT /ai/connections/k-1/write': { ok: true } });
    const card = await screen.findByRole('list', { name: 'Bağlantıdaki yenilikler' });
    const rows = within(card).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('Yeni stok kartı öner');
    expect(within(rows[0]).getByText('Yeni')).toBeInTheDocument();
    expect(within(rows[2]).queryByText('Yeni')).toBeNull();
    expect(within(rows[2]).queryByRole('button')).toBeNull();
    await user.click(within(rows[0]).getByRole('button', { name: 'Depo bağlantısında aç' }));
    const dialog = await screen.findByRole('dialog', { name: 'Depo yazma izinleri' });
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.calls.find((c) => c.method === 'PUT')?.body).toEqual({ enabled: true, tools: ['fatura_taslagi_yaz', 'stok_kalemi_oner'] }));
  });

  it('salt okunur görüntülemede bağlantı ve öneri düğmeleri kapalıdır, nedeni yazar', async () => {
    sessionStorage.setItem(VIEW_KEY, JSON.stringify({ token: 'goruntuleme', accountId: ACCOUNT_ID, accountName: 'Yılmaz Gıda', sessionId: 's1', expiresAt: new Date(Date.now() + 600_000).toISOString() }));
    const { api } = open();
    expect(await screen.findByText('Salt okunur görüntüleme: bağlantılar ve öneriler burada değiştirilemez.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Asistan bağla' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Depo adını değiştir' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Depo yazma izinleri' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'İptal et' })).toBeDisabled();
    expect(await screen.findByRole('button', { name: 'Onayla' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reddet' })).toBeDisabled();
    expect(api.calls.filter((c) => c.method !== 'GET')).toEqual([]);
  });

  it('yeni bağlantıda veri grubu seçilmeden anahtar oluşmaz; araçlar tek tek gönderilir', async () => {
    const { api } = open({ 'POST /ai/connections': reply(201, { token: 'ikm_x', connection: conn }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Asistan bağla' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Asistan bağla' }));
    await userEvent.type(dialog.getByLabelText(/Bağlantı adı/), 'Kasa');
    const create = dialog.getByRole('button', { name: 'Anahtar oluştur' });
    expect(create).toBeDisabled();
    await userEvent.click(dialog.getByRole('checkbox', { name: 'Personel' }));
    await userEvent.click(dialog.getByRole('checkbox', { name: 'Bütün gruplar' }));
    expect(dialog.getByRole('checkbox', { name: 'Personel' })).toBeDisabled();
    // Sunucudaki açıklama asistana yazılmıştır; kişi sade olanı görür.
    expect(screen.queryByText(/kayit_ara/)).toBeNull();
    expect(screen.getByText(/Eksik stok kartını önerir/)).toBeInTheDocument();
    await userEvent.click(dialog.getByRole('checkbox', { name: 'Yeni stok kartı öner' }));
    await userEvent.click(create);
    await waitFor(() => expect(api.find('POST', '/ai/connections')).toHaveLength(1));
    expect(api.find('POST', '/ai/connections')[0].body).toEqual({ name: 'Kasa', days: 30, allCategories: true, writeTools: ['stok_kalemi_oner'] });
  });

  it('grubun içinden raporlar tek tek seçilir; hepsi seçiliyken grup gider', async () => {
    const readTools = [
      { name: 'revenue_today', title: 'Bugünkü ciro ne kadar?', category: 'SALES' as const }, // i18n-ignore: test verisi
      { name: 'top_products', title: 'En çok satan ürünler neler?', category: 'SALES' as const }, // i18n-ignore: test verisi
      { name: 'expenses_month', title: 'Bu ay ne harcadık?', category: 'FINANCE' as const }, // i18n-ignore: test verisi
    ];
    const old: AiConnection = { ...conn, status: 'EXPIRED', statusLabel: 'Süresi doldu', daysLeft: 0, categories: ['SALES'], readTools: ['revenue_today'], writeTools: [] }; // i18n-ignore: test verisi
    const { api } = open({
      'GET /ai': { ...overview(), externalAssistants: { canConnect: true, writeTools, readTools } },
      'GET /ai/connections': { ...list, items: [old] },
      'POST /ai/connections': reply(201, { token: 'ikm_x', connection: conn }),
    });
    expect(await screen.findByText('Satış ve ürünler (1 rapor seçili)')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Asistan bağla' }));
    let dialog = within(await screen.findByRole('dialog', { name: 'Asistan bağla' }));
    await userEvent.type(dialog.getByLabelText(/Bağlantı adı/), 'Kasa');
    expect(dialog.queryByRole('button', { name: /rapor/ })).toBeNull();
    await userEvent.click(dialog.getByRole('checkbox', { name: 'Satış ve ürünler' }));
    await userEvent.click(dialog.getByRole('checkbox', { name: 'Gelir ve gider' }));
    await userEvent.click(dialog.getByRole('button', { name: 'Satış ve ürünler: 2 rapordan 2 seçili' }));
    const create = dialog.getByRole('button', { name: 'Anahtar oluştur' });
    await userEvent.click(dialog.getByRole('checkbox', { name: 'En çok satan ürünler neler?' }));
    expect(dialog.getByRole('button', { name: 'Satış ve ürünler: 2 rapordan 1 seçili' })).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(create);
    await waitFor(() => expect(api.find('POST', '/ai/connections')[0]?.body).toEqual({ name: 'Kasa', days: 30, readTools: ['revenue_today', 'expenses_month'], writeTools: [] }));
    await userEvent.click(await screen.findByRole('button', { name: 'Tamam, anahtarı kopyaladım' }));

    // Yeniden bağlanınca eski seçim gelir; hiç rapor kalmazsa anahtar oluşmaz, hepsi seçilirse grup gider.
    await userEvent.click(await screen.findByRole('button', { name: 'Depo için yeniden bağla' }));
    dialog = within(await screen.findByRole('dialog', { name: 'Depo yeniden bağlansın' }));
    await userEvent.click(dialog.getByRole('button', { name: 'Satış ve ürünler: 2 rapordan 1 seçili' }));
    await userEvent.click(dialog.getByRole('checkbox', { name: 'Bugünkü ciro ne kadar?' }));
    expect(dialog.getByRole('button', { name: 'Anahtar oluştur' })).toBeDisabled();
    await userEvent.click(dialog.getByRole('checkbox', { name: 'Bugünkü ciro ne kadar?' }));
    await userEvent.click(dialog.getByRole('checkbox', { name: 'En çok satan ürünler neler?' }));
    await userEvent.click(dialog.getByRole('button', { name: 'Anahtar oluştur' }));
    await waitFor(() => expect(api.find('POST', '/ai/connections')[1]?.body).toMatchObject({ categories: ['SALES'] }));
    expect(api.find('POST', '/ai/connections')[1]!.body).not.toHaveProperty('readTools');
  });

  it('süresi dolan bağlantı uyarılır ve eski izinleriyle yeniden bağlanır; yenisi varsa uyarı kalkar', async () => {
    const old: AiConnection = { ...conn, status: 'EXPIRED', statusLabel: 'Süresi doldu', daysLeft: 0 }; // i18n-ignore: test verisi
    const soon: AiConnection = { ...conn, id: 'k-2', name: 'Telefon', clientKind: 'OAUTH', daysLeft: 2 };
    const other: AiConnection = { ...conn, id: 'k-3', name: 'Deniz', mine: false, daysLeft: 1 };
    let items = [old, soon, other];
    const { api } = open({
      'GET /ai/connections': () => ({ ...list, items }),
      'POST /ai/connections': () => { items = [{ ...conn, id: 'k-4', expiresAt: '2027-01-30T08:00:00Z' }, ...items]; return reply(201, { token: 'ikm_x', connection: conn }); },
    });
    expect(await screen.findByText(/"Depo" bağlantısının süresi doldu/)).toBeVisible();
    expect(screen.getByText(/"Telefon" bağlantısının süresi .* yeniden onaylayın/)).toBeVisible();
    expect(screen.queryByText(/"Deniz" bağlantısının/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Telefon için yeniden bağla' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Depo için yeniden bağla' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Depo yeniden bağlansın' }));
    await userEvent.click(dialog.getByRole('button', { name: 'Anahtar oluştur' }));
    await waitFor(() => expect(api.find('POST', '/ai/connections')[0]?.body).toEqual({ name: 'Depo', days: 30, categories: ['OPERATIONS'], writeTools: ['fatura_taslagi_yaz'] }));
    await userEvent.click(await screen.findByRole('button', { name: 'Tamam, anahtarı kopyaladım' }));
    await waitFor(() => expect(screen.queryByText(/"Depo" bağlantısının/)).toBeNull());
    expect(screen.getByText(/"Telefon" bağlantısının/)).toBeInTheDocument();
  });

  it('bağlantının adı ve yazma araçları değişir; bağlanma günü ve onaylayan görünür', async () => {
    const { api } = open({ 'PATCH /ai/connections/k-1': conn, 'PUT /ai/connections/k-1/write': { ok: true } });
    const table = within(await screen.findByRole('table', { name: 'Bağlı asistanlar' }));
    expect(table.getByText(/Onaylayan: Ayşe/)).toBeVisible();
    await userEvent.click(table.getByRole('button', { name: 'Depo adını değiştir' }));
    const rename = within(await screen.findByRole('dialog', { name: 'Bağlantının adını değiştir' }));
    await userEvent.clear(rename.getByLabelText(/Bağlantı adı/));
    await userEvent.type(rename.getByLabelText(/Bağlantı adı/), 'Depo asistanı');
    await userEvent.click(rename.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/ai/connections/k-1')[0]?.body).toEqual({ name: 'Depo asistanı' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await userEvent.click(table.getByRole('button', { name: 'Depo yazma izinleri' }));
    const tools = within(await screen.findByRole('dialog', { name: 'Depo yazma izinleri' }));
    expect(tools.getByRole('checkbox', { name: 'Fatura taslağı yaz' })).toBeChecked();
    await userEvent.click(tools.getByRole('checkbox', { name: 'Fatura taslağı yaz' }));
    // Araç kalmayınca yazma kapanır.
    await userEvent.click(tools.getByRole('button', { name: 'Yazmayı kapat' }));
    await waitFor(() => expect(api.find('PUT', '/ai/connections/k-1/write')[0]?.body).toEqual({ enabled: false }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(table.getByRole('button', { name: 'Depo yazma izinleri' }));
    const again = within(await screen.findByRole('dialog', { name: 'Depo yazma izinleri' }));
    await userEvent.click(again.getByRole('checkbox', { name: 'Yeni stok kartı öner' }));
    await userEvent.click(again.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/ai/connections/k-1/write')[1]?.body).toEqual({ enabled: true, tools: ['fatura_taslagi_yaz', 'stok_kalemi_oner'] }));
  });

  it('bağlama izni olmayana bağlama düğmesi çıkmaz, listesi durur', async () => {
    open({ 'GET /ai': overview(false) });
    expect(await screen.findByRole('table', { name: 'Bağlı asistanlar' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Asistan bağla' })).toBeNull();
  });

  it('yazma kaydı tür, kişi ve güne göre süzülür; öneri ayrıntısı okunur', async () => {
    const { api } = open();
    const log = within(await screen.findByRole('region', { name: 'Son yazma işlemleri' }));
    expect(log.getByText('UN TİP 550')).toBeVisible();
    expect(log.getByText('Bütün tedarikçiler')).toBeVisible();
    expect(log.getByText('Yer: Yılmaz Kafe · Kadıköy')).toBeVisible();
    await userEvent.click(log.getByRole('combobox', { name: 'İşlem türü' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Fatura satırı eşlemesi' }));
    await userEvent.click(log.getByRole('combobox', { name: 'Karar veren' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Deniz' }));
    fireEvent.change(log.getByLabelText('Başlangıç'), { target: { value: '2026-12-01' } });
    await waitFor(() => {
      const q = api.find('GET', '/ai/write-actions').at(-1)!.query;
      expect([q.get('kind'), q.get('decidedById'), q.get('from')]).toEqual(['LINE_MATCH', 'm-2', '2026-12-01']);
    });
  });

  it.each([
    ['LINE_MATCH_UPDATE', /önceki stok kartına, birimine ve çarpanına döner/], ['LINE_MATCH_REMOVE', /Kaldırılan eşleşme yeniden kullanılır/], ['STOCK_COST', /Girilen maliyet iptal edilir/],
    ['RECIPE_UPDATE', /malzemeleri önceki hâline döner/], ['OPTION_RECIPE', /her üründe önceki hâline döner/],
  ] as const)('%s geri alınırken sonucu yazar', async (kind, text) => {
    const row: AiWriteAction = { ...match, kind, status: 'APPLIED', statusLabel: 'Uygulandı', entityId: 'e1', details: [{ field: 'productId', label: 'Stok kartı', value: 'Un → Toz şeker' }] };
    open({ 'GET /ai/write-actions': { ...writes, items: [row] } });
    expect((await screen.findAllByText('Un → Toz şeker'))[0]).toBeVisible();
    await userEvent.click(screen.getAllByRole('button', { name: /Geri al/ })[0]);
    expect(within(await screen.findByRole('dialog')).getByText(text)).toBeVisible();
  });

  it('çağrı kaydı gün gün ve hatasıyla görünür, sonuca göre süzülür', async () => {
    const { api } = open();
    const box = within(await screen.findByRole('region', { name: 'Çağrı kaydı' }));
    expect(await box.findByText('3 çağrı, 1 hata')).toBeVisible();
    // Çağrısız gün listeyi uzatmaz.
    expect(within(box.getByRole('table', { name: 'Günlük çağrılar' })).getAllByRole('row')).toHaveLength(2);
    expect(within(box.getByRole('table', { name: 'Çağrı kaydı' })).getByText('critical_stock')).toBeVisible();
    await userEvent.click(box.getByRole('combobox', { name: 'Sonuç' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Hatalı' }));
    await waitFor(() => expect(api.find('GET', '/ai/connections/calls').at(-1)!.query.get('result')).toBe('error'));
  });

  it('onay ekranı grup seçilmeden onaylamaz, adı ve araçları gönderir, yerel uygulamayı bildirir', async () => {
    const q = '?client_id=ikc_x&redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fcb&code_challenge=' + 'a'.repeat(43) + '&state=s1';
    const { api } = renderApp(`/baglan/yapay-zeka${q}`, {
      ...signedIn,
      routes: {
        ...signedInRoutes(withAi(ownerAccess())),
        'GET /ai/oauth/request': { clientName: 'Claude', redirectHost: 'localhost:1455', connectionsEnabled: true, maxDays: 90, categories: ['SALES', 'FINANCE'], canWrite: true, denyUrl: 'http://localhost:1455/cb?error=access_denied', suggestedName: 'Claude', requiresCategoryChoice: true, writeTools, readTools: [{ name: 'expenses_month', title: 'Bu ay ne harcadık?', category: 'FINANCE' }, { name: 'profit', title: 'Kâr ne kadar?', category: 'FINANCE' }] }, // i18n-ignore: test verisi
        'POST /ai/oauth/approve': reply(200, { redirectTo: 'about:blank' }),
      },
    });
    const approve = await screen.findByRole('button', { name: 'Onayla ve bağlan' });
    expect(approve).toBeDisabled();
    expect(screen.getByText('Bu istek bu cihazdaki bir uygulamadan geliyor. Uygulamayı siz açmadıysanız reddedin.')).toBeVisible();
    await userEvent.clear(screen.getByLabelText(/Bağlantı adı/));
    await userEvent.type(screen.getByLabelText(/Bağlantı adı/), 'Muhasebe');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Gelir ve gider' }));
    await userEvent.click(screen.getByRole('button', { name: 'Gelir ve gider: 2 rapordan 2 seçili' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Kâr ne kadar?' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Fatura taslağı yaz' }));
    await userEvent.click(approve);
    await waitFor(() => expect(api.find('POST', '/ai/oauth/approve')).toHaveLength(1));
    expect(api.find('POST', '/ai/oauth/approve')[0].body).toEqual({
      clientId: 'ikc_x', redirectUri: 'http://localhost:1455/cb', codeChallenge: 'a'.repeat(43), state: 's1',
      name: 'Muhasebe', readTools: ['expenses_month'], writeTools: ['fatura_taslagi_yaz'], days: 30,
    });
  });
});

it('bağlantı sayfasında kişinin yetkisindeki her veri grubundan bir örnek soru kopyalanır', async () => {
  const preset = (key: string, question: string, category: 'SALES' | 'STAFF', categoryLabel: string, featured = false) => ({ key, question, category, categoryLabel, featured });
  renderApp('/panel/yapay-zeka?sekme=baglantilar', {
    ...signedIn,
    routes: {
      ...signedInRoutes(withAi(ownerAccess())), 'GET /ai/connections': list, 'GET /ai/write-actions': writes, 'GET /ai/connections/calls': calls,
      'GET /ai': { ...overview(), presets: [preset('a', 'Dün ne sattık?', 'SALES', 'Satış'), preset('b', 'Bugünkü ciro ne kadar?', 'SALES', 'Satış', true), preset('c', 'Bugün kim çalışıyor?', 'STAFF', 'Personel')] },
    },
  });
  expect(await screen.findByLabelText('Satış')).toHaveValue('Bugünkü ciro ne kadar?');
  expect(screen.getByLabelText('Personel')).toHaveValue('Bugün kim çalışıyor?');
  expect(screen.queryByDisplayValue('Dün ne sattık?')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Satış kopyala' })).toBeInTheDocument();
});

describe('dış asistan bağlama anlatımı', () => {
  beforeEach(() => sessionStorage.clear());
  const none = { ...list, items: [], totals: { ...list.totals, active: 0 } };
  const oauth: AiConnection = { ...conn, id: 'k-9', name: 'Claude', clientKind: 'OAUTH', oauthPending: false };

  it('hazırken üç koşulu yazar; adımlar bağlantı onaylanınca kendiliğinden son ekrana geçer', async () => {
    let now: AiConnectionList = { ...none, items: [conn], totals: { ...none.totals, active: 1 } };
    open({ 'GET /ai/connections': () => now });
    expect(await screen.findByRole('region', { name: 'Bağlanmaya hazır' })).toHaveTextContent('Yeni bağlantı için yer var (1 / 10).');
    fireEvent.click(screen.getByRole('button', { name: 'Claude için adım adım bağla' }));
    const guide = await screen.findByRole('dialog', { name: 'Claude ile bağlama' });
    expect(within(guide).getByLabelText('Sunucu adresi')).toHaveValue(`${window.location.origin}/api/mcp`);
    expect(within(guide).getByRole('link', { name: 'Claude sayfasını aç' })).toHaveAttribute('target', '_blank');
    // Onay ekranı açılmış ama tamamlanmamış bağlantı sayılmaz.
    now = { ...now, items: [{ ...oauth, oauthPending: true }, conn] };
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(screen.getAllByText(/tamamlanmadı/).length).toBeGreaterThan(0));
    expect(screen.queryByRole('dialog', { name: 'Claude bağlandı' })).toBeNull();
    now = { ...now, items: [oauth, conn] };
    document.dispatchEvent(new Event('visibilitychange'));
    const done = await screen.findByRole('dialog', { name: 'Claude bağlandı' });
    expect(within(done).getByLabelText('Örnek soru')).toHaveValue('Dünkü ciro ne kadardı?');
  });

  it('rehber altı adımı çizimiyle verir, hangi pakette çalıştığını yazar', async () => {
    open({ 'GET /ai/connections': none });
    const plans = await screen.findByRole('list', { name: 'ChatGPT paketleri' });
    expect(plans).toHaveTextContent('ProYalnız okur; yazma çalışmaz.');
    expect(within(plans).getAllByRole('listitem')).toHaveLength(4);
    expect(screen.getByRole('list', { name: 'Claude paketleri' })).toHaveTextContent('FreeÇalışır; yalnız bir özel bağlayıcı eklenir.');
    for (const name of ['ChatGPT', 'Claude']) {
      const card = screen.getByRole('region', { name: `${name} ile bağlama` });
      // Çizim okuyucuya okunmaz; anlatım yazıdadır.
      const sketches = card.querySelectorAll('[data-sketch]');
      expect(sketches).toHaveLength(6);
      sketches.forEach((s) => expect(s).toHaveAttribute('aria-hidden', 'true'));
    }
  });

  it('arşiv görünümünden açılınca eski etkin bağlantıyı yeni saymaz; yarım kalan bağlantı tamamlanınca sayar', async () => {
    const half = { ...oauth, id: 'yarim', oauthPending: true };
    let now: AiConnectionList = { ...none, items: [oauth, half], totals: { ...none.totals, active: 1 } };
    const { api } = open({ 'GET /ai/connections': (r: FakeRequest) => (r.query.get('archived') === 'true' ? { ...now, items: [] } : now) });
    fireEvent.click(await screen.findByRole('switch', { name: 'Arşivdekiler' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Claude için adım adım bağla' }));
    await screen.findByRole('dialog', { name: 'Claude ile bağlama' });
    const seen = () => api.calls.filter((c) => c.path === '/ai/connections').length;
    const n = seen();
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(seen()).toBeGreaterThan(n));
    expect(screen.getByRole('dialog', { name: 'Claude ile bağlama' })).toBeInTheDocument();
    now = { ...now, items: [oauth, { ...half, oauthPending: false }] };
    document.dispatchEvent(new Event('visibilitychange'));
    expect(await screen.findByRole('dialog', { name: 'Claude bağlandı' })).toBeInTheDocument();
  });

  it('ayar kapalıysa yönetici ayara gider, destek isteği konusu dolu açılır; adım adım bağlama çıkmaz', async () => {
    const access = withAi(ownerAccess());
    access.permissions.SUPPORT_CREATE = 'ACCOUNT';
    open({ ...signedInRoutes(access), 'GET /ai': overview(false), 'GET /ai/connections': { ...none, connectionsEnabled: false } });
    const box = await screen.findByRole('region', { name: 'Bağlanmak için eksik var' });
    expect(box).toHaveTextContent('Dış asistan bağlantısı kapalı. Yapay zekâ ayarlarından açın.');
    expect(box).not.toHaveTextContent('izniniz yok');
    expect(within(box).getByRole('link', { name: 'Ayarı aç' })).toHaveAttribute('href', '/panel/yapay-zeka?sekme=ayarlar');
    expect(within(box).getByRole('link', { name: 'Destek iste' }).getAttribute('href')).toMatch(/^\/panel\/destek\?yeni=1&.*konu=/);
    expect(screen.queryByRole('button', { name: /adım adım bağla/ })).toBeNull();
  });

  it('izin yoksa ve sınır doluysa ikisini de söyler', async () => {
    open({ 'GET /ai': { ...overview(false), canManage: false }, 'GET /ai/connections': { ...none, totals: { ...none.totals, active: 10 } } });
    const box = await screen.findByRole('region', { name: 'Bağlanmak için eksik var' });
    expect(box).toHaveTextContent('Asistan bağlama izniniz yok.');
    expect(box).toHaveTextContent('Bağlantı sınırı doldu (10 / 10).');
    expect(within(box).queryByRole('link', { name: 'Ayarı aç' })).toBeNull();
  });
});
