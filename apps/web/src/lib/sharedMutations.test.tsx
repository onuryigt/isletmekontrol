import { QueryClientProvider, useMutation } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { makeQueryClient } from '../App';

const gate = () => {
  let open!: (v: string) => void;
  let fail!: (e: Error) => void;
  const promise = new Promise<string>((ok, no) => { open = ok; fail = no; });
  return { promise, open, fail };
};
const wrap = (node: React.ReactNode) => render(<QueryClientProvider client={makeQueryClient()}>{node}</QueryClientProvider>);

/** Koruması olmayan sıradan kaydetme düğmesi: yalnız `isPending` ile kapanır. */
function Save<T>({ send, vars }: { send(v: T): Promise<string>; vars(): T }) {
  const save = useMutation({ mutationFn: (v: T) => send(v) });
  const [done, setDone] = useState(0);
  return (
    <>
      <button disabled={save.isPending} onClick={() => save.mutate(vars(), { onSuccess: () => setDone((n) => n + 1) })}>Kaydet</button>
      <p>{save.isError ? 'hata' : `biten ${done}`}</p>
    </>
  );
}
const button = () => screen.getByRole('button');

afterEach(() => vi.restoreAllMocks());

it('ekran yenilenmeden gelen ikinci basış ikinci istek göndermez, sonuç bir kez işlenir', async () => {
  const g = gate();
  const send = vi.fn(() => g.promise);
  wrap(<Save send={send} vars={() => ({ ad: 'Çay', etiket: ['sıcak'] })} />);
  fireEvent.click(button());
  fireEvent.click(button());
  await waitFor(() => expect(button()).toBeDisabled());
  expect(send).toHaveBeenCalledTimes(1);
  g.open('tamam');
  expect(await screen.findByText('biten 1')).toBeVisible();
  await waitFor(() => expect(button()).toBeEnabled());
  expect(send).toHaveBeenCalledTimes(1);
});

it('istek bitince aynı içerik yeniden gönderilebilir; hatadan sonra da', async () => {
  const first = gate();
  const second = gate();
  const send = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  wrap(<Save send={send} vars={() => ({ ad: 'Çay' })} />);
  fireEvent.click(button());
  fireEvent.click(button());
  first.fail(new Error('kesildi'));
  expect(await screen.findByText('hata')).toBeVisible();
  await waitFor(() => expect(button()).toBeEnabled());
  fireEvent.click(button());
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  second.open('tamam');
  expect(await screen.findByText('biten 1')).toBeVisible();
});

it('içeriği farklı iki istek ayrı gider', async () => {
  const send = vi.fn(() => gate().promise);
  let n = 0;
  wrap(<Save send={send} vars={() => ({ id: ++n })} />);
  fireEvent.click(button());
  fireEvent.click(button());
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
});

it('iki ayrı dosya aynı sayılmaz', async () => {
  const send = vi.fn(() => gate().promise);
  const files = [new File(['a'], 'a.png'), new File(['b'], 'b.png')];
  wrap(<Save send={send} vars={() => files.shift()!} />);
  fireEvent.click(button());
  fireEvent.click(button());
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
});

it('aynı içeriği gönderen iki ayrı düğme birbirine karışmaz', async () => {
  const send = vi.fn(() => gate().promise);
  wrap(<><Save send={send} vars={() => 1} /><Save send={send} vars={() => 1} /></>);
  for (const b of screen.getAllByRole('button')) fireEvent.click(b);
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
});
