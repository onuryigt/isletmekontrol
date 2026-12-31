import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ACCOUNT_ID, type FakeRequest, ownerAccess, signedInRoutes, staffAccess } from '../test/fakeApi';
import { renderApp } from '../test/render';
import { notificationTarget } from './NotificationBell';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

const items = [
  { id: 'n1', kind: 'LEAVE_REQUESTED', title: 'Mehmet izin istedi', body: '12–14 Aralık', link: null, entityType: 'LEAVE', entityId: 'l1', read: false, createdAt: '2026-12-10T09:00:00Z' },
  { id: 'n2', kind: 'TASK_ASSIGNED', title: 'Yeni görev: Kasa sayımı', body: null, link: null, entityType: 'TASK', entityId: 't1', read: true, createdAt: '2026-12-09T09:00:00Z' },
];

describe('bildirimler', () => {
  it('bildirim türüne göre doğru ekranı açar', () => {
    expect(notificationTarget({ kind: 'LEAVE_REQUESTED', entityType: 'LEAVE' }, 'panel')).toBe('/panel/izinler');
    // Şikâyet ve memnun kalmayan misafir haberi ilgili kaydı açar; tanınmayan bağlantı yalnız listeyi.
    const uuid = 'aaaaaaaa-0000-4000-8000-000000000001';
    const to = (link: string | null, variant: 'panel' | 'staff' = 'panel') => notificationTarget({ kind: 'POS_COMPLAINT_GUEST', entityType: 'POS_TICKET', link }, variant);
    for (const link of [`/panel/satis-ekrani/sikayetler?tab=ESCALATED&id=${uuid}`, `/panel/satis-ekrani/sikayetler?sube=${uuid}&id=${uuid}`, `/panel/satis-ekrani/paket/rapor?sube=${uuid}`]) expect(to(link)).toBe(link);
    expect(to('https://kotu.example/panel/satis-ekrani/sikayetler')).toBe('/panel/satis-ekrani/sikayetler');
    expect(to(null)).toBe('/panel/satis-ekrani/sikayetler');
    expect(to(`/panel/satis-ekrani/paket/rapor?sube=${uuid}`, 'staff')).toBeNull();
    expect(notificationTarget({ kind: 'ACCESS_REQUEST', entityType: 'MEMBER', entityId: 'aaaaaaaa-0000-4000-8000-000000000001' }, 'panel')).toBe(
      '/panel/kisiler/aaaaaaaa-0000-4000-8000-000000000001',
    );
    expect(notificationTarget({ kind: 'ACCESS_REQUEST', entityType: 'MEMBER' }, 'staff')).toBeNull();
    expect(notificationTarget({ kind: 'LEAVE_APPROVED', entityType: 'LEAVE' }, 'panel')).toBe('/m/izin');
    expect(notificationTarget({ kind: 'SHIFT_CHANGED', entityType: 'SHIFT' }, 'staff')).toBe('/m/vardiya');
    expect(notificationTarget({ kind: 'SHIFT_REQUEST_OFFERED', entityType: 'SHIFT_REQUEST' }, 'staff')).toBe('/m/vardiya');
    expect(notificationTarget({ kind: 'SHIFT_REQUEST_PENDING', entityType: 'SHIFT_REQUEST' }, 'panel')).toBe('/panel/vardiya-talepleri');
    expect(notificationTarget({ kind: 'SHIFT_REQUEST_PENDING', entityType: 'SHIFT_REQUEST', entityId: 'r 1' }, 'panel')).toBe('/panel/vardiya-talepleri?id=r%201');
    expect(notificationTarget({ kind: 'SHIFT_REQUEST_APPROVED', entityType: 'SHIFT_REQUEST', entityId: 'r1' }, 'panel')).toBe('/m/vardiya?talep=r1');
    expect(notificationTarget({ kind: 'SHIFT_REQUEST_OFFERED', entityType: 'SHIFT_REQUEST', entityId: 'r1' }, 'staff')).toBe('/m/vardiya?talep=r1');
    expect(notificationTarget({ kind: 'SHIFT_REQUEST_PENDING', entityType: 'SHIFT_REQUEST' }, 'staff')).toBeNull();
    expect(notificationTarget({ kind: 'SHIFT_REQUEST_EXPIRED', entityType: 'SHIFT_REQUEST', entityId: 'r1' }, 'staff')).toBe('/m/vardiya?talep=r1');
    expect(notificationTarget({ kind: 'SHIFT_REQUEST_EXPIRED_MANAGER', entityType: 'SHIFT_REQUEST', entityId: 'r1' }, 'panel')).toBe('/panel/vardiya-talepleri?id=r1');
    expect(notificationTarget({ kind: 'TASK_COMPLETED', entityType: 'TASK' }, 'staff')).toBeNull();
    // Açık vardiyalar (25. aşama)
    expect(notificationTarget({ kind: 'SHIFT_OPEN_POSTED', entityType: 'OPEN_SHIFT', entityId: 'o1' }, 'staff')).toBe('/m/acik-vardiyalar?id=o1');
    expect(notificationTarget({ kind: 'COUNT_VARIANCE', entityType: 'COUNT_SESSION', entityId: 's1' }, 'panel')).toBe('/panel/sayim?sayim=s1');
    expect(notificationTarget({ kind: 'COUNT_VARIANCE', entityType: 'COUNT_SESSION', entityId: 's1' }, 'staff')).toBeNull();
    expect(notificationTarget({ kind: 'SHIFT_OPEN_POSTED', entityType: 'OPEN_SHIFT', entityId: 'o1' }, 'panel')).toBe('/m/acik-vardiyalar?id=o1');
    expect(notificationTarget({ kind: 'SHIFT_OPEN_NOT_SELECTED', entityType: 'OPEN_SHIFT', entityId: 'o 2' }, 'staff')).toBe('/m/acik-vardiyalar?id=o%202');
    expect(notificationTarget({ kind: 'SHIFT_OPEN_CANCELLED', entityType: 'OPEN_SHIFT', entityId: 'o3' }, 'staff')).toBe('/m/acik-vardiyalar?id=o3');
    expect(notificationTarget({ kind: 'SHIFT_OPEN_CANCELLED', entityType: 'OPEN_SHIFT' }, 'staff')).toBe('/m/acik-vardiyalar');
    expect(notificationTarget({ kind: 'SHIFT_OPEN_SELECTED', entityType: 'SHIFT', entityId: 's1' }, 'staff')).toBe('/m/vardiya');
    expect(notificationTarget({ kind: 'SHIFT_OPEN_APPLIED', entityType: 'OPEN_SHIFT', entityId: 'o1' }, 'panel')).toBe('/panel/acik-vardiyalar?id=o1');
    expect(notificationTarget({ kind: 'SHIFT_OPEN_APPLIED', entityType: 'OPEN_SHIFT', entityId: 'o1' }, 'staff')).toBeNull();
    expect(notificationTarget({ kind: 'ACCOUNT_CLOSING', entityType: 'ACCOUNT' }, 'panel')).toBe('/panel/gizlilik');
    const target = { kind: 'SALES_TARGET_MISSED', entityType: 'BRANCH', link: '/panel?gun=2026-12-10&sube=33333333-3333-4333-8333-333333333333' };
    expect(notificationTarget(target, 'panel')).toBe(target.link);
    expect(notificationTarget(target, 'staff')).toBeNull();
    expect(notificationTarget({ ...target, link: 'https://kotu.example/panel' }, 'panel')).toBe('/panel');
    expect(notificationTarget({ ...target, link: null }, 'panel')).toBe('/panel');
    expect(notificationTarget({ ...target, kind: 'SALES_NO_ACTIVITY' }, 'panel')).toBe(target.link);
    expect(notificationTarget({ ...target, kind: 'SALES_BEHIND_TARGET' }, 'staff')).toBeNull();
  });

  it('şüpheli işlem bildirimi Fişler sayfasını açar (37. aşama)', () => {
    const branchId = '33333333-3333-4333-8333-333333333333';
    const saleId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    const single = { kind: 'SALES_SUSPICIOUS', entityType: 'SALE', entityId: saleId, link: `/panel/fisler?sekme=supheli&sube=${branchId}&fis=${saleId}` };
    const batch = { kind: 'SALES_SUSPICIOUS', entityType: 'BRANCH', entityId: branchId, link: `/panel/fisler?sekme=supheli&sube=${branchId}` };
    expect(notificationTarget(single, 'panel')).toBe(single.link);
    expect(notificationTarget(batch, 'panel')).toBe(batch.link);
    // Personel ekranında karşılığı yok.
    expect(notificationTarget(single, 'staff')).toBeNull();
    // Bağlantı yoksa ya da başka yeri gösteriyorsa kayıttan kurulur.
    expect(notificationTarget({ ...single, link: null }, 'panel')).toBe(`/panel/fisler?sekme=supheli&fis=${saleId}`);
    expect(notificationTarget({ ...batch, link: 'https://kotu.example/panel/fisler' }, 'panel')).toBe(`/panel/fisler?sekme=supheli&sube=${branchId}`);
    expect(notificationTarget({ ...single, link: '/panel/fisler/../gizlilik' }, 'panel')).toBe(`/panel/fisler?sekme=supheli&fis=${saleId}`);
    expect(notificationTarget({ ...single, link: null, entityId: '../x?y=1' }, 'panel')).toBe('/panel/fisler?sekme=supheli');
    expect(notificationTarget({ kind: 'SALES_SUSPICIOUS', entityType: null }, 'panel')).toBe('/panel/fisler?sekme=supheli');
    // Öbür satış uyarıları eskisi gibi genel bakışa gider.
    expect(notificationTarget({ ...batch, kind: 'SALES_NO_ACTIVITY' }, 'panel')).toBe('/panel');
  });

  it('panelde okunmamış sayısını gösterir, dokununca okundu sayar ve ilgili ekrana gider', async () => {
    const { api } = renderApp('/panel', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /notifications/unread-count': { unread: 1 },
        'GET /notifications': { unread: 1, items },
        'POST /notifications/n1/read': { id: 'n1', read: true },
        'GET /leaves': [],
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Bildirimler, 1 okunmamış' }));
    const list = await screen.findByRole('list', { name: 'Bildirim listesi' });
    expect(within(list).getByText('Kasa sayımı', { exact: false })).toBeInTheDocument();
    await userEvent.click(within(list).getByText('Mehmet izin istedi'));
    await waitFor(() => expect(api.find('POST', '/notifications/n1/read')).toHaveLength(1));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/panel/izinler'));
  });

  it('tümünü okundu sayar', async () => {
    const { api } = renderApp('/m', {
      ...signedIn,
      routes: {
        ...signedInRoutes(staffAccess()),
        'GET /notifications/unread-count': { unread: 1 },
        'GET /notifications': { unread: 1, items },
        'POST /notifications/read-all': { updated: 1 },
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Bildirimler, 1 okunmamış' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Tümünü okundu say' }));
    await waitFor(() => expect(api.find('POST', '/notifications/read-all')).toHaveLength(1));
  });

  it('zilde yalnız okunmamışlar süzülür, eskiden yeniye sıralanır; satır açmadan okundu sayılır, onayla silinir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /notifications/unread-count': { unread: 1 },
        'GET /notifications': (r: FakeRequest) => (r.query.get('state') === 'UNREAD' ? { unread: 0, items: [] } : { unread: 1, items }),
        'POST /notifications/n1/read': { id: 'n1', read: true },
        'DELETE /notifications/n2': {},
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Bildirimler, 1 okunmamış' }));
    const list = within(await screen.findByRole('list', { name: 'Bildirim listesi' }));
    const query = () => Object.fromEntries(api.find('GET', '/notifications').at(-1)!.query);
    expect(query()).toEqual({ limit: '50' });

    // Okunmuş satırda düğme yoktur; basılınca sayfa değişmez, liste açık kalır.
    expect(list.queryByRole('button', { name: 'Okundu say: Yeni görev: Kasa sayımı' })).toBeNull();
    await user.click(list.getByRole('button', { name: 'Okundu say: Mehmet izin istedi' }));
    await waitFor(() => expect(api.find('POST', '/notifications/n1/read')).toHaveLength(1));
    expect(screen.getByTestId('location')).toHaveTextContent('/panel');
    expect(screen.getByTestId('location')).not.toHaveTextContent('/panel/izinler');

    await user.click(list.getByRole('button', { name: 'Sil: Yeni görev: Kasa sayımı' }));
    const confirm = within(await screen.findByRole('dialog', { name: 'Bildirim silinsin mi?' }));
    expect(api.find('DELETE', '/notifications/n2')).toHaveLength(0);
    await user.click(confirm.getByRole('button', { name: 'Sil' }));
    await waitFor(() => expect(api.find('DELETE', '/notifications/n2')).toHaveLength(1));

    await user.click(await screen.findByRole('button', { name: 'Sıra: önce yeni' }));
    await waitFor(() => expect(query()).toEqual({ limit: '50', order: 'asc' }));
    expect(screen.getByRole('button', { name: 'Sıra: önce eski' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Okunmamış' }));
    expect(await screen.findByText('Okunmamış bildirim yok')).toBeInTheDocument();
    expect(query()).toEqual({ limit: '50', order: 'asc', state: 'UNREAD' });
  });

  it('bildirim ayarlarını değiştirir', async () => {
    const prefs = {
      devices: 0,
      pushEnabled: true,
      emailEnabled: false,
      quietHours: { enabled: false, start: '22:00', end: '08:00', timeZone: 'Europe/Istanbul', mode: 'DIGEST' },
      categories: [
        { code: 'SALES', label: 'Satış ve ciro', description: 'Hedef ve gün içi uyarılar.', locked: false, inApp: true, push: true, email: false },
        { code: 'ACCOUNT', label: 'Hesap', description: 'Abonelik ve güvenlik.', locked: true, inApp: true, push: true, email: true },
      ],
    };
    const { api } = renderApp('/panel', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /notifications': { unread: 0, items: [] },
        'GET /notifications/preferences': prefs,
        'PUT /notifications/preferences': prefs,
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Bildirimler' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Bildirim ayarları' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/mobil uygulamaya giriş yapıp/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Hesap: telefonda')).toBeDisabled();
    expect(within(dialog).getByText(/E-posta bildirimleri bu sunucuda henüz açılmadı/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByLabelText('Satış ve ciro: telefonda'));
    await userEvent.click(within(dialog).getByLabelText('Satış ve ciro: e-postada'));
    await userEvent.click(within(dialog).getByLabelText('Sessiz saatler'));
    expect(within(dialog).getByText(/22:00 – 08:00 \(ertesi gün\) arasında/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByLabelText('Hiç gönderilmesin'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/notifications/preferences')).toHaveLength(1));
    expect(api.find('PUT', '/notifications/preferences')[0].body).toEqual({
      categories: [{ code: 'SALES', inApp: true, push: false, email: true }],
      quietHours: { enabled: true, start: '22:00', end: '08:00', timeZone: 'Europe/Istanbul', mode: 'SKIP' },
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('ayarlarda sessize alınan türleri listeler ve sessizi kaldırır', async () => {
    const base = {
      devices: 1,
      pushEnabled: true,
      emailEnabled: true,
      quietHours: { enabled: false, start: '22:00', end: '08:00', timeZone: 'Europe/Istanbul', mode: 'DIGEST' },
      categories: [],
    };
    const { api } = renderApp('/panel', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /notifications': { unread: 0, items: [] },
        'GET /notifications/preferences': {
          ...base,
          mutedKinds: [
            { kind: 'TASK_ASSIGNED', until: null, sample: 'Size görev verildi' },
            { kind: 'SHIFT_CHANGED', until: '2026-12-27T09:00:00Z', sample: null },
          ],
        },
        'POST /notifications/unmute-kind': { ...base, mutedKinds: [{ kind: 'SHIFT_CHANGED', until: '2026-12-27T09:00:00Z', sample: null }] },
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Bildirimler' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Bildirim ayarları' }));
    const dialog = await screen.findByRole('dialog');
    const list = await within(dialog).findByRole('list', { name: 'Sessize alınan bildirim türleri' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(within(list).getByText('Süresiz sessiz')).toBeInTheDocument();
    expect(within(list).getByText(/tarihine kadar sessiz/)).toBeInTheDocument();
    await userEvent.click(within(list).getByRole('button', { name: 'Sessizi kaldır: Size görev verildi' }));
    await waitFor(() => expect(api.find('POST', '/notifications/unmute-kind')[0]?.body).toEqual({ kind: 'TASK_ASSIGNED' }));
    await waitFor(() => expect(within(dialog).queryByText('Size görev verildi')).not.toBeInTheDocument());
  });
});
