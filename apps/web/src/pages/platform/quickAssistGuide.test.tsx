import { fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { accountSummary, ownerAccess, user } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { PLATFORM_SESSION_KEY, type PlatformRole } from './platformApi';

const path = '/platform/support/tickets/support-1';
const at = '2027-01-01T12:00:00.000Z';

function show(role: PlatformRole, status = 'OPEN') {
  return renderApp('/yonetim/destek/support-1', {
    token: 'tok',
    routes: {
      'GET /me': { user, accounts: [accountSummary(ownerAccess())] },
      'GET /platform/me': { isPlatformAdmin: true, role, twoFactorEnabled: true, sessionMinutes: 120 },
      ['GET ' + path]: {
        id: 'support-1', number: 26, subject: 'Yazıcı bağlantısı', status, category: 'TECHNICAL', categoryLabel: 'Teknik',
        createdByName: 'Test', createdAt: at, messages: [], context: null, phone: 'TALEPTEKİ-NUMARA',
        account: { id: 'a', name: 'Deneme Şubesi' },
      },
    },
  });
}

beforeEach(() => sessionStorage.setItem(PLATFORM_SESSION_KEY, JSON.stringify({ token: 'psess', expiresAt: new Date(Date.now() + 60000).toISOString() })));
afterEach(() => sessionStorage.clear());

it.each(['ADMIN', 'SUPPORT'] as const)('%s rolünde talep doğrulama ve müşteri onayıyla salt okunur rehber açılır', async role => {
  const { api } = show(role);
  const button = await screen.findByRole('button', { name: 'Destek adımlarını aç' });
  fireEvent.click(button);
  const modal = await screen.findByRole('dialog', { name: /Talep #26/ });
  const dialog = within(modal);
  expect(dialog.queryByRole('textbox')).toBeNull();
  expect(modal).not.toHaveTextContent('TALEPTEKİ-NUMARA');
  expect(modal).toHaveTextContent('Parola, PIN ve doğrulama kodu istemeyin');
  const [known, consent] = dialog.getAllByRole('checkbox');
  expect(consent).toBeDisabled();
  fireEvent.click(known);
  expect(dialog.queryByText(/Ctrl \+ Win/)).toBeNull();
  fireEvent.click(consent);
  expect(modal).toHaveTextContent('Ctrl + Win + Q');
  expect(modal).toHaveTextContent('KasaDestek.exe');
  expect(modal).toHaveTextContent('Ekran paylaşımı.');
  expect(modal).toHaveTextContent('Uzaktan denetim.');
  expect(dialog.getByRole('link', { name: /Store/ })).toHaveAttribute('href', 'https://apps.microsoft.com/detail/9p7bp5vnwkx5');
  expect(dialog.getByRole('link', { name: /rehberi/ })).toHaveAttribute('rel', 'noopener noreferrer');
  fireEvent.click(dialog.getByText('Rehberi kapat'));
  fireEvent.click(button);
  expect(within(await screen.findByRole('dialog')).getAllByRole('checkbox')[0]).not.toBeChecked();
  expect(api.calls.every(c => c.method === 'GET')).toBe(true);
});

it('kapalı talepte rehber sunmaz', async () => {
  show('ADMIN', 'CLOSED');
  await screen.findByText('Yeniden aç');
  expect(screen.queryByText('Destek adımlarını aç')).toBeNull();
});

it('operasyon ekibi destek talebini açamaz', async () => {
  const { api } = show('OPERATIONS');
  await screen.findByText('Bu sayfa için yetkiniz yok.');
  expect(api.find('GET', path)).toHaveLength(0);
  expect(screen.queryByText('Destek adımlarını aç')).toBeNull();
});
