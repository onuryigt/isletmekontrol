import { fireEvent, screen, waitFor, within } from '@testing-library/react-native';

import { AnnouncementScreen } from '../src/screens/AnnouncementScreen';
import { AnnouncementsScreen } from '../src/screens/AnnouncementsScreen';
import { HomeScreen } from '../src/screens/HomeScreen';
import { access, fakeFetch, me, renderWithSession, seedSession } from '../test/helpers';

const router = () => require('expo-router').__router as { push: jest.Mock };

const ANN = 'aaaaaaaa-0000-4000-8000-000000000001';
const item = (over: object = {}) => ({
  id: ANN,
  title: 'Yeni menü pazartesi başlıyor',
  body: 'Pazartesiden itibaren kahvaltı menüsü değişiyor.',
  hasImage: false,
  sentAt: '2027-01-20T09:00:00Z',
  createdByName: 'Ayşe Yılmaz',
  read: false,
  readAt: null,
  ...over,
});

describe('duyurular (42. aşama)', () => {
  it('ana ekranda okunmamış duyuru sayısı görünür ve listeyi açar', async () => {
    await seedSession();
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access({ TASK_VIEW: 'OWN' }),
      'GET /notifications/unread-count': { unread: 0 },
      'GET /auth/phone/config': { required: false },
      'GET /announcements/my': { unread: 1, items: [item()] },
    });
    await renderWithSession(<HomeScreen />, f.impl);
    await fireEvent.press(await screen.findByLabelText('Duyurular, 1 okunmamış'));
    expect(screen.getByText('1 okunmamış duyuru var.')).toBeTruthy();
    expect(router().push).toHaveBeenCalledWith('/duyurular');
  });

  it('liste okunmamışları ayırır; satır duyuruyu açar', async () => {
    await seedSession();
    const f = fakeFetch({ 'GET /announcements/my': { unread: 1, items: [item(), item({ id: 'b', title: 'Eski duyuru', read: true })] } });
    await renderWithSession(<AnnouncementsScreen />, f.impl);
    const unread = await screen.findByLabelText('Okunmamış duyurular');
    expect(within(unread).getByText('Okunmamış (1)')).toBeTruthy();
    expect(within(screen.getByLabelText('Okunan duyurular')).getByText('Eski duyuru')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Yeni menü pazartesi başlıyor: okunmadı'));
    expect(router().push).toHaveBeenCalledWith(`/duyuru?id=${ANN}`);
  });

  it('açılan duyuru bir kez okundu olarak işaretlenir', async () => {
    await seedSession();
    let read = false;
    const f = fakeFetch({
      [`GET /announcements/my/${ANN}`]: () => ({ body: item({ read }) }),
      [`POST /announcements/my/${ANN}/read`]: () => {
        read = true;
        return { body: { ok: true } };
      },
    });
    await renderWithSession(<AnnouncementScreen id={ANN} />, f.impl);
    expect(await screen.findByText('Pazartesiden itibaren kahvaltı menüsü değişiyor.')).toBeTruthy();
    await waitFor(() => expect(f.calls.filter((c) => c.method === 'POST' && c.path === `/announcements/my/${ANN}/read`)).toHaveLength(1));
    expect(await screen.findByText('Okundu olarak işaretlendi; yöneticiniz duyuruyu okuduğunuzu görür.')).toBeTruthy();
  });

  it('boş listede ne olacağını anlatır', async () => {
    await seedSession();
    const f = fakeFetch({ 'GET /announcements/my': { unread: 0, items: [] } });
    await renderWithSession(<AnnouncementsScreen />, f.impl);
    expect(await screen.findByText('Henüz duyuru yok')).toBeTruthy();
  });
});
