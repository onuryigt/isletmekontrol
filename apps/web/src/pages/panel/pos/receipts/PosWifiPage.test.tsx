import { focusManager } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import type { MyAccess } from '../../../../api/types';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../../../test/fakeApi';
import { renderApp } from '../../../../test/render';
import { POS6_PATHS } from '../../../pos/pos6Routes';

const URL = `/pos/branch-info/${BRANCH_ID}/wifi`;
const net = (ssid: string, password: string | null = null, label: string | null = null) => ({ ssid, password, label, qr: 'data:image/svg+xml;base64,PHN2Zy8+' });
const list = (version: string, wifi: ReturnType<typeof net>[]) => ({ branchId: BRANCH_ID, branchName: 'Şube', limit: 5, version, wifi });

function open(routes: Record<string, unknown>) {
  const owner = ownerAccess();
  const access = { ...owner, role: { ...owner.role, isOwner: false }, permissions: { POS_WIFI: 'BRANCH' }, modules: { POS: true } } as unknown as MyAccess;
  return renderApp(POS6_PATHS.wifi, {
    accountId: ACCOUNT_ID, token: 'deneme', routes: {
      ...signedInRoutes(access),
      'GET /me/branches': [{ id: BRANCH_ID, name: 'Şube', businessId: BUSINESS_ID, businessName: 'Deneme' }],
      ...routes,
    },
  });
}

it('yalnız Wi-Fi izniyle açılır; şifre gizli gelir, istenince görünür ve kopyalanır', async () => {
  const writeText = vi.fn(async () => undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  open({ [`GET ${URL}`]: list('v1', [net('Kafe-Misafir', 'kahve2026', 'Salon'), net('Acik')]) });
  const card = await screen.findByRole('listitem', { name: 'Kafe-Misafir' });
  expect(card).not.toHaveTextContent('kahve2026');
  fireEvent.click(within(card).getByRole('button', { name: 'Şifreyi göster' }));
  expect(card).toHaveTextContent('kahve2026');
  fireEvent.click(within(card).getByRole('button', { name: 'Şifreyi kopyala' }));
  expect(await within(card).findByText('Kopyalandı')).toBeVisible();
  expect(writeText).toHaveBeenCalledWith('kahve2026');
  fireEvent.click(within(card).getByRole('button', { name: 'Şifreyi gizle' }));
  expect(card).not.toHaveTextContent('kahve2026');
  const free = screen.getByRole('listitem', { name: 'Acik' });
  expect(free).toHaveTextContent('Şifresiz ağ');
  expect(within(free).queryByRole('button', { name: 'Şifreyi göster' })).toBeNull();
});

it('ağ eklenir, düzenlenir ve silinir; her kayıt okunan sürümle ve bütün listeyle gider', async () => {
  let state = list('v1', [net('Bir', '11111111', 'Salon')]);
  const put = vi.fn((req: FakeRequest) => {
    const body = req.body as { wifi: { ssid: string; password: string | null; label: string | null }[] };
    state = list(state.version + 'x', body.wifi.map((w) => net(w.ssid, w.password, w.label)));
    return state;
  });
  open({ [`GET ${URL}`]: () => state, [`PUT ${URL}`]: put });
  fireEvent.click(await screen.findByRole('button', { name: 'Wi-Fi ağı ekle' }));
  let dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByRole('button', { name: 'Kaydet' })).toBeDisabled();
  fireEvent.change(within(dialog).getByLabelText(/Wi-Fi ağı/), { target: { value: 'Bir' } });
  expect(within(dialog).getByText('Bu ağ zaten ekli.')).toBeVisible();
  fireEvent.change(within(dialog).getByLabelText(/Wi-Fi ağı/), { target: { value: ' Iki ' } });
  fireEvent.change(within(dialog).getByLabelText(/Wi-Fi şifresi/), { target: { value: '1234' } });
  expect(within(dialog).getByText(/genellikle en az 8 karakterdir/)).toBeVisible();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
  await screen.findByRole('listitem', { name: 'Iki' });
  expect(put.mock.calls[0][0].body).toEqual({ version: 'v1', wifi: [{ ssid: 'Bir', password: '11111111', label: 'Salon' }, { ssid: 'Iki', password: '1234', label: null }] });

  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.click(within(screen.getByRole('listitem', { name: 'Bir' })).getByRole('button', { name: 'Düzenle' }));
  dialog = await screen.findByRole('dialog');
  fireEvent.change(within(dialog).getByLabelText(/Wi-Fi şifresi/), { target: { value: '22222222' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(put).toHaveBeenCalledTimes(2));
  expect(put.mock.calls[1][0].body).toMatchObject({ version: 'v1x', wifi: [{ ssid: 'Bir', password: '22222222', label: 'Salon' }, { ssid: 'Iki' }] });

  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.click(within(screen.getByRole('listitem', { name: 'Iki' })).getByRole('button', { name: 'Sil' }));
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Sil' }));
  await waitFor(() => expect(screen.queryByRole('listitem', { name: 'Iki' })).toBeNull());
  expect(put.mock.calls[2][0].body).toMatchObject({ version: 'v1xx', wifi: [{ ssid: 'Bir' }] });
});

it('liste bu sırada değiştiyse yazılanlar durur, güncel liste okunur ve yeniden kaydedilebilir', async () => {
  let state = list('v1', []);
  const put = vi.fn((req: FakeRequest) => {
    const body = req.body as { version: string; wifi: { ssid: string; password: string | null; label: string | null }[] };
    if (body.version !== state.version) return reply(409, { statusCode: 409, code: 'POS_WIFI_CHANGED', message: 'Wi-Fi listesi siz düzenlerken değişti.' });
    state = list('v3', body.wifi.map((w) => net(w.ssid, w.password, w.label)));
    return state;
  });
  open({ [`GET ${URL}`]: () => state, [`PUT ${URL}`]: put });
  fireEvent.click(await screen.findByRole('button', { name: 'Wi-Fi ağı ekle' }));
  state = list('v2', [net('Baska')]);
  const dialog = await screen.findByRole('dialog');
  fireEvent.change(within(dialog).getByLabelText(/Wi-Fi ağı/), { target: { value: 'Benim' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
  expect(await within(dialog).findByText('Wi-Fi listesi siz düzenlerken değişti.')).toBeVisible();
  await waitFor(() => expect(screen.getByLabelText('Baska', { selector: 'li' })).toBeInTheDocument());
  expect(within(dialog).getByLabelText(/Wi-Fi ağı/)).toHaveValue('Benim');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(state.wifi.map((w) => w.ssid)).toEqual(['Baska', 'Benim']));
});

it.each([
  ['ağ listesi', `GET ${URL}`],
  ['şube listesi', 'GET /me/branches'],
])('izin kalkıp %s reddedilince açık şifre, karekod ve düzenleme penceresi ekrandan kalkar', async (_, denied) => {
  const now: Record<string, unknown> = { [`GET ${URL}`]: list('v1', [net('Kafe-Misafir', 'kahve2026')]), 'GET /me/branches': [{ id: BRANCH_ID, name: 'Şube', businessId: BUSINESS_ID, businessName: 'Deneme' }] };
  open(Object.fromEntries(Object.keys(now).map((k) => [k, () => now[k]])));
  const card = await screen.findByRole('listitem', { name: 'Kafe-Misafir' });
  fireEvent.click(within(card).getByRole('button', { name: 'Şifreyi göster' }));
  fireEvent.click(within(card).getByRole('button', { name: 'Karekodu göster' }));
  fireEvent.click(within(card).getByRole('button', { name: 'Düzenle' }));
  expect(await screen.findByRole('dialog')).toBeVisible();
  now[denied] = reply(403, { statusCode: 403, message: 'Yetkiniz yok.' });
  await act(async () => { focusManager.setFocused(false); focusManager.setFocused(true); });
  await waitFor(() => expect(screen.queryByRole('listitem', { name: 'Kafe-Misafir', hidden: true })).toBeNull());
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(document.body).not.toHaveTextContent('kahve2026');
  expect((await screen.findAllByText('Yetkiniz yok.'))[0]).toBeVisible();
});

it('kayıt izin yüzünden reddedilince liste yeniden sorulur ve kapanır', async () => {
  let state: unknown = list('v1', [net('Kafe-Misafir', 'kahve2026')]);
  open({ [`GET ${URL}`]: () => state, [`PUT ${URL}`]: () => { state = reply(403, { statusCode: 403, message: 'Yetkiniz yok.' }); return state; } });
  const card = await screen.findByRole('listitem', { name: 'Kafe-Misafir' });
  fireEvent.click(within(card).getByRole('button', { name: 'Sil' }));
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Sil' }));
  await waitFor(() => expect(screen.queryByRole('listitem', { name: 'Kafe-Misafir', hidden: true })).toBeNull());
  expect((await screen.findAllByText('Yetkiniz yok.'))[0]).toBeVisible();
});

it.each([
  ['ağ listesi', `GET ${URL}`],
  ['şube listesi', 'GET /me/branches'],
])('%s reddedildikten sonra gelen geçici hata eski bilgiyi geri getirmez; yeni başarılı yanıt getirir', async (_, path) => {
  const now: Record<string, unknown> = { [`GET ${URL}`]: list('v1', [net('Kafe-Misafir', 'kahve2026')]), 'GET /me/branches': [{ id: BRANCH_ID, name: 'Şube', businessId: BUSINESS_ID, businessName: 'Deneme' }] };
  const calls = vi.fn();
  open(Object.fromEntries(Object.keys(now).map((k) => [k, () => { if (k === path) calls(); return now[k]; }])));
  await screen.findByRole('listitem', { name: 'Kafe-Misafir' });
  const allowed = now[path];
  const renew = async () => {
    const before = calls.mock.calls.length;
    await act(async () => { focusManager.setFocused(false); focusManager.setFocused(true); });
    await waitFor(() => expect(calls.mock.calls.length).toBeGreaterThan(before));
  };
  now[path] = reply(403, { statusCode: 403, message: 'Yetkiniz yok.' });
  await renew();
  await waitFor(() => expect(screen.queryByRole('listitem', { name: 'Kafe-Misafir' })).toBeNull());
  now[path] = reply(503, { statusCode: 503, message: 'Sunucu meşgul.' });
  await renew();
  expect((await screen.findAllByText('Sunucu meşgul.', undefined, { timeout: 8000 }))[0]).toBeVisible();
  expect(screen.queryByRole('listitem', { name: 'Kafe-Misafir' })).toBeNull();
  now[path] = allowed;
  await renew();
  expect(await screen.findByRole('listitem', { name: 'Kafe-Misafir' })).toBeVisible();
}, 20_000);

it('kayıt reddedilip liste de okunamazsa eski bilgi kapalı kalır', async () => {
  let state: unknown = list('v1', [net('Kafe-Misafir', 'kahve2026')]);
  open({ [`GET ${URL}`]: () => state, [`PUT ${URL}`]: () => { state = reply(503, { statusCode: 503, message: 'Sunucu meşgul.' }); return reply(403, { statusCode: 403, message: 'Yetkiniz yok.' }); } });
  const card = await screen.findByRole('listitem', { name: 'Kafe-Misafir' });
  fireEvent.click(within(card).getByRole('button', { name: 'Sil' }));
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Sil' }));
  expect((await screen.findAllByText('Sunucu meşgul.', undefined, { timeout: 8000 }))[0]).toBeInTheDocument();
  expect(screen.queryByRole('listitem', { name: 'Kafe-Misafir', hidden: true })).toBeNull();
}, 20_000);

it('fişe sığmayan ağlar varsa hangilerinin yazıldığı söylenir', async () => {
  const many = Array.from({ length: 6 }, (_, i) => net(`Oda${i + 1}`));
  const view = open({ [`GET ${URL}`]: { ...list('v1', many), limit: 30, shown: 5 } });
  expect(await screen.findByText('Fişe ve müşteri ekranına listedeki ilk 5 ağ yazılır. QR menüde Wi-Fi açıksa hepsi görünür.')).toBeVisible();
  view.unmount();
  open({ [`GET ${URL}`]: { ...list('v1', many.slice(0, 5)), limit: 30, shown: 5 } });
  await screen.findByRole('listitem', { name: 'Oda5' });
  expect(screen.queryByText(/ilk 5 ağ/)).toBeNull();
});
