import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { OfflineProvider } from './offline/OfflineContext';
import { OfflineRuntime } from './offline/runtime';
import { OfflineLayer } from './OfflineLayer';

function setup() {
  const rt = new OfflineRuntime({ apiBase: '/api', idbFactory: null, getDeviceToken: () => 'device',
    getSessionToken: () => 'session', fetchImpl: vi.fn() });
  rt.setTerminal('term', { accountId: 'a', businessId: 'b' });
  rt.setStaff({ membershipId: 'one', name: 'Bir' });
  vi.spyOn(rt, 'ticketName').mockImplementation(id => 'Masa ' + id);
  const show = () => render(<OfflineProvider rt={rt}><OfflineLayer login={vi.fn()} /></OfflineProvider>);
  const pending = (ids: string[]) => act(() => {
    for (const id of ids) rt['kitchenWait'].add(id);
    rt['emitKitchen'](ids);
  });
  return { rt, show, pending };
}

it('PIN ekranına geçince mutfak bildiriminde önceki masanın adı kalmaz', () => {
  const { rt, show, pending } = setup();
  const view = show();
  try {
    pending(['8']);
    expect(screen.getByText(/Masa 8/)).toBeVisible();
    act(() => rt.onLock());
    expect(screen.queryByText(/Masa 8/)).toBeNull();
  } finally { view.unmount(); rt.stop(); }
});

it('ekran açılmadan kurtarılan adisyon için onay görünür, bağlantı panelinden ulaşılır', async () => {
  const { rt, show, pending } = setup();
  pending(['8']);
  const view = show();
  try {
    expect(screen.getByText(/Masa 8/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /Mutfağa gönder/ }));
    expect(await screen.findByRole('region', { name: 'Mutfağa gönderilmeyi bekleyenler' })).toBeVisible();
  } finally { view.unmount(); rt.stop(); }
});

it('aynı bildirim yinelenince biriken eski adisyon adları gösterilmez', () => {
  const { rt, show, pending } = setup();
  const view = show();
  try {
    pending(['8', '9']);
    pending(['8', '9']);
    act(() => rt.skipKitchen('8'));
    expect(screen.queryByText(/Masa 8/)).toBeNull();
    expect(screen.getByText(/Masa 9/)).toBeVisible();
    act(() => rt.skipKitchen('9'));
    expect(screen.queryByText(/Masa 9/)).toBeNull();
  } finally { view.unmount(); rt.stop(); }
});
