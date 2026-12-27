import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { OfflineRuntime, type UiEvent } from './offline/runtime';
import { Snapshots } from './offline/snapshots';
import { offlineServer, renderPos } from './offlineTestKit';
import { openBasketTools } from './ticketPanelTestTools';

it.each(['aynı hesap', 'başka hesap', 'vazgeç'])('yerel yetki yanıtı gecikince yalnız ilgili açılış iptal edilir (%s)', async durum => {
  const srv = offlineServer({ replay: true });
  const listeners = new Set<(event: UiEvent) => void>();
  const subscribe = OfflineRuntime.prototype.onUi;
  const watch = vi.spyOn(OfflineRuntime.prototype, 'onUi').mockImplementation(function(this: OfflineRuntime, listener) {
    listeners.add(listener);
    const stop = subscribe.call(this, listener);
    return () => { listeners.delete(listener); stop(); };
  });
  const read = Snapshots.prototype.visibleCached;
  const spy = vi.spyOn(Snapshots.prototype, 'visibleCached');
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  try {
    renderPos(srv, { signedIn: true });
    const tea = await screen.findByRole('button', { name: /^Çay, ₺/ });
    srv.net.down = true;
    await userEvent.click(tea);
    await screen.findByRole('heading', { name: 'Adisyon Ç-1' });
    await openBasketTools();
    await userEvent.click(await screen.findByRole('button', { name: 'Beklet' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Bekleyenler (1)' }));
    const resume = await screen.findByRole('button', { name: 'Adisyon Ç-1 devam et' });
    let id = '';
    spy.mockImplementation(async function(this: Snapshots, terminal, member, rows) {
      const result = await read.call(this, terminal, member, rows);
      if (rows.length && result.length) {
        id = (rows[0] as { id: string }).id;
        await wait;
      }
      return result;
    });
    await userEvent.click(resume);
    await waitFor(() => expect(id).toBeTruthy());
    if (durum === 'vazgeç') await userEvent.click(screen.getByRole('button', { name: 'Vazgeç' }));
    await act(async () => {
      if (durum !== 'vazgeç') {
        const ticketId = durum === 'aynı hesap' ? id : 'other';
        for (const listener of listeners) listener({ type: 'paymentTransferred', ticketId, opId: 'test' });
      }
      release();
    });
    expect(screen.queryByRole('dialog', { name: /Adisyon açılıyor/ })).toBeNull();
    const heading = screen.queryByRole('heading', { name: 'Adisyon Ç-1' });
    if (durum === 'başka hesap') expect(heading).toBeVisible();
    else expect(heading).toBeNull();
  } finally {
    release();
    spy.mockRestore();
    watch.mockRestore();
    sessionStorage.clear();
    localStorage.clear();
  }
}, 30_000);
