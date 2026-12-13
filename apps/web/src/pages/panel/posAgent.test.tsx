import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { ErrorGuideEntry, MyAccess, PosAgentInfo, PosOverview, PosSource, SourceEventPage } from '../../api/types';
import { countersText, sourceHealth } from '../../lib/posHub';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

function hubAccess(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, POS_HUB_MANAGE: 'ACCOUNT' } };
}

const apiSource = (over: Partial<PosSource> = {}): PosSource => ({
  id: 'src-a',
  name: 'Kasa programı',
  kind: 'API',
  adapter: null,
  adapterLabel: null,
  businessId: BUSINESS_ID,
  businessName: 'Yılmaz Kafe',
  branchId: null,
  branchName: null,
  salesCount: 120,
  lastDataAt: new Date(Date.now() - 5 * 60_000).toISOString(),
  staleAfterMinutes: 60,
  stale: false,
  reconcileToleranceTl: 1,
  sync: null,
  unmapped: {},
  uncategorizedItems30d: 0,
  downAfterMinutes: 240,
  down: false,
  paused: false,
  pausedAt: null,
  pauseReason: null,
  today: { accepted: 14, rejected: 2, dryRun: 1, lastRejectedAt: new Date().toISOString(), lastErrorCode: 'VALIDATION' },
  agents: { total: 1, ok: 1, late: 0, down: 0 },
  ...over,
});

const overview = (sources: PosSource[]): PosOverview => ({ adapters: [], sources });

const agent = (over: Partial<PosAgentInfo> = {}): PosAgentInfo => ({
  id: 'ag1',
  name: 'Kasa 1',
  sourceId: 'src-a',
  sourceName: 'Kasa programı',
  sourcePaused: false,
  branchId: BRANCH_ID,
  branchName: 'Kadıköy',
  keyName: 'Yerel ajan: Kadıköy',
  keyPrefix: 'ikp_abc123',
  keyRevoked: false,
  version: '1.0.0',
  hostname: 'KASA-PC',
  platform: 'win32',
  adapter: 'klasor',
  lastHeartbeatAt: new Date(Date.now() - 60_000).toISOString(),
  lastReadAt: null,
  lastSentAt: null,
  queueLength: 0,
  lastError: null,
  details: null,
  status: 'OK',
  createdAt: '2026-12-01T10:00:00Z',
  ...over,
});

const guide: ErrorGuideEntry[] = [
  { code: 'VALIDATION', title: 'Veri doğrulanamadı', cause: 'Gönderilen fişte zorunlu bir alan eksik.', steps: ['Kasa programının gönderdiği alanları kontrol edin.'], retryable: false },
  { code: 'SOURCE_PAUSED', title: 'Kaynak duraklatılmış', cause: 'Kaynak panelden duraklatıldı.', steps: ['Kaynağı yeniden açın.'], retryable: true },
];

describe('kaynak durumu (52. aşama)', () => {
  it('duraklatılan ve kopan kaynak, son 24 saat özeti', () => {
    expect(sourceHealth(apiSource({ paused: true, stale: true }))).toEqual({ status: 'locked', label: 'Duraklatıldı' });
    expect(sourceHealth(apiSource({ down: true, stale: true }))).toEqual({ status: 'critical', label: 'Koptu' });
    expect(sourceHealth(apiSource({ down: true, lastDataAt: null })).label).toBe('Koptu');
    expect(sourceHealth(apiSource({ stale: true }))).toEqual({ status: 'behind', label: 'Veri gecikiyor' });
    expect(countersText({ accepted: 14, rejected: 2, dryRun: 1 })).toBe('14 kabul, 2 ret, 1 deneme');
    expect(countersText({ accepted: 0, rejected: 0, dryRun: 0 })).toBe('');
    expect(countersText(null)).toBe('');
  });
});

describe('kasa merkezi: duraklatma, yerel ajan ve olay günlüğü', () => {
  it('kaynak kartı sayaçları gösterir; duraklatma neden sorar, yeniden açma sürdürür', async () => {
    const user = userEvent.setup();
    let paused = false;
    const { api } = renderApp('/panel/kasa-merkezi', {
      ...signedIn,
      routes: {
        ...signedInRoutes(hubAccess()),
        'GET /pos-hub': () => overview([apiSource(paused ? { paused: true, pausedAt: new Date().toISOString(), pauseReason: 'Kasa değişiyor' } : {})]),
        'POST /pos-hub/sources/src-a/pause': () => {
          paused = true;
          return { ok: true };
        },
        'POST /pos-hub/sources/src-a/resume': () => {
          paused = false;
          return { ok: true };
        },
      },
    });
    const today = await screen.findByTestId('pos-source-today-src-a');
    expect(today).toHaveTextContent('Son 24 saat: 14 kabul, 2 ret, 1 deneme (son ret: VALIDATION) · Yerel ajan: 1 çalışıyor');
    const card = screen.getByTestId('pos-source-src-a');
    expect(within(card).getByText(/4 saat sonra "koptu"/)).toBeInTheDocument();

    await user.click(within(card).getByRole('button', { name: 'Duraklat' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Neden/), 'Kasa değişiyor');
    await user.click(within(dialog).getByRole('button', { name: 'Duraklat' }));
    await waitFor(() => expect(api.find('POST', '/pos-hub/sources/src-a/pause')).toHaveLength(1));
    expect(api.find('POST', '/pos-hub/sources/src-a/pause')[0].body).toEqual({ reason: 'Kasa değişiyor' });
    expect(await screen.findByText(/duraklatıldı: Kasa değişiyor/)).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Kasa programı' })).getByText('Duraklatıldı')).toBeInTheDocument();

    await user.click(await screen.findByRole('button', { name: 'Yeniden aç' }));
    await waitFor(() => expect(api.find('POST', '/pos-hub/sources/src-a/resume')).toHaveLength(1));
    expect(await screen.findByRole('button', { name: 'Duraklat' })).toBeInTheDocument();
  });

  it('kaynak ayarları: "koptu" süresi gecikme uyarısından kısa olamaz', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/kasa-merkezi', {
      ...signedIn,
      routes: {
        ...signedInRoutes(hubAccess()),
        'GET /pos-hub': overview([apiSource({ staleAfterMinutes: 180, downAfterMinutes: null })]),
        'PATCH /pos-hub/sources/src-a': { ok: true },
      },
    });
    const card = await screen.findByTestId('pos-source-src-a');
    await user.click(within(card).getByRole('button', { name: 'Ayarları düzenle' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByLabelText('"Koptu" say'));
    await user.click(await screen.findByRole('option', { name: '2 saat sonra' }));
    expect(within(dialog).getByText(/gecikme uyarısından uzun olmalı/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    await user.click(within(dialog).getByLabelText('"Koptu" say'));
    await user.click(await screen.findByRole('option', { name: '8 saat sonra' }));
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/pos-hub/sources/src-a')).toHaveLength(1));
    expect(api.find('PATCH', '/pos-hub/sources/src-a')[0].body).toMatchObject({ staleAfterMinutes: 180, downAfterMinutes: 480 });
  });

  it('yerel ajan: liste, kurulum (anahtar bir kez), kaldırma onay ister', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/kasa-merkezi?sekme=ajan', {
      ...signedIn,
      routes: {
        ...signedInRoutes(hubAccess()),
        'GET /pos-hub': overview([apiSource()]),
        'GET /pos-hub/agents': [agent(), agent({ id: 'ag2', name: null, hostname: 'ARKA-PC', status: 'DOWN', lastHeartbeatAt: new Date(Date.now() - 3 * 3600_000).toISOString(), queueLength: 7, lastError: 'Sunucuya ulaşılamadı' })],
        'POST /pos-hub/agents/setup': (r: { body: unknown }) =>
          reply(201, {
            sourceId: 'src-a',
            sourceName: 'Kasa programı',
            sourceCreated: false,
            keyId: 'sk9',
            keyPrefix: 'ikp_new123',
            fileName: 'kasa-ajani.json',
            config: { surum: 1, anahtar: 'ikp_new123_gizli', body: r.body },
          }),
        'DELETE /pos-hub/agents/ag2': { ok: true },
      },
    });
    const ok = await screen.findByTestId('pos-agent-ag1');
    expect(within(ok).getByText('Çalışıyor')).toBeInTheDocument();
    const down = screen.getByTestId('pos-agent-ag2');
    expect(within(down).getByText('Koptu')).toBeInTheDocument();
    expect(within(down).getByText('ARKA-PC')).toBeInTheDocument();
    expect(within(down).getByText('Son hata: Sunucuya ulaşılamadı')).toBeInTheDocument();
    expect(within(down).getByText('7')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Ajan kur' }));
    let dialog = await screen.findByRole('dialog');
    const submit = within(dialog).getByRole('button', { name: 'Yapılandırma üret' });
    expect(submit).toBeDisabled();
    await user.type(within(dialog).getByLabelText('Klasör yolu'), 'C:\\Kasa\\Disari');
    await user.click(submit);
    expect(await screen.findByText('Yapılandırma hazır')).toBeInTheDocument();
    expect(screen.getByText(/yalnızca şimdi indirilebilir/)).toBeInTheDocument();
    expect(api.find('POST', '/pos-hub/agents/setup')[0].body).toEqual({ businessId: BUSINESS_ID, branchId: BRANCH_ID, adapter: 'klasor', folder: 'C:\\Kasa\\Disari', format: 'json' });
    await user.click(screen.getByRole('button', { name: 'Kapat' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await user.click(within(screen.getByTestId('pos-agent-ag2')).getByRole('button', { name: 'Kaldır' }));
    dialog = await screen.findByRole('dialog');
    expect(api.find('DELETE', '/pos-hub/agents/ag2')).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: 'Kaldır' }));
    await waitFor(() => expect(api.find('DELETE', '/pos-hub/agents/ag2')).toHaveLength(1));
  });

  it('CSV klasörü sütun eşlemesi ister', async () => {
    const user = userEvent.setup();
    const fileSource = apiSource({ id: 'src-f', name: 'Merkez dosya', kind: 'FILE', today: null, agents: undefined });
    const { api } = renderApp('/panel/kasa-merkezi?sekme=ajan', {
      ...signedIn,
      routes: {
        ...signedInRoutes(hubAccess()),
        'GET /pos-hub': overview([apiSource(), fileSource]),
        'GET /pos-hub/agents': [],
        'POST /pos-hub/agents/setup': { sourceId: 'src-a', sourceName: 'Kasa programı', sourceCreated: false, keyId: 'k', keyPrefix: 'ikp_x', fileName: 'kasa-ajani.json', config: {} },
      },
    });
    expect(await screen.findByText('Henüz kurulu ajan yok')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ajan kur' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Klasör yolu'), 'D:\\csv');
    await user.click(within(dialog).getByLabelText('Dosya biçimi'));
    await user.click(await screen.findByRole('option', { name: 'CSV' }));
    expect(within(dialog).getByRole('button', { name: 'Yapılandırma üret' })).toBeDisabled();
    await user.click(within(dialog).getByLabelText('Sütun eşlemesi'));
    await user.click(await screen.findByRole('option', { name: 'Merkez dosya' }));
    await user.click(within(dialog).getByRole('button', { name: 'Yapılandırma üret' }));
    await waitFor(() => expect(api.find('POST', '/pos-hub/agents/setup')).toHaveLength(1));
    expect(api.find('POST', '/pos-hub/agents/setup')[0].body).toMatchObject({ format: 'csv', mappingFromSourceId: 'src-f' });
  });

  it('olay günlüğü: toplamlar, ret nedenleri, süzgeç ve "Ne yapmalı?" kılavuzu', async () => {
    const user = userEvent.setup();
    const page: SourceEventPage = {
      items: [
        {
          id: 'e1', at: '2026-12-13T09:00:00Z', sourceId: 'src-a', sourceName: 'Kasa programı', sourceKind: 'API', branchId: BRANCH_ID, branchName: 'Kadıköy',
          kind: 'PUSH', outcome: 'REJECTED', rowCount: 2, createdCount: null, updatedCount: null, errorCode: 'VALIDATION', message: 'receipts[0].lines boş',
          httpStatus: 400, durationMs: 12, keyPrefix: 'ikp_abc123', agentId: 'ag1', agentName: 'Kasa 1', guideTitle: 'Veri doğrulanamadı',
        },
        {
          id: 'e2', at: '2026-12-13T08:00:00Z', sourceId: 'src-a', sourceName: 'Kasa programı', sourceKind: 'API', branchId: BRANCH_ID, branchName: 'Kadıköy',
          kind: 'PUSH', outcome: 'ACCEPTED', rowCount: 12, createdCount: 10, updatedCount: 2, errorCode: null, message: null,
          httpStatus: 200, durationMs: 1500, keyPrefix: 'ikp_abc123', agentId: null, agentName: null, guideTitle: null,
        },
      ],
      nextCursor: null,
      totals: { accepted: 14, rejected: 2, dryRun: 1, heartbeat: 60 },
      reasons: [{ code: 'VALIDATION', count: 2, lastAt: new Date().toISOString(), title: 'Veri doğrulanamadı' }],
      from: '2026-12-06T00:00:00Z',
      to: '2026-12-13T12:00:00Z',
    };
    const { api } = renderApp('/panel/kasa-merkezi?sekme=olaylar&kaynak=src-a', {
      ...signedIn,
      routes: {
        ...signedInRoutes(hubAccess()),
        'GET /pos-hub': overview([apiSource()]),
        'GET /pos-hub/events': page,
        'GET /pos-hub/error-guide': guide,
      },
    });
    const rejected = await screen.findByTestId('pos-event-e1');
    expect(api.find('GET', '/pos-hub/events')[0].query.get('sourceId')).toBe('src-a');
    expect(within(rejected).getByText('Ret')).toBeInTheDocument();
    expect(within(rejected).getByText('receipts[0].lines boş')).toBeInTheDocument();
    expect(within(screen.getByTestId('pos-event-e2')).getByText('12 kayıt, 10 yeni, 2 güncellenen')).toBeInTheDocument();
    expect(within(screen.getByTestId('pos-event-e2')).getByText('1,5 sn')).toBeInTheDocument();
    expect(within(screen.getByTestId('pos-reason-VALIDATION')).getByText(/2 kez/)).toBeInTheDocument();

    await user.click(within(rejected).getByRole('button', { name: 'Ne yapmalı?' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Veri doğrulanamadı')).toBeInTheDocument();
    expect(within(dialog).getByText('Kasa programının gönderdiği alanları kontrol edin.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Kapat' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await user.click(within(screen.getByTestId('pos-reason-VALIDATION')).getByRole('button', { name: 'Veri doğrulanamadı' }));
    await waitFor(() => expect(api.find('GET', '/pos-hub/events').some((c) => c.query.get('errorCode') === 'VALIDATION')).toBe(true));

    await user.click(screen.getByLabelText('Sonuç'));
    await user.click(await screen.findByRole('option', { name: 'Ret' }));
    await waitFor(() => expect(api.find('GET', '/pos-hub/events').some((c) => c.query.get('outcome') === 'REJECTED')).toBe(true));
  });
});
