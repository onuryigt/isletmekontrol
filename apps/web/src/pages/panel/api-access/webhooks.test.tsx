import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess, WebhookDelivery, WebhookEndpoint, WebhookList } from '../../../api/types';
import { notificationTarget } from '../../../components/NotificationBell';
import { webhookUrlProblem } from '../../../lib/webhooks';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { sentGroups } from './KeyGroups';

const access = (): MyAccess => {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, API_MANAGE: 'ACCOUNT' } };
};
const EVENTS = ['sale.completed', 'sale.updated', 'sale.cancelled', 'sale.refunded', 'stock.changed'];
const endpoint = (over: Partial<WebhookEndpoint> = {}): WebhookEndpoint => ({
  id: 'w1', name: 'Muhasebe', url: 'https://kanca.ornek.com/roof', events: ['sale.completed'], branches: [], allBranches: true, active: true, pausedReason: null,
  consecutiveFailures: 0, failingSince: null, lastAttemptAt: null, lastSuccessAt: null, previousSecretUntil: null, pending: 0, failed: 0, createdAt: '2026-12-01T10:00:00Z', createdByName: null, ...over,
});
const list = (endpoints: WebhookEndpoint[], over: Partial<WebhookList> = {}): WebhookList => ({
  acceptsWebhooks: true, outboundOpen: true, events: EVENTS, limits: { maxEndpoints: 10, timeoutSeconds: 10, retryMinutes: [1, 5, 15, 60, 180, 360, 720, 1440], retentionDays: 30 }, endpoints, ...over,
});
const open = (routes: Record<string, unknown>) =>
  renderApp('/panel/ayarlar/api?sekme=bildirimler', { token: 'tok', accountId: ACCOUNT_ID, routes: { ...signedInRoutes(access()), ...routes } as never });

describe('olay bildirimi', () => {
  it('adres yazılırken sunucunun reddedeceği biçimi söyler', () => {
    for (const ok of ['', 'htt', 'https://', 'https://kanca.ornek.com/a?b=1', 'https://kanca.ornek.com:8443/a']) expect(webhookUrlProblem(ok)).toBeNull();
    for (const bad of ['http://ornek.com', 'https://10.0.0.1/a', 'https://localhost/a', 'https://a:b@ornek.com', 'https://ornek.com:99', 'https://ornek.com/#a', 'https://[::1]/a']) expect(webhookUrlProblem(bad)).toBeTruthy();
  });

  it('adres eklenir; imza anahtarı bir kez gösterilir', async () => {
    const user = userEvent.setup();
    const { api } = open({ 'GET /api-access/webhooks': list([]), 'POST /api-access/webhooks': reply(201, { id: 'w9', secret: 'whsec_gizli' }) });
    await user.click(await screen.findByRole('button', { name: '+ Bildirim adresi ekle' }));
    const dialog = await screen.findByRole('dialog');
    const add = within(dialog).getByRole('button', { name: 'Ekle' });
    await user.type(within(dialog).getByLabelText('Ad'), 'Muhasebe');
    await user.type(within(dialog).getByLabelText('Adres (https)'), 'http://ornek.com');
    expect(add).toBeDisabled();
    await user.clear(within(dialog).getByLabelText('Adres (https)'));
    await user.type(within(dialog).getByLabelText('Adres (https)'), 'https://kanca.ornek.com/roof');
    await user.click(within(dialog).getByLabelText('Satış değişti'));
    await user.click(within(dialog).getByLabelText('Stok hareketi oldu'));
    // Ekran yenilenmeden gelen ikinci dokunuş ikinci adresi açmaz.
    act(() => { add.click(); add.click(); });
    expect(await screen.findByTestId('api-secret')).toHaveTextContent('whsec_gizli');
    expect(api.find('POST', '/api-access/webhooks')).toHaveLength(1);
    expect(api.find('POST', '/api-access/webhooks')[0].body).toEqual({ name: 'Muhasebe', url: 'https://kanca.ornek.com/roof', events: ['sale.completed', 'sale.cancelled', 'sale.refunded', 'stock.changed'], branchIds: [] });
    await user.click(screen.getByRole('button', { name: 'Kopyaladım, kapat' }));
    await waitFor(() => expect(screen.queryByText('whsec_gizli')).not.toBeInTheDocument());
  });

  it('yanıtı kaybolan ekleme ikinci kez gönderilmez, liste yenilenir', async () => {
    const user = userEvent.setup();
    const { api } = open({ 'GET /api-access/webhooks': list([]), 'POST /api-access/webhooks': reply(503, { message: 'Kapandı' }) });
    await user.click(await screen.findByRole('button', { name: '+ Bildirim adresi ekle' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Ad'), 'Muhasebe');
    await user.type(within(dialog).getByLabelText('Adres (https)'), 'https://kanca.ornek.com/roof');
    const before = api.find('GET', '/api-access/webhooks').length;
    await user.click(within(dialog).getByRole('button', { name: 'Ekle' }));
    expect(await within(dialog).findByText(/adres kaydedilmiş olabilir/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Ekle' })).toBeDisabled();
    await waitFor(() => expect(api.find('GET', '/api-access/webhooks').length).toBeGreaterThan(before));
    expect(api.find('POST', '/api-access/webhooks')).toHaveLength(1);
  });

  it('düzenlemede yalnız değişen alan gider; deneme sonucu ve durdurma', async () => {
    const user = userEvent.setup();
    const { api } = open({
      'GET /api-access/webhooks': list([endpoint({ branches: [{ id: BRANCH_ID, name: 'Kadıköy' }], allBranches: false })]),
      'PATCH /api-access/webhooks/w1': { ok: true },
      'POST /api-access/webhooks/w1/test': { deliveryId: 'd1', eventId: 'e1', ok: false, status: 302, error: 'REDIRECT', durationMs: 84 },
    });
    const card = await screen.findByTestId('webhook-w1');
    expect(within(card).getByText('Açık')).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: 'Deneme gönder' }));
    expect(await within(card).findByText(/başka bir adrese yönlendirdi/)).toBeInTheDocument();

    await user.click(within(card).getByRole('button', { name: 'Düzenle' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Ad'), ' 2');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/api-access/webhooks/w1').map((r) => r.body)).toEqual([{ name: 'Muhasebe 2' }]));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    // Durdurma, o sürede olanların sonradan gelmeyeceğini söyleyerek onay ister.
    await user.click(within(card).getByRole('button', { name: 'Durdur' }));
    const confirm = await screen.findByRole('dialog');
    expect(within(confirm).getByText(/sonradan da gönderilmez/)).toBeInTheDocument();
    await user.click(within(confirm).getByRole('button', { name: 'Durdur' }));
    await waitFor(() => expect(api.find('PATCH', '/api-access/webhooks/w1')[1]?.body).toEqual({ active: false }));
  });

  it('imza anahtarı seçilen geçiş süresiyle yenilenir', async () => {
    const user = userEvent.setup();
    const { api } = open({ 'GET /api-access/webhooks': list([endpoint()]), 'POST /api-access/webhooks/w1/secret': { id: 'w1', secret: 'whsec_yeni', previousSecretUntil: '2027-01-02T10:00:00Z' } });
    await user.click(await screen.findByRole('button', { name: 'İmza anahtarını yenile' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: '3 gün' }));
    await user.click(screen.getByRole('button', { name: 'Yenile' }));
    expect(await screen.findByTestId('api-secret')).toHaveTextContent('whsec_yeni');
    expect(screen.getByText(/eski anahtar .* anına kadar geçerli/)).toBeInTheDocument();
    expect(api.find('POST', '/api-access/webhooks/w1/secret')[0].body).toEqual({ graceHours: 72 });
  });

  it('gönderimler: neden, içerik ve yeniden gönderme; durdurulmuş adreste kapalı', async () => {
    const user = userEvent.setup();
    const row: WebhookDelivery = { id: 'd1', eventId: 'e1', event: 'sale.completed', branchId: BRANCH_ID, status: 'FAILED', attempts: 9, nextAttemptAt: null, deliveredAt: null, createdAt: '2026-12-01T10:00:00Z', log: [{ at: '2026-12-01T10:00:00Z', durationMs: 90, status: 500, error: 'HTTP_STATUS' }] };
    const { api } = open({
      'GET /api-access/webhooks': list([endpoint({ failed: 2 })]),
      'GET /api-access/webhooks/w1/deliveries': { items: [row], nextCursor: null },
      'GET /api-access/webhooks/w1/deliveries/d1': { ...row, payload: { type: 'sale.completed', data: { sale: { total: 30 } } } },
      'POST /api-access/webhooks/w1/deliveries/d1/retry': { queued: 1 },
      'POST /api-access/webhooks/w1/retry-failed': { queued: 2 },
    });
    await user.click(await screen.findByRole('button', { name: 'Gönderimler' }));
    const item = await screen.findByTestId('delivery-d1');
    expect(within(item).getByText('Alıcı 500 yanıtı verdi.')).toBeInTheDocument();
    await user.click(within(item).getByRole('button', { name: 'Ayrıntı' }));
    expect(await within(item).findByText(/"total": 30/)).toBeInTheDocument();
    await user.click(within(item).getByRole('button', { name: 'Yeniden gönder' }));
    expect(await screen.findByText('1 bildirim yeniden sıraya alındı.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Gönderilemeyenleri yeniden gönder (2)' }));
    expect(await screen.findByText('2 bildirim yeniden sıraya alındı.')).toBeInTheDocument();
    expect(api.find('POST', '/api-access/webhooks/w1/deliveries/d1/retry')).toHaveLength(1);
  });

  it('kendiliğinden duran adres nedenini söyler ve tek dokunuşla açılır; deneme kurulumu uyarır', async () => {
    const user = userEvent.setup();
    const { api } = open({ 'GET /api-access/webhooks': list([endpoint({ active: false, pausedReason: 'FAILING' })], { outboundOpen: false }), 'PATCH /api-access/webhooks/w1': { ok: true } });
    expect(await screen.findByText(/Üç gündür hiçbir bildirim ulaşmadığı/)).toBeInTheDocument();
    expect(screen.getByText(/Bu kurulumda bildirim gönderilmez/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Yeniden aç' }));
    await waitFor(() => expect(api.find('PATCH', '/api-access/webhooks/w1')[0].body).toEqual({ active: true }));
  });

  it('eski sunucuda sekme çıkmaz; bağlantıyla gelen anahtarları görür', async () => {
    open({ 'GET /api-access/webhooks': reply(404, { message: 'Yok' }), 'GET /api-access/keys': reply(404, { message: 'Yok' }) });
    expect(await screen.findByRole('tab', { name: 'Anahtarlar', selected: true })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Olay bildirimleri' })).not.toBeInTheDocument();
  });

  it('duran adresin bildirimi bu sekmeyi açar', () => {
    const n = { kind: 'WEBHOOK_PAUSED', entityType: null, entityId: null };
    expect(notificationTarget(n, 'panel')).toBe('/panel/ayarlar/api?sekme=bildirimler');
    expect(notificationTarget(n, 'staff')).toBeNull();
  });
});

describe('API anahtarı izinleri ve yenileme', () => {
  const key = { id: 'k1', name: 'Muhasebe', note: null, prefix: 'ika_abc', scope: 'READ', dataGroups: null, rotatedFromId: null, rotatedToId: null, branches: [], allBranches: true, expiresAt: null, lastUsedAt: null, revokedAt: null, archivedAt: null, createdAt: '2026-12-01T10:00:00Z', createdByName: null, status: 'ACTIVE', today: { requests: 0, rejected: 0 } };
  const keys = (rows: unknown[]) => ({ acceptsDataGroups: true, acceptsRotation: true, acceptsCatalogGroups: true, acceptsOrderGroups: true, acceptsTicketCancel: true, limits: { perMinute: 120, retentionDays: 90, prefix: 'ika_' }, archivable: 0, keys: rows, salesKeys: [] });
  const page = (routes: Record<string, unknown>) =>
    renderApp('/panel/ayarlar/api', { token: 'tok', accountId: ACCOUNT_ID, routes: { ...signedInRoutes(access()), ...routes } as never });
  const created = { id: 'k9', name: 'Sipariş', prefix: 'ikr_new', scope: 'READ_WRITE', expiresAt: null, createdAt: '2026-12-13T10:00:00Z', key: 'ikr_gizli' };

  it('okuma anahtarında yazma izinleri gönderilmez', () => {
    expect(sentGroups(null, 'READ')).toBeNull();
    expect(sentGroups(['TICKETS_PAY', 'SALES'], 'READ')).toEqual(['SALES']);
    expect(sentGroups(['SALES'], 'POS_READ')).toBeNull();
  });

  it('ödeme izni adisyon iznini de seçer; izin seçilmeden anahtar açılmaz', async () => {
    const user = userEvent.setup();
    const { api } = page({ 'GET /api-access/keys': keys([]), 'POST /api-access/keys': reply(201, created) });
    await user.click(await screen.findByRole('button', { name: '+ Anahtar oluştur' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Ad'), 'Sipariş');
    await user.click(within(dialog).getByLabelText('Kendim seçeyim'));
    const create = within(dialog).getByRole('button', { name: 'Oluştur' });
    expect(create).toBeDisabled();
    expect(within(dialog).queryByLabelText(/Adisyonu öder/)).not.toBeInTheDocument();
    // Sunucunun tanımadığı izin gösterilmez.
    expect(within(dialog).queryByLabelText(/Kasa personeli ekler/)).not.toBeInTheDocument();
    await user.click(within(dialog).getByLabelText(/^Okuma ve yazma/));
    await user.click(within(dialog).getByLabelText(/Adisyonu öder/));
    expect(within(dialog).getByLabelText(/Adisyon açar/)).toBeChecked();
    // Şubeyle sınırlanmayan anahtar için uyarılır.
    expect(within(dialog).getByText(/bütün şubelere sipariş ve adisyon yazabilir/)).toBeInTheDocument();
    await user.click(within(dialog).getByLabelText(/Bütün şubeler/));
    expect(within(dialog).queryByText(/bütün şubelere sipariş ve adisyon yazabilir/)).not.toBeInTheDocument();
    await user.click(within(dialog).getByLabelText(/Bütün şubeler/));
    act(() => { create.click(); create.click(); });
    expect(await screen.findByTestId('api-created-key')).toHaveTextContent('ikr_gizli');
    expect(api.find('POST', '/api-access/keys')).toHaveLength(1);
    expect(api.find('POST', '/api-access/keys')[0].body).toEqual({ name: 'Sipariş', scope: 'READ_WRITE', branchIds: [], dataGroups: ['TICKETS_WRITE', 'TICKETS_PAY'] });
  });

  it('anahtar yenilenir, eskisinin kapanacağı an görünür; yenilenmiş anahtar yeniden yenilenmez', async () => {
    const user = userEvent.setup();
    const { api } = page({
      'GET /api-access/keys': keys([key, { ...key, id: 'k2', name: 'Eski', rotatedToId: 'k3' }]),
      'POST /api-access/keys/k1/rotate': { ...created, name: 'Muhasebe', scope: 'READ', old: { id: 'k1', prefix: 'ika_abc', closesAt: '2027-01-02T10:00:00Z' } },
    });
    const old = await screen.findByTestId('api-key-k2');
    expect(within(old).getByText('Yenilendi, bu anahtar kapanacak')).toBeInTheDocument();
    expect(within(old).queryByRole('button', { name: 'Yenile' })).not.toBeInTheDocument();
    const row = screen.getByTestId('api-key-k1');
    expect(within(row).getByText('Satış, personel ve stok')).toBeInTheDocument();
    await user.click(within(row).getByRole('button', { name: 'Yenile' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Yenile' }));
    expect(await screen.findByText('Anahtar yenilendi')).toBeInTheDocument();
    expect(screen.getByText(/eski anahtar .* anında kapanır/)).toBeInTheDocument();
    const at = new Date((api.find('POST', '/api-access/keys/k1/rotate')[0].body as { closeOldAt: string }).closeOldAt).getTime();
    expect(Math.abs(at - Date.now() - 86_400_000)).toBeLessThan(60_000);
  });

  it('yeni anahtarın son günü seçilir', async () => {
    const user = userEvent.setup();
    const { api } = page({
      'GET /api-access/keys': keys([{ ...key, expiresAt: '2027-01-31T20:59:59.999Z' }]),
      'POST /api-access/keys/k1/rotate': { ...created, old: { id: 'k1', prefix: 'ika_abc', closesAt: '2027-01-02T10:00:00Z' } },
    });
    await user.click(within(await screen.findByTestId('api-key-k1')).getByRole('button', { name: 'Yenile' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByLabelText('Yeni anahtarın son kullanma tarihi'));
    await user.click(await screen.findByRole('option', { name: 'Tarih seç' }));
    const renew = within(dialog).getByRole('button', { name: 'Yenile' });
    expect(renew).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Son kullanma günü'), { target: { value: '2027-06-30' } });
    await user.click(renew);
    await waitFor(() => expect(api.find('POST', '/api-access/keys/k1/rotate')[0]?.body).toMatchObject({ expiresAt: new Date('2027-06-30T23:59:59.999').toISOString() }));
  });

  it('personel yazma izni, kişileri yönetemeyene kapalıdır ve nedeni yazar', async () => {
    const user = userEvent.setup();
    const a = access();
    page({ 'GET /me/access': { ...a, permissions: { ...a.permissions, MEMBER_MANAGE: undefined } }, 'GET /api-access/keys': { ...keys([]), acceptsStaffWrite: true } });
    await user.click(await screen.findByRole('button', { name: '+ Anahtar oluştur' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByLabelText('Kendim seçeyim'));
    await user.click(within(dialog).getByLabelText(/^Okuma ve yazma/));
    expect(within(dialog).getByLabelText(/Kasa personeli ekler/)).toBeDisabled();
    expect(within(dialog).getByText(/yalnız kişileri ve satış ekranını yönetebilen/)).toBeInTheDocument();
  });
});
