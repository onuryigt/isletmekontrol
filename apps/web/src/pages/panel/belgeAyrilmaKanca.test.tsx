/** Kayıt ve ek dosya kancası: ekrandan ayrılma, oturum değişimi, iki form, liste bekleme ve sekme uyarısı. */
import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode, useState } from 'react';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { makeQueryClient } from '../../App';
import { SessionProvider, useSession, VIEW_KEY } from '../../lib/session';
import { fakeApi, type FakeRequest, reply, type Route } from '../../test/fakeApi';
import { useSaveWithDocument } from './SaveWithDocument';

const FAILED = 'Dosya yüklenemedi. Tekrar denediğinizde yalnızca dosya gönderilir.';

function held<T = unknown>() {
  let release!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}
const pdf = (name: string) => new File(['%PDF'], name, { type: 'application/pdf' });
type Saved = { id: string };
const on = () => ({ close: vi.fn(), done: vi.fn() });

function Form({ name, first, wait, events }: { name: string; first: File | null; wait: boolean; events: ReturnType<typeof on> }) {
  const [file, setFile] = useState(first);
  const save = useSaveWithDocument<Saved>({
    file,
    path: (id) => `/kayit/${id}/belge`,
    invalidate: ['liste'],
    waitFor: wait ? 'liste' : undefined,
    write: (api, body) => api.post<Saved>(`/${name}`, body),
    onClose: events.close,
    onDone: events.done,
  });
  return (
    <>
      <button onClick={() => save.mutate({})}>{`${name} kaydet`}</button>
      <button onClick={() => setFile(pdf('yeni.pdf'))}>{`${name} dosya değiştir`}</button>
      <button onClick={() => setFile(null)}>{`${name} dosya kaldır`}</button>
      <output>{`${name} ${save.isPending ? 'sürüyor' : 'boşta'}`}</output>
      {save.dialog}
    </>
  );
}

function Screen({ wait, events }: { wait: boolean; events: ReturnType<typeof on> }) {
  const { api, accountId, user, token, selectAccount, adoptToken, swapToken, refreshMe, logout } = useSession();
  const [shown, setShown] = useState(true);
  useQuery({ queryKey: ['liste'], queryFn: () => api.get('/liste'), enabled: !!token });
  return (
    <>
      <p>{`${token ?? '-'} ${user?.id ?? '-'} ${accountId ?? '-'}`}</p>
      <button onClick={() => selectAccount('B')}>B hesabı</button>
      <button onClick={() => void adoptToken('aynı', 'A')}>aynı kişi yeniden girdi</button>
      <button onClick={() => swapToken('yenilenen')}>oturum yenilendi</button>
      <button onClick={() => void adoptToken('başkası', 'A')}>başka kişi girdi</button>
      <button onClick={() => void refreshMe()}>üyelikler yenilendi</button>
      <button onClick={logout}>çıkış</button>
      <button onClick={() => setShown(false)}>ekrandan çık</button>
      {shown && <Form name="bir" first={pdf('bir.pdf')} wait={wait} events={events} />}
      {shown && <Form name="iki" first={pdf('iki.pdf')} wait={wait} events={events} />}
    </>
  );
}

async function open(routes: Record<string, Route>, { wait = false, ready = 'ilk u1 A' } = {}) {
  localStorage.setItem('ik.token', 'ilk');
  localStorage.setItem('ik.account', 'A');
  const api = fakeApi({
    'GET /me': { user: { id: 'u1' }, accounts: [{ id: 'A' }, { id: 'B' }] },
    'POST /auth/logout': {},
    'GET /liste': {},
    'POST /bir': reply(201, { id: 'k1' }),
    'POST /iki': reply(201, { id: 'k2' }),
    'POST /kayit/k1/belge': reply(201, {}),
    'POST /kayit/k2/belge': reply(201, {}),
    ...routes,
  });
  const events = on();
  const client = makeQueryClient();
  const view = render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <SessionProvider fetchImpl={api.fetchImpl}>
          <Screen wait={wait} events={events} />
        </SessionProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
  await screen.findByText(ready);
  await waitFor(() => expect(api.find('GET', '/liste').length).toBeGreaterThan(0));
  return { api, events, client, unmount: view.unmount };
}
const press = (name: string) => act(async () => screen.getByText(name, { selector: 'button' }).click());
const settle = (ms = 40) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const fileOf = (r: FakeRequest) => ((r.body as FormData).get('file') as File).name;
/** Sekme kapatılmak istense tarayıcı uyarı gösterir mi? */
const warned = () => {
  const e = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(e);
  return e.defaultPrevented;
};
const DOC = '/kayit/k1/belge';

afterEach(() => sessionStorage.clear());

describe('ek dosyalı kayıt: ekrandan ayrılma ve oturum', () => {
  it.each([
    ['çıkış yapılınca', 'çıkış', '- - -'],
    ['aynı kişi yeniden girince', 'aynı kişi yeniden girdi', 'aynı u1 A'],
    ['hesap değişince', 'B hesabı', 'ilk u1 B'],
  ])('kayıt sürerken ayrılıp %s dosya gönderilmez, ikinci kayıt açılmaz', async (_, button, now) => {
    const record = held();
    const { api } = await open({ 'POST /bir': () => record.promise });
    await press('bir kaydet');
    await press('ekrandan çık');
    await press(button);
    await screen.findByText(now);
    await act(async () => record.release(reply(201, { id: 'k1' })));
    await settle();
    expect(api.find('POST', DOC)).toHaveLength(0);
    expect(api.find('POST', '/bir')).toHaveLength(1);
  });

  it.each([
    ['çıkış', '- - -'],
    ['aynı kişi yeniden girdi', 'aynı u1 A'],
  ])('kayıt sürerken form açıkken oturum yenilenirse form kapanır: %s', async (button, now) => {
    const record = held();
    const { api, events } = await open({ 'POST /bir': () => record.promise });
    await press('bir kaydet');
    await press(button);
    await screen.findByText(now);
    await act(async () => record.release(reply(201, { id: 'k1' })));
    await waitFor(() => expect(events.close).toHaveBeenCalledTimes(1));
    expect(events.done).not.toHaveBeenCalled();
    expect(api.find('POST', DOC)).toHaveLength(0);
  });

  it.each([
    ['form açıkken', false],
    ['ekrandan ayrılınca', true],
  ])('kayıt sürerken aynı oturumun anahtarı yenilenirse dosya yeni anahtarla aynı kayda gider: %s', async (_, leave) => {
    const record = held();
    const { api, events } = await open({ 'POST /bir': () => record.promise });
    await press('bir kaydet');
    if (leave) await press('ekrandan çık');
    await press('oturum yenilendi');
    await screen.findByText('yenilenen u1 A');
    await act(async () => record.release(reply(201, { id: 'k1' })));
    await waitFor(() => expect(api.find('POST', DOC)).toHaveLength(1));
    await settle();
    const sent = api.find('POST', DOC)[0];
    expect([sent.headers.Authorization, sent.headers['X-Account-Id'], fileOf(sent)]).toEqual(['Bearer yenilenen', 'A', 'bir.pdf']);
    expect(api.find('POST', '/bir')).toHaveLength(1);
    expect(events.done).toHaveBeenCalledTimes(leave ? 0 : 1);
  });

  it('kayıt sürerken başka kişi girerse dosya onun oturumuyla gönderilmez', async () => {
    const record = held();
    const { api } = await open({
      'GET /me': (r: FakeRequest) => ({ user: { id: r.headers.Authorization === 'Bearer başkası' ? 'u2' : 'u1' }, accounts: [{ id: 'A' }, { id: 'B' }] }),
      'POST /bir': () => record.promise,
    });
    await press('bir kaydet');
    await press('başka kişi girdi');
    await screen.findByText('başkası u2 A');
    await act(async () => record.release(reply(201, { id: 'k1' })));
    await settle();
    expect(api.find('POST', DOC)).toHaveLength(0);
    expect(api.find('POST', '/bir')).toHaveLength(1);
  });

  it('kayıt sürerken hesaptaki üyelik biterse dosya gönderilmez', async () => {
    const record = held();
    let member = true;
    const { api } = await open({
      'GET /me': () => ({ user: { id: 'u1' }, accounts: member ? [{ id: 'A' }, { id: 'B' }] : [{ id: 'B' }] }),
      'POST /bir': () => record.promise,
    });
    await press('bir kaydet');
    member = false;
    await press('üyelikler yenilendi');
    await screen.findByText('ilk u1 -');
    await act(async () => record.release(reply(201, { id: 'k1' })));
    await settle();
    expect(api.find('POST', DOC)).toHaveLength(0);
    expect(api.find('POST', '/bir')).toHaveLength(1);
  });

  it('dosya beklerken aynı kişi yeniden girerse tekrar deneme yeni anahtarla aynı kayda gider', async () => {
    let refused = true;
    const { api, events } = await open({ [`POST ${DOC}`]: () => reply(refused ? 503 : 201, {}) });
    await press('bir kaydet');
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText(FAILED);
    await press('aynı kişi yeniden girdi');
    await screen.findByText('aynı u1 A');
    refused = false;
    await press('Tekrar dene');
    await waitFor(() => expect(events.done).toHaveBeenCalledTimes(1));
    expect(api.find('POST', DOC).map((r) => r.headers.Authorization)).toEqual(['Bearer ilk', 'Bearer aynı']);
    expect(api.find('POST', '/bir')).toHaveLength(1);
  });

  it.each([['açık', false], ['kapanmış', true]])('başka sekmede başka kişi girerse, %s formun dosyası ne eski ne yeni oturumla gönderilir', async (_, left) => {
    const record = held();
    const { api } = await open({ 'POST /bir': () => record.promise });
    await press('bir kaydet');
    if (left) await press('ekrandan çık');
    localStorage.setItem('ik.token', 'öteki');
    localStorage.setItem('ik.account', 'B');
    await act(async () => void window.dispatchEvent(new StorageEvent('storage', { key: 'ik.token', newValue: 'öteki' })));
    await act(async () => record.release(reply(201, { id: 'k1' })));
    await settle(200);
    // Kayıt eski kişinin isteğiyle bir kez gitti; dosya hiç kimse adına gitmez.
    expect(api.find('POST', '/bir').map((r) => r.headers.Authorization)).toEqual(['Bearer ilk']);
    expect(api.find('POST', DOC)).toEqual([]);
    // Öteki sekmenin oturumu bu sekmeden silinmez, değiştirilmez.
    expect([localStorage.getItem('ik.token'), localStorage.getItem('ik.account')]).toEqual(['öteki', 'B']);
  });

  it('destek görüntülemesinde istekler görüntüleme anahtarıyla gider, kişinin kayıtlı oturumu değişmez', async () => {
    sessionStorage.setItem(VIEW_KEY, JSON.stringify({ token: 'görüntü', accountId: 'B', accountName: 'B', sessionId: 's', expiresAt: new Date(Date.now() + 3_600_000).toISOString() }));
    const { api, events } = await open({ 'POST /bir': reply(403, { message: 'Bu görüntüleme salt okunur.' }) }, { ready: 'görüntü u1 B' });
    await press('bir kaydet');
    await waitFor(() => expect(screen.getByText('bir boşta')).toBeInTheDocument());
    const sent = api.find('POST', '/bir')[0];
    expect([sent.headers.Authorization, sent.headers['X-Account-Id']]).toEqual(['Bearer görüntü', 'B']);
    expect(api.find('POST', DOC)).toHaveLength(0);
    expect(events.done).not.toHaveBeenCalled();
    expect(localStorage.getItem('ik.token')).toBe('ilk');
  });

  it('ekranda tamamlanan işlem bellekte dosya tutmaz', async () => {
    const { client, events } = await open({});
    await press('bir kaydet');
    await waitFor(() => expect(events.done).toHaveBeenCalledTimes(1));
    await press('ekrandan çık');
    await settle(200);
    expect(client.getMutationCache().getAll()).toHaveLength(0);
  });
});

describe('ek dosyalı kayıt: iki form ve dosya değiştirme', () => {
  it('iki form aynı anda kaydedilince ters sırada yanıt gelse de her dosya kendi kaydına gider', async () => {
    const first = held();
    const second = held();
    const { api } = await open({ 'POST /bir': () => first.promise, 'POST /iki': () => second.promise });
    await press('bir kaydet');
    await press('iki kaydet');
    await press('ekrandan çık');
    await act(async () => second.release(reply(201, { id: 'k2' })));
    await act(async () => first.release(reply(201, { id: 'k1' })));
    await waitFor(() => expect(api.calls.filter((c) => c.path.endsWith('/belge'))).toHaveLength(2));
    expect(api.find('POST', DOC).map(fileOf)).toEqual(['bir.pdf']);
    expect(api.find('POST', '/kayit/k2/belge').map(fileOf)).toEqual(['iki.pdf']);
  });

  it('kayıt sürerken dosya değiştirilirse yalnız son seçilen gider', async () => {
    const record = held();
    const { api, events } = await open({ 'POST /bir': () => record.promise });
    await press('bir kaydet');
    await press('bir dosya değiştir');
    await act(async () => record.release(reply(201, { id: 'k1' })));
    await waitFor(() => expect(events.done).toHaveBeenCalledTimes(1));
    expect(api.find('POST', DOC).map(fileOf)).toEqual(['yeni.pdf']);
  });

  it('kayıt sürerken dosya kaldırılırsa dosya gönderilmez', async () => {
    const record = held();
    const { api, events } = await open({ 'POST /bir': () => record.promise });
    await press('bir kaydet');
    await press('bir dosya kaldır');
    await act(async () => record.release(reply(201, { id: 'k1' })));
    await waitFor(() => expect(events.done).toHaveBeenCalledTimes(1));
    expect(api.find('POST', DOC)).toHaveLength(0);
  });
});

describe('ek dosyalı kayıt: sekme uyarısı', () => {
  it('yalnız aktarım sürerken uyarır; ret, yeniden deneme, başarı ve kayıt hatasından sonra uyarı kalkar', async () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    onTestFinished(() => { add.mockRestore(); remove.mockRestore(); });
    const count = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.filter(([type]) => type === 'beforeunload').length;
    let record = held();
    let upload = held();
    const { events, unmount } = await open({ 'POST /bir': () => record.promise, [`POST ${DOC}`]: () => upload.promise });
    expect(warned()).toBe(false);
    await press('bir kaydet');
    await settle();
    expect(warned(), 'kayıt giderken').toBe(true);
    await act(async () => record.release(reply(500)));
    await screen.findByText('bir boşta');
    expect(warned(), 'kayıt hatasından sonra').toBe(false);
    record = held();
    await press('bir kaydet');
    await act(async () => record.release(reply(201, { id: 'k1' })));
    await screen.findByRole('dialog');
    expect(warned(), 'dosya giderken').toBe(true);
    await act(async () => upload.release(reply(503)));
    await screen.findByText(FAILED);
    expect(warned(), 'dosya reddedilince').toBe(false);
    upload = held();
    await press('Tekrar dene');
    await settle();
    expect(warned(), 'yeniden denerken').toBe(true);
    await act(async () => upload.release(reply(201, {})));
    await waitFor(() => expect(events.done).toHaveBeenCalledTimes(1));
    await settle();
    expect(warned(), 'başarıdan sonra').toBe(false);
    unmount();
    expect(count(add)).toBeGreaterThan(0);
    expect(count(remove)).toBe(count(add));
  });
});

describe('ek dosyalı kayıt: listeyi bekleme', () => {
  it('liste yenilemesi hata verirse form yine kapanır', async () => {
    let down = false;
    const { api, events } = await open({ 'GET /liste': () => reply(down ? 400 : 200, {}) }, { wait: true });
    down = true;
    const before = api.find('GET', '/liste').length;
    await press('bir kaydet');
    await waitFor(() => expect(events.done).toHaveBeenCalledTimes(1));
    expect(api.find('GET', '/liste').length).toBeGreaterThan(before);
  });

  it('liste beklenirken hesap değişirse form kapanır, takılmaz', async () => {
    const list = held();
    let hold = false;
    const { api, events } = await open({ 'GET /liste': () => (hold ? list.promise : {}) }, { wait: true });
    hold = true;
    await press('bir kaydet');
    await waitFor(() => expect(api.find('GET', '/liste').length).toBeGreaterThan(1));
    hold = false;
    await press('B hesabı');
    await waitFor(() => expect(events.close).toHaveBeenCalledTimes(1));
    expect(events.done).not.toHaveBeenCalled();
  });
});
