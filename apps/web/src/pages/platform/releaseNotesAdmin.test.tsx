/** 51. aşama: yönetim panelinde yenilik notları. */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { accountSummary, type FakeRequest, ownerAccess, reply, type Route, user } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { PLATFORM_SESSION_KEY } from './platformApi';

const future = (min: number) => new Date(Date.now() + min * 60_000).toISOString();

const draft = {
  id: 'rn1', slug: 'yeni-ozellik', title: 'Yeni özellik', summary: 'Kısa özet', body: 'Metin', kind: 'NEW', kindLabel: 'Yeni', scope: 'PANEL', scopeLabel: 'Panel',
  relatedPath: null, moduleKey: null, permission: null, breaking: false, effectiveAt: null, publishedAt: null, notifiedAt: null, notify: true,
  createdByName: 'Destek', archivedAt: null, updatedAt: '2026-12-10T09:00:00Z', state: 'DRAFT',
};

function routes(role: 'ADMIN' | 'SUPPORT', extra: Record<string, Route> = {}): Record<string, Route> {
  return {
    'GET /me': { user, accounts: [accountSummary(ownerAccess())] },
    'GET /platform/me': { isPlatformAdmin: true, role, twoFactorEnabled: true, sessionMinutes: 120 },
    'GET /platform/release-notes': { items: [draft], totals: { DRAFT: 1, SCHEDULED: 0, PUBLISHED: 0, ARCHIVED: 0 } },
    ...extra,
  };
}

beforeEach(() => sessionStorage.setItem(PLATFORM_SESSION_KEY, JSON.stringify({ token: 'psess', expiresAt: future(60) })));
afterEach(() => sessionStorage.clear());

describe('yönetim: yenilik notları', () => {
  it('kapak not kaydedildikten sonra yüklenir; yükleme düşerse not ikinci kez açılmaz', async () => {
    const userE = userEvent.setup();
    let tries = 0;
    const { api } = renderApp('/yonetim/yenilikler', {
      token: 'tok',
      routes: routes('ADMIN', {
        'POST /platform/release-notes': { ...draft, id: 'rn9' }, 'PUT /platform/release-notes/rn9': { ...draft, id: 'rn9' },
        'POST /platform/release-notes/rn9/cover': () => (++tries === 1 ? reply(503, { message: 'Sistem şu an yoğun.' }) : { ...draft, id: 'rn9', coverUrl: '/api/release-notes/covers/x.webp' }),
      }),
    });
    await userE.click(await screen.findByRole('button', { name: 'Yeni not yaz' }));
    const dialog = await screen.findByRole('dialog');
    await userE.type(within(dialog).getByLabelText(/^Başlık/), 'Kapaklı');
    await userE.type(within(dialog).getByLabelText(/^Özet/), 'Özet');
    await userE.type(within(dialog).getByLabelText(/^Metin/), 'Metin');
    await userE.upload(within(dialog).getByLabelText('Kapak görseli seç'), new File(['x'], 'kapak.png', { type: 'image/png' }));
    expect(within(dialog).getByText('kapak.png')).toBeInTheDocument();
    await userE.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    expect(await within(dialog).findByText('Sistem şu an yoğun.')).toBeInTheDocument();
    await userE.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`)).toEqual([
      'POST /platform/release-notes', 'POST /platform/release-notes/rn9/cover', 'PUT /platform/release-notes/rn9', 'POST /platform/release-notes/rn9/cover',
    ]);
  });

  it('yönetici notu yayınlar; istek yönetici oturumu başlığıyla gider', async () => {
    const userE = userEvent.setup();
    const { api } = renderApp('/yonetim/yenilikler', {
      token: 'tok',
      routes: routes('ADMIN', { 'POST /platform/release-notes/rn1/publish': { ...draft, state: 'PUBLISHED', publishedAt: '2026-12-16T09:00:00Z', notifiedAccounts: 3 } }),
    });
    const table = await screen.findByRole('table', { name: 'Yenilik notları' });
    const row = within(table).getByText('Yeni özellik').closest('tr')!;
    expect(within(row).getByText('Taslak')).toBeInTheDocument();
    await userE.click(within(row).getByRole('button', { name: 'Yayınla' }));
    const dialog = await screen.findByRole('dialog');
    await userE.click(within(dialog).getByRole('button', { name: 'Yayınla' }));
    expect(await within(dialog).findByText(/3 hesaba bildirim gönderildi/)).toBeInTheDocument();
    const call = api.find('POST', '/platform/release-notes/rn1/publish')[0]!;
    expect(call.headers['X-Platform-Session']).toBe('psess');
    expect(call.body).toEqual({});
  });

  it('yönetici yeni not yazar, uyumsuz değişiklikte yürürlük tarihi zorunludur', async () => {
    const userE = userEvent.setup();
    const created: FakeRequest[] = [];
    renderApp('/yonetim/yenilikler', {
      token: 'tok',
      routes: routes('ADMIN', {
        'POST /platform/release-notes': (req: FakeRequest) => {
          created.push(req);
          return { ...draft, id: 'rn2', title: req.body.title };
        },
      }),
    });
    await screen.findByRole('table', { name: 'Yenilik notları' });
    await userE.click(screen.getByRole('button', { name: 'Yeni not yaz' }));
    const dialog = await screen.findByRole('dialog', { name: 'Yeni yenilik notu' });
    const save = within(dialog).getByRole('button', { name: 'Kaydet' });
    await userE.type(within(dialog).getByRole('textbox', { name: 'Başlık' }), 'Satış uçu değişiyor');
    await userE.type(within(dialog).getByRole('textbox', { name: 'Özet' }), 'Tutar alanı kuruş olacak');
    await userE.type(within(dialog).getByRole('textbox', { name: 'Metin' }), 'Ayrıntılar');
    expect(save).toBeEnabled();
    await userE.click(within(dialog).getByRole('checkbox', { name: 'Uyumsuz API değişikliği' }));
    expect(save).toBeDisabled();
    await userE.type(within(dialog).getByLabelText(/Yürürlük tarihi/), '2027-02-01');
    expect(save).toBeEnabled();
    await userE.click(save);
    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0]!.body).toMatchObject({ title: 'Satış uçu değişiyor', breaking: true, effectiveAt: '2027-02-01' });
  });

  it('ana sayfada gösterilecek duyurunun son anı kaydedilir; boş bırakılınca gösterilmez', async () => {
    const userE = userEvent.setup();
    const saved: FakeRequest[] = [];
    renderApp('/yonetim/yenilikler', { token: 'tok', routes: routes('ADMIN', { 'PUT /platform/release-notes/rn1': (req: FakeRequest) => { saved.push(req); return draft; } }) });
    await userE.click(await screen.findByRole('button', { name: 'Düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Yeniliği düzenle' });
    fireEvent.change(within(dialog).getByLabelText(/Ana sayfada şu ana kadar göster/), { target: { value: '2027-02-01T10:30' } });
    await userE.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]!.body.homeUntil).toBe(new Date('2027-02-01T10:30').toISOString());
  });

  it('duyuru bandı: türü seçilince bitişi zorunlu olur, ikisi birlikte gider', async () => {
    const userE = userEvent.setup();
    const saved: FakeRequest[] = [];
    renderApp('/yonetim/yenilikler', { token: 'tok', routes: routes('ADMIN', { 'PUT /platform/release-notes/rn1': (req: FakeRequest) => { saved.push(req); return draft; } }) });
    await userE.click(await screen.findByRole('button', { name: 'Düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Yeniliği düzenle' });
    const save = within(dialog).getByRole('button', { name: 'Kaydet' });
    expect(within(dialog).queryByLabelText(/Bandın bitişi/)).toBeNull();
    await userE.click(within(dialog).getByRole('combobox', { name: 'Üstte duyuru bandı' }));
    await userE.click(await screen.findByRole('option', { name: 'Uyarı' }));
    expect(save).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText(/Bandın bitişi/), { target: { value: '2027-02-01T10:30' } });
    await userE.click(save);
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]!.body).toMatchObject({ banner: 'WARNING', bannerUntil: new Date('2027-02-01T10:30').toISOString() });
  });
});
