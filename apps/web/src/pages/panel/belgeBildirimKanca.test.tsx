/** Kayıt ve ek dosya kancası: ekrandan ayrılma, oturum değişimi, iki form, liste bekleme ve sekme uyarısı. */
import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import { StrictMode, useState } from 'react';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { makeQueryClient } from '../../App';
import { SessionProvider, useSession } from '../../lib/session';
import { fakeApi, reply, type Route } from '../../test/fakeApi';
import { useSaveWithDocument } from './SaveWithDocument';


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
  const { api, accountId, user, token, selectAccount, adoptToken, logout } = useSession();
  const [shown, setShown] = useState(true);
  useQuery({ queryKey: ['liste'], queryFn: () => api.get('/liste'), enabled: !!token });
  return (
    <>
      <p>{`${token ?? '-'} ${user?.id ?? '-'} ${accountId ?? '-'}`}</p>
      <button onClick={() => selectAccount('B')}>B hesabı</button>
      <button onClick={() => void adoptToken('aynı', 'A')}>aynı kişi yeniden girdi</button>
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
/** Sekme kapatılmak istense tarayıcı uyarı gösterir mi? */
const warned = () => {
  const e = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(e);
  return e.defaultPrevented;
};
const DOC = '/kayit/k1/belge';

describe('ek dosyalı kayıt: ekrandan ayrılma ve oturum', () => {
  it('ayrıldıktan sonra biten işlem bellekte dosya tutmaz', async () => {
    const record = held();
    const { api, client } = await open({ 'POST /bir': () => record.promise });
    await press('bir kaydet');
    await press('ekrandan çık');
    await act(async () => record.release(reply(201, { id: 'k1' })));
    await waitFor(() => expect(api.find('POST', DOC)).toHaveLength(1));
    await settle(200);
    expect(client.getMutationCache().getAll()).toHaveLength(0);
  });
});

describe('ek dosyalı kayıt: sekme uyarısı', () => {
  it('ekrandan ayrıldıktan sonra dosya giderken uyarır, bitince uyarı kalkar', async () => {
    const upload = held();
    const { api } = await open({ [`POST ${DOC}`]: () => upload.promise });
    await press('bir kaydet');
    await waitFor(() => expect(api.find('POST', DOC)).toHaveLength(1));
    await press('ekrandan çık');
    expect.soft(warned(), 'dosya hâlâ gidiyor').toBe(true);
    await act(async () => upload.release(reply(201, {})));
    await settle();
    expect(warned()).toBe(false);
  });
});

describe('ek dosyalı kayıt: listeyi bekleme', () => {
  it('liste hiç yanıt vermezse form 20 saniyede serbest kalır', async () => {
    let hold = false;
    const { api, events } = await open({ 'GET /liste': () => (hold ? new Promise(() => undefined) : {}) }, { wait: true });
    hold = true;
    await press('bir kaydet');
    await waitFor(() => expect(api.find('POST', DOC)).toHaveLength(1));
    await waitFor(() => expect(events.done.mock.calls.length + events.close.mock.calls.length, 'form serbest kalmalı').toBe(1), { timeout: 20_000 });
  });

  it('kayıttan sonra bağlantı kesilirse form çevrimdışı takılı kalmaz', async () => {
    onTestFinished(() => void window.dispatchEvent(new Event('online')));
    let down = false;
    const { api, events } = await open({
      'GET /liste': () => {
        if (!down) return {};
        window.dispatchEvent(new Event('offline'));
        throw new TypeError('ağ yok');
      },
    }, { wait: true });
    down = true;
    await press('bir kaydet');
    await waitFor(() => expect(api.find('POST', DOC)).toHaveLength(1));
    await waitFor(() => expect(events.done.mock.calls.length + events.close.mock.calls.length, 'form serbest kalmalı').toBe(1), { timeout: 20_000 });
  });
});

