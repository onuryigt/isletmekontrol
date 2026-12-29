/** Ana sayfadaki kısa memnuniyet sorusu: zamanı, ertelenmesi ve cevabı. */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it } from 'vitest';

import { MOOD_PAGE, moodDue, moodSnooze } from '../../lib/moodQuestion';
import { ACCOUNT_ID, ownerAccess, reply, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const DAY = 86_400_000;
const routes = signedInRoutes(ownerAccess());
const { user } = routes['GET /me'] as { user: { id: string; fullName: string } };
const KEY = `ik.mood.${ACCOUNT_ID}.${user.id}`;
const open = (extra: Record<string, unknown> = {}) => renderApp('/panel', { token: 'tok', accountId: ACCOUNT_ID, routes: { ...routes, 'GET /feedback': { items: [], seesAll: true }, ...extra } });
const QUESTION = 'Bu program işinizi ne kadar kolaylaştırıyor?';

beforeEach(() => localStorage.removeItem(KEY));

it('ilk iki hafta sorulmaz; ertelenince iki hafta, cevaplanınca üç ay bekler', () => {
  expect(moodDue('a', 'u', 0)).toBe(false);
  expect(moodDue('a', 'u', 13 * DAY)).toBe(false);
  expect(moodDue('a', 'u', 14 * DAY)).toBe(true);
  moodSnooze('a', 'u', 'later', 14 * DAY);
  expect(moodDue('a', 'u', 27 * DAY)).toBe(false);
  expect(moodDue('a', 'u', 28 * DAY)).toBe(true);
  moodSnooze('a', 'u', 'answered', 28 * DAY);
  expect(moodDue('a', 'u', 117 * DAY)).toBe(false);
  expect(moodDue('a', 'u', 118 * DAY)).toBe(true);
  moodSnooze('a', 'u', 'never', 0);
  expect(moodDue('a', 'u', 10_000 * DAY)).toBe(false);
});

it('zamanı gelmeden ne soru çıkar ne istek gider', async () => {
  const { api } = open();
  await screen.findByRole('heading', { name: /^Merhaba/ });
  await waitFor(() => expect(localStorage.getItem(KEY)).not.toBeNull());
  expect(screen.queryByText(QUESTION)).not.toBeInTheDocument();
  expect(api.find('GET', '/feedback')).toHaveLength(0);
});

it('puan ve isteğe bağlı yazı öneri olarak gider; hata olursa cevap durur', async () => {
  const u = userEvent.setup();
  localStorage.setItem(KEY, '1');
  let fail = true;
  const { api } = open({ 'POST /feedback': () => (fail ? reply(500, { statusCode: 500, message: 'Sunucu yanıt vermedi.' }) : reply(201, {})) }); // i18n-ignore: test verisi
  await screen.findByRole('heading', { name: QUESTION });
  expect(screen.queryByRole('button', { name: 'Gönder' })).not.toBeInTheDocument();
  // jsdom yıldızların genişliğini bilmez; fareyle üzerine gelme yerine seçim doğrudan yapılır.
  fireEvent.click(screen.getByRole('radio', { name: '4 yıldız' }));
  await u.type(screen.getByRole('textbox', { name: /Neyi iyileştirelim/ }), 'Rapor hızı');
  await u.click(screen.getByRole('button', { name: 'Gönder' }));
  expect(await screen.findByText('Sunucu yanıt vermedi.')).toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: /Neyi iyileştirelim/ })).toHaveValue('Rapor hızı');
  expect(localStorage.getItem(KEY)).toBe('1');
  fail = false;
  await u.click(screen.getByRole('button', { name: 'Gönder' }));
  expect(await screen.findByText('Teşekkürler, cevabınız ürün ekibine iletildi.')).toBeInTheDocument();
  expect(api.find('POST', '/feedback')[1].body).toEqual({ kind: 'OTHER', title: 'Memnuniyet sorusu: 4/5', body: 'Memnuniyet sorusu: Rapor hızı', page: MOOD_PAGE, rating: 4 });
  expect(Number(localStorage.getItem(KEY))).toBeGreaterThan(Date.now() + 80 * DAY);
});

it('ertelenir; başka cihazda cevaplandıysa sorulmaz', async () => {
  const u = userEvent.setup();
  localStorage.setItem(KEY, '1');
  const first = open();
  await u.click(await screen.findByRole('button', { name: 'Sonra sor' }));
  expect(screen.queryByText(QUESTION)).not.toBeInTheDocument();
  expect(Number(localStorage.getItem(KEY))).toBeGreaterThan(Date.now());
  first.unmount();
  localStorage.setItem(KEY, '1');
  const { api } = open({ 'GET /feedback': { items: [{ id: 'f1', page: MOOD_PAGE, createdByName: user.fullName, createdAt: new Date().toISOString() }], seesAll: true } });
  await waitFor(() => expect(api.find('GET', '/feedback')).toHaveLength(1));
  await new Promise((r) => setTimeout(r, 50));
  expect(screen.queryByText(QUESTION)).not.toBeInTheDocument();
});
