/** İşletmenin ağ sorumlusuna verilecek adres ve kapı listesi (simpra-ek-9). */
import { readFileSync } from 'node:fs';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ACCOUNT_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { LAN_ROWS, networkText } from './NetworkAddresses';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

describe('ağ adresleri ve kapılar', () => {
  it('yardım sayfasında internet ve şube içi kapıları listeler; metni kopyalar', async () => {
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    renderApp('/panel/yardim', { ...signedIn, routes: signedInRoutes(ownerAccess()) });
    const net = await screen.findByRole('table', { name: 'İnternete açılacak adresler' }, { timeout: 20_000 });
    expect(within(net).getByText('*.roofpos.com')).toBeInTheDocument();
    const lan = screen.getByRole('table', { name: 'Şube içindeki kapılar' });
    expect(within(lan).getByText('TCP 9100')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Listeyi kopyala' }));
    expect(write).toHaveBeenCalledWith(networkText());
    expect(await screen.findByText('Liste kopyalandı.')).toBeInTheDocument();
    expect(networkText()).toContain('*.roofpos.com');
    expect(networkText()).toContain('TCP 47820');
  }, 40_000);

  it('ana kasa kapıları Windows uygulamasının dinlediği kapılarla aynı', () => {
    const hub = readFileSync('../windows-branch/Hub.cs', 'utf8');
    const port = (name: string) => new RegExp(`public const int ${name} = (\\d+);`).exec(hub)![1];
    const listed = LAN_ROWS.map((r) => r.port).join(' ');
    expect(listed).toContain(`TCP ${port('Port')}`);
    expect(listed).toContain(`UDP ${port('DiscoveryPort')}`);
  });
});
