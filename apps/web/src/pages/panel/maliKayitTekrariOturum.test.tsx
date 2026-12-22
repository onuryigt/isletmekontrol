/** Yanıtı kaybolan mali kayıt beklerken hesap ya da kişi değişirse istek yeni oturumla gönderilmez. */
import { QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { makeQueryClient } from '../../App';
import { SessionProvider, useSession } from '../../lib/session';
import { fakeApi, type FakeRequest, reply } from '../../test/fakeApi';
import { useSaveWithDocument } from './SaveWithDocument';
import { useFinancialRecord } from './useFinancialRecord';

type Events = { close: ReturnType<typeof vi.fn>; saved: ReturnType<typeof vi.fn> };

function Screen({ events }: { events: Events }) {
  const { user, accountId, selectAccount, adoptToken, swapToken } = useSession();
  const save = useFinancialRecord<{ id: string }>({
    create: true, invalidate: [], onClose: events.close,
    write: (api, body, init) => api.post('/kayit', body, init),
  });
  return (
    <>
      <p>{`${user?.id ?? '-'} ${accountId ?? '-'}`}</p>
      <button onClick={() => swapToken('yeni')}>yenile</button>
      <button onClick={() => selectAccount('B')}>başka hesap</button>
      <button onClick={() => void adoptToken('ikinci', 'A')}>başka kişi</button>
      <button onClick={() => save.mutate({ tutar: 100 }, { onSuccess: events.saved })}>kaydet</button>
      {save.dialog}
    </>
  );
}

async function open() {
  localStorage.setItem('ik.token', 'ilk');
  localStorage.setItem('ik.account', 'A');
  let answer!: (status: number) => void;
  const api = fakeApi({
    'GET /me': (r: FakeRequest) => ({ user: { id: r.headers.Authorization === 'Bearer ikinci' ? 'u2' : 'u1' }, accounts: [{ id: 'A' }, { id: 'B' }] }),
    'POST /kayit': () => new Promise((resolve) => (answer = (status) => resolve(reply(status, { id: 'k1' })))),
  });
  const events: Events = { close: vi.fn(), saved: vi.fn() };
  render(
    <StrictMode>
      <QueryClientProvider client={makeQueryClient()}>
        <SessionProvider fetchImpl={api.fetchImpl}>
          <Screen events={events} />
        </SessionProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
  await screen.findByText('u1 A');
  return { api, events, answer: (status: number) => act(async () => answer(status)) };
}
const tap = (name: string) => act(async () => screen.getByRole('button', { name, hidden: true }).click());
const CHANGES = [
  { change: 'başka hesap', now: 'u1 B' },
  { change: 'başka kişi', now: 'u2 A' },
];

describe('yanıtı kaybolan mali kayıt ve oturum değişimi', () => {
  it.each(CHANGES)('$change: yanıt kaybolduktan sonra değişirse yeniden gönderme kalkar', async ({ change, now }) => {
    const { api, answer, events } = await open();
    await tap('kaydet');
    await answer(502);
    expect(await screen.findByRole('button', { name: 'Tekrar dene' })).toBeEnabled();
    await tap(change);
    await screen.findByText(now);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Tekrar dene' })).not.toBeInTheDocument());
    expect(screen.getByText('Yeni kayıt açmadan önce işlemi yaptığınız hesaptaki listeyi kontrol edin.')).toBeInTheDocument();
    await tap('Kapat');
    expect(events.close).toHaveBeenCalledTimes(1);
    expect(api.find('POST', '/kayit')).toHaveLength(1);
  });

  it.each(CHANGES)('$change: yanıt beklenirken değişir ve yanıt kaybolursa yeniden gönderme sunulmaz', async ({ change, now }) => {
    const { api, answer, events } = await open();
    await tap('kaydet');
    await tap(change);
    await screen.findByText(now);
    await answer(502);
    expect(await screen.findByRole('dialog', { name: 'Kayıt doğrulanamadı' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Tekrar dene' })).not.toBeInTheDocument();
    expect(events.saved).not.toHaveBeenCalled();
    expect(api.find('POST', '/kayit')).toHaveLength(1);
  });

  it.each(CHANGES)('$change: yanıt beklenirken değişir ve kayıt tamamlanırsa form yalnız kapanır', async ({ change, now }) => {
    const { answer, events } = await open();
    await tap('kaydet');
    await tap(change);
    await screen.findByText(now);
    await answer(201);
    await waitFor(() => expect(events.close).toHaveBeenCalledTimes(1));
    expect(events.saved).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('yanıt kaybolduktan sonra jeton yenilenirse aynı anahtarla yeniden gönderilir', async () => {
    const { api, answer, events } = await open();
    await tap('kaydet');
    await answer(502);
    await screen.findByRole('button', { name: 'Tekrar dene' });
    await tap('yenile');
    await tap('Tekrar dene');
    await answer(201);
    await waitFor(() => expect(events.saved).toHaveBeenCalledTimes(1));
    const sent = api.find('POST', '/kayit');
    expect(sent.map((r) => r.headers['Idempotency-Key'])).toEqual([sent[0].headers['Idempotency-Key'], sent[0].headers['Idempotency-Key']]);
    expect(sent[1].headers.Authorization).toBe('Bearer yeni');
  });

  it('yanıt beklenirken jeton yenilenirse kayıt tamamlanmış sayılır', async () => {
    const { answer, events } = await open();
    await tap('kaydet');
    await tap('yenile');
    await answer(201);
    await waitFor(() => expect(events.saved).toHaveBeenCalledTimes(1));
  });
});

/** Kayıt ve ek dosya aynı işte: kayıt anahtarla onaylanır, dosya ayrı gider. */
function DocumentScreen({ events, file }: { events: Events; file: File }) {
  const { token, user, accountId, selectAccount, adoptToken, swapToken } = useSession();
  const save = useSaveWithDocument<{ id: string }>({
    create: true, file, invalidate: [], path: (id) => `/kayit/${id}/belge`, onClose: events.close, onDone: events.saved,
    write: (api, body, init) => api.post('/kayit', body, init),
  });
  return (
    <>
      <p>{`${token ?? '-'} ${user?.id ?? '-'} ${accountId ?? '-'}`}</p>
      <button onClick={() => swapToken('yeni')}>oturum yenilendi</button>
      <button onClick={() => void adoptToken('aynı', 'A')}>aynı kişi yeniden girdi</button>
      <button onClick={() => selectAccount('A')}>ilk hesap</button>
      <button onClick={() => selectAccount('B')}>başka hesap</button>
      <button onClick={() => void adoptToken('ikinci', 'A')}>başka kişi</button>
      <button onClick={() => save.mutate({ tutar: 100 })}>kaydet</button>
      {save.dialog}
    </>
  );
}

const DOC = '/kayit/k1/belge';
async function openDocument() {
  localStorage.setItem('ik.token', 'ilk');
  localStorage.setItem('ik.account', 'A');
  const waiting: Record<string, (status: number) => void> = {};
  const hold = (name: string, body: object) => () => new Promise((resolve) => (waiting[name] = (status) => resolve(reply(status, body))));
  const api = fakeApi({
    'GET /me': (r: FakeRequest) => ({ user: { id: r.headers.Authorization === 'Bearer ikinci' ? 'u2' : 'u1' }, accounts: [{ id: 'A' }, { id: 'B' }] }),
    'POST /kayit': hold('kayit', { id: 'k1' }),
    [`POST ${DOC}`]: hold('belge', {}),
  });
  const events: Events = { close: vi.fn(), saved: vi.fn() };
  render(
    <StrictMode>
      <QueryClientProvider client={makeQueryClient()}>
        <SessionProvider fetchImpl={api.fetchImpl}>
          <DocumentScreen events={events} file={new File(['%PDF'], 'fis.pdf', { type: 'application/pdf' })} />
        </SessionProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
  await screen.findByText('ilk u1 A');
  const answer = async (name: 'kayit' | 'belge', status: number) => {
    await waitFor(() => expect(waiting[name]).toBeDefined());
    const release = waiting[name];
    delete waiting[name];
    await act(async () => release(status));
  };
  return { api, events, answer };
}
const RETRY = { name: 'Tekrar dene' };
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 60))));
const SAME = [
  { change: 'oturum yenilendi', now: 'yeni u1 A', token: 'Bearer yeni' },
  { change: 'aynı kişi yeniden girdi', now: 'aynı u1 A', token: 'Bearer aynı' },
];
const OTHER = [
  { change: 'başka hesap', now: 'ilk u1 B' },
  { change: 'başka kişi', now: 'ikinci u2 A' },
];

describe('yanıtı kaybolan kaydın belgesi ve oturum değişimi', () => {
  it.each(['yanıt kaybolunca', 'tekrar denemesi sürerken', 'belge giderken', 'belge reddedilince'])('oturum yenilenirse (%s) tek kayıt ve tek belge tamamlanır', async (moment) => {
    const { api, answer, events } = await openDocument();
    const at = async (name: string) => {
      if (name !== moment) return;
      await tap('oturum yenilendi');
      await screen.findByText('yeni u1 A');
    };
    await tap('kaydet');
    await answer('kayit', 502);
    await screen.findByRole('button', RETRY);
    await at('yanıt kaybolunca');
    await tap('Tekrar dene');
    await at('tekrar denemesi sürerken');
    await answer('kayit', 201);
    await at('belge giderken');
    await answer('belge', 503);
    await screen.findByRole('dialog', { name: 'Kayıt tamamlandı' });
    await at('belge reddedilince');
    await tap('Tekrar dene');
    await answer('belge', 201);
    await waitFor(() => expect(events.saved).toHaveBeenCalledTimes(1));
    const records = api.find('POST', '/kayit');
    const documents = api.find('POST', DOC);
    expect([records.length, documents.length]).toEqual([2, 2]);
    expect(records[1].headers['Idempotency-Key']).toBe(records[0].headers['Idempotency-Key']);
    expect([documents[1].headers.Authorization, documents[1].headers['X-Account-Id']]).toEqual(['Bearer yeni', 'A']);
  });

  it.each(SAME)('$change: reddedilen belge yeni anahtarla aynı kayda gider, kayıt yinelenmez', async ({ change, now, token }) => {
    const { api, answer, events } = await openDocument();
    await tap('kaydet');
    await answer('kayit', 502);
    await tap('Tekrar dene');
    await answer('kayit', 201);
    await answer('belge', 413);
    await tap(change);
    await screen.findByText(now);
    await tap('Tekrar dene');
    await answer('belge', 201);
    await waitFor(() => expect(events.saved).toHaveBeenCalledTimes(1));
    expect(api.find('POST', '/kayit')).toHaveLength(2);
    expect(api.find('POST', DOC).map((r) => r.headers.Authorization)).toEqual(['Bearer ilk', token]);
  });

  it.each(OTHER)('$change: tekrar denemesi sürerken değişirse belge gönderilmez, form yalnız kapanır', async ({ change, now }) => {
    const { api, answer, events } = await openDocument();
    await tap('kaydet');
    await answer('kayit', 502);
    await tap('Tekrar dene');
    await tap(change);
    await screen.findByText(now);
    await answer('kayit', 201);
    await settle();
    expect(api.find('POST', '/kayit')).toHaveLength(2);
    expect(api.find('POST', DOC)).toHaveLength(0);
    expect(events.saved).not.toHaveBeenCalled();
    expect(events.close).toHaveBeenCalledTimes(1);
  });

  it.each(OTHER)('$change: belge reddedildikten sonra değişirse ne kayıt ne belge yeniden gider', async ({ change, now }) => {
    const { api, answer, events } = await openDocument();
    await tap('kaydet');
    await answer('kayit', 502);
    await tap('Tekrar dene');
    await answer('kayit', 201);
    await answer('belge', 503);
    await tap(change);
    await screen.findByText(now);
    await screen.findByText('Oturum değişti. Dosyayı kaydın bulunduğu hesaptan ekleyin.');
    expect(screen.queryByRole('button', RETRY)).not.toBeInTheDocument();
    await tap('Kapat');
    await settle();
    expect([api.find('POST', '/kayit').length, api.find('POST', DOC).length]).toEqual([2, 1]);
    expect(events.saved).not.toHaveBeenCalled();
    expect(events.close).toHaveBeenCalledTimes(1);
  });

  it('kaydın hesabına dönülünce yalnız belge, o hesaba gider', async () => {
    const { api, answer, events } = await openDocument();
    await tap('kaydet');
    await answer('kayit', 502);
    await tap('Tekrar dene');
    await answer('kayit', 201);
    await answer('belge', 503);
    await tap('başka hesap');
    await screen.findByText('ilk u1 B');
    await tap('ilk hesap');
    await screen.findByText('ilk u1 A');
    await tap('Tekrar dene');
    await answer('belge', 201);
    await waitFor(() => expect(events.saved).toHaveBeenCalledTimes(1));
    expect(api.find('POST', '/kayit')).toHaveLength(2);
    expect(api.find('POST', DOC).map((r) => r.headers['X-Account-Id'])).toEqual(['A', 'A']);
  });
});
