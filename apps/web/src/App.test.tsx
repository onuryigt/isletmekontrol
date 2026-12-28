import { QueryClientProvider, useMutation } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { guardDoubleClicks, makeQueryClient } from './App';

let stop = () => {};
afterEach(() => { stop(); });

function setup(run: () => Promise<unknown>, disable = true) {
  const client = makeQueryClient();
  stop = guardDoubleClicks(client);
  const opened = vi.fn();
  function Form() {
    const save = useMutation({ mutationFn: run });
    return (
      <>
        <button disabled={disable && save.isPending} onClick={() => save.mutate()}><span>Kaydet</span></button>
        <button onClick={opened}>Aç</button>
      </>
    );
  }
  render(<QueryClientProvider client={client}><Form /></QueryClientProvider>);
  return opened;
}
const frame = () => act(async () => { await new Promise((r) => setTimeout(r, 60)); });

describe('hızlı ikinci basış', () => {
  it('ekran yenilenmeden gelen ikinci basış aynı kaydı yeniden göndermez', async () => {
    const run = vi.fn(() => new Promise(() => {}));
    setup(run);
    fireEvent.click(screen.getByText('Kaydet'));
    fireEvent.click(screen.getByText('Kaydet'));
    await frame();
    expect(run).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
  });

  it('istek göndermeyen düğmeye ve başka düğmeye dokunmaz', async () => {
    const run = vi.fn(() => new Promise(() => {}));
    const opened = setup(run);
    fireEvent.click(screen.getByText('Aç'));
    fireEvent.click(screen.getByText('Aç'));
    fireEvent.click(screen.getByText('Kaydet'));
    fireEvent.click(screen.getByText('Aç'));
    await frame();
    expect(opened).toHaveBeenCalledTimes(3);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('ekran yenilendikten sonra bilerek yapılan yeni basış geçer', async () => {
    const run = vi.fn(() => new Promise(() => {}));
    setup(run, false);
    fireEvent.click(screen.getByText('Kaydet'));
    await frame();
    fireEvent.click(screen.getByText('Kaydet'));
    await frame();
    expect(run).toHaveBeenCalledTimes(2);
  });
});
