/** Rezervasyon paneli: gün listesi, bekleme, istek, masa önerisi, engelli misafir, misafir kartı. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess, Scope } from '../../../../api/types';
import type { Reservation } from '../../../../lib/reservations';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, type Route, signedInRoutes } from '../../../../test/fakeApi';
import { renderApp } from '../../../../test/render';

const PATH = '/panel/satis-ekrani/rezervasyonlar';
const K = `/pos/reservations/${BRANCH_ID}`;
const M1 = 'a0000000-0000-4000-8000-000000000001';
const M2 = 'a0000000-0000-4000-8000-000000000002';
const GUEST = 'b0000000-0000-4000-8000-000000000001';

const row = (over: Partial<Reservation> = {}): Reservation => ({
  id: 'r1', version: 1, status: 'CONFIRMED', name: 'Deniz Misafir', partySize: 4, note: null,
  day: '2027-03-10', time: '19:30', startsAt: '2027-03-10T16:30:00.000Z', endsAt: '2027-03-10T18:30:00.000Z', durationMinutes: 120,
  tables: [{ id: M1, name: 'M1' }], tableRemoved: false, seatsShort: false, late: false, tableBusy: false, ticket: null, guest: null,
  seatedAt: null, createdAt: '2027-03-01T10:00:00.000Z', createdByName: 'Ayşe', updatedByName: null, closedAt: null, closedByName: null, closeReason: null,
  ...over,
});
const guest = { id: GUEST, name: 'Deniz M.', phone: '905321112233', note: 'Cam kenarı sever', visits: 3, lastVisitAt: '2027-02-01T16:00:00.000Z', member: null, noShows: 1, cancelled: 0, lastNoShowAt: '2027-01-05T16:00:00.000Z', blocked: false, block: null };
const list = (items: Reservation[] = [], requests: Reservation[] = []) => ({ day: '2027-03-10', today: '2027-03-10', timezone: 'Europe/Istanbul', serverNow: '2027-03-10T10:00:00.000Z', items, requests });
const tables = [
  { id: M1, name: 'M1', seats: 4, areaId: 'a', areaName: 'Salon', free: false, occupied: false },
  { id: M2, name: 'M2', seats: 6, areaId: 'a', areaName: 'Salon', free: true, occupied: false },
];
const suggest = { startsAt: '', endsAt: '', tables, suggested: [M2] };

function open(routes: Record<string, Route>, permissions: Record<string, Scope> = { POS_RESERVATION: 'ACCOUNT', POS_GUEST_HISTORY: 'ACCOUNT', POS_MANAGE: 'ACCOUNT' }) {
  const a = ownerAccess();
  const access = { ...a, permissions: { ...a.permissions, ...permissions }, modules: { POS: true, RESERVATION: true } } as MyAccess;
  return renderApp(PATH, {
    token: 'tok', accountId: ACCOUNT_ID,
    routes: { ...signedInRoutes(access), 'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }], [`POST ${K}/suggest`]: suggest, ...routes },
  });
}
const region = async (name: string) => within(await screen.findByRole('region', { name }));

describe('rezervasyonlar', () => {
  it('günün kayıtları, bekleyenler ve istekler ayrı durur; gün değişince o gün istenir', async () => {
    const { api } = open({
      [`GET ${K}`]: list(
        [
          row({ late: true, tableBusy: true }),
          row({ id: 'r2', name: 'Bekleyen Kişi', status: 'WAITING', tables: [] }),
          row({ id: 'r3', name: 'Gelmeyen Kişi', status: 'NO_SHOW' }),
          row({ id: 'r4', name: 'Masasız', tableRemoved: true, seatsShort: true }),
        ],
        [row({ id: 'r5', name: 'İsteyen', status: 'PENDING', day: '2027-03-12' })],
      ),
    });
    const main = await region('Rezervasyonlar');
    expect(main.getByRole('group', { name: '19:30 Deniz Misafir' })).toHaveTextContent(/4 kişi.*M1/);
    expect(main.getByText('Gecikti')).toBeInTheDocument();
    expect(main.getByText('Masasında açık adisyon var')).toBeInTheDocument();
    expect(main.getByText('Masası kaldırıldı, başka masa verin')).toBeInTheDocument();
    expect(main.getByText('Sandalye yetmiyor')).toBeInTheDocument();
    expect(main.queryByText('Gelmeyen Kişi')).toBeNull();
    await userEvent.click(main.getByRole('button', { name: 'Kapananları göster (1)' }));
    expect(main.getByText('Gelmeyen Kişi')).toBeInTheDocument();
    expect((await region('Bekleme listesi')).getByText('Bekleyen Kişi')).toBeInTheDocument();
    expect((await region('Onay bekleyen istekler')).getByText('İsteyen')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Sonraki gün' }));
    await waitFor(() => expect(api.find('GET', K).at(-1)!.query.get('day')).toBe('2027-03-11'));
  });

  it('bekleyene sığan boş masa yazar ve formda seçili gelir; öteki bekleyene ve kapıya gelene süre söylenir', async () => {
    const first = row({ id: 'r1', name: 'İlk', status: 'WAITING', tables: [] }), second = row({ id: 'r2', name: 'İkinci', status: 'WAITING', tables: [], createdAt: '2027-03-01T10:05:00.000Z' });
    const waiting = { usualMinutes: 65, walkIns: [{ partySize: 2, minutes: 0 }, { partySize: 4, minutes: 25 }, { partySize: 6, minutes: null }], parties: [{ id: 'r1', minutes: 0, tables: [{ id: M2, name: 'M2' }] }, { id: 'r2', minutes: 15, tables: [] }] };
    open({ [`GET ${K}`]: { ...list([first, second]), waiting }, [`POST ${K}/suggest`]: { ...suggest, tables: tables.map((x) => ({ ...x, free: true })), suggested: [M1] } });
    const queue = await region('Bekleme listesi');
    expect(queue.getByRole('group', { name: /İlk/ })).toHaveTextContent('M2 şimdi boş');
    expect(queue.getByRole('group', { name: /İkinci/ })).toHaveTextContent('Yaklaşık 15 dk sonra masa boşalır');
    expect(screen.getByRole('group', { name: 'Şimdi gelene söylenecek süre' })).toHaveTextContent('2 kişi hemen · 4 kişi yaklaşık 25 dkSon 4 haftada masalar çoğunlukla 65 dk oturdu');
    expect(screen.queryByText(/6 kişi/)).toBeNull();
    await userEvent.click(within(queue.getByRole('group', { name: /İlk/ })).getByRole('button', { name: 'Masa ver' }));
    expect(await screen.findByRole('button', { name: /^M2/, pressed: true })).toBeVisible();
    expect(screen.getByRole('button', { name: /^M1/ })).toHaveAttribute('aria-pressed', 'false');
  });

  it.each([{ occupied: true }, { occupied: false, dirty: true }])('listede boş yazan masa form açılana kadar kullanıldıysa seçili gelmez, güncel öneri gelir: %o', async (now) => {
    const waiting = { usualMinutes: null, walkIns: [], parties: [{ id: 'r1', minutes: 0, tables: [{ id: M2, name: 'M2' }] }] };
    open({ [`GET ${K}`]: { ...list([row({ id: 'r1', name: 'İlk', status: 'WAITING', tables: [] })]), waiting }, [`POST ${K}/suggest`]: { ...suggest, tables: tables.map((x) => ({ ...x, free: true, ...(x.id === M2 ? now : {}) })), suggested: [M1] } });
    await userEvent.click(within((await region('Bekleme listesi')).getByRole('group', { name: /İlk/ })).getByRole('button', { name: 'Masa ver' }));
    expect(await screen.findByRole('button', { name: /^M1/, pressed: true })).toBeVisible();
    expect(screen.getByRole('button', { name: now.dirty ? /^M2.*Temizlenecek/ : /^M2.*şu an dolu/ })).toHaveAttribute('aria-pressed', 'false');
  });

  it('misafirin puanı ve yorumu kaydında, günün ortalaması başlıkta görünür; yorumu olmayanın bağlantısı kopyalanır', async () => {
    const url = 'https://ornek.test/rezervasyon/istek/r.s';
    open({
      [`GET ${K}`]: list([
        row({ id: 'r1', status: 'COMPLETED', review: { stars: 5, comment: 'Harikaydı', at: '2027-03-10T20:00:00.000Z' }, reviewUrl: null }),
        row({ id: 'r2', name: 'Suskun', status: 'COMPLETED', review: { stars: 2, comment: null, at: '2027-03-10T20:00:00.000Z' }, reviewUrl: null }),
        row({ id: 'r3', name: 'Yazmayan', status: 'COMPLETED', review: null, reviewUrl: url }),
      ]),
    });
    const main = await region('Rezervasyonlar');
    const first = within(main.getByRole('group', { name: '19:30 Deniz Misafir' }));
    expect(first.getByText('5/5')).toBeInTheDocument();
    expect(first.getByText('Harikaydı')).toBeInTheDocument();
    expect(first.queryByRole('button', { name: 'Yorum bağlantısını kopyala' })).toBeNull();
    expect(main.getByText(/puan 3,5 \(2 yorum\)/)).toBeInTheDocument();
    await userEvent.setup().click(within(main.getByRole('group', { name: '19:30 Yazmayan' })).getByRole('button', { name: 'Yorum bağlantısını kopyala' }));
    expect(await main.findByText(/Bağlantı kopyalandı/)).toBeInTheDocument();
    expect(await navigator.clipboard.readText()).toBe(url);
  });

  it('onay, sıra, ret ve yorum iletisi misafirin WhatsApp yazışmasında hazır açılır; telefonu olmayanda düğme çıkmaz', async () => {
    const own = 'https://ornek.test/rezervasyon/istek/r.s';
    open({
      [`GET ${K}`]: list([
        row({ id: 'r1', guest, guestUrl: own }),
        row({ id: 'r2', name: 'Telefonsuz' }),
        row({ id: 'r3', name: 'Sırada Bekleyen', status: 'WAITING', guest, queued: true, guestUrl: own + '3' }),
        row({ id: 'r8', name: 'Masası Hazır', status: 'CONFIRMED', guest, queued: true, guestUrl: own, startsAt: '2027-03-10T05:00:00.000Z' }),
        row({ id: 'r4', name: 'Gelen', status: 'COMPLETED', guest, reviewUrl: own + '2' }),
        row({ id: 'r5', name: 'Yorumlayan', status: 'COMPLETED', guest, review: { stars: 5, comment: null, at: '2027-03-10T20:00:00.000Z' }, reviewUrl: null }),
        row({ id: 'r6', name: 'Reddedilen', status: 'REJECTED', guest, guestUrl: own }),
      ], [row({ id: 'r7', name: 'İsteyen', status: 'PENDING', guest, guestUrl: own })]),
    });
    const main = await region('Rezervasyonlar');
    await userEvent.click(main.getByRole('button', { name: 'Kapananları göster (1)' }));
    const link = (scope: { getByRole: typeof main.getByRole }, name: string) => within(scope.getByRole('group', { name: `19:30 ${name}` })).queryByRole('link', { name: /WhatsApp/ });
    const sent = (el: HTMLElement | null) => new URL(el!.getAttribute('href')!);
    const confirmed = sent(link(main, 'Deniz Misafir'));
    expect(confirmed.origin + confirmed.pathname).toBe('https://wa.me/905321112233');
    expect(confirmed.searchParams.get('text')).toMatch(/Deniz Misafir.*Yılmaz Kafe Kadıköy.*19:30.*4 kişi/s);
    expect(confirmed.searchParams.get('text')).toContain(own);
    expect(link(main, 'Telefonsuz')).toBeNull();
    expect(sent(link(main, 'Gelen')).searchParams.get('text')).toContain(own + '2');
    expect(link(main, 'Yorumlayan')).toBeNull();
    expect(sent(link(main, 'Reddedilen')).searchParams.get('text')).toMatch(/yer ayıramadık/);
    const waiting = await region('Bekleme listesi');
    const inLine = within(waiting.getByRole('group', { name: /Sırada Bekleyen/ }));
    expect(sent(inLine.getByRole('link', { name: 'Masa hazır, WhatsApp’tan yaz' })).searchParams.get('text')).toMatch(/masanız hazır/i);
    expect(sent(inLine.getByRole('link', { name: 'Sıra sayfasını WhatsApp’tan yaz' })).searchParams.get('text')).toContain(own + '3');
    expect(sent(link(main, 'Masası Hazır')).searchParams.get('text')).toMatch(/masanız hazır/i);
    // Karar verilmemiş isteğe ileti yoktur: önce onaylanır ya da reddedilir.
    expect(link(await region('Onay bekleyen istekler'), 'İsteyen')).toBeNull();
  });

  it('yeni rezervasyonda uygun masa kendiliğinden seçilir; engelli misafir ancak onayla alınır', async () => {
    const { api } = open({
      [`GET ${K}`]: list(),
      [`POST ${K}/guests/lookup`]: { guest: { ...guest, blocked: true, block: { note: 'Hesabı ödemedi', at: '2027-01-01T10:00:00.000Z', byName: 'Ayşe' } } },
      [`POST ${K}`]: (r: FakeRequest) => (r.body.acceptBlocked ? reply(201, row()) : reply(409, { code: 'RESERVATION_GUEST_BLOCKED', message: 'Bu misafir engelli. Notunu okuyun; yine de almak için onaylayın.' })),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Rezervasyon al' }));
    const d = within(await screen.findByRole('dialog', { name: 'Rezervasyon al' }));
    await userEvent.type(d.getByLabelText(/^Telefon/), '0532 111 22 33');
    await userEvent.type(d.getByLabelText(/^Misafirin adı/), 'Deniz');
    expect(await d.findByText('Hesabı ödemedi')).toBeInTheDocument();
    expect(d.getByText(/3 ziyaret/)).toHaveTextContent('1 kez gelmedi');
    await userEvent.clear(d.getByLabelText(/^Kişi sayısı/));
    await userEvent.type(d.getByLabelText(/^Kişi sayısı/), '5');
    const m2 = await d.findByRole('button', { name: /^M2/ });
    await waitFor(() => expect(m2).toHaveAttribute('aria-pressed', 'true'));
    expect(d.getByRole('button', { name: /^M1/ })).toBeDisabled();
    await waitFor(() => expect(d.getByRole('button', { name: 'Kaydet' })).toBeEnabled());
    await userEvent.click(d.getByRole('button', { name: 'Kaydet' }));
    await userEvent.click(await d.findByRole('button', { name: 'Yine de al' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const sent = api.find('POST', K).map((c) => c.body);
    expect(sent[0]).toMatchObject({ name: 'Deniz', phone: '0532 111 22 33', partySize: 5, day: '2027-03-10', durationMinutes: 120, status: 'CONFIRMED', tableIds: [M2] });
    expect(sent[0].acceptBlocked).toBeUndefined();
    expect(sent[1].acceptBlocked).toBe(true);
  });

  it('yeni gün yüklenirken önceki günün kayıtlarında işlem yapılamaz; gelince doğru kayıt açılır', async () => {
    let release = () => {};
    const wait = new Promise<void>((done) => { release = done; });
    const { api } = open({
      [`GET ${K}`]: async (r: FakeRequest) => {
        if (r.query.get('day') !== '2027-03-11') return list([row(), row({ id: 'r2', name: 'Bekleyen Kişi', status: 'WAITING', tables: [] })], [row({ id: 'r5', name: 'İsteyen', status: 'PENDING' })]);
        await wait;
        return { ...list([row({ id: 'r7', name: 'Yarınki', day: '2027-03-11' })]), day: '2027-03-11' };
      },
      [`POST ${K}/r7/cancel`]: row({ id: 'r7', status: 'CANCELLED' }),
    });
    await screen.findByRole('group', { name: '19:30 Deniz Misafir' });
    await userEvent.click(screen.getByRole('button', { name: 'Sonraki gün' }));
    await waitFor(() => expect(api.find('GET', K).at(-1)!.query.get('day')).toBe('2027-03-11'));
    expect(screen.getByLabelText('Gün')).toHaveValue('2027-03-11');
    expect(screen.queryByText('Deniz Misafir')).toBeNull();
    expect(screen.queryByText('Bekleyen Kişi')).toBeNull();
    expect(screen.queryByRole('button', { name: /^(İptal et|Düzelt|Masa ver|Onayla|Reddet)$/ })).toBeNull();
    release();
    await userEvent.click(within(await screen.findByRole('group', { name: '19:30 Yarınki' })).getByRole('button', { name: 'İptal et' }));
    const c = within(await screen.findByRole('dialog'));
    expect(c.getByText(/Yarınki/)).toBeInTheDocument();
    await userEvent.click(c.getByRole('button', { name: 'Rezervasyonu iptal et' }));
    await waitFor(() => expect(api.find('POST', `${K}/r7/cancel`)).toHaveLength(1));
  });

  it('gün açılamazsa bugüne dönülebilir', async () => {
    open({ [`GET ${K}`]: (r: FakeRequest) => (r.query.get('day') ? reply(400, { message: 'Gün okunamadı.' }) : list([row()])) });
    await screen.findByRole('group', { name: '19:30 Deniz Misafir' });
    await userEvent.click(screen.getByRole('button', { name: 'Sonraki gün' }));
    expect(await screen.findByText('Gün okunamadı.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Bugün' }));
    expect(await screen.findByRole('group', { name: '19:30 Deniz Misafir' })).toBeInTheDocument();
  });

  it('telefon değişince önceki misafirin adı, kartı ve engel onayı yeni numaraya geçmez; elle yazılan ad kalır', async () => {
    let release = () => {};
    const wait = new Promise<void>((done) => { release = done; });
    const { api } = open({
      [`GET ${K}`]: list(),
      [`POST ${K}/guests/lookup`]: async (r: FakeRequest) => {
        if (/22 33$/.test(r.body.phone)) return { guest: { ...guest, blocked: true } };
        await wait;
        return { guest: null };
      },
      [`POST ${K}`]: (r: FakeRequest) => (/22 33$/.test(r.body.phone) && !r.body.acceptBlocked ? reply(409, { code: 'RESERVATION_GUEST_BLOCKED', message: 'Bu misafir engelli.' }) : reply(201, row())),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Rezervasyon al' }));
    const d = within(await screen.findByRole('dialog', { name: 'Rezervasyon al' }));
    const [phone, name] = [d.getByLabelText(/^Telefon/), d.getByLabelText(/^Misafirin adı/)];
    const kaydet = async () => {
      await waitFor(() => expect(d.getByRole('button', { name: 'Kaydet' })).toBeEnabled());
      await userEvent.click(d.getByRole('button', { name: 'Kaydet' }));
    };
    await userEvent.type(phone, '0532 111 22 33');
    await waitFor(() => expect(name).toHaveValue('Deniz M.'));
    await kaydet();
    expect(await d.findByRole('button', { name: 'Yine de al' })).toBeInTheDocument();
    await userEvent.clear(phone);
    await userEvent.type(phone, '0532 999 88 77');
    expect(name).toHaveValue('');
    expect(d.queryByText(/3 ziyaret/)).toBeNull();
    expect(d.queryByRole('button', { name: 'Yine de al' })).toBeNull();
    // İkinci arama sürerken de eski sonuç uygulanmaz.
    await waitFor(() => expect(api.find('POST', `${K}/guests/lookup`)).toHaveLength(2));
    expect(name).toHaveValue('');
    expect(d.queryByText(/3 ziyaret/)).toBeNull();
    release();
    await kaydet();
    expect(await d.findByText('Misafirin adını yazın.')).toBeInTheDocument();
    await userEvent.type(name, 'Selin');
    await userEvent.type(phone, '{Backspace}6');
    expect(name).toHaveValue('Selin');
    await kaydet();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const last = api.find('POST', K).at(-1)!.body;
    expect(last).toMatchObject({ name: 'Selin', phone: '0532 999 88 76' });
    expect(last.acceptBlocked).toBeUndefined();
  });

  it('kişi sayısı değişince yeni masa önerisi gelmeden eski masayla kaydedilmez', async () => {
    const { api } = open({
      [`GET ${K}`]: list(),
      [`POST ${K}/suggest`]: (r: FakeRequest) => (r.body.partySize > 4 ? suggest : { ...suggest, tables: tables.map((x) => ({ ...x, free: true })), suggested: [M1] }),
      [`POST ${K}`]: reply(201, row()),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Rezervasyon al' }));
    const d = within(await screen.findByRole('dialog', { name: 'Rezervasyon al' }));
    await waitFor(() => expect(d.getByRole('button', { name: /^M1/ })).toHaveAttribute('aria-pressed', 'true'));
    await userEvent.type(d.getByLabelText(/^Misafirin adı/), 'Can');
    await userEvent.clear(d.getByLabelText(/^Kişi sayısı/));
    await userEvent.type(d.getByLabelText(/^Kişi sayısı/), '6');
    expect(d.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    await waitFor(() => expect(d.getByRole('button', { name: 'Kaydet' })).toBeEnabled());
    await userEvent.click(d.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', K)[0]?.body).toMatchObject({ partySize: 6, tableIds: [M2] }));
  });

  it.each([
    ['Bekleme listesi', 'WAITING', 'Masa ver', 'Masa ver', 'Masayı ver'],
    ['Onay bekleyen istekler', 'PENDING', 'Onayla', 'İsteği onayla', 'Onayla'],
  ] as const)('%s: ilk masa önerisi gelmeden kayıt yazılmaz, gelince önerilen masayla bir kez yazılır', async (section, status, action, title, go) => {
    let release = () => {};
    const wait = new Promise<void>((done) => { release = done; });
    const r = row({ id: 'r5', status, tables: [] });
    const { api } = open({
      [`GET ${K}`]: status === 'WAITING' ? list([r]) : list([], [r]),
      [`POST ${K}/suggest`]: async () => { await wait; return suggest; },
      [`POST ${K}/r5/confirm`]: row({ id: 'r5' }),
    });
    await userEvent.click((await region(section)).getByRole('button', { name: action }));
    const button = within(await screen.findByRole('dialog', { name: title })).getByRole('button', { name: go });
    expect(button).toBeDisabled();
    await waitFor(() => expect(api.find('POST', `${K}/suggest`)).toHaveLength(1));
    expect(button).toBeDisabled();
    release();
    await waitFor(() => expect(button).toBeEnabled());
    await userEvent.click(button);
    await waitFor(() => expect(api.find('POST', `${K}/r5/confirm`)).toHaveLength(1));
    expect(api.find('POST', `${K}/r5/confirm`)[0].body).toMatchObject({ tableIds: [M2] });
  });

  it('öneri hata verince masasız kaydedilebilir; kişi değişince yeni öneri yine beklenir', async () => {
    let release = () => {};
    const wait = new Promise<void>((done) => { release = done; });
    const { api } = open({
      [`GET ${K}`]: list(),
      [`POST ${K}/suggest`]: async (r: FakeRequest) => {
        if (r.body.partySize === 2) return reply(400, { message: 'Öneri alınamadı.' });
        await wait;
        return suggest;
      },
      [`POST ${K}`]: reply(201, row()),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Rezervasyon al' }));
    const d = within(await screen.findByRole('dialog', { name: 'Rezervasyon al' }));
    await userEvent.type(d.getByLabelText(/^Misafirin adı/), 'Can');
    expect(await d.findByText('Öneri alınamadı.')).toBeInTheDocument();
    expect(d.getByRole('button', { name: 'Kaydet' })).toBeEnabled();
    await userEvent.clear(d.getByLabelText(/^Kişi sayısı/));
    await userEvent.type(d.getByLabelText(/^Kişi sayısı/), '6');
    expect(d.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    release();
    await waitFor(() => expect(d.getByRole('button', { name: 'Kaydet' })).toBeEnabled());
    await userEvent.click(d.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', K)[0]?.body).toMatchObject({ partySize: 6, tableIds: [M2] }));
  });

  it('engel onayı da yeni masa önerisini bekler', async () => {
    let release = () => {};
    const wait = new Promise<void>((done) => { release = done; });
    const { api } = open({
      [`GET ${K}`]: list(),
      [`POST ${K}/suggest`]: async (r: FakeRequest) => {
        const free = tables.map((x) => ({ ...x, free: true }));
        if (r.body.partySize < 9) return { ...suggest, tables: free, suggested: [M2] };
        await wait;
        return { ...suggest, tables: free, suggested: [M1, M2] };
      },
      [`POST ${K}`]: (r: FakeRequest) => (r.body.acceptBlocked ? reply(201, row()) : reply(409, { code: 'RESERVATION_GUEST_BLOCKED', message: 'Bu misafir engelli.' })),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Rezervasyon al' }));
    const d = within(await screen.findByRole('dialog', { name: 'Rezervasyon al' }));
    await userEvent.type(d.getByLabelText(/^Misafirin adı/), 'Can');
    await waitFor(() => expect(d.getByRole('button', { name: 'Kaydet' })).toBeEnabled());
    await userEvent.click(d.getByRole('button', { name: 'Kaydet' }));
    const accept = await d.findByRole('button', { name: 'Yine de al' });
    await userEvent.clear(d.getByLabelText(/^Kişi sayısı/));
    await userEvent.type(d.getByLabelText(/^Kişi sayısı/), '9');
    await waitFor(() => expect(api.find('POST', `${K}/suggest`).at(-1)!.body.partySize).toBe(9));
    expect(accept).toBeDisabled();
    expect(d.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    release();
    await waitFor(() => expect(d.getByRole('button', { name: 'Yine de al' })).toBeEnabled());
    await userEvent.click(d.getByRole('button', { name: 'Yine de al' }));
    await waitFor(() => expect(api.find('POST', K)).toHaveLength(2));
    expect(api.find('POST', K)[1].body).toMatchObject({ partySize: 9, tableIds: [M1, M2], acceptBlocked: true });
  });

  it('yanıtı kaybolan kayıtta öneri değişse de gönderilen masa seçili kalır ve aynısı yinelenir', async () => {
    let saves = 0;
    const { api } = open({
      [`GET ${K}`]: list(),
      // Kayıt yazıldı: ilk masa artık dolu, sunucu ikinciyi önerir.
      [`POST ${K}/suggest`]: () => ({ ...suggest, tables: tables.map((x) => ({ ...x, free: x.id === M2 || !saves })), suggested: [saves ? M2 : M1] }),
      [`POST ${K}`]: () => (++saves === 1 ? reply(502, {}) : reply(201, row())),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Rezervasyon al' }));
    const d = within(await screen.findByRole('dialog', { name: 'Rezervasyon al' }));
    await userEvent.type(d.getByLabelText(/^Misafirin adı/), 'Can');
    await waitFor(() => expect(d.getByRole('button', { name: /^M1/ })).toHaveAttribute('aria-pressed', 'true'));
    await waitFor(() => expect(d.getByRole('button', { name: 'Kaydet' })).toBeEnabled());
    const asked = api.find('POST', `${K}/suggest`).length;
    await userEvent.click(d.getByRole('button', { name: 'Kaydet' }));
    await d.findByText(/ikinci kayıt açılmaz/);
    await waitFor(() => expect(api.find('POST', `${K}/suggest`).length).toBeGreaterThan(asked));
    await waitFor(() => expect(d.getByRole('button', { name: /^M1/ })).toHaveTextContent('ayrılmış'));
    expect(d.getByRole('button', { name: /^M1/ })).toHaveAttribute('aria-pressed', 'true');
    expect(d.getByRole('button', { name: /^M2/ })).toHaveAttribute('aria-pressed', 'false');
    // Kendi yazdığı kayıt yüzünden "başka masa seçin" denmez.
    expect(d.queryByText(/bu saatte ayrılmış/)).toBeNull();
    await userEvent.click(d.getByRole('button', { name: 'Yeniden dene' }));
    await waitFor(() => expect(api.find('POST', K)).toHaveLength(2));
    const [one, two] = api.find('POST', K).map((c) => c.body);
    expect(two).toEqual(one);
  });

  it('bekleme listesine alınan misafirden gün, saat ve masa istenmez', async () => {
    const { api } = open({ [`GET ${K}`]: list(), [`POST ${K}`]: reply(201, row({ status: 'WAITING' })) });
    await userEvent.click(await screen.findByRole('button', { name: 'Rezervasyon al' }));
    const d = within(await screen.findByRole('dialog'));
    await userEvent.click(d.getByRole('button', { name: 'Bekleme listesi' }));
    expect(d.queryByLabelText('Saat')).toBeNull();
    await userEvent.type(d.getByLabelText(/^Misafirin adı/), 'Can');
    await userEvent.click(d.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', K)).toHaveLength(1));
    const { clientRequestId, ...body } = api.find('POST', K)[0].body;
    expect(clientRequestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(body).toEqual({ name: 'Can', partySize: 2, status: 'WAITING' });
  });

  it('düzeltmede yalnız değişen gider; yanıt kaybolursa alanlar kilitlenir ve aynı istek yinelenir', async () => {
    let n = 0;
    const { api } = open({
      [`GET ${K}`]: list([row({ version: 7, guest })]),
      [`PUT ${K}/r1`]: () => (++n === 1 ? reply(502, {}) : row({ version: 8 })),
    });
    const card = within(await screen.findByRole('group', { name: '19:30 Deniz Misafir' }));
    await userEvent.click(card.getByRole('button', { name: 'Düzelt' }));
    const d = within(await screen.findByRole('dialog', { name: 'Rezervasyonu düzelt' }));
    // Kendi masası, başkası tutmadıkça dolu sayılmaz.
    expect(d.getByRole('button', { name: /^M1/ })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.type(d.getByLabelText(/^Not/), 'Doğum günü');
    await userEvent.click(d.getByRole('button', { name: 'Kaydet' }));
    await d.findByText(/ikinci kayıt açılmaz/);
    expect(d.getByLabelText(/^Not/)).toBeDisabled();
    await userEvent.click(d.getByRole('button', { name: 'Yeniden dene' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const [a, b] = api.find('PUT', `${K}/r1`).map((c) => c.body);
    expect(b).toEqual(a);
    expect(a).toEqual({ clientRequestId: a.clientRequestId, version: 7, note: 'Doğum günü' });
    expect(api.find('POST', `${K}/suggest`).at(-1)!.body).toMatchObject({ exceptId: 'r1' });
  });

  it('istek masasıyla onaylanır, reddin ve iptalin nedeni gider; saati gelmeyene "gelmedi" sunulmaz', async () => {
    const pending = row({ id: 'r5', name: 'İsteyen', status: 'PENDING', tables: [] });
    const { api } = open({
      [`GET ${K}`]: list([row({ startsAt: '2027-03-10T09:00:00.000Z', time: '12:00' }), row({ id: 'r9', name: 'Akşamki' })], [pending]),
      [`POST ${K}/r5/confirm`]: row({ id: 'r5' }),
      [`POST ${K}/r1/no-show`]: row({ status: 'NO_SHOW' }),
      [`POST ${K}/r9/cancel`]: row({ status: 'CANCELLED' }),
    });
    await userEvent.click((await region('Onay bekleyen istekler')).getByRole('button', { name: 'Onayla' }));
    const d = within(await screen.findByRole('dialog', { name: 'İsteği onayla' }));
    await waitFor(() => expect(d.getByRole('button', { name: /^M2/ })).toHaveAttribute('aria-pressed', 'true'));
    await userEvent.click(d.getByRole('button', { name: 'Onayla' }));
    await waitFor(() => expect(api.find('POST', `${K}/r5/confirm`)[0]?.body).toMatchObject({ version: 1, tableIds: [M2] }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const main = await region('Rezervasyonlar');
    const late = within(main.getByRole('group', { name: '19:30 Akşamki' }));
    expect(late.queryByRole('button', { name: 'Gelmedi' })).toBeNull();
    await userEvent.click(within(main.getByRole('group', { name: '12:00 Deniz Misafir' })).getByRole('button', { name: 'Gelmedi' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Gelmedi işaretle' }));
    await waitFor(() => expect(api.find('POST', `${K}/r1/no-show`)).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await userEvent.click(late.getByRole('button', { name: 'İptal et' }));
    const c = within(await screen.findByRole('dialog'));
    await userEvent.type(c.getByLabelText(/^Neden/), 'Misafir vazgeçti');
    await userEvent.click(c.getByRole('button', { name: 'Rezervasyonu iptal et' }));
    await waitFor(() => expect(api.find('POST', `${K}/r9/cancel`)[0]?.body).toMatchObject({ version: 1, reason: 'Misafir vazgeçti' }));
  });

  it('misafir kartı: geçmiş, engel ve KVKK silme; geçmiş izni olmayana engel sunulmaz', async () => {
    const { api, unmount } = open({
      [`GET ${K}`]: list([row({ guest })]),
      [`GET ${K}/guests/${GUEST}`]: { guest, reservations: [row({ id: 'eski', status: 'NO_SHOW', day: '2027-01-05' })] },
      [`PUT ${K}/guests/${GUEST}`]: { guest },
      [`DELETE ${K}/guests/${GUEST}`]: reply(409, { code: 'GUEST_BUSY', message: 'Misafirin açık rezervasyonu var.' }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Deniz M. kartını aç' }));
    const d = within(await screen.findByRole('dialog', { name: 'Misafir kartı' }));
    expect(await d.findByText('Gelmedi')).toBeInTheDocument();
    await userEvent.type(d.getByLabelText(/^Engel nedeni/), 'İki kez gelmedi');
    await userEvent.click(d.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', `${K}/guests/${GUEST}`)[0]?.body).toEqual({ block: 'İki kez gelmedi' }));
    await userEvent.click(d.getByRole('button', { name: 'Misafiri sil (KVKK)' }));
    expect(d.getByText(/Engel de silinir/)).toBeInTheDocument();
    await userEvent.click(d.getByRole('button', { name: 'Evet, misafiri sil' }));
    expect(await d.findByText('Misafirin açık rezervasyonu var.')).toBeInTheDocument();
    unmount();

    const { noShows: _n, cancelled: _c, lastNoShowAt: _l, blocked: _b, block: _k, ...plain } = guest;
    open({ [`GET ${K}`]: list([row({ guest: plain })]), [`GET ${K}/guests/${GUEST}`]: { guest: plain } }, { POS_RESERVATION: 'BRANCH' });
    await userEvent.click(await screen.findByRole('button', { name: 'Deniz M. kartını aç' }));
    const s = within(await screen.findByRole('dialog', { name: 'Misafir kartı' }));
    expect(await s.findByLabelText(/^Misafir notu/)).toBeInTheDocument();
    expect(s.queryByLabelText(/^Engel nedeni/)).toBeNull();
    expect(s.queryByRole('button', { name: 'Misafiri sil (KVKK)' })).toBeNull();
  });

  it('sonuçlar: gelmeme oranı, çok gelinmeyen grup ve aranacaklar; misafir kartı açılır', async () => {
    const results = {
      days: 90, from: '2026-12-11', to: '2027-03-10', came: 34, guests: 102, noShow: 6, lostGuests: 24, cancelled: 3, unmarked: 2, measured: true,
      worst: [{ kind: 'LEAD', key: 'LONG', total: 12, noShow: 5 }, { kind: 'DAY', key: '5', total: 10, noShow: 3 }, { kind: 'HOUR', key: '23', total: 10, noShow: 3 }], queue: { seated: 20, left: 4, unmarked: 3, minutes: 12 },
      spend: { amount: 5_000_000, guests: 100, otherAmount: 4_000_000, otherGuests: 100 },
      calls: [{ id: 'r9', name: 'Gelmeyen Kişi', partySize: 4, startsAt: '2027-03-12T16:30:00.000Z', guestId: GUEST, phone: '905321112233', noShows: 2, visits: 1 }], callCount: 1,
    };
    open({ [`GET ${K}`]: { ...list([]), results: true }, [`GET ${K}/results`]: results, [`GET ${K}/guests/${GUEST}`]: { guest, reservations: [] } });
    await userEvent.click(await screen.findByRole('button', { name: 'Sonuçlar' }));
    const box = within(await screen.findByRole('dialog', { name: 'Rezervasyonların sonucu' }));
    expect(await box.findByText('34 geldi, 6 gelmedi (%15)')).toBeInTheDocument();
    expect(box.getByText(/kişi başı ₺500, ötekilerde ₺400\. Gelmeyen 24 kişi aynı harcasaydı yaklaşık ₺12\.000 olurdu\./)).toBeInTheDocument();
    expect(box.getByText(/^2 rezervasyonun sonucu işaretlenmemiş/)).toBeInTheDocument();
    const worst = within(box.getByRole('region', { name: 'En çok gelinmeyenler' })).getAllByRole('listitem').map((x) => x.textContent);
    expect(worst).toEqual(['Bir hafta ve daha önce alınanlar12 rezervasyon, 5 gelmedi (%42)', 'Cuma10 rezervasyon, 3 gelmedi (%30)', 'Saat 23:00 ile 00:00 arası10 rezervasyon, 3 gelmedi (%30)']);
    expect(box.getByText('20 misafir oturdu, 4 oturmadan çıktı · sonucu işaretlenmemiş: 3 · çoğunlukla 12 dk beklendi')).toBeInTheDocument();
    const calls = within(box.getByRole('region', { name: 'Önümüzdeki hafta aranacaklar' }));
    expect(calls.getByRole('listitem')).toHaveTextContent(/19:30 · 4 kişi · 2 kez gelmedi · 1 ziyaret/);
    expect(calls.getByRole('link', { name: '0532 111 22 33' })).toHaveAttribute('href', 'tel:+905321112233');
    await userEvent.click(calls.getByRole('button', { name: 'Gelmeyen Kişi kartını aç' }));
    expect(await screen.findByLabelText('Misafir notu')).toBeInTheDocument();
  });

  it('sonuçlar: işaretsiz çoksa oran yazmaz ve neden yazmadığını söyler', async () => {
    open({ [`GET ${K}`]: { ...list([]), results: true }, [`GET ${K}/results`]: { days: 90, from: '2026-12-11', to: '2027-03-10', came: 5, guests: 12, noShow: 4, lostGuests: 9, cancelled: 0, unmarked: 30, measured: false, worst: [], queue: null, spend: null, calls: [], callCount: 0 } });
    await userEvent.click(await screen.findByRole('button', { name: 'Sonuçlar' }));
    const box = within(await screen.findByRole('dialog', { name: 'Rezervasyonların sonucu' }));
    expect(await box.findByText('5 geldi, 4 gelmedi')).toBeInTheDocument();
    expect(box.getByText(/^30 rezervasyonun sonucu işaretlenmemiş.*gelmeme oranı yazılmıyor\.$/)).toBeInTheDocument();
    expect(box.queryByText(/%/)).toBeNull();
  });

  it('sonuçlar: geçmiş izni yoksa düğme yok; satış izni yoksa tutar yazmaz, kayıt yoksa söylenir', async () => {
    const { unmount } = open({ [`GET ${K}`]: list([]) });
    await screen.findByRole('button', { name: 'Rezervasyon al' });
    expect(screen.queryByRole('button', { name: 'Sonuçlar' })).toBeNull();
    unmount();
    open({ [`GET ${K}`]: { ...list([]), results: true }, [`GET ${K}/results`]: { days: 90, from: '2026-12-11', to: '2027-03-10', came: 0, guests: 0, noShow: 0, lostGuests: 0, cancelled: 0, unmarked: 0, measured: true, worst: [], queue: null, spend: null, calls: [], callCount: 0 } });
    await userEvent.click(await screen.findByRole('button', { name: 'Sonuçlar' }));
    expect(await screen.findByText('Son 90 günde sonuçlanan rezervasyon yok')).toBeInTheDocument();
  });
});
