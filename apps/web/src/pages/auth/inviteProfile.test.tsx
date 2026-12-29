import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ACCOUNT_ID, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

describe('davette özlük bilgileri', () => {
  it('isteğe bağlıdır: doldurulmazsa gönderilmez, doldurulursa yalnızca girilen alanlar gider', async () => {
    const token = `${ACCOUNT_ID}.inv.secret`;
    const { api } = renderApp(`/davet#${token}`, {
      routes: {
        ...signedInRoutes(staffAccess()),
        'POST /invitations/preview': { accountName: 'Yılmaz Gıda', email: 'mehmet@ornek.com', roleName: 'Personel', expiresAt: '2026-12-18T00:00:00Z', hasUser: false },
        'POST /invitations/accept': { accessToken: 'davetli', accountId: ACCOUNT_ID },
      },
    });
    await userEvent.type(await screen.findByLabelText('Ad soyad'), 'Mehmet Kaya');
    await userEvent.type(screen.getByLabelText('Parola belirleyin'), 'parola-123');
    await userEvent.click(screen.getByRole('checkbox', { name: /Kullanım koşullarını/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /KVKK aydınlatma metnini/ }));
    expect(screen.queryByLabelText('Şehir')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('switch', { name: 'Özlük bilgilerimi şimdi gireyim (isteğe bağlı)' }));
    await userEvent.type(await screen.findByLabelText('Şehir'), 'İstanbul');
    await userEvent.type(screen.getByLabelText('Kimlik numarası'), '10000000146');
    await userEvent.click(screen.getByRole('button', { name: 'Katıl' }));
    await waitFor(() => expect(api.find('POST', '/invitations/accept')).toHaveLength(1));
    expect(api.find('POST', '/invitations/accept')[0].body).toMatchObject({ token, fullName: 'Mehmet Kaya', profile: { city: 'İstanbul', nationalId: '10000000146' } });
  });
});
