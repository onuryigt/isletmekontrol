/** Yönetici kişi kartından oturum kapatır ve telefon bağlar: docs/sozlesme/yonetici-oturum-yonetimi.md 1 ve 3. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { reply, ownerAccess } from '../../../test/fakeApi';
import { detailRoutes, ID, signedIn } from '../../../test/personnelFixtures';
import { renderApp } from '../../../test/render';

const access = () => ({ ...ownerAccess(), modules: { POS: false } }) as MyAccess;
const session = (id: string, label: string) => ({ id, device: { type: 'PHONE', browser: 'OTHER', os: 'ANDROID', label }, app: true, appVersion: '1.4.0', firstSeenAt: '2026-12-01T09:00:00Z', lastSeenAt: '2026-12-12T18:30:00Z' });
const PATH = `/members/${ID}`;
const open = (routes: Record<string, unknown>) => renderApp(`/panel/kisiler/${ID}?sekme=hesap`, { ...signedIn, routes: { ...detailRoutes(access()), ...routes } });

describe('kişi kartı: oturumlar ve telefona bağlama', () => {
  it('oturumlar listelenir; tek oturum ve hepsi onayla kapanır', async () => {
    const user = userEvent.setup();
    let items = [session('s1', 'Android telefon'), session('s2', 'Ofis bilgisayarı')];
    const { api } = open({
      [`GET ${PATH}/sessions`]: () => ({ items }),
      [`DELETE ${PATH}/sessions/s1`]: () => { items = [items[1]]; return { closed: 0 }; },
      [`POST ${PATH}/sessions/close-all`]: () => { items = []; return { closed: 1 }; },
    });
    const region = await screen.findByRole('region', { name: 'Açık oturumlar ve cihazlar' });
    const first = (await within(region).findByText('Android telefon')).closest('li')!;
    expect(within(first).getByText(/Uygulama 1\.4\.0/)).toBeInTheDocument();
    await user.click(within(first).getByRole('button', { name: 'Kapat' }));
    expect(api.find('DELETE', `${PATH}/sessions/s1`)).toHaveLength(0);
    await user.click(await screen.findByRole('button', { name: 'Oturumu kapat' }));
    // "0 oturum kapandı" hata değildir; liste yenilenir.
    expect(await within(region).findByText('Oturum kapatıldı.')).toBeInTheDocument();
    await waitFor(() => expect(within(region).queryByText('Android telefon')).not.toBeInTheDocument());
    await user.click(await within(region).findByRole('button', { name: 'Hepsini kapat' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Hepsini kapat' }));
    expect(await within(region).findByText('Bu hesapta açık oturumu yok.')).toBeInTheDocument();
  });

  it('yönetilemeyen kişide ve eski sunucuda iki bölüm de çizilmez', async () => {
    open({
      [`GET ${PATH}/sessions`]: () => reply(403, { code: 'MEMBER_WIDER_RIGHTS', message: 'x' }),
      [`GET ${PATH}/phone-link`]: () => reply(404, { message: 'Cannot GET' }),
    });
    await screen.findByRole('region', { name: 'Hesap ve rol' });
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Açık oturumlar ve cihazlar' })).not.toBeInTheDocument());
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Telefonunu bağla' })).not.toBeInTheDocument());
  });

  it('QR bir kez gösterilir; kullanılınca "bağlandı" yazar', async () => {
    const user = userEvent.setup();
    const link = { status: 'WAITING', createdAt: new Date().toISOString(), createdByName: 'Ayşe', expiresAt: new Date(Date.now() + 9e5).toISOString(), usedAt: null as string | null };
    let now: typeof link | null = null;
    open({
      [`GET ${PATH}/sessions`]: { items: [] },
      [`GET ${PATH}/phone-link`]: () => ({ mode: 'LOGIN', link: now }),
      [`POST ${PATH}/phone-link`]: () => { now = link; return { mode: 'LOGIN', ...link, token: 'a.b.c', url: 'https://x/m/baglan#a.b.c', qrSvg: '<svg/>' }; },
    });
    const region = await screen.findByRole('region', { name: 'Telefonunu bağla' });
    await user.click(await within(region).findByRole('button', { name: 'QR oluştur' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('img', { name: 'Telefonu bağlama QR kodu' })).toBeInTheDocument();
    now = { ...link, status: 'USED', usedAt: new Date().toISOString() };
    expect(await within(dialog).findByText('Telefon bağlandı.', {}, { timeout: 6000 })).toBeInTheDocument();
    expect(within(dialog).queryByRole('img')).not.toBeInTheDocument();
  }, 12_000);
});
