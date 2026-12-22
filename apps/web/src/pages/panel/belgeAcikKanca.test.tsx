/** Kayıt ve ek dosya kancasında açık maddeler: ekrandan çıkma, hata ve hesap değişimi. */
import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import { StrictMode, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { makeQueryClient } from '../../App';
import { SessionProvider, useSession } from '../../lib/session';
import { fakeApi, type FakeRequest, reply, type Route } from '../../test/fakeApi';
import { useSaveWithDocument } from './SaveWithDocument';


function held<T = unknown>() {
  let release!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

type Saved = { id: string };
const on = () => ({ close: vi.fn(), done: vi.fn(), recorded: vi.fn() });

function Form({ file, events }: { file: File | null; events: ReturnType<typeof on> }) {
  const save = useSaveWithDocument<Saved>({
    file,
    path: (id) => `/kayit/${id}/belge`,
    invalidate: ['liste'],
    write: (api, body) => api.post<Saved>('/kayit', body),
    onClose: events.close,
    onDone: events.done,
    onRecorded: events.recorded,
  });
  return (
    <>
      <button onClick={() => save.mutate({ tutar: 100 })}>kaydet</button>
      <output>{save.isPending ? 'sürüyor' : 'boşta'}</output>
      {save.dialog}
    </>
  );
}

function Screen(props: { file: File | null; events: ReturnType<typeof on> }) {
  const { api, accountId, user, selectAccount, adoptToken } = useSession();
  const [shown, setShown] = useState(true);
  useQuery({ queryKey: ['liste'], queryFn: () => api.get('/liste') });
  return (
    <>
      <p>{`${user?.id ?? '-'} ${accountId ?? '-'}`}</p>
      <button onClick={() => selectAccount('B')}>B hesabı</button>
      <button onClick={() => selectAccount('A')}>A hesabı</button>
      <button onClick={() => void adoptToken('ikinci', 'A')}>başka kişi</button>
      <button onClick={() => setShown(false)}>ekrandan çık</button>
      {shown && <Form {...props} />}
    </>
  );
}

async function open(routes: Record<string, Route>, file: File | null = new File(['%PDF'], 'fis.pdf', { type: 'application/pdf' })) {
  localStorage.setItem('ik.token', 'ilk');
  localStorage.setItem('ik.account', 'A');
  const api = fakeApi({
    'GET /me': (r: FakeRequest) => ({ user: { id: r.headers.Authorization === 'Bearer ikinci' ? 'u2' : 'u1' }, accounts: [{ id: 'A' }, { id: 'B' }] }),
    'GET /liste': {},
    ...routes,
  });
  const events = on();
  render(
    <StrictMode>
      <QueryClientProvider client={makeQueryClient()}>
        <SessionProvider fetchImpl={api.fetchImpl}>
          <Screen file={file} events={events} />
        </SessionProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
  await screen.findByText('u1 A');
  await waitFor(() => expect(api.find('GET', '/liste').length).toBeGreaterThan(0));
  return { api, events };
}
/** Arkadaki düğmeler açık pencerenin altında gizli sayılır; oturum değişimi pencere dışından gelir. */
const press = (name: string) => act(async () => screen.getByText(name, { selector: 'button' }).click());
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 30))));


describe('ek dosyalı kayıtta açık maddeler: kanca', () => {
  it('kayıt sürerken ekrandan çıkılınca dosya gider, liste yenilenir', async () => {
    const record = held();
    const { api } = await open({ 'POST /kayit': () => record.promise, 'POST /kayit/k1/belge': reply(201, {}) });
    await press('kaydet');
    await press('ekrandan çık');
    const before = api.find('GET', '/liste').length;
    await act(async () => record.release(reply(201, { id: 'k1' })));
    await settle();
    await settle();
    expect.soft(api.find('GET', '/liste').length, 'liste yenilenmeli').toBeGreaterThan(before);
    expect.soft(api.find('POST', '/kayit/k1/belge'), 'dosya gitmeli').toHaveLength(1);
  });
  it('onRecorded hata verirse dosya yine gider ya da düğme yeniden çalışır', async () => {
    const { api, events } = await open({ 'POST /kayit': reply(201, { id: 'k1' }), 'POST /kayit/k1/belge': reply(201, {}) });
    const swallow = (e: PromiseRejectionEvent | Error) => void e;
    process.on('unhandledRejection', swallow);
    events.recorded.mockImplementation(() => { throw new Error('taslak silinemedi'); });
    await press('kaydet');
    await settle();
    await settle();
    await press('kaydet');
    await settle();
    process.off('unhandledRejection', swallow);
    expect(api.find('POST', '/kayit/k1/belge').length + api.find('POST', '/kayit').length - 1).toBeGreaterThan(0);
  });

  it('ekrandan çıkıp hesap değişince dosya yeni hesapla gitmez', async () => {
    const record = held();
    const { api } = await open({ 'POST /kayit': () => record.promise, 'POST /kayit/k1/belge': reply(201, {}) });
    await press('kaydet');
    await press('ekrandan çık');
    await press('B hesabı');
    await act(async () => record.release(reply(201, { id: 'k1' })));
    await settle(); await settle();
    expect(api.find('POST', '/kayit/k1/belge').map((r) => r.headers['X-Account-Id'])).toEqual([]);
  });
});
