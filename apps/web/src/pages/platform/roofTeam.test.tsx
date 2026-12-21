// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://team.roofpos.com/"}
import { screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { renderApp } from '../../test/render';
import { user } from '../../test/fakeApi';
import { PLATFORM_SESSION_KEY } from './platformApi';

afterEach(() => { sessionStorage.clear(); localStorage.clear(); });

it('Team şirket e-postasıyla girişe açılır', async () => {
  renderApp('/', { routes: {} });
  await screen.findByRole('heading', { name: 'Roof POS Team' });
  expect(screen.getByText(/@roofpos.com/)).toBeInTheDocument();
  expect(screen.queryByText('Ücretsiz deneyin')).toBeNull();
});

it.each(['SUPPORT', 'OPERATIONS'])('Team %s rolüne göre menü ve doğrudan bağlantı sınırı', async role => {
  sessionStorage.setItem(PLATFORM_SESSION_KEY, JSON.stringify({ token: 'psess', expiresAt: new Date(Date.now() + 60000).toISOString() }));
  const { api } = renderApp('/panel/ekip', { token: 'staff', routes: {
    'GET /me': { user, accounts: [] },
    'GET /platform/me': { isPlatformAdmin: true, role, twoFactorEnabled: true, sessionMinutes: 120 },
  } });
  await screen.findByText('Bu sayfa için yetkiniz yok.');
  expect(screen.queryByRole('link', { name: 'Ekip' })).toBeNull();
  expect(screen.getByRole('link', { name: role === 'SUPPORT' ? 'Destek' : 'Ödemeler' })).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: role === 'SUPPORT' ? 'Ödemeler' : 'Destek' })).toBeNull();
  expect(api.find('GET', '/platform/staff')).toHaveLength(0);
});
