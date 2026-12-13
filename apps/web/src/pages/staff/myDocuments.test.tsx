import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { notificationTarget } from '../../components/NotificationBell';
import { DOC_ID, myAckDetail, myAckDoc, STATEMENT, V1 } from '../../test/ackFixtures';
import { ACCOUNT_ID, reply, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const base = () => signedInRoutes(staffAccess());

/** jsdom ölçü vermez: metin kutusunu "uzun belge" gibi gösterir. */
function tallBody() {
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.dataset.testid === 'ack-body' ? 1200 : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.dataset.testid === 'ack-body' ? 400 : 0;
  });
}

describe('Belgelerim (personel)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('ana ekranda bekleyen belge sayısıyla kart görünür', async () => {
    renderApp('/m', {
      token: 'tok',
      accountId: ACCOUNT_ID,
      routes: { ...base(), 'GET /ack-documents/my': { documents: [myAckDoc()], pendingCount: 1, overdueCount: 0 } },
    });
    const card = await screen.findByRole('region', { name: 'Belgelerim' });
    expect(within(card).getByText('1 belge onayınızı bekliyor.')).toBeInTheDocument();
    await userEvent.click(within(card).getByRole('button'));
    expect(await screen.findByRole('heading', { name: 'Belgelerim' })).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/m/belgelerim');
  });

  it('kişiye sunulan belge yoksa ana ekranda kart görünmez', async () => {
    renderApp('/m', { token: 'tok', accountId: ACCOUNT_ID, routes: { ...base(), 'GET /ack-documents/my': { documents: [], pendingCount: 0, overdueCount: 0 } } });
    expect(await screen.findByRole('region', { name: 'Vardiyam' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Belgelerim' })).not.toBeInTheDocument();
  });

  it('liste bekleyenleri ve onaylananları ayrı gösterir', async () => {
    const confirmed = myAckDoc({
      id: 'd2',
      title: 'Hijyen talimatı',
      type: { id: 'INSTRUCTION', name: 'Talimat' },
      state: 'CONFIRMED',
      canConfirm: false,
      dueDate: null,
      confirmation: { recordNo: 'AB12CD34', versionNumber: 2, confirmedAt: '2027-01-15T08:00:00Z', contentHash: 'x' },
      versionNumber: 2,
    });
    const overdue = myAckDoc({ id: 'd3', title: 'Yangın talimatı', state: 'OVERDUE', dueDate: '2027-01-10' });
    renderApp('/m/belgelerim', {
      token: 'tok',
      accountId: ACCOUNT_ID,
      routes: { ...base(), 'GET /ack-documents/my': { documents: [overdue, myAckDoc(), confirmed], pendingCount: 2, overdueCount: 1 } },
    });
    const waiting = await screen.findByRole('region', { name: 'Onayınızı bekleyenler' });
    expect(within(waiting).getByText('Onayınızı bekleyenler (2)')).toBeInTheDocument();
    expect(within(waiting).getByText('Yangın talimatı')).toBeInTheDocument();
    expect(within(waiting).getByText('Süresi geçti')).toBeInTheDocument();
    expect(within(waiting).getByText('Onayınız bekleniyor')).toBeInTheDocument();
    const others = screen.getByRole('region', { name: 'Diğer belgeler' });
    expect(within(others).getByText('Hijyen talimatı')).toBeInTheDocument();
    expect(within(others).getByText('Onayladınız')).toBeInTheDocument();
    expect(within(others).getByText(/tarihinde onayladınız \(sürüm 2\)/)).toBeInTheDocument();
  });

  it('boş listede ne olacağını anlatır', async () => {
    renderApp('/m/belgelerim', { token: 'tok', accountId: ACCOUNT_ID, routes: { ...base(), 'GET /ack-documents/my': { documents: [], pendingCount: 0, overdueCount: 0 } } });
    expect(await screen.findByText('Size sunulan bir belge yok')).toBeInTheDocument();
  });

  it('metin sonuna kadar okunmadan onay alanı açılmaz; parola ile onay verilir', async () => {
    tallBody();
    let detail = myAckDetail();
    const { api } = renderApp(`/m/belgelerim/${DOC_ID}`, {
      token: 'tok',
      accountId: ACCOUNT_ID,
      routes: {
        ...base(),
        [`GET /ack-documents/my/${DOC_ID}`]: () => detail,
        [`POST /ack-documents/my/${DOC_ID}/open`]: { openedAt: '2027-01-21T09:00:00Z' },
        [`POST /ack-documents/my/${DOC_ID}/confirm`]: (req: any) => {
          if (req.body.password !== 'dogru-parola') return reply(400, { code: 'WRONG_PASSWORD', message: 'Parola yanlış. Onay kaydedilmedi.' });
          detail = myAckDetail({
            state: 'CONFIRMED',
            canConfirm: false,
            canReject: false,
            confirmation: { recordNo: '66C4C681', versionNumber: 1, confirmedAt: '2027-01-21T09:05:00Z', contentHash: 'a3f5c1d2e4b6a798ffff' },
            history: [{ recordNo: '66C4C681', versionNumber: 1, confirmedAt: '2027-01-21T09:05:00Z', contentHash: 'a3f5c1d2e4b6a798ffff' }],
          });
          return reply(201, { recordNo: '66C4C681', versionNumber: 1, confirmedAt: '2027-01-21T09:05:00Z', contentHash: 'a3f5c1d2e4b6a798ffff' });
        },
      },
    });
    // Metin başlık, paragraf ve madde olarak basılır.
    expect(await screen.findByRole('heading', { name: 'Çalışma saatleri' })).toBeInTheDocument();
    expect(screen.getByText('Mola 30 dakikadır')).toBeInTheDocument();
    expect(screen.getByText(/^Son onay günü: .*2027$/)).toBeInTheDocument();
    // Belgenin açıldığı sunucuya bildirilir.
    await waitFor(() => expect(api.find('POST', `/ack-documents/my/${DOC_ID}/open`)).toHaveLength(1));
    expect(api.find('POST', `/ack-documents/my/${DOC_ID}/open`)[0]!.body).toEqual({ versionId: V1 });

    const form = screen.getByRole('form', { name: 'Okundu onayı' });
    const box = within(form).getByRole('checkbox');
    const password = within(form).getByLabelText('Hesap parolanız');
    const submit = within(form).getByRole('button', { name: 'Okudum, onaylıyorum' });
    expect(box).toBeDisabled();
    expect(password).toBeDisabled();
    expect(submit).toBeDisabled();
    expect(screen.getByText('Onaylayabilmek için metni sonuna kadar kaydırın.')).toBeInTheDocument();

    // Yarıya kadar kaydırmak yetmez; sona gelince alan açılır.
    const body = screen.getByTestId('ack-body');
    fireEvent.scroll(body, { target: { scrollTop: 300 } });
    expect(box).toBeDisabled();
    fireEvent.scroll(body, { target: { scrollTop: 790 } });
    await waitFor(() => expect(box).toBeEnabled());
    expect(screen.queryByText('Onaylayabilmek için metni sonuna kadar kaydırın.')).not.toBeInTheDocument();

    // İşaret ve parola olmadan gönderilemez.
    expect(submit).toBeDisabled();
    await userEvent.click(box);
    expect(screen.getByText(STATEMENT)).toBeInTheDocument();
    expect(submit).toBeDisabled();
    await userEvent.type(password, 'yanlis-parola');
    await userEvent.click(submit);
    expect(await screen.findByText('Parola yanlış. Onay kaydedilmedi.')).toBeInTheDocument();

    await userEvent.clear(password);
    await userEvent.type(password, 'dogru-parola');
    await userEvent.click(submit);
    expect(await screen.findByText('Bu belgeyi onayladınız')).toBeInTheDocument();
    expect(screen.getByText(/Kayıt no 66C4C681/)).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'Okundu onayı' })).not.toBeInTheDocument();
    const sent = api.find('POST', `/ack-documents/my/${DOC_ID}/confirm`);
    expect(sent[sent.length - 1]!.body).toEqual({ versionId: V1, password: 'dogru-parola', accepted: true });
    // Hukuki çerçeve dürüstçe yazılır: e-imza denmez.
    expect(screen.getByText(/güvenli elektronik imza değildir/)).toBeInTheDocument();
  });

  it('kısa belgede kaydırma gerekmez; belge içindeki HTML çalışmaz, yazı olarak görünür', async () => {
    renderApp(`/m/belgelerim/${DOC_ID}`, {
      token: 'tok',
      accountId: ACCOUNT_ID,
      routes: {
        ...base(),
        [`GET /ack-documents/my/${DOC_ID}`]: myAckDetail({
          version: { id: V1, number: 1, title: 'Kısa talimat', body: '<img src=x onerror="alert(1)"> Kapıyı kilitleyin.', changeNote: null, publishedAt: '2027-01-20T09:00:00Z', file: null },
        }),
        [`POST /ack-documents/my/${DOC_ID}/open`]: { openedAt: '2027-01-21T09:00:00Z' },
      },
    });
    expect(await screen.findByText('<img src=x onerror="alert(1)"> Kapıyı kilitleyin.')).toBeInTheDocument();
    expect(document.querySelector('[data-testid="ack-body"] img')).toBeNull();
    await waitFor(() => expect(within(screen.getByRole('form', { name: 'Okundu onayı' })).getByRole('checkbox')).toBeEnabled());
  });

  it('güncellenen belgede yeniden onay istendiği ve değişiklik notu gösterilir', async () => {
    renderApp(`/m/belgelerim/${DOC_ID}`, {
      token: 'tok',
      accountId: ACCOUNT_ID,
      routes: {
        ...base(),
        [`GET /ack-documents/my/${DOC_ID}`]: myAckDetail({
          updatedSinceConfirm: true,
          versionNumber: 2,
          version: { id: 'v2', number: 2, title: 'İş sözleşmesi eki', body: 'Yeni metin', changeNote: 'Mola süresi değişti', publishedAt: '2027-01-25T09:00:00Z', file: null },
          history: [{ recordNo: 'AAAA1111', versionNumber: 1, confirmedAt: '2027-01-20T12:04:00Z', contentHash: 'x' }],
        }),
        [`POST /ack-documents/my/${DOC_ID}/open`]: { openedAt: '2027-01-26T09:00:00Z' },
      },
    });
    expect(await screen.findByText(/önceki onayınız eski sürüme ait.*Değişiklik: Mola süresi değişti/)).toBeInTheDocument();
    expect(screen.getByText('Onay geçmişiniz')).toBeInTheDocument();
    expect(screen.getByText(/Kayıt no AAAA1111/)).toBeInTheDocument();
  });

  it('soru sorulur; yanıtlanan soru yanıtıyla görünür', async () => {
    let detail = myAckDetail({
      responses: [
        { id: 'r0', kind: 'QUESTION', note: 'Eski sorum', versionNumber: 1, createdAt: '2027-01-20T10:00:00Z', answer: 'Yanıtı budur.', answeredAt: '2027-01-20T11:00:00Z', answeredByName: 'Ayşe Yılmaz' },
      ],
    });
    const { api } = renderApp(`/m/belgelerim/${DOC_ID}`, {
      token: 'tok',
      accountId: ACCOUNT_ID,
      routes: {
        ...base(),
        [`GET /ack-documents/my/${DOC_ID}`]: () => detail,
        [`POST /ack-documents/my/${DOC_ID}/open`]: { openedAt: '2027-01-21T09:00:00Z' },
        [`POST /ack-documents/my/${DOC_ID}/respond`]: () => {
          detail = { ...detail, canRespond: false, responses: [...detail.responses, { id: 'r1', kind: 'QUESTION', note: 'Mola kaç dakika?', versionNumber: 1, createdAt: '2027-01-21T10:00:00Z', answer: null, answeredAt: null, answeredByName: null }] };
          return reply(201, { id: 'r1', kind: 'QUESTION', createdAt: '2027-01-21T10:00:00Z' });
        },
      },
    });
    const section = await screen.findByRole('region', { name: 'Soru ve itiraz' });
    expect(within(section).getByText('Yanıtı budur.')).toBeInTheDocument();
    expect(within(section).getByText(/Ayşe Yılmaz yanıtladı/)).toBeInTheDocument();
    await userEvent.click(within(section).getByRole('button', { name: 'Soru sor' }));
    const dialog = await screen.findByRole('dialog', { name: 'Belge hakkında soru sor' });
    const send = within(dialog).getByRole('button', { name: 'Gönder' });
    expect(send).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText('Sorunuz'), 'Mola kaç dakika?');
    await userEvent.click(send);
    await waitFor(() => expect(api.find('POST', `/ack-documents/my/${DOC_ID}/respond`)).toHaveLength(1));
    expect(api.find('POST', `/ack-documents/my/${DOC_ID}/respond`)[0]!.body).toEqual({ versionId: V1, kind: 'QUESTION', note: 'Mola kaç dakika?' });
    expect(await within(section).findByText('Mola kaç dakika?')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(within(section).getByText('Yanıt bekleniyor.')).toBeInTheDocument();
    expect(within(section).getByRole('button', { name: 'Soru sor' })).toBeDisabled();
  });

  it('belge bildirimleri doğru ekrana götürür', () => {
    const n = (kind: string) => ({ kind, entityType: 'ACK_DOCUMENT', entityId: DOC_ID });
    for (const kind of ['DOCACK_NEW', 'DOCACK_INFO', 'DOCACK_REMINDER', 'DOCACK_OVERDUE', 'DOCACK_ANSWERED']) {
      expect(notificationTarget(n(kind), 'staff')).toBe(`/m/belgelerim/${DOC_ID}`);
      expect(notificationTarget(n(kind), 'panel')).toBe(`/m/belgelerim/${DOC_ID}`);
    }
    for (const kind of ['DOCACK_QUESTION', 'DOCACK_REJECTED', 'DOCACK_OVERDUE_SUMMARY']) {
      expect(notificationTarget(n(kind), 'panel')).toBe(`/panel/belge-onaylari/${DOC_ID}`);
      expect(notificationTarget(n(kind), 'staff')).toBeNull();
    }
    expect(notificationTarget({ kind: 'DOCACK_NEW', entityType: null, entityId: null }, 'staff')).toBe('/m/belgelerim');
  });
});
