/** Yanıtı kaybolan personel kayıtları aynı istek kimliğiyle yeniden gider (docs/istek-tekrari.md). */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import { reply, type Route } from '../../test/fakeApi';
import { BRANCH_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { signedIn } from './stock/fixtures';

type Form = { page: string; path: string; open: string; submit: string; saved: object; routes?: Record<string, Route>; fill(d: ReturnType<typeof within>): Promise<void> };
const people = [{ membershipId: 'm-1', fullName: 'Ayşe Yılmaz', roleName: 'Garson', roleKey: 'WAITER', roleId: 'r-1' }];
const title = async (d: ReturnType<typeof within>) => { fireEvent.change(d.getByLabelText(/Başlık/), { target: { value: 'Vitrin' } }); };
const FORMS: Record<string, Form> = {
  'görev': { page: '/panel/gorevler', path: '/tasks', open: 'Görev ekle', submit: 'Kaydet', saved: { id: 't-1' }, fill: title },
  'acil görev': { page: '/panel/gorevler', path: '/tasks/urgent', open: 'Yeni acil görev', submit: 'Kaydet ve bildir', saved: { id: 't-1' }, fill: title },
  'açık vardiya': { page: '/panel/acik-vardiyalar', path: '/open-shifts', open: 'Açık vardiya yayınla', submit: 'Yayınla', saved: { id: 'o-1' }, routes: { 'GET /open-shifts': [] }, fill: async (d) => { await userEvent.type(d.getByLabelText('Not'), 'Gece'); } },
  'fazla mesai': {
    page: '/panel/fazla-mesai', path: '/overtime', open: 'Fazla mesai ekle', submit: 'Ekle', saved: { id: 'f-1' },
    fill: async (d) => {
      await userEvent.click(await d.findByRole('combobox', { name: /Kişi/ }));
      await userEvent.click(await screen.findByRole('option', { name: /Ayşe/ }));
      await userEvent.type(d.getByLabelText(/Açıklama/), 'Sayım');
    },
  },
};

it.each(Object.entries(FORMS))('%s: yanıt kaybolunca pencere açık kalır, yeniden kaydetmek aynı kimlikle gider', async (_name, form) => {
  let lost = true;
  const { api } = renderApp(form.page, {
    ...signedIn,
    routes: { ...signedInRoutes(ownerAccess()), 'GET /overtime': { from: '2027-01-01', to: '2027-01-31', rows: [], summary: { total: 0, pending: { count: 0, minutes: 0 }, approved: { count: 0, minutes: 0, adjusted: 0 }, rejected: { count: 0, minutes: 0 }, cancelled: { count: 0 } }, people: [] }, 'GET /tasks': [], 'GET /tasks/roles': [], [`GET /branches/${BRANCH_ID}/staff`]: people, ...form.routes, [`POST ${form.path}`]: () => (lost ? reply(504, {}) : form.saved) },
  });
  await userEvent.click((await screen.findAllByRole('button', { name: form.open }))[0]);
  const dialog = await screen.findByRole('dialog');
  await form.fill(within(dialog));
  const save = within(dialog).getByRole('button', { name: form.submit });
  await userEvent.click(save);
  expect(await within(dialog).findByText(/ikinci kayıt açılmaz/)).toBeVisible();
  lost = false;
  await userEvent.click(save);
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  const ids = api.find('POST', form.path).map((c) => (c.body as { clientRequestId: string }).clientRequestId);
  expect(ids).toHaveLength(2);
  expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/);
  expect(ids[1]).toBe(ids[0]);
});
