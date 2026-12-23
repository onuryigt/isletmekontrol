import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { fakeApi, reply } from '../../../test/fakeApi';
import { POS_SESSION_KEY, POS_TERMINAL_KEY } from '../../../lib/posTerminal';
import { PosScreen } from '../PosScreenPage';

/**
 * Kapanış isteğinin yanıtı kaybolunca ekran isteği kendiliğinden yeniden
 * göndermez. Önce durumu okur, sonucu sunucunun söylediğine göre gösterir.
 */
const state = { from: '2026-01-02T02:00:00Z', to: '2026-01-03T02:00:00Z', timezone: 'Europe/Istanbul', day: '2026-01-02', id: 'd',
  session: { id: 's', opening: 0, cashierId: 'u', cashier: 'Ayşe' }, closed: false, suggested: 0, canReport: true, canApprove: false, canOpenDrawer: true,
  control: { open: [], pending: 0, pendingVoid: 0, approvals: 0, issues: 0, manual: 0 }, people: [], terminals: [], expenses: [],
  categories: [{ id: 'cat', name: 'Sarf' }], denominations: [50000], timeline: [] };
const UNSURE = /(kapanış|gün sonu)[^|]*(belirsiz|kaydedilmiş olabilir|bilinmiyor|doğrulanamadı)/i;
const STAFF = [{ membershipId: 'u', name: 'Ayşe', initials: 'A', locked: false }, { membershipId: 'v', name: 'Ali', initials: 'AL', locked: false }];
const BUTTON = 'Sayımı kaydet ve Z al';

beforeEach(() => {
  localStorage.setItem(POS_TERMINAL_KEY, 'ipt_device');
  sessionStorage.setItem(POS_SESSION_KEY, JSON.stringify({ sessionToken: 'pss', expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    staff: { membershipId: 'u', name: 'Ayşe', initials: 'A' } }));
  window.history.replaceState(null, '', '/satis?ekran=kasa');
});
afterEach(() => { localStorage.clear(); sessionStorage.clear(); });

/** `after`: yanıtı kaybolan istekten sonra durum sorgusunun yanıtı. */
async function confirmClosing() {
  fireEvent.click(await screen.findByText(BUTTON));
  const confirm = screen.getByText('Günü kapat');
  await waitFor(() => expect(confirm).toBeEnabled(), { timeout: 2500 });
  fireEvent.click(confirm);
}
async function loseAnswer(after: () => unknown, staff = STAFF, status?: number) {
  let sent = false;
  const api = fakeApi({
    'GET /pos/terminal': { terminal: { id: 't', name: 'Kasa 1', branchName: 'Şube', businessName: 'Kafe', timezone: 'Europe/Istanbul', currency: 'TRY' }, staff },
    'GET /pos/menu/terminal': { menuId: 'm', menuName: 'M', version: 1, channel: 'TABLE', currency: 'TRY', categories: [], items: [], optionGroups: [],
      paymentMethods: [], etag: 'x', generatedAt: '2026-01-02T02:00:00Z', outOfStock: [] },
    'GET /pos/day-end': () => sent ? after() : state,
    'POST /pos/day-end': () => { sent = true; if (status) return reply(status, { message: 'Yanıt alınamadı.' }); throw new TypeError('Failed to fetch'); },
  } as never);
  render(<PosScreen fetchImpl={api.fetchImpl} retryDelays={[5, 5]}/>);
  fireEvent.click(await screen.findByRole('tab', { name: 'Gün sonu' }, { timeout: 20000 }));
  const before = api.find('GET', '/pos/day-end').length;
  await confirmClosing();
  await waitFor(() => expect(api.find('POST', '/pos/day-end')).toHaveLength(1));
  await waitFor(() => expect(api.find('GET', '/pos/day-end').length).toBeGreaterThan(before));
  return api;
}
const alerts = () => screen.queryAllByRole('alert').map(a => a.textContent).join(' | ');
/** Kendiliğinden tekrar varsa ortaya çıksın diye kısa bir süre bekler. */
const settle = () => new Promise(done => setTimeout(done, 200));

it('oturum bitmişse tek istek kalır, PIN ekranı kapanış sonucunun belirsiz olduğunu söyler', async () => {
  const api = await loseAnswer(() => reply(401, { code: 'POS_SESSION_REQUIRED', message: 'Oturum kapalı.' }));
  expect(await screen.findByText(/Kim satış/)).toBeVisible();
  await waitFor(() => expect(alerts()).toMatch(UNSURE));
  await settle();
  expect(api.find('POST', '/pos/day-end')).toHaveLength(1);
});

it('şubede PIN tanımlı personel kalmamışsa da belirsiz sonuç uyarısı görünür, personel seçimi çıkmaz', async () => {
  const api = await loseAnswer(() => reply(401, { code: 'POS_SESSION_REQUIRED', message: 'Oturum kapalı.' }), []);
  expect(await screen.findByText(/PIN'i tanımlı satış personeli yok/)).toBeVisible();
  await waitFor(() => expect(alerts()).toMatch(UNSURE));
  expect(screen.queryByText(/Kim satış/)).toBeNull();
  await settle();
  expect(api.find('POST', '/pos/day-end')).toHaveLength(1);
});

it('durum kapandı derse ekran kapanışı gösterir, ikinci sayım istemez', async () => {
  const api = await loseAnswer(() => ({ ...state, session: null, closed: true }));
  expect(await screen.findByText('Bu iş günü kapandı.')).toBeVisible();
  expect(screen.queryByText(BUTTON)).toBeNull();
  await settle();
  expect(api.find('POST', '/pos/day-end')).toHaveLength(1);
});

it('durum hâlâ açıksa kendiliğinden göndermez, kişi isterse yeniden gönderir', async () => {
  const api = await loseAnswer(() => state);
  await settle();
  expect(api.find('POST', '/pos/day-end')).toHaveLength(1);
  expect(alerts()).not.toBe('');
  await confirmClosing();
  await waitFor(() => expect(api.find('POST', '/pos/day-end')).toHaveLength(2));
});

it('durum da okunamazsa sonucun belirsiz olduğunu söyler, yeniden göndermez', async () => {
  const api = await loseAnswer(() => { throw new TypeError('Failed to fetch'); });
  await waitFor(() => expect(alerts()).toMatch(UNSURE));
  await settle();
  expect(api.find('POST', '/pos/day-end')).toHaveLength(1);
});

it.each([408, 503])('kapanış %s dönerse durumu okur, sayımı tekrar göndermez', async status => {
  const api = await loseAnswer(() => state, STAFF, status);
  await waitFor(() => expect(alerts()).toMatch(UNSURE));
  expect(api.find('POST', '/pos/day-end')).toHaveLength(1);
});

it('ertesi günün kapalı olması önceki kapanışı doğrulamaz', async () => {
  const api = await loseAnswer(() => ({ ...state, session: null, closed: true, day: '2026-01-03' }));
  await waitFor(() => expect(alerts()).toMatch(UNSURE));
  expect(api.find('POST', '/pos/day-end')).toHaveLength(1);
});
