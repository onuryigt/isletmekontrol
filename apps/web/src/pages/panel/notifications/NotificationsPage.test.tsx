import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import type { NotificationItem } from '../../../api/types';
import { ACCOUNT_ID, ownerAccess, reply, signedInRoutes, type Route } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { deleteConfirmText } from './NotificationsPage';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const N1 = 'aaaaaaaa-0000-4000-8000-000000000001';
const N2 = 'aaaaaaaa-0000-4000-8000-000000000002';
const N3 = 'aaaaaaaa-0000-4000-8000-000000000003';

const item = (over: Partial<NotificationItem>): NotificationItem => ({
  id: N1,
  kind: 'TASK_COMPLETED',
  title: 'Görev tamamlandı',
  body: 'Vitrin temizliği bitti.',
  link: null,
  entityType: 'TASK',
  entityId: null,
  read: false,
  createdAt: '2026-12-20T09:00:00Z',
  ...over,
});

const ITEMS = [
  item({ id: N1, title: 'Görev tamamlandı', mutable: true }),
  item({ id: N2, title: 'İzin talebi', kind: 'LEAVE_REQUESTED', read: false, mutable: true }),
  item({ id: N3, title: 'Yeni kişi katıldı', kind: 'INVITATION_ACCEPTED', read: true, mutable: false }),
];

function mount(extra: Record<string, Route> = {}) {
  return renderApp('/panel/bildirimler', {
    ...signedIn,
    routes: {
      ...signedInRoutes(ownerAccess()),
      'GET /notifications': (req: { query: URLSearchParams }) =>
        req.query.get('unread') === 'true'
          ? { unread: 2, total: 3, items: ITEMS.filter((n) => !n.read) }
          : { unread: 2, total: 3, items: ITEMS },
      'POST /notifications/read-selected': { updated: 1 },
      'POST /notifications/read-all': { updated: 2 },
      'POST /notifications/delete': { deleted: 1, unread: 1 },
      [`DELETE /notifications/${N3}`]: { deleted: 1 },
      ...extra,
    },
  }).api;
}

const originalMatchMedia = window.matchMedia;
afterEach(() => {
  window.matchMedia = originalMatchMedia;
});

describe('bildirimler sayfası', () => {
  it('listeler; okunmamış süzgeci sunucuya gider ve adrese yazılır', async () => {
    const user = userEvent.setup();
    const api = mount();
    expect(await screen.findByRole('heading', { name: 'Bildirimler', level: 1 })).toBeInTheDocument();
    const list = await screen.findByRole('list', { name: 'Bildirim listesi' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByRole('tab', { name: 'Tümü (3)' })).toHaveAttribute('aria-selected', 'true');
    await user.click(screen.getByRole('tab', { name: 'Okunmamış (2)' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveAttribute('data-search', '?durum=okunmamis'));
    await waitFor(() => expect(api.calls.some((c) => c.path === '/notifications' && c.query.get('unread') === 'true')).toBe(true));
    await waitFor(() => expect(within(screen.getByRole('list', { name: 'Bildirim listesi' })).getAllByRole('listitem')).toHaveLength(2));
  });

  it('seçilenleri okundu sayar; okunmuş seçiliyse yalnız okunmamışlar gönderilir', async () => {
    const user = userEvent.setup();
    const api = mount();
    await user.click(await screen.findByRole('checkbox', { name: 'Seç: Görev tamamlandı' }));
    await user.click(screen.getByRole('checkbox', { name: 'Seç: Yeni kişi katıldı' }));
    expect(screen.getByText('2 seçili')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Okundu say' }));
    await waitFor(() => expect(api.find('POST', '/notifications/read-selected')).toHaveLength(1));
    expect(api.find('POST', '/notifications/read-selected')[0].body).toEqual({ ids: [N1] });
  });

  it('tümünü seçip onay penceresinden sonra siler; vazgeçince istek gitmez', async () => {
    const user = userEvent.setup();
    const api = mount();
    await user.click(await screen.findByRole('checkbox', { name: 'Görünen bildirimlerin tümünü seç' }));
    expect(screen.getByText('3 seçili')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Seçilenleri sil' }));
    let dialog = await screen.findByRole('dialog', { name: '3 bildirim silinsin mi?' });
    await user.click(within(dialog).getByRole('button', { name: 'Vazgeç' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.find('POST', '/notifications/delete')).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: 'Seçilenleri sil' }));
    dialog = await screen.findByRole('dialog', { name: '3 bildirim silinsin mi?' });
    await user.click(within(dialog).getByRole('button', { name: 'Sil' }));
    await waitFor(() => expect(api.find('POST', '/notifications/delete')).toHaveLength(1));
    expect(api.find('POST', '/notifications/delete')[0].body).toEqual({ ids: [N1, N2, N3] });
  });

  it('okunmuşların tümünü ve tek bildirimi siler; sunucu hatası pencerede görünür', async () => {
    const user = userEvent.setup();
    const api = mount({ [`DELETE /notifications/${N3}`]: reply(404, { message: 'Bildirim bulunamadı.' }) });
    await user.click(await screen.findByRole('button', { name: 'Okunmuşları sil' }));
    const dialog = await screen.findByRole('dialog', { name: 'Okunmuş bildirimler silinsin mi?' });
    await user.click(within(dialog).getByRole('button', { name: 'Sil' }));
    await waitFor(() => expect(api.find('POST', '/notifications/delete')).toHaveLength(1));
    expect(api.find('POST', '/notifications/delete')[0].body).toEqual({ scope: 'READ' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await user.click(screen.getByRole('button', { name: 'Sil: Yeni kişi katıldı' }));
    const one = await screen.findByRole('dialog', { name: 'Bildirim silinsin mi?' });
    await user.click(within(one).getByRole('button', { name: 'Sil' }));
    expect(await within(one).findByText('Bildirim bulunamadı.')).toBeInTheDocument();
    expect(api.find('DELETE', `/notifications/${N3}`)).toHaveLength(1);
  });

  it('"Tümünü okundu say" yüklenmemiş bildirimleri de sunucuda okutur; sayaç sıfırlanır', async () => {
    const user = userEvent.setup();
    let unread = 60;
    const page = () => Array.from({ length: 50 }, (_, i) => item({ id: `n${i}`, title: `Görev ${i}`, read: unread === 0 }));
    const api = mount({
      'GET /notifications': () => ({ unread, total: 60, items: page() }),
      'POST /notifications/read-all': () => { unread = 0; return { updated: 60 }; },
    });
    expect(await screen.findByRole('tab', { name: 'Okunmamış (60)' })).toBeInTheDocument();
    expect(within(await screen.findByRole('list', { name: 'Bildirim listesi' })).getAllByRole('listitem')).toHaveLength(50);
    await user.click(screen.getByRole('button', { name: 'Tümünü okundu say' }));
    expect(await screen.findByRole('tab', { name: 'Okunmamış (0)' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Tümünü okundu say' })).not.toBeInTheDocument();
    // Tek istek, satır kimliği göndermeden: yalnız yüklenen 50 değil hepsi.
    expect(api.find('POST', '/notifications/read-all')).toHaveLength(1);
    expect(api.find('POST', '/notifications/read-selected')).toHaveLength(0);
  });

  it('başlığa tıklayınca okundu sayar ve ilgili ekrana gider', async () => {
    const user = userEvent.setup();
    const api = mount({ [`POST /notifications/${N1}/read`]: { id: N1, read: true } });
    await user.click(await screen.findByRole('button', { name: 'Görev tamamlandı' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/panel/gorevler'));
    expect(api.find('POST', `/notifications/${N1}/read`)).toHaveLength(1);
  });

  it('boş durum', async () => {
    mount({ 'GET /notifications': { unread: 0, total: 0, items: [] } });
    expect(await screen.findByText('Henüz bildirim yok')).toBeInTheDocument();
  });

  it('hata durumunda uyarı gösterir', async () => {
    mount({ 'GET /notifications': reply(500, { message: 'Sunucu hatası' }) });
    expect(await screen.findByText('Sunucu hatası')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Bildirim listesi' })).toBeNull();
  });

  it('yüklenirken durum bildirir', async () => {
    mount({ 'GET /notifications': () => new Promise(() => undefined) });
    expect(await screen.findByRole('status', { name: 'Bildirimler yükleniyor' })).toBeInTheDocument();
  });

  it('dar ekranda kart düzeni', async () => {
    window.matchMedia = ((query: string) => ({
      matches: query.includes('max-width'),
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
    mount();
    expect(await screen.findAllByTestId('notification-card')).toHaveLength(3);
    expect(screen.queryByTestId('notification-row')).toBeNull();
  });

  it('zilin açılır listesinde "Tümünü gör" bu sayfaya götürür', async () => {
    const user = userEvent.setup();
    renderApp('/panel', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /notifications': { unread: 0, items: [] } } });
    const bells = await screen.findAllByRole('button', { name: 'Bildirimler' });
    await user.click(bells[0]);
    const link = await screen.findByRole('link', { name: 'Tümünü gör' });
    expect(link).toHaveAttribute('href', '/panel/bildirimler');
  });

  it('bildirimin türünü süreli sessize alır, geri alınabilir; hesap bildiriminde seçenek yok', async () => {
    const user = userEvent.setup();
    const prefs = { categories: [], devices: 0, pushEnabled: false, emailEnabled: false, quietHours: { enabled: false, start: '22:00', end: '08:00', timeZone: 'Europe/Istanbul', mode: 'DIGEST' } };
    const api = mount({
      'POST /notifications/mute-kind': { ...prefs, mutedKinds: [{ kind: 'TASK_COMPLETED', until: '2026-12-27T09:00:00Z', sample: 'Görev tamamlandı' }] },
      'POST /notifications/unmute-kind': { ...prefs, mutedKinds: [] },
    });
    expect(await screen.findByRole('button', { name: 'Bu türü sessize al: Görev tamamlandı' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Bu türü sessize al: Yeni kişi katıldı' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Bu türü sessize al: Görev tamamlandı' }));
    await user.click(await screen.findByRole('menuitem', { name: '1 hafta sessize al' }));
    await waitFor(() => expect(api.find('POST', '/notifications/mute-kind')).toHaveLength(1));
    expect(api.find('POST', '/notifications/mute-kind')[0].body).toEqual({ kind: 'TASK_COMPLETED', days: 7 });
    expect(await screen.findByText(/1 hafta boyunca gelmeyecek/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Geri al' }));
    await waitFor(() => expect(api.find('POST', '/notifications/unmute-kind')[0]?.body).toEqual({ kind: 'TASK_COMPLETED' }));
    await waitFor(() => expect(screen.queryByText(/1 hafta boyunca gelmeyecek/)).not.toBeInTheDocument());
  });

  const prefs = { categories: [{ code: 'TASKS', label: 'Görevler', push: true, email: false }, { code: 'LEAVES', label: 'İzinler', push: true, email: false }], devices: 0, pushEnabled: false, emailEnabled: false, quietHours: { enabled: false, start: '22:00', end: '08:00', timeZone: 'Europe/Istanbul', mode: 'DIGEST' } };
  const NEXT = { before: '2026-12-20T09:00:00.000Z', beforeId: N3 };
  const newServer = (seen: string[]): Record<string, Route> => ({
    'GET /notifications/preferences': prefs,
    'GET /notifications': (req: { query: URLSearchParams }) => {
      if (req.query.get('limit') === '50') seen.push(req.query.toString());
      return { unread: 2, total: 3, matching: 3, items: req.query.get('before') ? [] : ITEMS, next: req.query.get('before') ? null : NEXT };
    },
  });

  it('yeni sunucuda okunmuş ve tür süzgeci sunucuya gider; tür seçiliyken toplu düğmeler görünmez', async () => {
    const user = userEvent.setup();
    const seen: string[] = [];
    mount(newServer(seen));
    await user.click(await screen.findByRole('tab', { name: 'Okunmuş (1)' }));
    await waitFor(() => expect(seen).toContain('limit=50&state=READ'));
    expect(screen.getByRole('button', { name: 'Tümünü okundu say' })).toBeInTheDocument();
    await user.click(await screen.findByRole('combobox', { name: 'Tür' }));
    await user.click(await screen.findByRole('option', { name: 'Görevler' }));
    await user.click(screen.getByRole('option', { name: 'İzinler' }));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(seen).toContain('limit=50&state=READ&category=TASKS%2CLEAVES'));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Tümünü okundu say' })).not.toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /Okunmuşları sil/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Daha eski bildirimler' }));
    await waitFor(() => expect(seen.at(-1)).toContain(`beforeId=${N3}`));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Daha eski bildirimler' })).not.toBeInTheDocument());
  });

  it('okunmuş satır ve seçimdeki okunmuşlar yeniden okunmadı yapılır', async () => {
    const user = userEvent.setup();
    const api = mount({ ...newServer([]), [`POST /notifications/${N3}/unread`]: { updated: 1 } });
    await user.click(await screen.findByRole('button', { name: 'Okunmadı yap: Yeni kişi katıldı' }));
    await waitFor(() => expect(api.find('POST', `/notifications/${N3}/unread`)).toHaveLength(1));
    expect(screen.queryByRole('button', { name: 'Okunmadı yap: Görev tamamlandı' })).not.toBeInTheDocument();
  });

  it('eski sunucuda yeni süzgeçler ve okunmadı yapma görünmez', async () => {
    mount();
    await screen.findByText('Yeni kişi katıldı');
    expect(screen.queryByRole('tab', { name: /^Okunmuş/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Tür' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Okunmadı yap/ })).not.toBeInTheDocument();
  });

  it('onay metinleri', () => {
    expect(deleteConfirmText({ kind: 'read' }).title).toBe('Okunmuş bildirimler silinsin mi?');
    expect(deleteConfirmText({ kind: 'selected', ids: ['a', 'b'] }).title).toBe('2 bildirim silinsin mi?');
  });
});
