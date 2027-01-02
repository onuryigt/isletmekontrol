import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { notificationTarget } from '../../components/NotificationBell';
import { attentionText } from '../../lib/attention';
import { ACCOUNT_ID, ownerAccess, reply, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import type { Handover, HandoverPage } from './HandoverBoard';

const B1 = '11111111-1111-4111-8111-111111111111';
const row = (o: Partial<Handover> = {}): Handover => ({
  id: 'h1', note: 'Sakin geçti', createdAt: '2026-01-10T20:00:00.000Z', createdByName: 'Aylin', mine: false, withdrawnAt: null, withdrawnByName: null,
  items: [
    { id: 'i1', text: 'Köfte sipariş edilecek', urgent: true, doneAt: null, doneByName: null },
    { id: 'i2', text: 'Masa 4 sallanıyor', urgent: false, doneAt: '2026-01-11T06:00:00.000Z', doneByName: 'Selim' },
  ],
  receipts: [], canReceive: true, canWithdraw: false, ...o,
});
const page = (o: Partial<HandoverPage> = {}): HandoverPage => ({
  branches: [{ id: B1, name: 'Bornova', businessName: 'Kafe' }], branchId: B1,
  open: [{ id: 'i1', text: 'Köfte sipariş edilecek', urgent: true, since: '2026-01-10T20:00:00.000Z', fromName: 'Aylin' }],
  handovers: [row()], nextBefore: null, ...o,
});
const access = () => { const a = staffAccess(); return { ...a, permissions: { ...a.permissions, TASK_VIEW: 'OWN' as const } }; };
const open = (routes: object, url = '/m/devir') => renderApp(url, { token: 'tok', accountId: ACCOUNT_ID, routes: { ...signedInRoutes(access()), 'GET /shift-handovers': page(), ...routes } as never });

describe('vardiya devri', () => {
  it('ana ekrandaki kart kalan işi ve okunmamış devri gösterir, sayfayı açar', async () => {
    open({ 'GET /shift-handovers/summary': { open: 3, fresh: 1, branchId: B1 } }, '/m');
    const card = await screen.findByRole('region', { name: 'Devir notları' });
    expect(await within(card).findByText('3 bitmeyen iş var.')).toBeInTheDocument();
    expect(within(card).getByText('Yeni')).toBeInTheDocument();
    await userEvent.click(within(card).getByRole('button'));
    expect(await screen.findByRole('heading', { name: 'Bitmeyen işler (1)' })).toBeInTheDocument();
  });

  it('iki şubede çalışan karttan notun şubesine gider', async () => {
    const B2 = '22222222-2222-4222-8222-222222222222';
    const { api } = open({ 'GET /shift-handovers/summary': { open: 1, fresh: 1, branchId: B2 }, 'GET /shift-handovers': page({ branches: [{ id: B1, name: 'Bornova', businessName: 'Kafe' }, { id: B2, name: 'Moda', businessName: 'Kafe' }] }) }, '/m');
    const card = await screen.findByRole('region', { name: 'Devir notları' });
    await within(card).findByText('1 bitmeyen iş var.');
    await userEvent.click(within(card).getByRole('button'));
    expect(await screen.findByRole('combobox', { name: 'Şube' })).toHaveTextContent('Moda');
    await waitFor(() => expect(api.find('GET', '/shift-handovers').some((c) => c.query.get('branchId') === B2)).toBe(true));
  });

  it('iş bitti diye işaretlenir, bitmiş iş yeniden açılır, devir devralınır', async () => {
    const { api } = open({ 'POST /shift-handovers/items/i1/done': row(), 'POST /shift-handovers/items/i2/done': row(), 'POST /shift-handovers/h1/receive': row() });
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Bitti: Köfte sipariş edilecek' }));
    await waitFor(() => expect(api.find('POST', '/shift-handovers/items/i1/done').at(-1)?.body).toEqual({ done: true }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Yeniden aç: Masa 4 sallanıyor' })).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: 'Yeniden aç: Masa 4 sallanıyor' }));
    await waitFor(() => expect(api.find('POST', '/shift-handovers/items/i2/done').at(-1)?.body).toEqual({ done: false }));
    expect(screen.getByText('Henüz kimse devralmadı.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Okudum, devraldım' }));
    await waitFor(() => expect(api.find('POST', '/shift-handovers/h1/receive')).toHaveLength(1));
  });

  it('yazarken eklenmeden kalan iş de gider; hata olursa yazılanlar durur', async () => {
    let fail = true;
    const { api } = open({ 'POST /shift-handovers': () => (fail ? reply(400, { message: 'Kaydedilemedi' }) : row()) });
    await userEvent.click(await screen.findByRole('button', { name: 'Devir notu yaz' }));
    const form = screen.getByRole('form', { name: 'Devir notu yaz' });
    expect(within(form).getByRole('button', { name: 'Devret' })).toBeDisabled();
    const input = within(form).getByRole('textbox', { name: 'Yarım kalan iş' });
    await userEvent.type(input, 'Birinci{Enter}');
    await userEvent.type(input, 'İkinci');
    await userEvent.click(within(form).getByRole('checkbox', { name: 'Bu iş acil' }));
    await userEvent.click(within(form).getByRole('button', { name: 'Devret' }));
    expect(await within(form).findByText('Kaydedilemedi')).toBeInTheDocument();
    expect(input).toHaveValue('İkinci');
    fail = false;
    await userEvent.click(within(form).getByRole('button', { name: 'Devret' }));
    await waitFor(() => expect(screen.queryByRole('form', { name: 'Devir notu yaz' })).toBeNull());
    expect(api.find('POST', '/shift-handovers').at(-1)?.body).toMatchObject({ branchId: B1, note: null, items: [{ text: 'Birinci', urgent: false }, { text: 'İkinci', urgent: true }] });
  });

  it('yönetici devir işinden görev verir: kişi seçmeden gitmez, iş listeden düşer, onay ekranda kalır', async () => {
    let lost = true;
    let left = true;
    const { api } = open({ ...signedInRoutes(ownerAccess()), 'GET /shift-handovers': () => page(left ? {} : { open: [] }), [`GET /branches/${B1}/staff`]: [{ membershipId: 'm1', fullName: 'Selim Kaya', roleName: 'Garson' }],
      'POST /tasks': () => (lost ? reply(504, {}) : { id: 't1' }), 'POST /shift-handovers/items/i1/done': () => { left = false; return row(); } }, '/panel/vardiya-devri');
    await userEvent.click(await screen.findByRole('button', { name: 'Görev ver: Köfte sipariş edilecek' }));
    const box = within(await screen.findByRole('dialog', { name: 'Görev ver' }));
    expect(box.getByRole('textbox', { name: /Başlık/ })).toHaveValue('Köfte sipariş edilecek');
    expect(box.getByRole('button', { name: 'Görevi ver' })).toBeDisabled();
    await userEvent.click(box.getByRole('combobox', { name: 'Kime' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Selim Kaya · Garson' }));
    await userEvent.click(box.getByRole('button', { name: 'Görevi ver' }));
    // Yanıt kayboldu: aynı istek kimliğiyle yeniden gider, ikinci görev açılmaz.
    expect(await box.findByText(/ikinci kayıt açılmaz/)).toBeInTheDocument();
    lost = false;
    await userEvent.click(box.getByRole('button', { name: 'Görevi ver' }));
    expect(await box.findByText('Görev açıldı.')).toBeInTheDocument();
    const sent = api.find('POST', '/tasks').map((c) => c.body as { clientRequestId: string });
    expect(sent[1].clientRequestId).toBe(sent[0].clientRequestId);
    expect(sent.slice(1)).toEqual([expect.objectContaining({ branchId: B1, title: 'Köfte sipariş edilecek', urgent: true, targetKind: 'PERSON', assignees: [{ membershipId: 'm1', notify: true }], description: expect.stringContaining('Aylin') })]);
    expect(await screen.findByText('Önceki vardiyalardan kalan iş yok.')).toBeInTheDocument();
    expect(box.getByText('Görev açıldı.')).toBeInTheDocument();
  });

  it('başlığa sığmayan işin tamamı görevin açıklamasındadır', async () => {
    const text = `${'Buzdolabını boşaltıp temizleyin, '.repeat(6)}sonra servisi arayın`;
    const first = page({}) as { open: object[] };
    open({ ...signedInRoutes(ownerAccess()), 'GET /shift-handovers': { ...first, open: first.open.map((i) => ({ ...i, text })) }, [`GET /branches/${B1}/staff`]: [] }, '/panel/vardiya-devri');
    await userEvent.click((await screen.findAllByRole('button', { name: /^Görev ver/ }))[0]);
    const box = within(await screen.findByRole('dialog', { name: 'Görev ver' }));
    expect((box.getByRole('textbox', { name: /Başlık/ }) as HTMLInputElement).value).toHaveLength(160);
    expect((box.getByRole('textbox', { name: /Açıklama/ }) as HTMLTextAreaElement).value).toContain('sonra servisi arayın');
  });

  it('görev verme yetkisi olmayan düğmeyi görmez', async () => {
    open({});
    await screen.findByRole('checkbox', { name: 'Bitti: Köfte sipariş edilecek' });
    expect(screen.queryByRole('button', { name: /^Görev ver/ })).toBeNull();
  });

  it('panelde geri alma önce sorulur; bildirim personel ekranını açar', async () => {
    const { api } = open({ ...signedInRoutes(ownerAccess()), 'GET /shift-handovers': page({ handovers: [row({ canWithdraw: true })] }), 'POST /shift-handovers/h1/withdraw': row() }, '/panel/vardiya-devri');
    await userEvent.click(await screen.findByRole('button', { name: 'Notu geri al' }));
    expect(api.find('POST', '/shift-handovers/h1/withdraw')).toHaveLength(0);
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Notu geri al' }));
    await waitFor(() => expect(api.find('POST', '/shift-handovers/h1/withdraw')).toHaveLength(1));
    expect(notificationTarget({ kind: 'SHIFT_HANDOVER', entityType: 'SHIFT_HANDOVER' as never }, 'panel')).toBe('/m/devir');
    expect(notificationTarget({ kind: 'SHIFT_HANDOVER', entityType: 'SHIFT_HANDOVER' as never, link: `/m/devir?sube=${B1}` }, 'staff')).toBe(`/m/devir?sube=${B1}`);
    expect(notificationTarget({ kind: 'SHIFT_HANDOVER', entityType: 'SHIFT_HANDOVER' as never, link: 'https://kotu.example' }, 'staff')).toBe('/m/devir');
  });

  it('uzun süredir bitmeyen iş yöneticinin ana sayfasında cümle olur', () => {
    const satir = (count: number) => attentionText({ id: 'x', kind: 'HANDOVER_OPEN', severity: 'warning', branchId: B1, branchName: 'Bornova', at: '2026-01-10T20:00:00.000Z', link: '/panel/vardiya-devri', data: { count, first: 'Lamba yanmıyor', days: 2 } }).text;
    expect(satir(1)).toBe('2 gündür bitmeyen devir işi: Lamba yanmıyor');
    expect(satir(3)).toBe('2 gündür bitmeyen devir işi: Lamba yanmıyor; 2 iş daha var');
  });
});
