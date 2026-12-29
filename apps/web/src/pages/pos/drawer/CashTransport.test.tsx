import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { fakeApi, reply, type FakeRequest } from '../../../test/fakeApi';
import { createPosApi } from '../posApi';
import { Drawer } from './Drawer';

beforeEach(() => sessionStorage.clear());

const drawerState = {
  id: 'd', acceptsRequestId: true, day: '2026-01-02', timezone: 'Europe/Istanbul',
  session: { id: 's', opening: 0, cashierId: 'u', cashier: 'Ayşe' },
  canReport: true, closed: false, people: [], terminals: [], expenses: [], timeline: [],
  categories: [{ id: 'cat', name: 'Sarf' }], denominations: [500],
  control: { open: [], pending: 0, pendingVoid: 0, approvals: 0, issues: 0, manual: 0 },
};

const start = async (respond: (r: FakeRequest) => unknown) => {
  const routes: Record<string, unknown> = {
    'GET /pos/day-end': drawerState,
    'POST /pos/drawers/d/expenses': respond,
  };
  const server = fakeApi(routes);
  const mount = (memberId = 'u') => {
    const api = createPosApi({ getDeviceToken: () => 'device', getSessionToken: () => 'staff', fetchImpl: server.fetchImpl });
    return render(<Drawer api={api} memberId={memberId} initial="expense" dismiss={vi.fn()} lock={vi.fn()} onDayEnd={vi.fn()}/>);
  };
  const view = mount();
  fireEvent.click(await screen.findByText('Sarf'));
  fireEvent.change(screen.getByLabelText('Gider tutarı (₺)'), { target: { value: '7,25' } });
  const content = screen.getByText('Gider ekle').closest('.MuiDialogContent-root')!;
  content.scrollTop = 345;
  fireEvent.click(screen.getByText('Gider ekle'));
  await waitFor(() => expect(server.calls.some(c => c.method === 'POST')).toBe(true));
  await waitFor(() => expect(screen.getByText('Yenile')).toBeEnabled());
  return { server, routes, mount, view, content };
};

it('bağlantı kesilip oturum yenilendiğinde sorgu cihaz ve kasiyer bilgileriyle salt okunur gider', async () => {
  const { server, routes, mount, view } = await start(() => { throw new TypeError('lost'); });
  const [request] = server.find('POST', '/pos/drawers/d/expenses');
  expect(request.body).toMatchObject({ amount: 725, categoryId: 'cat', description: 'Sarf' });
  expect(request.body.clientRequestId).toMatch(/^[a-f0-9-]{36}$/);
  const path = '/pos/drawers/requests/' + request.body.clientRequestId;
  routes['GET ' + path] = { recorded: true, amount: 725, createdAt: '2026-01-02T10:00:00Z', kind: 'EXPENSE' };
  view.unmount();
  mount();
  fireEvent.click(await screen.findByText('Sonucu öğren'));
  expect(await screen.findByText(/Kayıt bulundu · Gider · .*7,25.*13:00/)).toBeVisible();
  const [query] = server.find('GET', path);
  expect(query.headers).toMatchObject({ Authorization: 'Bearer device', 'X-Pos-Session': 'staff' });
  expect(query.body).toBeUndefined();
  expect(server.calls.filter(c => c.method === 'POST')).toHaveLength(1);
});

it.each([reply(204), reply(200, {}), reply(200, { id: '' })])('eksik başarı yanıtında giderin kimliğini silmez $status', async response => {
  const { server } = await start(() => response);
  expect(screen.queryByText('Gider kaydedildi.')).toBeNull();
  expect(screen.getByText('Sonucu öğren')).toBeEnabled();
  expect(server.calls.filter(c => c.method === 'POST')).toHaveLength(1);
});

it('gider sorgusuna dönen farklı türde kayıt belirsizliği sona erdirmez', async () => {
  const { server, routes } = await start(() => { throw new TypeError('lost'); });
  const [request] = server.find('POST', '/pos/drawers/d/expenses');
  const path = '/pos/drawers/requests/' + request.body.clientRequestId;
  routes['GET ' + path] = { recorded: true, kind: 'OPEN', amount: 725, createdAt: '2026-01-02T10:00:00Z' };
  fireEvent.click(screen.getByText('Sonucu öğren'));
  await waitFor(() => expect(server.find('GET', path)).toHaveLength(1));
  await waitFor(() => expect(screen.getByText('Yenile')).toBeEnabled());
  expect(screen.queryByText(/Kayıt bulundu/)).toBeNull();
  expect(screen.getByText('Sonucu öğren')).toBeEnabled();
});

it.each([
  { amount: 724, past: false }, { amount: null, past: false }, { amount: 726, past: true },
])('giderin tutarı uyuşmadığında bekleyeni korur, doğru yanıtı aynı numarayla sorgular ($amount, $past)', async ({ amount, past }) => {
  const { server, routes, view, mount } = await start(() => { throw new TypeError('lost'); });
  const [request] = server.find('POST', '/pos/drawers/d/expenses');
  const path = '/pos/drawers/requests/' + request.body.clientRequestId;
  const saved = { recorded: true, kind: 'EXPENSE', amount: 725, createdAt: '2026-01-02T10:00:00Z', sessionId: 's' };
  routes['GET ' + path] = { ...saved, amount };
  view.unmount();
  if (past) routes['GET /pos/day-end'] = { ...drawerState, session: { ...drawerState.session, id: 's2' } };
  mount();
  fireEvent.click(await screen.findByText('Sonucu öğren'));
  await waitFor(() => expect(server.find('GET', path)).toHaveLength(1));
  await waitFor(() => expect(screen.getByText('Yenile')).toBeEnabled());
  expect(screen.queryByText(/Kayıt bulundu/)).toBeNull();
  expect(screen.getByText('Kayıt doğrulanamadı.')).toBeVisible();
  routes['GET ' + path] = saved;
  fireEvent.click(screen.getByText('Sonucu öğren'));
  expect(await screen.findByText(/Kayıt bulundu · Gider · .*7,25/)).toBeVisible();
  expect(server.find('GET', path)).toHaveLength(2);
  expect(server.calls.filter(c => c.method === 'POST')).toHaveLength(1);
});

it('aşağı kaydırılan gider formunda belirsizliği ve sonucu başa getirir', async () => {
  const { server, routes, content } = await start(() => { throw new TypeError('lost'); });
  expect(content.scrollTop).toBe(0);
  const [request] = server.find('POST', '/pos/drawers/d/expenses');
  routes['GET /pos/drawers/requests/' + request.body.clientRequestId] = {
    recorded: true, kind: 'EXPENSE', amount: 725, createdAt: '2026-01-02T10:00:00Z',
  };
  content.scrollTop = 125;
  fireEvent.click(screen.getByText('Sonucu öğren'));
  await screen.findByText(/Kayıt bulundu/);
  await waitFor(() => expect(content.scrollTop).toBe(0));
});

it('bekleyen gideri yalnız ilk görevli görür; kasa oturumu değiştiyse yeni kasanın işlemi sayılmaz, önceki kasadaki işlem diye görünür', async () => {
  const { routes, server, view, mount } = await start(() => { throw new TypeError('lost'); });
  view.unmount();
  const original = routes['GET /pos/day-end'] as { session: { id: string } };
  for (const [member, change, past] of [
    ['other', {}, false], ['u', { id: 'another' }, false], ['u', { day: '2026-01-03' }, true],
    ['u', { session: { ...original.session, id: 'other' } }, true],
    ['u', { session: { ...original.session, cashierId: 'other' } }, true],
  ] as const) {
    routes['GET /pos/day-end'] = { ...original, ...change };
    const other = mount(member);
    await screen.findByText('Sarf');
    expect(screen.queryByRole('group', { name: 'Bekleyen işlem' })).toBeNull();
    expect(screen.queryAllByRole('alert', { name: 'Önceki kasadaki işlem' })).toHaveLength(past ? 1 : 0);
    expect(screen.queryAllByText('Sonucu öğren')).toHaveLength(past ? 1 : 0);
    other.unmount();
  }
  routes['GET /pos/day-end'] = original;
  mount();
  expect(await screen.findByText('Sonucu öğren')).toBeVisible();
  expect(screen.getByRole('group', { name: 'Bekleyen işlem' })).toBeVisible();
  expect(server.calls.filter(c => c.method === 'POST')).toHaveLength(1);
});

it('işlem numarası hazırlanırken görevli ayrılırsa sonraki oturumla istek yollamaz', async () => {
  const server = fakeApi({
    'GET /pos/day-end': drawerState,
    'POST /pos/drawers/d/expenses': { id: 'g' },
  });
  let member = 'first';
  const api = createPosApi({ getDeviceToken: () => 'device', getSessionToken: () => member, fetchImpl: server.fetchImpl });
  const view = render(<Drawer api={api} memberId="first" initial="expense" dismiss={vi.fn()} lock={vi.fn()} onDayEnd={vi.fn()}/>);
  fireEvent.click(await screen.findByText('Sarf'));
  fireEvent.change(screen.getByLabelText('Gider tutarı (₺)'), { target: { value: '7,25' } });
  let resume!: () => void;
  const wait = new Promise<void>(resolve => { resume = resolve; });
  const digest = crypto.subtle.digest.bind(crypto.subtle);
  const delayed = vi.spyOn(crypto.subtle, 'digest').mockImplementationOnce(async (algorithm, input) => {
    const value = await digest(algorithm, input);
    await wait;
    return value;
  });
  try {
    fireEvent.click(screen.getByText('Gider ekle'));
    expect(delayed).toHaveBeenCalledTimes(1);
    view.unmount();
    member = 'second';
    await act(async () => { resume(); await delayed.mock.results[0].value; });
    expect(server.calls.filter(c => c.method === 'POST')).toHaveLength(0);
  } finally { delayed.mockRestore(); }
});

it('yanıt kasiyer ayrıldıktan sonra gelirse sonraki oturumda yenilemez, ilk görevli sorgulayabilir', async () => {
  let finish!: (value: { id: string }) => void;
  const response = new Promise<{ id: string }>(resolve => { finish = resolve; });
  const server = fakeApi({
    'GET /pos/day-end': drawerState,
    'POST /pos/drawers/d/expenses': () => response,
  });
  let member = 'first';
  const api = createPosApi({ getDeviceToken: () => 'device', getSessionToken: () => member, fetchImpl: server.fetchImpl });
  const form = () => <Drawer api={api} memberId={member} initial="expense" dismiss={vi.fn()} lock={vi.fn()} onDayEnd={vi.fn()}/>;
  const view = render(form());
  fireEvent.click(await screen.findByText('Sarf'));
  fireEvent.change(screen.getByLabelText('Gider tutarı (₺)'), { target: { value: '7,25' } });
  fireEvent.click(screen.getByText('Gider ekle'));
  await waitFor(() => expect(server.find('POST', '/pos/drawers/d/expenses')).toHaveLength(1));
  member = 'second';
  view.rerender(form());
  await screen.findByText('Sarf');
  await act(async () => { finish({ id: 'g' }); await response; });
  expect(screen.queryByText('Sonucu öğren')).toBeNull();
  expect(server.find('GET', '/pos/day-end')).toHaveLength(2);
  member = 'first';
  view.rerender(form());
  expect(await screen.findByText('Sonucu öğren')).toBeVisible();
});
