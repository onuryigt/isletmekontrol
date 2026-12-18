import { fireEvent, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { accountSummary, ownerAccess, user } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { PLATFORM_SESSION_KEY } from './platformApi';

afterEach(() => sessionStorage.clear());
it('destek e-postası için bozuk kayıt kurtarma, onay ve kayıttan sonra maskeleme', async () => {
  const url = '/platform/support-mail-settings';
  const key = 'Random9_'.repeat(5);
  const settings = { revision: 3, unreadable: true, managed: true, teamEmail: '', replyAddress: '', driver: 'none', secretConfigured: false };
  const next = { revision: 4, managed: true, teamEmail: 'ekip@firma.test', replyAddress: 'destek@firma.test', driver: 'webhook', secretConfigured: true };
  const channel = { revision: 1, source: 'panel', driver: 'none', configured: false, from: '', replyTo: '', user: '', secretSet: false, notifications: false };
  sessionStorage.setItem(PLATFORM_SESSION_KEY, JSON.stringify({ token: 'psess', expiresAt: new Date(Date.now() + 60000).toISOString() }));
  const { api } = renderApp('/yonetim/iletisim', { token: 'tok', routes: {
    'GET /me': { user, accounts: [accountSummary(ownerAccess())] },
    'GET /platform/me': { isPlatformAdmin: true, role: 'ADMIN', twoFactorEnabled: true, sessionMinutes: 120 },
    'GET /platform/channels': { mail: channel, sms: channel },
    ['GET ' + url]: settings, ['PUT ' + url]: next,
  } });
  const area = within(await screen.findByRole('region', { name: 'Destek postası' }));
  await area.findByText(/Kayıtlı ayarlar çözülemedi/);
  fireEvent.change(await area.findByLabelText('Ekip e-postası'), { target: { value: next.teamEmail } });
  fireEvent.click(area.getByLabelText('E-postayla gelen yanıtı destek talebine ekle'));
  fireEvent.change(area.getByLabelText('Yanıt adresi'), { target: { value: next.replyAddress } });
  fireEvent.change(area.getByLabelText('Destek postası değişiklik nedeni'), { target: { value: 'Ekip adresini güncelle' } });
  const review = area.getByText('Destek postasını gözden geçir');
  expect(review).toBeDisabled();
  fireEvent.change(area.getByLabelText('Gelen posta anahtarı'), { target: { value: key } });
  fireEvent.click(review);
  expect(api.find('PUT', url)).toHaveLength(0);
  const modal = await screen.findByRole('dialog');
  expect(modal).not.toHaveTextContent(key);
  fireEvent.click(within(modal).getByText('Onayla ve kaydet'));
  await screen.findByText('Destek postası güncellendi.');
  expect(area.queryByText(/Kayıtlı ayarlar çözülemedi/)).toBeNull();
  expect(api.find('PUT', url)[0].body).toEqual({
    revision: 3, teamEmail: next.teamEmail, driver: 'webhook', replyAddress: next.replyAddress, secret: key, reason: 'Ekip adresini güncelle',
  });
  expect(area.getByLabelText('Gelen posta anahtarı')).toHaveValue('');
});
