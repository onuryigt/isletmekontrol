import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { ApiKeyList, ApiRequestPage, ApiUsage, ApiWritePage, DataApiKey, MyAccess } from '../../api/types';
import { dayEdge, durationText, eventCountsText, query } from '../../lib/apiAccess';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, reply, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { dailyCapReached, parseDailyLimit } from './ApiAccessPage';
import { navFor } from './PanelLayout';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

function apiAccess(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, API_MANAGE: 'ACCOUNT' } };
}

const key = (over: Partial<DataApiKey> = {}): DataApiKey => ({
  id: 'k1',
  name: 'Muhasebe aktarımı',
  note: null,
  prefix: 'ika_abc123',
  scope: 'READ',
  branches: [],
  allBranches: true,
  expiresAt: null,
  lastUsedAt: null,
  revokedAt: null,
  archivedAt: null,
  createdAt: '2026-12-01T10:00:00Z',
  createdByName: 'Ayşe Yılmaz',
  status: 'ACTIVE',
  today: { requests: 12, rejected: 1 },
  ...over,
});

const list = (keys: DataApiKey[], archivable = 0): ApiKeyList => ({
  limits: { perMinute: 120, retentionDays: 90, prefix: 'ika_' },
  archivable,
  keys,
  salesKeys: [
    {
      id: 'sk1',
      name: 'Kasa 1',
      prefix: 'ikp_xyz789',
      scope: 'SALES_PUSH',
      branch: { id: BRANCH_ID, name: 'Kadıköy' },
      source: { id: 'src-a', name: 'Kasa programı', archived: false },
      lastUsedAt: null,
      revokedAt: null,
      createdAt: '2026-12-01T10:00:00Z',
      status: 'ACTIVE',
    },
  ],
});

describe('API yardımcıları', () => {
  it('sorgu, gün sınırı, süre ve sayılar', () => {
    expect(query({ a: '1', b: '', c: undefined, d: null, e: 0 })).toBe('?a=1&e=0');
    expect(query({})).toBe('');
    expect(dayEdge('2026-12-01', 'start')).toBe(new Date('2026-12-01T00:00:00.000').toISOString());
    expect(dayEdge('2026-12-01', 'end')).toBe(new Date('2026-12-01T23:59:59.999').toISOString());
    expect(dayEdge('dün', 'start')).toBeUndefined();
    expect(dayEdge(null, 'end')).toBeUndefined();
    expect(durationText(850)).toBe('850 ms');
    expect(durationText(1500)).toBe('1,5 sn');
    expect(durationText(null)).toBe('');
    expect(eventCountsText({ rowCount: 12, createdCount: 10, updatedCount: 2 })).toBe('12 kayıt, 10 yeni, 2 güncellenen');
    expect(eventCountsText({ rowCount: null, createdCount: 0, updatedCount: 0 })).toBe('');
  });

  it('menü: yalnızca API_MANAGE olana görünür, modül kapalıysa kilitli', () => {
    const labels = (a: MyAccess) => navFor(a).groups.flatMap((g) => g.items.map((i) => i.label));
    expect(labels(apiAccess())).toContain('API ve dış bağlantılar');
    expect(labels(ownerAccess())).not.toContain('API ve dış bağlantılar');
    expect(labels(staffAccess())).not.toContain('API ve dış bağlantılar');
    const off = { ...ownerAccess(), modules: { API_ACCESS: false } } as MyAccess;
    expect(navFor(off).locked.map((l) => l.module)).toContain('API_ACCESS');
  });
});

describe('API sayfası', () => {
  it('anahtar oluşturma: anahtar bir kez gösterilir, istek gövdesi doğru', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/ayarlar/api', {
      ...signedIn,
      routes: {
        ...signedInRoutes(apiAccess()),
        'GET /api-access/keys': list([]),
        'POST /api-access/keys': (r: { body: { name: string; scope: string } }) =>
          reply(201, { id: 'k9', name: r.body.name, prefix: 'ika_newkey', scope: r.body.scope, expiresAt: null, createdAt: '2026-12-13T10:00:00Z', key: 'ika_newkey_gizli_deger' }),
      },
    });
    expect(await screen.findByText('Henüz API anahtarı yok')).toBeInTheDocument();
    // Kasa anahtarları salt okunur listede.
    expect(screen.getByText('Kasa 1')).toBeInTheDocument();
    expect(screen.getByText('Yazma (satış gönderme)')).toBeInTheDocument();
    expect(screen.getByText(/GET \/v1\/sales\/summary/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '+ Anahtar oluştur' }));
    const dialog = await screen.findByRole('dialog');
    const create = within(dialog).getByRole('button', { name: 'Oluştur' });
    expect(create).toBeDisabled();
    await user.type(within(dialog).getByLabelText('Ad'), 'Rapor aracı');
    await user.click(within(dialog).getByLabelText(/Okuma ve yazma/));
    await user.click(create);
    expect(await screen.findByTestId('api-created-key')).toHaveTextContent('ika_newkey_gizli_deger');
    expect(api.find('POST', '/api-access/keys')[0].body).toEqual({ name: 'Rapor aracı', scope: 'READ_WRITE', branchIds: [] });
    await user.click(screen.getByRole('button', { name: 'Kopyaladım, kapat' }));
    await waitFor(() => expect(screen.queryByTestId('api-created-key')).toBeNull());
  });

  it('iptal ve arşiv onay ister; arşivdeki anahtar geri alınır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/ayarlar/api', {
      ...signedIn,
      routes: {
        ...signedInRoutes(apiAccess()),
        'GET /api-access/keys': (r: { query: URLSearchParams }) =>
          r.query.get('archived') === '1'
            ? list([key(), key({ id: 'k2', name: 'Eski araç', status: 'REVOKED', revokedAt: '2026-12-02T00:00:00Z', archivedAt: '2026-12-03T00:00:00Z' })])
            : list([key(), key({ id: 'k3', name: 'Süresi dolan', status: 'EXPIRED', expiresAt: '2026-12-05T00:00:00Z' })], 1),
        'POST /api-access/keys/k1/revoke': { ok: true },
        'POST /api-access/keys/archive-revoked': { archived: 1 },
        'POST /api-access/keys/k2/restore': { ok: true },
      },
    });
    const row = await screen.findByTestId('api-key-k1');
    expect(within(row).getByText('Etkin')).toBeInTheDocument();
    expect(within(row).getByText('12 (1 ret)')).toBeInTheDocument();
    expect(within(screen.getByTestId('api-key-k3')).getByText('Süresi doldu')).toBeInTheDocument();

    await user.click(within(row).getByRole('button', { name: 'İptal et' }));
    let dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/hemen reddedilir/)).toBeInTheDocument();
    expect(api.find('POST', '/api-access/keys/k1/revoke')).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: 'İptal et' }));
    await waitFor(() => expect(api.find('POST', '/api-access/keys/k1/revoke')).toHaveLength(1));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(await screen.findByRole('button', { name: 'İptal edilenleri arşivle (1)' }));
    dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Arşivle' }));
    expect(await screen.findByText(/1 anahtar arşivlendi/)).toBeInTheDocument();

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(screen.getByLabelText('Arşivlenenleri göster'));
    const archived = await screen.findByTestId('api-key-k2');
    expect(within(archived).getByText('Arşivde')).toBeInTheDocument();
    await user.click(within(archived).getByRole('button', { name: 'Geri al' }));
    await waitFor(() => expect(api.find('POST', '/api-access/keys/k2/restore')).toHaveLength(1));
  });

  it('kullanım: dönem, grafik, ret nedenleri ve istek kaydı süzgeci', async () => {
    const user = userEvent.setup();
    const usage: ApiUsage = {
      days: 7,
      series: [
        { day: '2026-12-12', requests: 40, rejected: 2, writes: 0 },
        { day: '2026-12-13', requests: 10, rejected: 1, writes: 1 },
      ],
      totals: { requests: 50, rejected: 3, writes: 1 },
      byKey: [{ keyId: 'k1', name: 'Muhasebe aktarımı', prefix: 'ika_abc123', requests: 50, rejected: 3, writes: 1 }],
      reasons: [{ code: 'RATE_LIMIT', label: 'İstek sınırı aşıldı', count: 3 }],
    };
    const requests: ApiRequestPage = {
      items: [
        { id: 'r1', at: '2026-12-13T09:00:00Z', keyId: 'k1', keyName: 'Muhasebe aktarımı', keyPrefix: 'ika_abc123', method: 'GET', path: '/v1/staff', status: 200, ok: true, durationMs: 42, reason: null, reasonLabel: '', isWrite: false },
        { id: 'r2', at: '2026-12-13T09:01:00Z', keyId: 'k1', keyName: 'Muhasebe aktarımı', keyPrefix: 'ika_abc123', method: 'GET', path: '/v1/staff', status: 429, ok: false, durationMs: 3, reason: 'RATE_LIMIT', reasonLabel: 'İstek sınırı aşıldı', isWrite: false },
      ],
      nextCursor: null,
    };
    const { api } = renderApp('/panel/ayarlar/api?sekme=kullanim', {
      ...signedIn,
      routes: {
        ...signedInRoutes(apiAccess()),
        'GET /api-access/keys': list([key()]),
        'GET /api-access/usage': usage,
        'GET /api-access/requests': requests,
      },
    });
    expect(await screen.findByText('İstek sınırı aşıldı (RATE_LIMIT): 3')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /Günlük istek/ })).toBeInTheDocument();
    expect(within(await screen.findByTestId('api-request-r2')).getByText('429 İstek sınırı aşıldı')).toBeInTheDocument();
    expect(api.find('GET', '/api-access/usage')[0].query.get('days')).toBe('7');

    await user.click(screen.getByLabelText('Sonuç'));
    await user.click(await screen.findByRole('option', { name: 'Reddedilen' }));
    await waitFor(() => expect(api.find('GET', '/api-access/requests').some((c) => c.query.get('result') === 'rejected')).toBe(true));

    await user.click(screen.getByLabelText('Dönem'));
    await user.click(await screen.findByRole('option', { name: 'Son 30 gün' }));
    await waitFor(() => expect(api.find('GET', '/api-access/usage').some((c) => c.query.get('days') === '30')).toBe(true));
  });

  it('yazma kayıtları: araç, kayıt, bağlantı, onaylayan ve hedef', async () => {
    const user = userEvent.setup();
    const writes: ApiWritePage = {
      items: [
        {
          id: 'w1',
          at: '2026-12-13T09:00:00Z',
          kind: 'PUSH',
          tool: { keyId: 'sk1', name: 'Kasa 1', prefix: 'ikp_xyz789', type: 'SALES_PUSH' },
          rows: 3,
          created: 3,
          updated: 0,
          sourceId: 'src-a',
          sourceName: 'Kasa programı',
          approvedById: 'u1',
          approvedByName: 'Ayşe Yılmaz',
          branchId: BRANCH_ID,
          branchName: 'Kadıköy',
          via: 'API',
        },
      ],
      nextCursor: null,
      filters: { tools: [{ keyId: 'sk1', name: 'Kasa 1', prefix: 'ikp_xyz789', type: 'SALES_PUSH' }], approvers: [{ id: 'u1', name: 'Ayşe Yılmaz' }] },
      from: '2026-11-13T00:00:00Z',
      to: '2026-12-13T00:00:00Z',
    };
    const { api } = renderApp('/panel/ayarlar/api?sekme=yazma', {
      ...signedIn,
      routes: { ...signedInRoutes(apiAccess()), 'GET /api-access/writes': writes },
    });
    const row = await screen.findByTestId('api-write-w1');
    expect(within(row).getByText('Kasa 1')).toBeInTheDocument();
    expect(within(row).getByText('Satış gönderimi')).toBeInTheDocument();
    expect(within(row).getByText('3 kayıt, 3 yeni')).toBeInTheDocument();
    expect(within(row).getByText('Kasa anahtarı')).toBeInTheDocument();
    expect(within(row).getByText('Ayşe Yılmaz')).toBeInTheDocument();
    expect(within(row).getByText('Kadıköy')).toBeInTheDocument();

    await user.click(screen.getByLabelText('Onaylayan'));
    await user.click(await screen.findByRole('option', { name: 'Ayşe Yılmaz' }));
    await waitFor(() => expect(api.find('GET', '/api-access/writes').some((c) => c.query.get('approvedById') === 'u1')).toBe(true));
  });

  it('yetkisi olmayan sayfayı açamaz, istek gitmez', async () => {
    const { api } = renderApp('/panel/ayarlar/api', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()) } });
    expect(await screen.findByText(/Merhaba/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'API ve dış bağlantılar' })).toBeNull();
    expect(api.find('GET', '/api-access/keys')).toHaveLength(0);
  });
});

it('POS okuma anahtarı için tüm şubeler seçeneği yoktur ve şube seçmeden anahtar üretilemez', async () => {
  const user = userEvent.setup();
  const { api } = renderApp('/panel/ayarlar/api', {
    ...signedIn,
    routes: {
      ...signedInRoutes(apiAccess()),
      'GET /api-access/keys': list([]),
      'POST /api-access/keys': reply(201, { ...key({ scope: 'POS_READ' }), key: 'ika_ornek' }),
    },
  });
  await user.click(await screen.findByRole('button', { name: '+ Anahtar oluştur' }));
  const dialog = within(screen.getByRole('dialog'));
  await user.type(dialog.getByLabelText('Ad'), 'Aktarım');
  await user.click(dialog.getByRole('radio', { name: /Yalnızca POS okuma/ }));
  expect(dialog.queryByLabelText(/Bütün şubeler/)).toBeNull();
  const create = dialog.getByRole('button', { name: 'Oluştur' });
  expect(create).toBeDisabled();
  await user.click(dialog.getByRole('combobox', { name: 'Şubeler' }));
  await user.click(await screen.findByRole('option', { name: 'Kadıköy' }));
  await user.keyboard('{Escape}');
  await user.click(create);
  await waitFor(() => expect(api.find('POST', '/api-access/keys')[0].body).toEqual({ name: 'Aktarım', scope: 'POS_READ', branchIds: [BRANCH_ID] }));
});

describe('s-ai: anahtar başına kullanım', () => {
  it('trafiği olmayan anahtar da durum ve son kullanımla listelenir; ada basınca o anahtara süzer', async () => {
    const usage: ApiUsage = {
      days: 7,
      series: [{ day: '2026-12-13', requests: 5, rejected: 1, writes: 0 }],
      totals: { requests: 5, rejected: 1, writes: 0 },
      byKey: [
        { keyId: 'k1', name: 'Muhasebe aktarımı', prefix: 'ika_abc123', requests: 5, rejected: 1, writes: 0, scope: 'READ', status: 'ACTIVE', archived: false, lastUsedAt: '2026-12-13T09:00:00Z' },
        { keyId: 'k2', name: 'Eski entegrasyon', prefix: 'ika_def456', requests: 0, rejected: 0, writes: 0, scope: 'READ', status: 'REVOKED', archived: true, lastUsedAt: null },
      ],
      reasons: [],
    };
    const { api } = renderApp('/panel/ayarlar/api?sekme=kullanim', {
      ...signedIn,
      routes: { ...signedInRoutes(apiAccess()), 'GET /api-access/keys': list([key()]), 'GET /api-access/usage': usage, 'GET /api-access/requests': { items: [], nextCursor: null } },
    });
    const table = await screen.findByRole('table', { name: 'Anahtar başına kullanım' });
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(3);
    expect(within(rows[1]!).getByText('Etkin')).toBeInTheDocument();
    expect(within(rows[2]!).getByText('İptal edildi')).toBeInTheDocument();
    expect(within(rows[2]!).getByText(/ika_def456… · arşivde/)).toBeInTheDocument();
    expect(within(rows[2]!).getByText('hiç')).toBeInTheDocument();
    await userEvent.click(within(rows[2]!).getByRole('button', { name: 'Eski entegrasyon' }));
    await waitFor(() => expect(api.find('GET', '/api-access/usage').some((c) => c.query.get('keyId') === 'k2')).toBe(true));
  });
});

describe('anahtar başına günlük istek tavanı', () => {
  it('tavan girdisini doğrular ve dolmuşluğu kabul edilen istekle sayar', () => {
    expect(parseDailyLimit('')).toBeNull();
    expect(parseDailyLimit('5.000')).toBe(5000);
    expect(parseDailyLimit('0')).toBe('invalid');
    expect(parseDailyLimit('abc')).toBe('invalid');
    expect(parseDailyLimit('10000001')).toBe('invalid');
    expect(dailyCapReached({ dailyLimit: 10, today: { requests: 12, rejected: 2 } })).toBe(true);
    expect(dailyCapReached({ dailyLimit: 10, today: { requests: 12, rejected: 3 } })).toBe(false);
    expect(dailyCapReached({ dailyLimit: null, today: { requests: 99, rejected: 0 } })).toBe(false);
  });

  it('oluştururken tavan gönderilir; listede kullanım/tavan ve doluysa uyarı; düzenlemede kaldırılır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/ayarlar/api', {
      ...signedIn,
      routes: {
        ...signedInRoutes(apiAccess()),
        'GET /api-access/keys': list([key({ dailyLimit: 11, today: { requests: 12, rejected: 1 } })]),
        'POST /api-access/keys': reply(201, { id: 'k9', name: 'X', prefix: 'ika_n', scope: 'READ', expiresAt: null, createdAt: '2026-12-13T10:00:00Z', key: 'ika_n_gizli' }),
        'PATCH /api-access/keys/k1': { ok: true },
      },
    });
    expect(await screen.findByText(/12 \/ 11/)).toBeInTheDocument();
    expect(screen.getByText('Günlük tavan doldu; gece yarısı açılır')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '+ Anahtar oluştur' }));
    let dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText('Ad'), 'Rapor aracı');
    await user.type(dialog.getByLabelText('Günlük istek tavanı (isteğe bağlı)'), '0');
    expect(dialog.getByRole('button', { name: 'Oluştur' })).toBeDisabled();
    await user.clear(dialog.getByLabelText('Günlük istek tavanı (isteğe bağlı)'));
    await user.type(dialog.getByLabelText('Günlük istek tavanı (isteğe bağlı)'), '5000');
    await user.click(dialog.getByRole('button', { name: 'Oluştur' }));
    await waitFor(() => expect(api.find('POST', '/api-access/keys')).toHaveLength(1));
    expect(api.find('POST', '/api-access/keys')[0].body).toMatchObject({ name: 'Rapor aracı', dailyLimit: 5000 });
    await user.click(await screen.findByRole('button', { name: 'Kopyaladım, kapat' }));

    await user.click(screen.getByRole('button', { name: 'Düzenle' }));
    dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByLabelText('Günlük istek tavanı (isteğe bağlı)')).toHaveValue('11');
    await user.clear(dialog.getByLabelText('Günlük istek tavanı (isteğe bağlı)'));
    await user.click(dialog.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/api-access/keys/k1')).toHaveLength(1));
    expect(api.find('PATCH', '/api-access/keys/k1')[0].body).toEqual({ name: 'Muhasebe aktarımı', note: null, dailyLimit: null });
  });
});

describe('izleme kipi', () => {
  const until = '2099-05-01T10:00:00.000Z';
  it('oluştururken süresi seçilir; eski sunucuda alan çıkmaz', async () => {
    const user = userEvent.setup();
    const open = (accepts: boolean) => renderApp('/panel/ayarlar/api', { ...signedIn, routes: {
      ...signedInRoutes(apiAccess()),
      'GET /api-access/keys': { ...list([]), acceptsDataGroups: true, ...(accepts ? { acceptsMonitoring: true } : {}) },
      'POST /api-access/keys': () => reply(201, { id: 'k9', name: 'Rapor', prefix: 'ikr_newkey', scope: 'READ', expiresAt: null, createdAt: '2026-12-13T10:00:00Z', key: 'ikr_gizli' }),
    } });
    const old = open(false);
    await user.click(await screen.findByRole('button', { name: '+ Anahtar oluştur' }));
    expect(within(await screen.findByRole('dialog')).queryByLabelText('İzin dışı istek gelince')).toBeNull();
    old.unmount();
    const { api } = open(true);
    await user.click(await screen.findByRole('button', { name: '+ Anahtar oluştur' }));
    const d = await screen.findByRole('dialog');
    await user.type(within(d).getByLabelText('Ad'), 'Rapor');
    await user.click(within(d).getByLabelText('İzin dışı istek gelince'));
    await user.click(await screen.findByRole('option', { name: '7 gün yalnız izle' }));
    expect(within(d).getByText(/Yazma istekleri ve şube sınırı izleme sırasında da engellenir/)).toBeInTheDocument();
    await user.click(within(d).getByRole('button', { name: 'Oluştur' }));
    await waitFor(() => expect(api.find('POST', '/api-access/keys')[0]?.body).toEqual({ name: 'Rapor', scope: 'READ', branchIds: [], monitorDays: 7 }));
  });

  it('listede bitişiyle görünür, düzenlemede hemen engellemeye geçirilir; dokunulmazsa gönderilmez', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/ayarlar/api', { ...signedIn, routes: {
      ...signedInRoutes(apiAccess()),
      'GET /api-access/keys': { ...list([key({ monitorUntil: until })]), acceptsMonitoring: true },
      'PATCH /api-access/keys/k1': { ok: true },
    } });
    expect(await screen.findByText(/^Yalnız izleniyor, .* anında engelleme başlar/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Düzenle' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/api-access/keys/k1')[0]?.body).toEqual({ name: 'Muhasebe aktarımı', note: null }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(screen.getByRole('button', { name: 'Düzenle' }));
    const d = await screen.findByRole('dialog');
    await user.click(within(d).getByLabelText('İzin dışı istek gelince'));
    await user.click(await screen.findByRole('option', { name: 'Hemen engelle' }));
    await user.click(within(d).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/api-access/keys/k1')[1]?.body).toEqual({ name: 'Muhasebe aktarımı', note: null, monitorDays: null }));
  });

  it('kullanımda engellenecek istekler ayrı görünür ve süzülür', async () => {
    const user = userEvent.setup();
    const zero = { requests: 0, rejected: 0, writes: 0 };
    const { api } = renderApp('/panel/ayarlar/api?sekme=kullanim', { ...signedIn, routes: {
      ...signedInRoutes(apiAccess()),
      'GET /api-access/keys': { ...list([key()]), acceptsMonitoring: true },
      'GET /api-access/usage': { days: 7, series: [{ day: '2026-12-13', ...zero }], totals: zero, byKey: [], reasons: [], watched: [{ code: 'SCOPE', label: 'Anahtarın yetkisi yetmiyor', count: 4 }] },
      'GET /api-access/requests': { items: [{ id: 'r1', at: '2026-12-13T09:00:00Z', keyId: 'k1', keyName: 'M', keyPrefix: 'ikr_', method: 'GET', path: '/v1/staff', status: 200, ok: true, watched: true, durationMs: 5, reason: 'SCOPE', reasonLabel: 'Anahtarın yetkisi yetmiyor', isWrite: false }], nextCursor: null },
    } });
    expect(await screen.findByRole('heading', { name: 'İzleme bitince engellenecek istekler' })).toBeInTheDocument();
    expect(screen.getByText('Anahtarın yetkisi yetmiyor (SCOPE): 4')).toBeInTheDocument();
    expect(within(await screen.findByTestId('api-request-r1')).getByText('200 İzlendi: Anahtarın yetkisi yetmiyor')).toBeInTheDocument();
    await user.click(screen.getByLabelText('Sonuç'));
    await user.click(await screen.findByRole('option', { name: 'İzlenen' }));
    await waitFor(() => expect(api.find('GET', '/api-access/requests').some((c) => c.query.get('result') === 'watched')).toBe(true));
  });
});
