/** Yanıtı kaybolan mali kayıt beklerken hesap ya da kişi değişirse istek yeni oturumla gönderilmez. */
import { QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { makeQueryClient } from '../../App';
import { SessionProvider, useSession } from '../../lib/session';
import { fakeApi, type FakeRequest, reply } from '../../test/fakeApi';
import { useFinancialRecord } from './useFinancialRecord';

type Events = { close: ReturnType<typeof vi.fn>; saved: ReturnType<typeof vi.fn> };

function Screen({ events }: { events: Events }) {
  const { user, accountId, selectAccount, adoptToken } = useSession();
  const save = useFinancialRecord<{ id: string }>({
    create: true, invalidate: [], onClose: events.close,
    write: (api, body, init) => api.post('/kayit', body, init),
  });
  return (
    <>
      <p>{`${user?.id ?? '-'} ${accountId ?? '-'}`}</p>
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
});
