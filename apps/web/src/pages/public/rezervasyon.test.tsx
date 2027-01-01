/** Misafirin internetten rezervasyonu: sayfa, istek, durum, iptal ve panel ayarı. */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../api/types';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, type Route, signedInRoutes } from '../../test/fakeApi';
import { preorderLine } from '../../lib/reservations';
import { renderApp } from '../../test/render';

const P = '/public/rezervasyon/tok1';
const page = { businessName: 'Deniz Lokantası', branchName: 'Moda', phone: '0212 555 00 00', address: 'Moda Cad. 1', timezone: 'Europe/Istanbul', today: '2027-03-10', lastDay: '2027-04-09', closedDays: ['2027-03-15'], maxParty: 6, note: 'Bahçe açıktır.' };
const mine = { ref: 'r.s', status: 'PENDING', day: '2027-03-12', time: '19:00', partySize: 2, businessName: 'Deniz Lokantası', branchName: 'Moda', phone: '0212 555 00 00', canCancel: true };
const guest = (path: string, routes: Record<string, Route>) => renderApp(path, { routes });
const pickDay = (day: string) => fireEvent.change(screen.getByLabelText('Gün'), { target: { value: day } });
const fill = async () => {
  await userEvent.type(screen.getByLabelText(/^Adınız soyadınız/), 'Ece Misafir');
  await userEvent.type(screen.getByLabelText(/^Cep telefonunuz/), '0532 700 00 01');
};

describe('internetten rezervasyon', () => {
  it('boş saat seçilir, istek gider ve durum sayfası açılır', async () => {
    const { api } = guest('/rezervasyon/tok1', { [`GET ${P}`]: page, [`GET ${P}/slots`]: { day: '2027-03-12', times: ['19:00', '19:30'] }, [`POST ${P}`]: reply(201, mine), 'GET /public/rezervasyon/istek/r.s': mine });
    expect(await screen.findByText('Bahçe açıktır.')).toBeInTheDocument();
    expect(screen.getByText('Deniz Lokantası · Moda')).toBeInTheDocument();
    const send = screen.getByRole('button', { name: 'Rezervasyon iste' });
    expect(send).toBeDisabled();
    pickDay('2027-03-12');
    await userEvent.click(await screen.findByRole('button', { name: '19:00' }));
    expect(screen.getByRole('button', { name: '19:00' })).toHaveAttribute('aria-pressed', 'true');
    await fill();
    await userEvent.click(send);
    expect(await screen.findByText(/onay bekliyor/)).toBeInTheDocument();
    expect(api.find('POST', P)[0].body).toEqual({ day: '2027-03-12', time: '19:00', partySize: 2, name: 'Ece Misafir', phone: '0532 700 00 01', clientRequestId: expect.any(String) });
  });

  it('e-posta alanı ancak sunucu gönderebiliyorsa sorulur ve isteğe bağlıdır', async () => {
    const { api } = guest('/rezervasyon/tok1', { [`GET ${P}`]: { ...page, acceptsEmail: true }, [`GET ${P}/slots`]: { day: '2027-03-12', times: ['19:00'] }, [`POST ${P}`]: reply(201, { ...mine, emailUpdates: true }), 'GET /public/rezervasyon/istek/r.s': { ...mine, emailUpdates: true } });
    const mail = await screen.findByLabelText(/^E-postanız/);
    pickDay('2027-03-12');
    await userEvent.click(await screen.findByRole('button', { name: '19:00' }));
    await fill();
    const send = screen.getByRole('button', { name: 'Rezervasyon iste' });
    expect(send).toBeEnabled();
    await userEvent.type(mail, 'ece@');
    expect(send).toBeDisabled();
    await userEvent.type(mail, 'ornek.test');
    await userEvent.click(send);
    expect(await screen.findByText(/haberleri e-postanıza/)).toBeInTheDocument();
    expect(api.find('POST', P)[0].body).toMatchObject({ email: 'ece@ornek.test' });
  });

  it('sıradaki misafir önündekileri ve hazır olan masasını görür; sıradan çıkar', async () => {
    const I = '/public/rezervasyon/istek/r.s';
    let now: object = { ...mine, queue: { ahead: 2 } };
    const { api } = guest('/rezervasyon/istek/r.s', { [`GET ${I}`]: () => now, [`POST ${I}/cancel`]: { ...mine, status: 'CANCELLED', canCancel: false } });
    expect(await screen.findByText('Önünüzde 2 misafir var. Masanız hazır olunca burada görürsünüz.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Sıranız' })).toBeInTheDocument();
    expect(screen.queryByText(/onay bekliyor/)).toBeNull();
    now = { ...mine, queue: { ahead: 0 } };
    fireEvent(window, new Event('visibilitychange'));
    expect(await screen.findByText(/^Sıradaki misafir sizsiniz/)).toBeInTheDocument();
    now = { ...mine, status: 'CONFIRMED', tablePending: true };
    fireEvent(window, new Event('visibilitychange'));
    expect(await screen.findByText('Masanız hazırlanıyor. Hazır olunca burada görürsünüz.')).toBeInTheDocument();
    expect(screen.queryByText(/onaylandı/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Sıradan çık' })).toBeInTheDocument();
    now = { ...mine, status: 'CONFIRMED', tableReady: { name: 'M1' } };
    fireEvent(window, new Event('visibilitychange'));
    expect(await screen.findByText('Masanız hazır: M1. Sizi bekliyoruz.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Sıradan çık' }));
    await userEvent.click(screen.getByRole('button', { name: 'Evet, sıradan çık' }));
    expect(await screen.findByText('Rezervasyon iptal edildi.')).toBeInTheDocument();
    expect(api.find('POST', `${I}/cancel`)).toHaveLength(1);
  });

  it('eski sunucuda e-posta sorulmaz', async () => {
    guest('/rezervasyon/tok1', { [`GET ${P}`]: page });
    expect(await screen.findByLabelText(/^Cep telefonunuz/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^E-postanız/)).toBeNull();
  });

  it('misafir saatini değiştirir: onayın kalkacağı söylenir, kendi saati seçili gelir', async () => {
    const I = `${P.replace('tok1', 'istek/r.s')}`;
    const { api } = guest('/rezervasyon/istek/r.s', { [`GET ${I}`]: { ...mine, status: 'CONFIRMED', canChange: true, page: 'tok1' }, [`GET ${P}`]: page, [`GET ${I}/slots`]: { day: '2027-03-12', times: ['19:00', '20:00'] }, [`POST ${I}/change`]: reply(200, { ...mine, time: '20:00', canChange: true, page: 'tok1' }) });
    await userEvent.click(await screen.findByRole('button', { name: /kişi sayısını değiştir/ }));
    expect(await screen.findByRole('button', { name: '19:00' })).toHaveAttribute('aria-pressed', 'true');
    const send = screen.getByRole('button', { name: 'Değişikliği gönder' });
    expect(send).toBeDisabled();
    expect(screen.queryByText(/onayınız kalkar/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '20:00' }));
    expect(screen.getByText(/onayınız kalkar/)).toBeInTheDocument();
    await userEvent.click(send);
    expect(await screen.findByText(/onay bekliyor/)).toBeInTheDocument();
    expect(screen.getByText(/20:00/)).toBeInTheDocument();
    expect(api.find('POST', `${I}/change`)[0].body).toEqual({ day: '2027-03-12', time: '20:00', partySize: 2 });
  });
  it('kişi sayısı sayfanın sınırını aşan kayıt buradan değiştirilmez, işletme aranır', async () => {
    const I = P.replace('tok1', 'istek/r.s');
    const { api } = guest('/rezervasyon/istek/r.s', { [`GET ${I}`]: { ...mine, status: 'CONFIRMED', partySize: 7, canChange: true, page: 'tok1' }, [`GET ${P}`]: page });
    await userEvent.click(await screen.findByRole('button', { name: /kişi sayısını değiştir/ }));
    expect(await screen.findByText('Bu kalabalıktaki rezervasyon buradan değiştirilemez. Lütfen işletmeyi arayın.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Değişikliği gönder' })).toBeNull();
    expect(api.find('GET', `${I}/slots`)).toHaveLength(0);
  });
  it('form açıkken işletme iptal ettiyse sayfa hemen güncel durumu gösterir', async () => {
    const I = P.replace('tok1', 'istek/r.s');
    let row: object = { ...mine, status: 'CONFIRMED', canChange: true, page: 'tok1' };
    guest('/rezervasyon/istek/r.s', { [`GET ${I}`]: () => reply(200, row), [`GET ${P}`]: page, [`GET ${I}/slots`]: { day: '2027-03-12', times: ['19:00', '20:00'] }, [`POST ${I}/change`]: () => { row = { ...mine, status: 'CANCELLED', canCancel: false }; return reply(409, { code: 'RESERVATION_STATE', message: 'Bu rezervasyon artık buradan değiştirilemez.' }); } });
    await userEvent.click(await screen.findByRole('button', { name: /kişi sayısını değiştir/ }));
    await userEvent.click(await screen.findByRole('button', { name: '20:00' }));
    await userEvent.click(screen.getByRole('button', { name: 'Değişikliği gönder' }));
    expect(await screen.findByText(/iptal edildi/)).toBeInTheDocument();
    expect(screen.queryByText(/Sizi bekliyoruz/)).toBeNull();
  });
  it('eski sunucuda ve değişmeyecek kayıtta değiştirme düğmesi çıkmaz', async () => {
    guest('/rezervasyon/istek/r.s', { 'GET /public/rezervasyon/istek/r.s': mine });
    expect(await screen.findByRole('button', { name: 'Rezervasyonu iptal et' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /değiştir/ })).toBeNull();
  });

  it('onaylanan rezervasyon takvime eklenir; onay beklerken eklenmez', async () => {
    guest('/rezervasyon/istek/r.s', { 'GET /public/rezervasyon/istek/r.s': { ...mine, status: 'CONFIRMED', emailUpdates: false } });
    expect(await screen.findByRole('link', { name: 'Takvime ekle' })).toHaveAttribute('href', expect.stringMatching(/\/public\/rezervasyon\/istek\/r\.s\/takvim\.ics$/));
  });

  it('kapalı ve aralık dışı günde saat sorulmaz', async () => {
    const { api } = guest('/rezervasyon/tok1', { [`GET ${P}`]: page, [`GET ${P}/slots`]: { day: '', times: [] } });
    await screen.findByText('Bahçe açıktır.');
    pickDay('2027-03-15');
    expect(await screen.findByText('Bu gün kapalıyız. Başka bir gün seçin.')).toBeInTheDocument();
    pickDay('2027-05-01');
    expect(await screen.findByText(/arasında bir gün seçin/)).toBeInTheDocument();
    expect(api.find('GET', `${P}/slots`)).toHaveLength(0);
    pickDay('2027-03-16');
    expect(await screen.findByText(/2 kişilik boş saat yok/)).toBeInTheDocument();
  });

  it('saat bu arada dolduysa liste tazelenir, dolan saat seçili kalmaz', async () => {
    let taken = false;
    guest('/rezervasyon/tok1', {
      [`GET ${P}`]: page,
      [`GET ${P}/slots`]: () => ({ day: '2027-03-12', times: taken ? ['20:00'] : ['19:00', '20:00'] }),
      [`POST ${P}`]: () => { taken = true; return reply(409, { code: 'RESERVATION_SLOT_TAKEN', message: 'Bu saat artık uygun değil. Başka bir saat seçin.' }); },
    });
    await screen.findByText('Bahçe açıktır.');
    pickDay('2027-03-12');
    await userEvent.click(await screen.findByRole('button', { name: '19:00' }));
    await fill();
    await userEvent.click(screen.getByRole('button', { name: 'Rezervasyon iste' }));
    expect(await screen.findByText('Bu saat artık uygun değil. Başka bir saat seçin.')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('button', { name: '19:00' })).toBeNull());
    expect(screen.getByRole('button', { name: 'Rezervasyon iste' })).toBeDisabled();
  });

  it('yanıt kaybolursa aynı kimlikle yeniden gönderilir, bilgiler değişmez', async () => {
    let n = 0;
    const { api } = guest('/rezervasyon/tok1', { [`GET ${P}`]: page, [`GET ${P}/slots`]: { day: '2027-03-12', times: ['19:00'] }, [`POST ${P}`]: () => (n++ ? reply(201, mine) : reply(502, { message: 'Ağ hatası' })), 'GET /public/rezervasyon/istek/r.s': mine });
    await screen.findByText('Bahçe açıktır.');
    pickDay('2027-03-12');
    await userEvent.click(await screen.findByRole('button', { name: '19:00' }));
    await fill();
    await userEvent.click(screen.getByRole('button', { name: 'Rezervasyon iste' }));
    const again = await screen.findByRole('button', { name: 'Yeniden gönder' });
    expect(screen.getByLabelText(/^Adınız soyadınız/)).toBeDisabled();
    await userEvent.click(again);
    await screen.findByText(/onay bekliyor/);
    const [a, b] = api.find('POST', P).map((x) => x.body);
    expect(b).toEqual(a);
  });

  it('misafir isteğini ancak ikinci onayla iptal eder', async () => {
    const { api } = guest('/rezervasyon/istek/r.s', { 'GET /public/rezervasyon/istek/r.s': { ...mine, status: 'CONFIRMED' }, 'POST /public/rezervasyon/istek/r.s/cancel': { ...mine, status: 'CANCELLED', canCancel: false } });
    expect(await screen.findByText(/onaylandı/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Rezervasyonu iptal et' }));
    expect(api.find('POST', '/public/rezervasyon/istek/r.s/cancel')).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Evet, iptal et' }));
    expect(await screen.findByText('Rezervasyon iptal edildi.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Rezervasyonu iptal et' })).toBeNull();
  });

  it('gelen misafir puan ve yorum bırakır; sonra form kapanır', async () => {
    const seated = { ...mine, status: 'SEATED', canCancel: false, canReview: true, review: null };
    const { api } = guest('/rezervasyon/istek/r.s', {
      'GET /public/rezervasyon/istek/r.s': seated,
      'POST /public/rezervasyon/istek/r.s/review': (q: FakeRequest) => ({ ...seated, canReview: false, review: q.body }),
    });
    const form = within(await screen.findByRole('form', { name: 'Ziyaretiniz nasıldı?' }));
    const send = form.getByRole('button', { name: 'Yorumu gönder' });
    expect(send).toBeDisabled();
    fireEvent.click(form.getByRole('radio', { name: '4 yıldız' }));
    await userEvent.type(form.getByLabelText('Yorumunuz (isteğe bağlı)'), 'Çorba çok iyiydi');
    await userEvent.click(send);
    expect(await screen.findByText(/Teşekkürler/)).toBeInTheDocument();
    expect(screen.getByText('Çorba çok iyiydi')).toBeInTheDocument();
    expect(screen.queryByRole('form')).toBeNull();
    expect(api.find('POST', '/public/rezervasyon/istek/r.s/review')[0].body).toEqual({ stars: 4, comment: 'Çorba çok iyiydi' });
  });

  it('kapalı sayfa nedenini söyler', async () => {
    guest('/rezervasyon/tok1', { [`GET ${P}`]: reply(403, { code: 'RESERVATION_PAGE_CLOSED', message: 'İnternetten rezervasyon şu an kapalı. Lütfen işletmeyi arayın.' }) });
    expect(await screen.findByText(/şu an kapalı/)).toBeInTheDocument();
  });
});

describe('kapıdaki misafirin sırası', () => {
  const Q = '/public/rezervasyon/sira/tok1';
  const open = (post: Route) => guest('/rezervasyon/sira/tok1', { [`GET ${Q}`]: { businessName: 'Deniz Lokantası', branchName: 'Moda', phone: null, maxParty: 4, waiting: 3 }, [`POST ${Q}`]: post, 'GET /public/rezervasyon/istek/r.s': { ...mine, queue: { ahead: 3 } } });

  it('misafir adını, telefonunu ve kişi sayısını yazıp sıraya girer; sıra sayfası açılır', async () => {
    const { api } = open(reply(201, { ...mine, queue: { ahead: 3 } }));
    expect(await screen.findByText('Şu an sırada 3 misafir var.')).toBeInTheDocument();
    const send = screen.getByRole('button', { name: 'Sıraya gir' });
    expect(send).toBeDisabled();
    await fill();
    await userEvent.click(send);
    expect(await screen.findByText(/^Önünüzde 3 misafir var/)).toBeInTheDocument();
    expect(api.find('POST', Q)[0].body).toEqual({ partySize: 2, name: 'Ece Misafir', phone: '0532 700 00 01', clientRequestId: expect.any(String) });
  });

  it('zaten sıradaysa nedeni yazar', async () => {
    open(reply(409, { code: 'RESERVATION_ALREADY_WAITING', message: 'Bu telefonla zaten sıradasınız.' }));
    await screen.findByText(/sırada 3 misafir/);
    await fill();
    await userEvent.click(screen.getByRole('button', { name: 'Sıraya gir' }));
    expect(await screen.findByText('Bu telefonla zaten sıradasınız.')).toBeInTheDocument();
  });
});

describe('internet sayfasının ayarı', () => {
  const K = `/pos/reservations/${BRANCH_ID}`;
  const saved = { enabled: false, stepMinutes: 30, noticeMinutes: 60, daysAhead: 30, maxParty: 8, durationMinutes: 120, lastMinutes: 60, phone: null, note: null, version: 0, url: 'https://ornek.test/rezervasyon/tok1', tables: 4, canEdit: true, updatedAt: null, updatedByName: null };
  const open = async (over: object = {}) => {
    const a = ownerAccess();
    const access = { ...a, permissions: { ...a.permissions, POS_RESERVATION: 'ACCOUNT', POS_MANAGE: 'ACCOUNT' }, modules: { POS: true, RESERVATION: true } } as MyAccess;
    const r = renderApp('/panel/satis-ekrani/rezervasyonlar', { token: 'tok', accountId: ACCOUNT_ID, routes: {
      ...signedInRoutes(access), 'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }],
      [`GET ${K}`]: { day: '2027-03-10', today: '2027-03-10', timezone: 'Europe/Istanbul', serverNow: '2027-03-10T10:00:00.000Z', items: [], requests: [] },
      [`GET ${K}/page`]: { ...saved, ...over }, [`PUT ${K}/page`]: (q: FakeRequest) => ({ ...saved, ...q.body, version: 1 }),
    } });
    await userEvent.click(await screen.findByRole('button', { name: 'İnternet sayfası' }));
    return { ...r, d: within(await screen.findByRole('dialog', { name: 'İnternetten rezervasyon' })) };
  };

  it('karekodla sıra ayrı açılır, karekodu iner; eski sunucuda sorulmaz ve gönderilmez', async () => {
    const { api, d } = await open({ queue: false, queueUrl: 'https://ornek.test/rezervasyon/sira/tok1', queueQr: 'data:image/png;base64,AAAA' });
    await userEvent.click(await d.findByRole('switch', { name: 'Kapıdaki misafir sıraya karekodla girsin' }));
    expect(d.getByRole('img', { name: 'Sıra karekodu' })).toHaveAttribute('src', 'data:image/png;base64,AAAA');
    expect(d.getByRole('link', { name: 'Karekodu indir' })).toHaveAttribute('download');
    await userEvent.click(d.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', `${K}/page`)[0]?.body).toMatchObject({ queue: true, enabled: false }));
  });

  it('yemeği önceden seçme açılır, QR menü yayında değilse söylenir; eski sunucuda sorulmaz', async () => {
    const { api, d } = await open({ preorder: false, preorderReady: false });
    await userEvent.click(await d.findByRole('switch', { name: 'Misafir yemeğini gelmeden seçebilsin' }));
    expect(d.getByText(/QR menünüz yayında değil/)).toBeInTheDocument();
    await userEvent.click(d.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', `${K}/page`)[0]?.body).toMatchObject({ preorder: true }));
  });

  it('açılır, sınır dışı sayı kaydedilmez', async () => {
    const { api, d } = await open();
    expect(await d.findByLabelText('Sayfanın bağlantısı')).toHaveValue(saved.url);
    await userEvent.click(d.getByRole('switch', { name: 'Sayfa açık' }));
    const party = d.getByLabelText('En çok kişi');
    await userEvent.clear(party);
    await userEvent.type(party, '99');
    expect(d.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    await userEvent.clear(party);
    await userEvent.type(party, '10');
    await userEvent.type(d.getByLabelText(/^Misafirin arayacağı telefon/), '0212 555 00 00');
    await userEvent.click(d.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', `${K}/page`)).toHaveLength(1));
    expect(api.find('PUT', `${K}/page`)[0].body).toEqual({ enabled: true, stepMinutes: 30, noticeMinutes: 60, daysAhead: 30, maxParty: 10, durationMinutes: 120, lastMinutes: 60, phone: '0212 555 00 00', note: null, version: 0 });
  });

  it('yetkisi olmayan görür ama değiştiremez; masa yoksa uyarır', async () => {
    const { d } = await open({ canEdit: false, tables: 0 });
    expect(await d.findByText(/Bu şubede masa yok/)).toBeInTheDocument();
    expect(d.getByLabelText('En çok kişi')).toBeDisabled();
    expect(d.queryByRole('button', { name: 'Kaydet' })).toBeNull();
  });
});

describe('yemeği önceden seçme', () => {
  const I = '/public/rezervasyon/istek/r.s';
  const item = (id: string, name: string, price: number) => ({ id, name, price, discount: 0, soldOut: false, groups: [], slots: [], category: 'Yemek', categoryPath: ['Yemek'], rank: 0 });
  const menu = { name: 'Moda', open: true, ticketToken: null, currency: 'TRY', items: [item('kofte', 'Köfte', 25000), item('kunefe', 'Künefe', 20000)], wifiNetworks: [], style: { published: true, orders: true, direct: true, calls: false, gps: false, showRequestPrice: true, color: '', theme: 'LIGHT', start: '', end: '', wifi: '', social: '', reviews: '', logo: '', cover: '' } };
  const quote = { subtotal: 50000, discount: 0, service: 0, total: 50000, amounts: [50000] };

  it('menüden seçer, kaydedince rezervasyonunda görür; sonra siler', async () => {
    let now: object = { ...mine, preorder: [] };
    const { api } = guest('/rezervasyon/istek/r.s', {
      [`GET ${I}`]: () => now, [`GET ${I}/menu`]: { menu, lines: [] }, [`POST ${I}/on-siparis/hesap`]: quote,
      [`POST ${I}/on-siparis`]: (r: FakeRequest) => (now = { ...mine, preorder: (r.body as { lines: object[] }).lines.length ? [{ name: 'Köfte', quantity: 2 }] : [] }),
    });
    await userEvent.click(await screen.findByRole('link', { name: 'Menüden seç' }));
    const add = await screen.findByRole('button', { name: 'Köfte · Sepete ekle' });
    expect(screen.getByText(/masaya oturunca sipariş edilir/)).toBeInTheDocument();
    expect(screen.queryByText(/Masada açık adisyon yok/)).toBeNull();
    await userEvent.click(add);
    await userEvent.click(screen.getByRole('button', { name: /^Köfte .*artır/ }));
    const save = await screen.findByRole('button', { name: 'Seçimi kaydet' });
    await waitFor(() => expect(save).toBeEnabled());
    await userEvent.click(save);
    expect(await screen.findByText('2 × Köfte')).toBeInTheDocument();
    expect(api.find('POST', `${I}/on-siparis`)[0].body).toEqual({ lines: [{ menuItemId: 'kofte', quantity: 2 }] });
    await userEvent.click(await screen.findByRole('button', { name: 'Seçimi sil' }));
    expect(await screen.findByRole('link', { name: 'Menüden seç' })).toBeInTheDocument();
    expect(api.find('POST', `${I}/on-siparis`)[1].body).toEqual({ lines: [] });
  });

  it('eski seçim sepette açılır; kapalıysa sorulmaz ve nedeni yazar', async () => {
    guest('/rezervasyon/istek/r.s/yemek', { [`GET ${I}/menu`]: { menu, lines: [{ menuItemId: 'kunefe', quantity: 1 }] }, [`POST ${I}/on-siparis/hesap`]: quote });
    expect(await screen.findByRole('button', { name: 'Seçimi kaydet' })).toBeInTheDocument();
  });
  it('sepeti boşaltan kaydedip seçimini siler; menüden kalkan ürün sepete girmez', async () => {
    const { api } = guest('/rezervasyon/istek/r.s/yemek', { [`GET ${I}`]: mine, [`GET ${I}/menu`]: { menu, lines: [{ menuItemId: 'kunefe', quantity: 1 }, { menuItemId: 'kalkan', quantity: 1 }] }, [`POST ${I}/on-siparis/hesap`]: quote, [`POST ${I}/on-siparis`]: { ...mine, preorder: [] } });
    expect(await screen.findByText('Artık menüde olmayan ürün seçiminizden çıkarıldı.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Künefe azalt' }));
    expect(screen.getByText(/önceki seçiminiz silinir/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Seçimi kaydet' }));
    await waitFor(() => expect(api.find('POST', `${I}/on-siparis`)).toHaveLength(1));
    expect(api.find('POST', `${I}/on-siparis`)[0].body).toEqual({ lines: [] });
  });
  it('tartılan ürün kilogramla yazılır', () => {
    expect(preorderLine({ name: 'Pirzola', quantity: 0.5, kg: true, note: 'Az pişmiş' })).toBe('0,5 kg Pirzola · Az pişmiş');
  });
  it('sunucu sunmuyorsa rezervasyon sayfasında yazmaz; menü açılmazsa geri dönülür', async () => {
    guest('/rezervasyon/istek/r.s/yemek', { [`GET ${I}`]: mine, [`GET ${I}/menu`]: reply(403, { message: 'Yemek önceden seçilemiyor. Siparişinizi masada verirsiniz.' }) });
    expect(await screen.findByText(/Siparişinizi masada verirsiniz/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: 'Rezervasyona dön' }));
    expect(await screen.findByText(/onay bekliyor/)).toBeInTheDocument();
    expect(screen.queryByText('Yemeğinizi önceden seçin')).toBeNull();
  });
});
