import { act, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { OfflineProvider } from './offline/OfflineContext';
import { OfflineRuntime } from './offline/runtime';
import { ConnectionIndicator } from './ConnectionIndicator';
import { PinScreen } from './PinScreen';
import { TopBar } from './TopBar';
import { terminal } from './offlineTestKit';
import { OfflineLayer } from './OfflineLayer';

async function setup(locked: boolean, qrOnly = false) {
  const rt = new OfflineRuntime({ apiBase: '/api', idbFactory: null, getDeviceToken: () => 'device',
    getSessionToken: () => null, fetchImpl: vi.fn() });
  rt.setTerminal('term', { accountId: 'a', businessId: 'b' });
  const entry = await rt.outbox.add({ opId: crypto.randomUUID(), terminalId: 'term', ticketId: 't1',
    kind: 'COMMAND', cmd: { type: 'ADD_ITEM', menuItemId: 'tea' }, membershipId: 'one',
    staffName: 'Ada', createdAt: new Date().toISOString(), offline: true });
  await rt.outbox.updateMany([entry.seq], () => ({ state: 'auth' }));
  const login = vi.fn();
  const layer = (isLocked: boolean) => (
    <OfflineProvider rt={rt} staff={[{ membershipId: 'one', qrOnly }]}>
      {isLocked ? <PinScreen home={{ terminal, staff: [{ membershipId: 'one', name: 'Ada', initials: 'A', locked: false, qrOnly }] }}
        login={login} onSession={vi.fn()} onFatal={() => false} />
        : <TopBar branchName="Merkez" terminalName="Kasa" staffName="Selin" staffInitials="S"
          openCount={0} online onOpenTickets={vi.fn()} onLock={vi.fn()} search={<input />} connection={<ConnectionIndicator />} />}
      <OfflineLayer locked={isLocked} login={login} staff={[{ membershipId: 'one', qrOnly }]} />
    </OfflineProvider>
  );
  const view = render(layer(locked));
  const notify = () => act(() => rt['ui']({ type: 'auth', membershipId: 'one', staffName: 'Ada' }));
  return { rt, login, notify, lock: (next: boolean) => view.rerender(layer(next)), close: () => { view.unmount(); rt.stop(); } };
}

it.each([false, true])('kilitliyken kuyruk giriş ekranını örtmez, yeni istek açık kasada görünür (QR: %s)', async qrOnly => {
  const test = await setup(true, qrOnly);
  try {
    const notice = qrOnly ? 'Ada: Telefonla giriş · Bekleyen işlem 1' : 'Ada: 1 işlem PIN bekliyor';
    expect(screen.getByText('Ada', { selector: 'bdi' }).parentElement).toHaveTextContent(notice);
    test.notify();
    expect(screen.queryByRole('dialog')).toBeNull();
    test.lock(false);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(test.rt.outbox.entries().map(e => e.state)).toEqual(['auth']);
    expect(test.login).not.toHaveBeenCalled();
    test.notify();
    expect(screen.getByRole('dialog', { name: qrOnly ? /Telefonla giriş/ : /PIN gerekli/ })).toBeVisible();
    test.lock(true);
    expect(screen.queryByRole('dialog')).toBeNull();
    test.lock(false);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Ada', { selector: 'bdi' }).parentElement).toHaveTextContent(notice);
    await act(async () => { await test.rt.outbox.remove(test.rt.outbox.entries()[0].seq); });
    expect(screen.queryByText(/Ada/)).toBeNull();
  } finally { test.close(); }
});

it('satışta küçük ekran kuralı bağlantı yazısını gizler ama sayacı gizlemez', async () => {
  const test = await setup(false);
  try {
    const label = document.querySelector('.pos-connection-label')!;
    const counter = screen.getByText('↥ 1').parentElement!;
    // JSDOM medya sorgularını uygulamaz. Gerçek üst çubuğun ürettiği seçicileri sınarız.
    const hidden = Array.from(document.styleSheets).flatMap(sheet => Array.from(sheet.cssRules))
      .filter((rule): rule is CSSMediaRule => rule instanceof CSSMediaRule && rule.conditionText.includes('min-width:0px'))
      .flatMap(rule => Array.from(rule.cssRules))
      .filter((rule): rule is CSSStyleRule => rule instanceof CSSStyleRule && rule.style.display === 'none');
    expect(hidden.some(rule => label.matches(rule.selectorText))).toBe(true);
    expect(hidden.some(rule => counter.matches(rule.selectorText))).toBe(false);
  } finally { test.close(); }
});
