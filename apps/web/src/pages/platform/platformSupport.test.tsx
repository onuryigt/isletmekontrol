import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { accountSummary, type FakeRequest, ownerAccess, reply, user } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { PLATFORM_SESSION_KEY } from './platformApi';

const tickets = '/platform/support/tickets';
const at = '2027-01-01T12:00:00.000Z';
const detail = {
  id: 'abc', number: 34, subject: 'Kasa açılmıyor', status: 'OPEN', category: 'TECHNICAL', categoryLabel: 'Teknik',
  createdByName: 'Test', createdAt: at, messages: [], context: null, account: { id: 'a', name: 'Karaali' },
};
const routes = {
  'GET /me': { user, accounts: [accountSummary(ownerAccess())] },
  'GET /platform/me': { isPlatformAdmin: true, role: 'SUPPORT', twoFactorEnabled: true, sessionMinutes: 120 },
  ['GET ' + tickets + '/abc']: detail,
};

beforeEach(() => sessionStorage.setItem(PLATFORM_SESSION_KEY, JSON.stringify({ token: 'psess', expiresAt: new Date(Date.now() + 60000).toISOString() })));
afterEach(() => sessionStorage.clear());

it('101. talebi açar, dönüşte süzgeç ve sayfayı korur, yeni arama ilk sayfadan başlar', async () => {
  const { api } = renderApp('/yonetim/destek?durum=open&ara=kasa', {
    token: 'tok', routes: {
      ...routes,
      ['GET ' + tickets]: ({ query }: FakeRequest) => ({
        items: [{ ...detail, subject: query.get('offset') === '100' ? detail.subject : 'Başka kasa', account_name: 'Karaali', last_message_at: at }],
        total: 101, limit: 100, offset: Number(query.get('offset')), openCount: 316, urgentOpenCount: 206,
      }),
    },
  });
  expect(await screen.findByRole('group', { name: 'Tüm hesaplardaki açık talepler' })).toHaveTextContent('316 yanıt bekliyor');
  expect(screen.getByText('206 acil')).toBeVisible();
  fireEvent.click(await screen.findByText('Sonraki'));
  fireEvent.click(await screen.findByText(detail.subject));
  fireEvent.click(await screen.findByRole('link', { name: 'Destek talepleri' }));
  expect(await screen.findByText('101–101 / 101')).toBeVisible();
  expect(screen.getByText('Sonraki')).toBeDisabled();
  expect(screen.getByTestId('location')).toHaveAttribute('data-search', '?durum=open&sayfa=2');
  expect(screen.getByLabelText('Ara (konu, hesap, kişi)')).toHaveValue('kasa');
  fireEvent.change(screen.getByLabelText('Ara (konu, hesap, kişi)'), { target: { value: 'di' } });
  fireEvent.change(screen.getByLabelText('Ara (konu, hesap, kişi)'), { target: { value: 'diğer' } });
  await waitFor(() => expect(api.find('GET', tickets).at(-1)?.query.get('q')).toBe('diğer'));
  expect(api.find('GET', tickets).at(-1)?.query.get('offset')).toBe('0');
  expect(api.find('GET', tickets).some(r => r.query.get('q') === 'di')).toBe(false);
  expect(screen.getByTestId('location')).toHaveAttribute('data-search','?durum=open');
});

it('yanıt tamamlanana kadar kapatmayı ve yeni taslağı kilitler, başarısız gönderimde metni korur', async () => {
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const { api } = renderApp('/yonetim/destek/abc', {
    token: 'tok', routes: {
      ...routes,
      ['POST ' + tickets + '/abc/reply']: async () => { await pending; return reply(400, { message: 'İletilemedi' }); },
    },
  });
  const input = await screen.findByLabelText('Yanıt');
  fireEvent.change(input, { target: { value: 'Karaali yanıtı' } });
  fireEvent.click(screen.getByText('Yanıtla'));
  await waitFor(() => expect(input).toBeDisabled());
  expect(screen.getByText('Talebi kapat')).toBeDisabled();
  finish();
  await waitFor(() => expect(input).toBeEnabled());
  expect(input).toHaveValue('Karaali yanıtı');
  expect(api.find('POST', tickets + '/abc/reply')).toHaveLength(1);
});

it('kapalı talebi yanıtla yanlışlıkla açmaz', async () => {
  renderApp('/yonetim/destek/abc', {
    token: 'tok', routes: { ...routes, ['GET ' + tickets + '/abc']: { ...detail, status: 'CLOSED' } },
  });
  expect(await screen.findByLabelText('Yanıt')).toBeDisabled();
  expect(screen.getByText('Yeniden aç')).toBeEnabled();
});

it('farklı talebin içeriği gelirse müşteri bilgilerini ve işlem düğmelerini göstermez', async () => {
  renderApp('/yonetim/destek/abc', {
    token: 'tok', routes: { ...routes, ['GET ' + tickets + '/abc']: { ...detail, id: 'yanlış' } },
  });
  expect(await screen.findByText(/Talep numarası doğrulanamadı/)).toBeVisible();
  expect(screen.queryByText('Karaali')).toBeNull();
  expect(screen.queryByText('Yanıtla')).toBeNull();
  expect(screen.queryByText('Talebi kapat')).toBeNull();
});
