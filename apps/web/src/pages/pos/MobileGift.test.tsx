import { CacheProvider } from '@emotion/react';
import { ThemeProvider } from '@mui/material/styles';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Ticket } from '../../lib/pos';
import type { TerminalOps } from '../../lib/posTicketOps';
import { freshEmotionCache } from '../../test/emotion';
import { makeTheme } from '../../theme';
import { pickupClient } from './MemberAppExtras';
import { MobileGiftDialog } from './MobileGiftDialog';
import { TicketMenuDialog } from './OpsMenus';

afterEach(cleanup);

const wrap = (node: ReactNode) =>
  render(
    <CacheProvider value={freshEmotionCache()}>
      <ThemeProvider theme={makeTheme('light')}>{node}</ThemeProvider>
    </CacheProvider>,
  );

const ops = (): TerminalOps => ({
  reasons: {}, discounts: [], policy: { serviceChargeType: 'NONE' } as TerminalOps['policy'], rules: [], limit: null, mergeUndoMinutes: 30,
  can: { treat: true, void: true, waste: true, discount: true, priceOverride: true, moveTable: true, mergeTable: true, moveLines: true, approve: false },
});
const ticket = { id: 't1', number: 4, lines: [], payments: [], paidTotal: 0, tableId: null, promotions: [], total: 0 } as unknown as Ticket;

describe('satış ekranında uygulama hediyesi', () => {
  it('sadakat açıkken adisyon menüsünde "Uygulama hediyesi" var; kapalıyken yok', async () => {
    const onPick = vi.fn();
    wrap(<TicketMenuDialog ticket={ticket} ops={ops()} tableSales={false} canAssignWaiter={false} canUseLoyalty onPick={onPick} onClose={() => undefined} />);
    await userEvent.click(within(screen.getByRole('menu', { name: 'Adisyon işlemleri' })).getByRole('menuitem', { name: /Uygulama hediyesi/ }));
    expect(onPick).toHaveBeenCalledWith('MOBILE_GIFT');
    cleanup();
    wrap(<TicketMenuDialog ticket={ticket} ops={ops()} tableSales={false} canAssignWaiter={false} canUseLoyalty={false} onPick={onPick} onClose={() => undefined} />);
    expect(within(screen.getByRole('menu', { name: 'Adisyon işlemleri' })).queryByRole('menuitem', { name: /Uygulama hediyesi/ })).toBeNull();
  });

  it('kod 6 hane olmadan gönderilmez; sunucu reddederse sebep pencerede kalır', async () => {
    const onSubmit = vi.fn().mockResolvedValueOnce('Bu kodla açık hediye yok.').mockResolvedValueOnce(null);
    wrap(<MobileGiftDialog number={4} onClose={() => undefined} onSubmit={onSubmit} />);
    const field = screen.getByLabelText('Teslim kodu');
    const add = screen.getByRole('button', { name: 'Hediyeyi ekle' });
    await userEvent.type(field, '12a3');
    expect(field).toHaveValue('123');
    expect(add).toBeDisabled();
    await userEvent.type(field, '4567');
    expect(field).toHaveValue('123456');
    await userEvent.click(add);
    expect(onSubmit).toHaveBeenCalledWith('123456');
    expect(await screen.findByText('Bu kodla açık hediye yok.')).toBeInTheDocument();
    await userEvent.type(field, '{Enter}');
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText('Bu kodla açık hediye yok.')).toBeNull());
  });
});

describe('gel-al istemcisi', () => {
  it('QR menü bileşeninin uçlarını gel-al uçlarına çevirir; ziyaret kaydı gönderilmez, ödeme seçimi siparişe eklenir', async () => {
    const get = vi.fn().mockResolvedValue({ ok: 1 });
    const post = vi.fn().mockResolvedValue({ id: 'o1' });
    const c = pickupClient({ get, post } as never, 'oturum', 'b1', 'APP');
    await c.get('');
    expect(get).toHaveBeenCalledWith('/mobile-app/pickup/b1', { account: false, headers: { 'x-member-session': 'oturum' } });
    await c.post('/visit', { session: 's' });
    expect(post).not.toHaveBeenCalled();
    await c.post('/quote', { lines: [] });
    expect(post).toHaveBeenLastCalledWith('/mobile-app/pickup/b1/quote', { lines: [] }, expect.anything());
    await c.post('/order', { requestId: 'r', lines: [] });
    expect(post).toHaveBeenLastCalledWith('/mobile-app/pickup/b1/order', { requestId: 'r', lines: [], payMode: 'APP' }, expect.anything());
    await c.post('/track', { id: 'o1', session: 's' });
    expect(post).toHaveBeenLastCalledWith('/mobile-app/pickup/track', { id: 'o1', session: 's' }, expect.anything());
  });
});
