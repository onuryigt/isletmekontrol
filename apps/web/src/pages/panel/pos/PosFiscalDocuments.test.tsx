import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import type { MyAccess } from '../../../api/types';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const NOTE = 'Bu satışın belgesi düzenlendi. Başka alıcı için yeni belge düzenlenemez.';
const office = [{ id: 'v', name: 'Deneme dairesi', city: 'Deneme ili', version: 3 }];
const doc = { id: 'd', number: 'D-1', ticketId: 't1', kind: 'ARCHIVE', status: 'OK', amount: 2500, attempts: 1 };
const ticket = (id: string, number: number, status: string) => ({ id, number, status, total: 2500, lines: [] });

async function open(documents: () => object[], extra = {}) {
  const a = ownerAccess();
  const access = { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT' }, modules: { POS: true } } as MyAccess;
  const ui = renderApp(`/panel/satis-ekrani/mali?sube=${BRANCH_ID}`, {
    token: 'tok', accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(access),
      'GET /me/branches': [
        { id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' },
      ],
      [`GET /pos/fiscal/${BRANCH_ID}`]: () => ({
        devices: [], terminals: [], profiles: [], groups: [], items: [], methods: [], offices: office, states: [], failures: [], commands: [],
        tickets: [ticket('t1', 11, 'PAID'), ticket('t2', 12, 'OPEN'), ticket('t3', 13, 'PAID')], documents: documents(),
      }),
      [`POST /pos/fiscal/${BRANCH_ID}/buyer`]: { taxId: '0123456789', taxpayer: false, party: { name: 'Deneme cari', city: 'Deneme ili', taxOffice: 'Deneme dairesi' } },
      ...extra,
    },
  });
  const user = userEvent.setup();
  await user.click(await screen.findByRole('tab', { name: 'Belgeler' }));
  const pick = async (number: number) => {
    await user.click(screen.getByRole('combobox', { name: 'Adisyon' }));
    await user.click(await screen.findByRole('option', { name: new RegExp(`#${number} `) }));
  };
  return { ...ui, user, pick };
}

it('belgesi düzenlenmiş satışta alıcı formu kapanır; başarısız, iptal ve mali fiş kaydı formu kapatmaz', async () => {
  const { pick } = await open(() => [
    doc,
    { ...doc, id: 'd2', ticketId: 't2', kind: 'RECEIPT' },
    { ...doc, id: 'd3', ticketId: 't3', status: 'FAILED', error: 'Entegratörü kontrol edin.' },
    { ...doc, id: 'd4', ticketId: 't3', status: 'VOID' },
  ]);
  await pick(11);
  expect(await screen.findByText(NOTE)).toBeVisible();
  expect(screen.queryByLabelText('VKN / TCKN')).toBeNull();
  for (const number of [12, 13]) {
    await pick(number);
    expect(await screen.findByLabelText('VKN / TCKN')).toBeVisible();
    expect(screen.queryByText(NOTE)).toBeNull();
  }
});

it('belge düzenlenince form yerini nota bırakır, satışa ikinci istek gitmez', async () => {
  let documents: object[] = [];
  const { api, pick, user } = await open(() => documents, {
    [`POST /pos/fiscal/${BRANCH_ID}/document/t1`]: () => { documents = [doc]; return doc; },
  });
  await pick(11);
  await user.type(await screen.findByLabelText('VKN / TCKN'), '0123456789');
  await screen.findByDisplayValue('Deneme cari');
  await user.click(screen.getByRole('button', { name: 'e-Arşiv' }));
  expect(await screen.findByText(NOTE)).toBeVisible();
  expect(screen.getByText(/D-1/)).toBeVisible();
  await waitFor(() => expect(screen.queryByRole('button', { name: 'e-Arşiv' })).toBeNull());
  expect(api.calls.filter((c) => c.path.endsWith('/document/t1'))).toHaveLength(1);
});

it('liste gecikse de belgesi kesilen her satış kapalı kalır; listede iptal görünen satış açılır', async () => {
  let documents: object[] = [];
  const second = { ...doc, id: 'd9', number: 'D-9', ticketId: 't3' };
  const { pick, user } = await open(() => documents, {
    [`POST /pos/fiscal/${BRANCH_ID}/document/t1`]: doc,
    [`POST /pos/fiscal/${BRANCH_ID}/document/t3`]: second,
  });
  for (const number of [11, 13]) {
    await pick(number);
    await user.type(await screen.findByLabelText('VKN / TCKN'), '0123456789');
    await screen.findByDisplayValue('Deneme cari');
    await user.click(screen.getByRole('button', { name: 'e-Arşiv' }));
    expect(await screen.findByText(NOTE)).toBeVisible();
  }
  await pick(11);
  expect(await screen.findByText(/D-1/)).toBeVisible();
  expect(screen.getByText(NOTE)).toBeVisible();
  expect(screen.queryByLabelText('VKN / TCKN')).toBeNull();
  documents = [{ ...doc, status: 'VOID' }];
  await user.click(screen.getByRole('button', { name: 'Yenile' }));
  expect(await screen.findByLabelText('VKN / TCKN')).toBeVisible();
  await pick(13);
  expect(await screen.findByText(NOTE)).toBeVisible();
});

it.each([
  ['yanıt kaybolunca', () => reply(503, { message: 'Hizmet yok' }), /Yanıt gelmedi/],
  ['belge başka alıcıya kesilmişse', () => reply(409, { code: 'POS_DOCUMENT_BUYER', message: 'Başka alıcı' }), /başka bir alıcıya düzenlenmiş/],
])('%s form kapanır; kontrolde belge çıkarsa kapalı kalır, çıkmazsa açılır', async (_, answer, text) => {
  let documents: object[] = [];
  const { api, pick, user } = await open(() => documents, { [`POST /pos/fiscal/${BRANCH_ID}/document/t1`]: answer });
  await pick(11);
  const send = async () => {
    await user.type(await screen.findByLabelText('VKN / TCKN'), '0123456789');
    await screen.findByDisplayValue('Deneme cari');
    await user.click(screen.getByRole('button', { name: 'e-Arşiv' }));
    expect(await screen.findByText(text)).toBeVisible();
    expect(screen.queryByLabelText('VKN / TCKN')).toBeNull();
  };
  await send();
  // Başka satışın formu açıktır; dönünce kilit sürer.
  await pick(13);
  expect(await screen.findByLabelText('VKN / TCKN')).toBeVisible();
  await pick(11);
  expect(await screen.findByText(text)).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Yeniden kontrol et' }));
  await send();
  documents = [doc];
  await user.click(screen.getByRole('button', { name: 'Yeniden kontrol et' }));
  expect(await screen.findByText(NOTE)).toBeVisible();
  expect(screen.queryByText(text)).toBeNull();
  expect(api.calls.filter((c) => c.path.endsWith('/document/t1'))).toHaveLength(2);
});
