import { fireEvent, screen, waitFor, within } from '@testing-library/react-native';

import { docNote, parseBody, reachedEnd } from '../src/lib/ackDocuments';
import { routeForNotification } from '../src/lib/push';
import { DocumentScreen } from '../src/screens/DocumentScreen';
import { DocumentsScreen } from '../src/screens/DocumentsScreen';
import { HomeScreen } from '../src/screens/HomeScreen';
import { access, fakeFetch, me, renderWithSession, seedSession } from '../test/helpers';

const router = () => require('expo-router').__router as { push: jest.Mock };

const DOC = 'd0000000-0000-4000-8000-000000000001';
const V1 = 'd0000000-0000-4000-8000-0000000000a1';
const STATEMENT = 'Bu belgeyi baştan sona okudum, anladım ve içeriği hakkında bilgilendirildiğimi onaylıyorum.';
const LEGAL = 'Bu kayıt, uygulama içinde verilen bir okundu onayıdır. 5070 sayılı Elektronik İmza Kanunu kapsamında güvenli elektronik imza değildir ve ıslak imzanın yerini tutmaz.';

const row = (over: object = {}) => ({
  id: DOC,
  title: 'İş sözleşmesi eki',
  type: { id: 'CONTRACT', name: 'Sözleşme' },
  archived: false,
  inAudience: true,
  requiresConfirmation: true,
  state: 'PENDING',
  stateLabel: 'Bekliyor',
  dueDate: '2027-02-10',
  versionId: V1,
  versionNumber: 1,
  publishedAt: '2027-01-20T09:00:00Z',
  hasFile: false,
  updatedSinceConfirm: false,
  confirmation: null,
  canConfirm: true,
  ...over,
});

const detail = (over: object = {}) => ({
  ...row(),
  version: { id: V1, number: 1, title: 'İş sözleşmesi eki', body: '# Çalışma saatleri\nHaftalık çalışma süresi 45 saattir.\n\n- Mola 30 dakikadır', changeNote: null, publishedAt: '2027-01-20T09:00:00Z', file: null },
  openedAt: null,
  history: [],
  responses: [],
  canRespond: true,
  canReject: true,
  statement: STATEMENT,
  legalNote: LEGAL,
  ...over,
});

const layout = (y: number, height: number) => ({ nativeEvent: { layout: { x: 0, y, width: 360, height } } });
const scrollTo = (y: number, viewport = 600) => ({
  nativeEvent: { contentOffset: { x: 0, y }, layoutMeasurement: { width: 360, height: viewport }, contentSize: { width: 360, height: 2400 } },
});

describe('belge onayı yardımcıları', () => {
  it('metni başlık, madde ve paragrafa ayırır; HTML yorumlanmaz', () => {
    expect(parseBody('# Başlık\nİlk satır\nikinci satır\n\n- bir\n- iki\n<b>kalın</b>')).toEqual([
      { kind: 'heading', text: 'Başlık' },
      { kind: 'paragraph', text: 'İlk satır\nikinci satır' },
      { kind: 'list', items: ['bir', 'iki'] },
      { kind: 'paragraph', text: '<b>kalın</b>' },
    ]);
  });

  it('metnin sonu ancak ölçüler gelince ve sona yaklaşınca görülmüş sayılır', () => {
    expect(reachedEnd(0, 0, 500)).toBe(false);
    expect(reachedEnd(0, 600, null)).toBe(false);
    expect(reachedEnd(0, 600, 1800)).toBe(false);
    expect(reachedEnd(1100, 600, 1800)).toBe(false);
    expect(reachedEnd(1180, 600, 1800)).toBe(true);
    // Kısa belge ekrana sığar.
    expect(reachedEnd(0, 600, 400)).toBe(true);
  });

  it('liste satırının açıklaması duruma göre değişir', () => {
    expect(docNote(row() as never)).toMatch(/^Son onay günü: /);
    expect(docNote(row({ updatedSinceConfirm: true }) as never)).toMatch(/yeniden onaylamanız bekleniyor/);
    expect(docNote(row({ state: 'INFO', dueDate: null, requiresConfirmation: false, canConfirm: false }) as never)).toBe('Okumanız yeterli; onay istenmiyor.');
    expect(
      docNote(row({ state: 'CONFIRMED', canConfirm: false, confirmation: { recordNo: 'AB12CD34', versionNumber: 2, confirmedAt: '2027-01-21T09:00:00Z', contentHash: 'x' } }) as never),
    ).toMatch(/tarihinde onayladınız \(sürüm 2\)\.$/);
  });

  it('belge bildirimleri kişinin belgesini açar; yönetici bildirimleri listede kalır', () => {
    for (const kind of ['DOCACK_NEW', 'DOCACK_INFO', 'DOCACK_REMINDER', 'DOCACK_OVERDUE', 'DOCACK_ANSWERED']) {
      expect(routeForNotification(kind, DOC)).toBe(`/belge?id=${DOC}`);
      expect(routeForNotification(kind)).toBe('/belgelerim');
      expect(routeForNotification(kind, '../x')).toBe('/belgelerim');
    }
    for (const kind of ['DOCACK_QUESTION', 'DOCACK_REJECTED', 'DOCACK_OVERDUE_SUMMARY']) expect(routeForNotification(kind, DOC)).toBe('/bildirimler');
  });
});

describe('Belgelerim (telefon)', () => {
  it('ana ekranda bekleyen belge sayısıyla görünür ve listeyi açar', async () => {
    await seedSession();
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access({ TASK_VIEW: 'OWN' }),
      'GET /notifications/unread-count': { unread: 0 },
      'GET /auth/phone/config': { required: false },
      'GET /ack-documents/my': { documents: [row()], pendingCount: 1, overdueCount: 0 },
    });
    await renderWithSession(<HomeScreen />, f.impl);
    await fireEvent.press(await screen.findByLabelText('Belgelerim, 1 onay bekliyor'));
    expect(screen.getByText('1 belge onayınızı bekliyor.')).toBeTruthy();
    expect(router().push).toHaveBeenCalledWith('/belgelerim');
  });

  it('sunulan belge yoksa ana ekranda görünmez', async () => {
    await seedSession();
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access({ TASK_VIEW: 'OWN' }),
      'GET /notifications/unread-count': { unread: 0 },
      'GET /auth/phone/config': { required: false },
      'GET /ack-documents/my': { documents: [], pendingCount: 0, overdueCount: 0 },
    });
    await renderWithSession(<HomeScreen />, f.impl);
    expect(await screen.findByText('Görevlerim')).toBeTruthy();
    await waitFor(() => expect(f.calls.some((c) => c.path === '/ack-documents/my')).toBe(true));
    expect(screen.queryByText('Belgelerim')).toBeNull();
  });

  it('liste bekleyenleri ve onaylananları ayırır; satır belgeyi açar', async () => {
    await seedSession();
    const confirmed = row({
      id: 'd2',
      title: 'Hijyen talimatı',
      state: 'CONFIRMED',
      canConfirm: false,
      dueDate: null,
      versionNumber: 2,
      confirmation: { recordNo: 'AB12CD34', versionNumber: 2, confirmedAt: '2027-01-15T08:00:00Z', contentHash: 'x' },
    });
    const f = fakeFetch({ 'GET /ack-documents/my': { documents: [row({ state: 'OVERDUE', dueDate: '2027-01-10' }), confirmed], pendingCount: 1, overdueCount: 1 } });
    await renderWithSession(<DocumentsScreen />, f.impl);
    const waiting = await screen.findByLabelText('Onayınızı bekleyenler');
    expect(within(waiting).getByText('Onayınızı bekleyenler (1)')).toBeTruthy();
    expect(within(waiting).getByText('Süresi geçti')).toBeTruthy();
    const others = screen.getByLabelText('Diğer belgeler');
    expect(within(others).getByText('Hijyen talimatı')).toBeTruthy();
    expect(within(others).getByText('Onayladınız')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('İş sözleşmesi eki: Süresi geçti'));
    expect(router().push).toHaveBeenCalledWith(`/belge?id=${DOC}`);
  });

  it('boş listede ne olacağını anlatır', async () => {
    await seedSession();
    const f = fakeFetch({ 'GET /ack-documents/my': { documents: [], pendingCount: 0, overdueCount: 0 } });
    await renderWithSession(<DocumentsScreen />, f.impl);
    expect(await screen.findByText('Size sunulan bir belge yok')).toBeTruthy();
  });

  it('metnin sonu görülmeden onay açılmaz; parola ile onay verilir', async () => {
    await seedSession();
    let current = detail();
    const f = fakeFetch({
      [`GET /ack-documents/my/${DOC}`]: () => ({ body: current }),
      [`POST /ack-documents/my/${DOC}/open`]: { openedAt: '2027-01-21T09:00:00Z' },
      [`POST /ack-documents/my/${DOC}/confirm`]: (c) => {
        if ((c.body as { password: string }).password !== 'dogru-parola') return { status: 400, body: { code: 'WRONG_PASSWORD', message: 'Parola yanlış. Onay kaydedilmedi.' } };
        const confirmation = { recordNo: '66C4C681', versionNumber: 1, confirmedAt: '2027-01-21T09:05:00Z', contentHash: 'a3f5' };
        current = detail({ state: 'CONFIRMED', canConfirm: false, canReject: false, confirmation, history: [confirmation] });
        return { status: 201, body: confirmation };
      },
    });
    await renderWithSession(<DocumentScreen id={DOC} />, f.impl);
    expect(await screen.findByText('Çalışma saatleri')).toBeTruthy();
    expect(screen.getByText('Mola 30 dakikadır')).toBeTruthy();
    // Belgenin açıldığı sunucuya bildirilir.
    await waitFor(() => expect(f.calls.some((c) => c.method === 'POST' && c.path === `/ack-documents/my/${DOC}/open`)).toBe(true));
    expect(f.calls.find((c) => c.path === `/ack-documents/my/${DOC}/open`)!.body).toEqual({ versionId: V1 });

    const box = () => screen.getByRole('checkbox');
    const submit = () => screen.getByRole('button', { name: 'Okudum, onaylıyorum' });
    expect(box()).toBeDisabled();
    expect(submit()).toBeDisabled();
    expect(screen.getByText('Onaylayabilmek için metni sonuna kadar kaydırın.')).toBeTruthy();

    // Ölçüler: 600 yüksekliğinde ekran, 1800'de biten metin. Yarıya kaydırmak yetmez.
    const scroll = screen.getByTestId('ack-scroll');
    await fireEvent(scroll, 'layout', layout(0, 600));
    await fireEvent(screen.getByTestId('ack-body'), 'layout', layout(84, 1700));
    await fireEvent.scroll(scroll, scrollTo(500));
    expect(screen.getByRole('checkbox')).toBeDisabled();
    await fireEvent.scroll(scroll, scrollTo(1200));
    await waitFor(() => expect(screen.getByRole('checkbox')).toBeEnabled());
    expect(screen.queryByText('Onaylayabilmek için metni sonuna kadar kaydırın.')).toBeNull();

    // İşaret ve parola olmadan gönderilemez.
    expect(submit()).toBeDisabled();
    await fireEvent.press(screen.getByRole('checkbox'));
    expect(submit()).toBeDisabled();
    await fireEvent.changeText(screen.getByLabelText('Hesap parolanız'), 'yanlis-parola');
    await fireEvent.press(submit());
    expect(await screen.findByText('Parola yanlış. Onay kaydedilmedi.')).toBeTruthy();

    await fireEvent.changeText(screen.getByLabelText('Hesap parolanız'), 'dogru-parola');
    await fireEvent.press(submit());
    expect(await screen.findByText('Bu belgeyi onayladınız')).toBeTruthy();
    expect(screen.getByText(/Kayıt no 66C4C681/)).toBeTruthy();
    expect(screen.queryByText('Okudum, onaylıyorum')).toBeNull();
    const sent = f.calls.filter((c) => c.path === `/ack-documents/my/${DOC}/confirm`);
    expect(sent[sent.length - 1].body).toEqual({ versionId: V1, password: 'dogru-parola', accepted: true });
    // Hukuki çerçeve dürüstçe yazılır.
    expect(screen.getByText(LEGAL)).toBeTruthy();
  });

  it('ekrana sığan kısa belgede kaydırma gerekmez', async () => {
    await seedSession();
    const f = fakeFetch({
      [`GET /ack-documents/my/${DOC}`]: detail({ openedAt: '2027-01-21T09:00:00Z' }),
    });
    await renderWithSession(<DocumentScreen id={DOC} />, f.impl);
    await screen.findByText('Çalışma saatleri');
    await fireEvent(screen.getByTestId('ack-scroll'), 'layout', layout(0, 600));
    await fireEvent(screen.getByTestId('ack-body'), 'layout', layout(84, 240));
    await fireEvent.scroll(screen.getByTestId('ack-scroll'), scrollTo(0));
    await waitFor(() => expect(screen.getByRole('checkbox')).toBeEnabled());
    // Daha önce açılmış belgede açılış yeniden bildirilmez.
    expect(f.calls.some((c) => c.path === `/ack-documents/my/${DOC}/open`)).toBe(false);
  });

  it('PDF ekli belge telefonda onaylanamaz; web uygulamasına yönlendirir', async () => {
    await seedSession();
    const f = fakeFetch({
      [`GET /ack-documents/my/${DOC}`]: detail({
        hasFile: true,
        openedAt: '2027-01-21T09:00:00Z',
        version: { id: V1, number: 1, title: 'İş sözleşmesi eki', body: '', changeNote: null, publishedAt: '2027-01-20T09:00:00Z', file: { name: 'sozlesme.pdf', mime: 'application/pdf', size: 204800 } },
      }),
    });
    await renderWithSession(<DocumentScreen id={DOC} />, f.impl);
    expect(await screen.findByText(/PDF eki telefondaki uygulamada açılamıyor/)).toBeTruthy();
    expect(screen.getByText('Ek dosya · PDF · 200 KB')).toBeTruthy();
    expect(screen.queryByText('Okudum, onaylıyorum')).toBeNull();
  });

  it('resim ekli belgede resim açılmadan onay açılmaz', async () => {
    await seedSession();
    const f = fakeFetch({
      [`GET /ack-documents/my/${DOC}`]: detail({
        hasFile: true,
        openedAt: '2027-01-21T09:00:00Z',
        version: { id: V1, number: 1, title: 'Kat planı', body: '', changeNote: null, publishedAt: '2027-01-20T09:00:00Z', file: { name: 'plan.png', mime: 'image/png', size: 4096 } },
      }),
    });
    await renderWithSession(<DocumentScreen id={DOC} />, f.impl);
    expect(await screen.findByText('Onaylayabilmek için ek resmi açıp okuyun.')).toBeTruthy();
    expect(screen.getByRole('checkbox')).toBeDisabled();
    await fireEvent.press(screen.getByText('Resmi aç'));
    await waitFor(() => expect(screen.getByRole('checkbox')).toBeEnabled());
    expect(screen.getByText('Resmi yeniden aç')).toBeTruthy();
  });

  it('soru gönderir; yanıt bekleyen yazı varken yenisi yazılamaz', async () => {
    await seedSession();
    let current = detail({ openedAt: '2027-01-21T09:00:00Z' });
    const f = fakeFetch({
      [`GET /ack-documents/my/${DOC}`]: () => ({ body: current }),
      [`POST /ack-documents/my/${DOC}/respond`]: () => {
        current = detail({
          openedAt: '2027-01-21T09:00:00Z',
          canRespond: false,
          responses: [{ id: 'r1', kind: 'QUESTION', note: 'Mola kaç dakika?', versionNumber: 1, createdAt: '2027-01-21T10:00:00Z', answer: null, answeredAt: null, answeredByName: null }],
        });
        return { status: 201, body: { id: 'r1' } };
      },
    });
    await renderWithSession(<DocumentScreen id={DOC} />, f.impl);
    await fireEvent.press(await screen.findByText('Soru sor'));
    const send = () => screen.getByRole('button', { name: 'Gönder' });
    expect(send()).toBeDisabled();
    await fireEvent.changeText(screen.getByLabelText('Sorunuz'), ' Mola kaç dakika? ');
    await fireEvent.press(send());
    expect(await screen.findByText('Yanıt bekleniyor.')).toBeTruthy();
    expect(f.calls.find((c) => c.path === `/ack-documents/my/${DOC}/respond`)!.body).toEqual({ versionId: V1, kind: 'QUESTION', note: 'Mola kaç dakika?' });
    expect(screen.getByText('Yanıt bekleyen bir yazınız var; yanıtlanınca yenisini yazabilirsiniz.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Soru sor' })).toBeDisabled();
  });
});
