import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeAll, expect, it, vi } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { ACCOUNT_ID, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

// jsdom metin düzenleme komutlarını tanımaz; düzenleyicinin yazdığı HTML `input` olayıyla gelir.
beforeAll(() => { document.execCommand = vi.fn(() => true); document.queryCommandValue = vi.fn(() => ''); });

const FEATURES = { files: true, storyCover: true, intro: true, articles: true, schedule: true, selectedMembers: true, branchInfo: true, welcome: true };
const content = (id: string, title: string, over: Record<string, unknown> = {}) => ({ id, kind: 'SLIDER', title, body: null, imageUrl: null, coverUrl: null, frames: [], linkUrl: null, startsAt: null, endsAt: null, sortOrder: 0, active: true, viewCount: 0, updatedByName: null, ...over });
const campaign = (id: string, title: string, over: Record<string, unknown> = {}) => ({ id, title, body: 'Metin', url: null, imageUrl: null, audience: 'ALL', audienceType: 'ALL', audienceValue: null, selectedCount: 0, status: 'DRAFT', state: 'DRAFT', scheduledAt: null, targeted: 0, delivered: 0, failed: 0, unknown: 0, opened: 0, sentAt: null, sentByName: null, createdByName: 'Sahip', createdAt: '2026-12-01T00:00:00Z', ...over });
const overview = (over: Record<string, unknown> = {}) => ({ business: 'Deneme', program: { active: true, name: 'Kart', type: 'POINTS' }, appToken: 'imza', stats: { members: 5, appUsers: 2, withDevice: 1 }, contents: [], intro: [], articles: [], campaigns: [], permissions: { content: true, notify: true, payment: true, loyalty: true }, features: FEATURES, pushDriver: 'http', payDriver: 'FAKE', ...over });

function open(data: unknown, routes: Record<string, unknown> = {}, permissions: Record<string, string> = { LOYALTY_MANAGE: 'ACCOUNT' }, search = '') {
  const base = ownerAccess();
  const rest = Object.fromEntries(Object.entries(base.permissions).filter(([k]) => !/^(LOYALTY|MOBILE)_/.test(k)));
  const access = { ...base, ...(permissions.LOYALTY_MANAGE ? {} : { role: 'MANAGER' }), permissions: { ...rest, ...permissions }, modules: { LOYALTY: true } } as unknown as MyAccess;
  return renderApp(`/panel/sadakat/mobil-uygulama${search}`, { token: 'tok', accountId: ACCOUNT_ID, routes: {
    ...signedInRoutes(access),
    'GET /loyalty/scope': { items: [{ branchId: 'br', branchName: 'Merkez', businessId: 'bz', businessName: 'Deneme', canManage: true }], businesses: [{ id: 'bz', name: 'Deneme', canManage: true, programActive: true, programType: 'POINTS', programName: 'Kart' }], smsEnabled: false },
    'GET /mobile-admin': data,
    'GET /mobile-admin/audience': { members: 5, withDevice: 1 },
    ...routes,
  } as never }).api;
}
const card = async (name: string) => (await screen.findByRole('heading', { name })).closest('.MuiCard-root') as HTMLElement;

it('yazı biçimli metinle eklenir; bağlantı ve sıra alanı istenmez', async () => {
  const api = open(overview(), { 'POST /mobile-admin/contents': {} });
  fireEvent.click(within(await card('Yazılar')).getByRole('button', { name: 'Ekle' }));
  const d = await screen.findByRole('dialog');
  fireEvent.change(within(d).getByLabelText(/Başlık \*|Başlık/, { selector: 'input' }), { target: { value: 'Kış menüsü' } });
  expect(within(d).getByRole('button', { name: 'Kaydet' })).toBeDisabled();
  const editor = within(d).getByRole('textbox', { name: 'Yazı' });
  editor.innerHTML = '<p>Yeni <strong>çorbalar</strong></p>';
  fireEvent.input(editor);
  expect(within(d).queryByLabelText('Video dosyası seç')).toBeNull();
  expect(within(d).queryByLabelText('Sıra')).toBeNull();
  expect(within(d).queryByLabelText(/Bağlantı \(/)).toBeNull();
  fireEvent.click(within(d).getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(api.find('POST', '/mobile-admin/contents')).toHaveLength(1));
  const body = api.find('POST', '/mobile-admin/contents')[0]!.body as Record<string, unknown>;
  expect(body).toMatchObject({ kind: 'ARTICLE', title: 'Kış menüsü', body: '<p>Yeni <strong>çorbalar</strong></p>', summary: null });
  expect(body).not.toHaveProperty('sortOrder');
});

it('rehber hazır taslakla başlar, düzenlenip sona eklenir; eski sunucuda bölüm yoktur', async () => {
  const api = open(overview({ features: { ...FEATURES, guides: true }, guides: [content('g', 'Eski rehber', { kind: 'GUIDE', sortOrder: 4 })] }), { 'POST /mobile-admin/contents': {} });
  fireEvent.click(within(await card('Nasıl kullanılır')).getByRole('button', { name: 'Ekle' }));
  const d = await screen.findByRole('dialog');
  fireEvent.mouseDown(within(d).getByRole('combobox', { name: /Hazır taslak/ }));
  fireEvent.click(await screen.findByRole('option', { name: 'Bildirimleri açın' }));
  expect(within(d).getByLabelText(/Başlık/, { selector: 'input' })).toHaveValue('Bildirimleri açın');
  const editor = within(d).getByRole('textbox', { name: 'Anlatım' });
  expect(editor.querySelectorAll('ol > li')).toHaveLength(2);
  expect(editor).toHaveTextContent('“Kartım” bölümünde “Bildirimleri aç” düğmesine basın');
  fireEvent.mouseDown(within(d).getByRole('combobox', { name: /Hazır taslak/ }));
  fireEvent.click(await screen.findByRole('option', { name: 'Hediyenizi alın' }));
  expect(within(d).getByRole('textbox', { name: 'Anlatım' })).toHaveTextContent('“Hediye” bölümünü açın');
  fireEvent.click(within(d).getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(api.find('POST', '/mobile-admin/contents')).toHaveLength(1));
  expect(api.find('POST', '/mobile-admin/contents')[0]!.body).toMatchObject({ kind: 'GUIDE', title: 'Hediyenizi alın', body: expect.stringContaining('<li>Çıkan kodu kasada gösterin.</li>'), sortOrder: 5, startsAt: null });
  cleanup();
  open(overview());
  await card('Yazılar');
  expect(screen.queryByRole('heading', { name: 'Nasıl kullanılır' })).toBeNull();
});

it('yazıya video yüklenir, ön izlemede oynatılır ve kaldırılır; büyük dosya gönderilmez, eski sunucuda alan yoktur', async () => {
  const api = open(overview({ features: { ...FEATURES, video: true }, articles: [content('a', 'Tarif', { kind: 'ARTICLE', body: '<p>Mercimek</p>', videoUrl: '/api/mobile-app/files/h/eski.mp4' })] }), {
    'POST /mobile-admin/videos': { url: '/api/mobile-app/files/h/yeni.mp4', size: 10 }, 'PATCH /mobile-admin/contents/a': {},
  });
  fireEvent.click(within(await card('Yazılar')).getByRole('button', { name: 'Tarif: düzenle' }));
  const d = within(await screen.findByRole('dialog'));
  const pick = (size: number) => {
    const file = new File(['x'], 'tarif.mp4', { type: 'video/mp4' });
    Object.defineProperty(file, 'size', { value: size });
    fireEvent.change(d.getByLabelText('Video dosyası seç'), { target: { files: [file] } });
  };
  expect(document.querySelector('video')?.getAttribute('src')).toBe('/api/mobile-app/files/h/eski.mp4');
  pick(26 * 1024 * 1024);
  expect(await d.findByRole('alert')).toHaveTextContent('Video en çok 25 MB olabilir.');
  expect(api.find('POST', '/mobile-admin/videos')).toHaveLength(0);
  pick(1000);
  await waitFor(() => expect(document.querySelector('video')?.getAttribute('src')).toBe('/api/mobile-app/files/h/yeni.mp4'));
  fireEvent.click(d.getByRole('button', { name: 'Videoyu kaldır' }));
  expect(document.querySelector('video')).toBeNull();
  fireEvent.click(d.getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(api.find('PATCH', '/mobile-admin/contents/a')[0]!.body).toMatchObject({ videoUrl: null }));
});

it('sıralama bütün listeyi gönderir; düzenleme sıraya ve değişmeyen tarihin saniyesine dokunmaz', async () => {
  const api = open(overview({ contents: [content('a', 'Bir', { startsAt: '2026-12-01T10:00:37.000Z' }), content('b', 'İki', { sortOrder: 1 })] }), { 'PUT /mobile-admin/contents/order': {}, 'PATCH /mobile-admin/contents/a': {} });
  const box = await card('Slider');
  expect(within(box).getByRole('button', { name: 'Bir: yukarı taşı' })).toBeDisabled();
  fireEvent.click(within(box).getByRole('button', { name: 'Bir: aşağı taşı' }));
  await waitFor(() => expect(api.find('PUT', '/mobile-admin/contents/order')[0]!.body).toEqual({ businessId: 'bz', kind: 'SLIDER', ids: ['b', 'a'] }));
  fireEvent.click(within(box).getByRole('button', { name: 'Bir: düzenle' }));
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(api.find('PATCH', '/mobile-admin/contents/a')).toHaveLength(1));
  const body = api.find('PATCH', '/mobile-admin/contents/a')[0]!.body as Record<string, unknown>;
  expect(body.startsAt).toBe('2026-12-01T10:00:37.000Z');
  expect(body).not.toHaveProperty('sortOrder');
});

it('içerik silmeden önce sorar', async () => {
  const api = open(overview({ contents: [content('a', 'Bir')] }), { 'DELETE /mobile-admin/contents/a': {} });
  fireEvent.click(within(await card('Slider')).getByRole('button', { name: 'Bir: sil' }));
  const d = await screen.findByRole('dialog', { name: 'İçerik silinsin mi?' });
  expect(api.find('DELETE', '/mobile-admin/contents/a')).toHaveLength(0);
  fireEvent.click(within(d).getByRole('button', { name: 'Sil' }));
  await waitFor(() => expect(api.find('DELETE', '/mobile-admin/contents/a')).toHaveLength(1));
});

it('bildirim ileri tarihe zamanlanır, geçmiş saat kabul edilmez', async () => {
  const api = open(overview({ campaigns: [campaign('k', 'Hafta sonu'), campaign('z', 'Yılbaşı', { state: 'SCHEDULED', scheduledAt: '2099-01-01T09:00:00Z' }), campaign('s', 'Eski', { status: 'SENT', state: 'SENT', sentAt: '2026-12-02T00:00:00Z', targeted: 3, delivered: 2, unknown: 1 })] }), { 'POST /mobile-admin/campaigns/k/send': {}, 'POST /mobile-admin/campaigns/z/unschedule': {} });
  fireEvent.click(await screen.findByRole('tab', { name: 'Bildirimler' }));
  expect(await screen.findByText(/Zamanlandı · /)).toBeVisible();
  expect(screen.getByText(/1 üyenin sonucu bilinmiyor/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Taslağa al' }));
  await waitFor(() => expect(api.find('POST', '/mobile-admin/campaigns/z/unschedule')).toHaveLength(1));
  fireEvent.click(screen.getByRole('button', { name: 'Gönder' }));
  const d = await screen.findByRole('dialog', { name: 'Bildirimi gönder' });
  fireEvent.click(within(d).getByLabelText('İleri bir tarihte gönder'));
  fireEvent.change(within(d).getByLabelText('Tarih ve saat'), { target: { value: '2020-01-01T10:00' } });
  expect(within(d).getByRole('button', { name: 'Zamanla' })).toBeDisabled();
  fireEvent.change(within(d).getByLabelText('Tarih ve saat'), { target: { value: '2099-05-01T10:00' } });
  fireEvent.click(within(d).getByRole('button', { name: 'Zamanla' }));
  await waitFor(() => expect(api.find('POST', '/mobile-admin/campaigns/k/send')[0]?.body).toEqual({ businessId: 'bz', scheduledAt: new Date(2099, 4, 1, 10).toISOString() }));
});

it('seçili üyeler: izni olmayanlar gönderimden önce söylenir', async () => {
  const api = open(overview(), {
    'GET /loyalty/members': { items: [{ id: 'm1', name: 'Ayşe', code: '1234' }], total: 1 },
    'POST /mobile-admin/audience': { members: 0, withDevice: 0, selected: 1, noConsent: 1 },
    'POST /mobile-admin/campaigns': {},
  });
  fireEvent.click(await screen.findByRole('tab', { name: 'Bildirimler' }));
  fireEvent.change(await screen.findByLabelText(/^Başlık/), { target: { value: 'Size özel' } });
  fireEvent.change(screen.getByLabelText(/^Metin/), { target: { value: 'Bir kahve bizden' } });
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Kitle' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Seçtiğim üyeler' }));
  expect(screen.getByRole('button', { name: 'Taslak kaydet' })).toBeDisabled();
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Üyeler' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Ayşe · 1234' }));
  expect(await screen.findByText(/Ticari ileti izni olmayan 1 üyeye gönderilmez/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Taslak kaydet' }));
  await waitFor(() => expect(api.find('POST', '/mobile-admin/campaigns')[0]?.body).toMatchObject({ audience: 'MEMBERS', memberIds: ['m1'] }));
});

it('yalnız bildirim izni olan kişi yalnız bildirimleri görür', async () => {
  // İşletme listesi (`/businesses`) bu kişiye kapalıdır.
  const api = open(overview({ permissions: { content: false, notify: true, payment: false, loyalty: false } }), { 'GET /businesses': reply(403, { message: 'Yetki yok' }) }, { MOBILE_NOTIFY: 'ACCOUNT' });
  expect(await screen.findByRole('tab', { name: 'Bildirimler' })).toBeVisible();
  expect(screen.getAllByRole('tab').map((x) => x.textContent)).toEqual(['Bildirimler', 'Otomatik']);
  expect(api.find('GET', '/loyalty/scope').map((c) => c.query.get('app'))).toEqual(['true']);
  fireEvent.mouseDown(await screen.findByRole('combobox', { name: 'Kitle' }));
  expect(screen.queryByRole('option', { name: 'Seçtiğim üyeler' })).toBeNull();
});

it('eski sunucu: yeni bölümler çıkmaz, yeni alanlar gönderilmez', async () => {
  const { features: _f, permissions: _p, intro: _i, articles: _a, ...old } = overview();
  const api = open(old, { 'POST /mobile-admin/contents': {} });
  const box = await card('Hikâyeler');
  expect(screen.queryByRole('heading', { name: 'Yazılar' })).toBeNull();
  expect(screen.queryByRole('heading', { name: 'Tanıtım' })).toBeNull();
  fireEvent.click(within(box).getByRole('button', { name: 'Ekle' }));
  const d = await screen.findByRole('dialog');
  fireEvent.change(within(d).getByLabelText(/Başlık/), { target: { value: 'Eski' } });
  fireEvent.click(within(d).getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(api.find('POST', '/mobile-admin/contents')).toHaveLength(1));
  const body = api.find('POST', '/mobile-admin/contents')[0]!.body as Record<string, unknown>;
  expect(body).toMatchObject({ sortOrder: 0 });
  expect(body).not.toHaveProperty('coverUrl');
});

it('içerikler tutamaçla da sıralanır; tek içerikte tutamaç çıkmaz', async () => {
  const api = open(overview({ contents: [content('a', 'Bir'), content('b', 'İki', { sortOrder: 1 }), content('c', 'Üç', { sortOrder: 2 })], intro: [content('t', 'Tek', { kind: 'INTRO' })] }), { 'PUT /mobile-admin/contents/order': {} });
  const box = await card('Slider');
  const handle = () => within(box).getByRole('button', { name: 'Bir: sırasını değiştir' });
  fireEvent.keyDown(handle(), { key: ' ' });
  fireEvent.keyDown(handle(), { key: 'End' });
  fireEvent.keyDown(handle(), { key: ' ' });
  await waitFor(() => expect(api.find('PUT', '/mobile-admin/contents/order')[0]!.body).toEqual({ businessId: 'bz', kind: 'SLIDER', ids: ['b', 'c', 'a'] }));
  expect(screen.queryByRole('button', { name: 'Tek: sırasını değiştir' })).toBeNull();
});

it('bildirim yazılırken ve gönderilmeden önce telefondaki hâli görünür', async () => {
  open(overview({ campaigns: [campaign('k', 'Hafta sonu', { body: 'Tatlı bizden', imageUrl: 'https://cdn.example.com/a.webp' })] }));
  fireEvent.click(await screen.findByRole('tab', { name: 'Bildirimler' }));
  const form = await screen.findByRole('region', { name: 'Telefonda ön izleme' });
  expect(within(form).getByText('Deneme')).toBeVisible();
  fireEvent.change(screen.getByLabelText(/^Başlık/), { target: { value: 'Kış geldi' } });
  fireEvent.change(screen.getByLabelText(/^Metin/), { target: { value: 'Salep başladı' } });
  expect(within(form).getByText('Kış geldi')).toBeVisible();
  expect(within(form).getByText('Salep başladı')).toBeVisible();

  fireEvent.click(screen.getByRole('button', { name: 'Gönder' }));
  const d = within(await screen.findByRole('dialog', { name: 'Bildirimi gönder' }));
  const box = d.getByRole('region', { name: 'Telefonda ön izleme' });
  expect(within(box).getByText('Hafta sonu')).toBeVisible();
  expect(within(box).getByText('Tatlı bizden')).toBeVisible();
  // Görsel açılmazsa kırık simge yerine yazı çıkar.
  fireEvent.error(box.querySelector('img[src="https://cdn.example.com/a.webp"]')!);
  expect(within(box).getByText('Görsel açılmıyor')).toBeVisible();
});

it('içerik penceresi türüne göre telefondaki hâlini gösterir', async () => {
  const story = content('h', 'Mutfaktan', { kind: 'STORY', frames: [{ imageUrl: '/a.webp', caption: 'Hamur' }, { imageUrl: '/b.webp', caption: 'Fırın' }] });
  open(overview({ contents: [story, content('a', 'Tatlı haftası', { imageUrl: '/s.webp' })] }));
  fireEvent.click(within(await card('Hikâyeler')).getByRole('button', { name: 'Mutfaktan: düzenle' }));
  let box = within(within(await screen.findByRole('dialog')).getByRole('region', { name: 'Telefonda ön izleme' }));
  expect(box.getByText('Hamur')).toBeVisible();
  expect(box.getByText('Kare 1 / 2')).toBeVisible();
  fireEvent.click(box.getByRole('button', { name: 'Sonraki kare' }));
  expect(box.getByText('Fırın')).toBeVisible();
  expect(box.getByRole('button', { name: 'Sonraki kare' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Vazgeç' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  // Slider başlığı uygulamada yazmaz: ön izleme de yazmaz, bunu söyler.
  fireEvent.click(within(await card('Slider')).getByRole('button', { name: 'Tatlı haftası: düzenle' }));
  box = within(within(await screen.findByRole('dialog')).getByRole('region', { name: 'Telefonda ön izleme' }));
  expect(box.queryByText('Tatlı haftası')).toBeNull();
  expect(box.getByText(/Başlık uygulamada yazmaz/)).toBeVisible();
});

it('bölüm adresten açılır, seçilen bölüm adrese yazılır', async () => {
  open(overview(), {}, undefined, '?sekme=bildirimler');
  expect(await screen.findByRole('tab', { name: 'Bildirimler', selected: true })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: 'Şubeler' }));
  await waitFor(() => expect(screen.getByTestId('location')).toHaveAttribute('data-search', '?sekme=subeler'));
  expect(screen.getByRole('tab', { name: 'Şubeler', selected: true })).toBeInTheDocument();
});

it('yetkinin olmadığı bölümün bağlantısı izinli ilk bölümü açar', async () => {
  open(overview({ permissions: { content: true, notify: false, payment: false, loyalty: false } }), {}, { MOBILE_CONTENT: 'ACCOUNT' }, '?sekme=odemeler');
  expect((await screen.findAllByRole('tab', { selected: true }))[0]).toHaveTextContent('İçerik');
  expect(screen.queryByRole('tab', { name: 'Ödemeler' })).toBeNull();
});

it('gönderilen bildirimin getirdiği kayıtta okunur; süre dolmadıysa söylenir, eski sunucuda ve yalnız bildirim yetkisinde istenmez', async () => {
  const sent = campaign('k', 'Seni özledik', { status: 'SENT', state: 'SENT', sentAt: '2026-12-20T10:00:00.000Z', targeted: 24, delivered: 20, failed: 0 });
  const result = { days: 7, running: true, currency: 'TRY', reached: { members: 20, came: 5, cameBefore: 2, spend: 125_000, spendBefore: 40_000, opened: 8, openedCame: 4 }, missed: { members: 4, came: 1, cameBefore: 1 }, unknown: 0 };
  const routes = { 'GET /mobile-admin/deliveries': { items: [] }, 'GET /mobile-admin/campaigns/k/result': result };
  const show = async () => { const tab = await waitFor(() => screen.queryByRole('tab', { name: 'Bildirimler' }) ?? screen.getByRole('button', { name: 'Gönderim kaydı' })); if (tab.getAttribute('role') === 'tab') fireEvent.click(tab); fireEvent.click(await screen.findByRole('button', { name: 'Gönderim kaydı' })); return screen.findByRole('dialog'); };
  const next = { ...FEATURES, campaignResult: true };
  const first = open(overview({ features: next, campaigns: [sent] }), routes);
  const d = await show();
  const box = await within(d).findByRole('region', { name: 'Bildirimden sonra gelenler' });
  expect(box).toHaveTextContent('Bildirim ulaşan 20 üyeden 5 üye geldi (%25). Bir hafta önce aynı günlerde 2 üye gelmişti (%10).');
  expect(box).toHaveTextContent('Harcadıkları: ₺1.250,00 · bir hafta önce: ₺400,00');
  expect(box).toHaveTextContent('Bildirimi açan 8 üyeden 4 üye geldi.');
  expect(box).toHaveTextContent('Bildirim ulaşmayan 4 üyeden 1 üye geldi.');
  expect(box).toHaveTextContent('7 gün dolmadı');
  expect(first.find('GET', '/mobile-admin/campaigns/k/result')).toHaveLength(1);
  cleanup();
  const old = open(overview({ campaigns: [sent] }), routes);
  await show();
  expect(old.find('GET', '/mobile-admin/campaigns/k/result')).toHaveLength(0);
  cleanup();
  const notifier = open(overview({ features: next, campaigns: [sent], permissions: { loyalty: false, content: false, notify: true } }), routes, { MOBILE_NOTIFY: 'ACCOUNT' });
  await show();
  expect(notifier.find('GET', '/mobile-admin/campaigns/k/result')).toHaveLength(0);
});

it('iki kampanyanın sonucu karışmaz; sonucu bilinmeyen gönderime "ulaşmadı" denmez', async () => {
  const sent = (id: string, title: string) => campaign(id, title, { status: 'SENT', state: 'SENT', sentAt: '2026-12-20T10:00:00.000Z', targeted: 10, delivered: 10, failed: 0 });
  const none = { members: 0, came: 0, cameBefore: 0 };
  const api = open(overview({ features: { ...FEATURES, campaignResult: true }, campaigns: [sent('a', 'Birinci'), sent('b', 'İkinci')] }), {
    'GET /mobile-admin/deliveries': { items: [] },
    'GET /mobile-admin/campaigns/a/result': { days: 7, running: false, currency: 'TRY', reached: { members: 10, came: 5, cameBefore: 2, spend: 50_000, spendBefore: 0, opened: 0, openedCame: 0 }, missed: none, unknown: 0 },
    'GET /mobile-admin/campaigns/b/result': { days: 7, running: false, currency: 'TRY', reached: { ...none, spend: 0, spendBefore: 0, opened: 0, openedCame: 0 }, missed: none, unknown: 10 },
  });
  fireEvent.click(await screen.findByRole('tab', { name: 'Bildirimler' }));
  const logs = await screen.findAllByRole('button', { name: 'Gönderim kaydı' });
  fireEvent.click(logs[0]!);
  expect(await screen.findByText(/10 üyeden 5 üye geldi/)).toBeVisible();
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Kapat' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.click(logs[1]!);
  await screen.findByRole('dialog');
  expect(screen.queryByText(/5 üye geldi/)).toBeNull();
  expect(await screen.findByText('Bildirimin ulaşıp ulaşmadığı bilinmiyor.')).toBeVisible();
  expect(api.find('GET', '/mobile-admin/campaigns/b/result')).toHaveLength(1);
});

it('otomatik mesajın sonucu istenince okunur; kaydedilmemiş kuralda, eski sunucuda ve yalnız bildirim yetkisinde düğme yoktur', async () => {
  const rule = (kind: string, id: string | null) => ({ id, kind, active: true, days: 30, title: 'Başlık', body: 'Metin', bonusPoints: 0, sendHour: 11, lastRunOn: null, sent30: 4 });
  const none = { members: 0, came: 0, cameBefore: 0 };
  let inactive: object = { days: 7, sentDays: 90, running: false, currency: 'TRY', reached: { ...none, spend: 0, spendBefore: 0, opened: 0, openedCame: 0 }, missed: none, unknown: 0 };
  const rules = (results?: boolean) => ({ 'GET /mobile-admin/deliveries': { items: [] }, 'GET /mobile-admin/auto-rules': { expiryDays: null, weeklyCap: 2, results, items: [rule('BIRTHDAY', 'r1'), rule('INACTIVE', 'r2')], welcome: rule('WELCOME', null) },
    'GET /mobile-admin/auto-rules/BIRTHDAY/result': { days: 7, sentDays: 90, running: false, currency: 'TRY', reached: { members: 20, came: 5, cameBefore: 2, spend: 125_000, spendBefore: 40_000, opened: 0, openedCame: 0 }, missed: none, unknown: 0 },
    'GET /mobile-admin/auto-rules/INACTIVE/result': inactive });
  const show = async () => { fireEvent.click(await screen.findByRole('tab', { name: 'Otomatik' })); await screen.findByText('Doğum günü'); };
  const api = open(overview(), rules(true));
  await show();
  const buttons = screen.getAllByRole('button', { name: 'Sonucunu göster' });
  expect(buttons).toHaveLength(2);
  expect(api.calls.filter((c) => c.path.endsWith('/result'))).toHaveLength(0);
  fireEvent.click(buttons[0]!);
  const box = await screen.findByRole('region', { name: 'Bildirimden sonra gelenler' });
  expect(box).toHaveTextContent('Bildirim ulaşan 20 üyeden 5 üye geldi (%25).');
  expect(box).toHaveTextContent('Son 90 günün üstünden bir hafta geçmiş gönderimleri.');
  fireEvent.click(buttons[1]!);
  expect(await screen.findByText('Son 90 günde üstünden bir hafta geçmiş gönderim yok.')).toBeVisible();
  cleanup();
  // Uzun süredir gelmeyene giden mesajda "bir hafta önce" kıyası yazılmaz.
  inactive = { days: 7, sentDays: 90, comparable: false, running: false, currency: 'TRY', reached: { members: 20, came: 5, cameBefore: 0, spend: 125_000, spendBefore: 0, opened: 0, openedCame: 0 }, missed: none, unknown: 0 };
  open(overview(), rules(true));
  await show();
  fireEvent.click(screen.getAllByRole('button', { name: 'Sonucunu göster' })[1]!);
  const plain = await screen.findByRole('region', { name: 'Bildirimden sonra gelenler' });
  expect(plain).toHaveTextContent('Bildirim ulaşan 20 üyeden 5 üye geldi (%25).');
  expect(plain).not.toHaveTextContent(/hafta önce|bir önceki|gün sayılmaz/);
  cleanup();
  // Birkaç üyede yüzde yazılmaz.
  inactive = { ...inactive, nextDay: true, reached: { members: 1, came: 0, cameBefore: 0, spend: 0, spendBefore: 0, opened: 0, openedCame: 0 } };
  open(overview(), rules(true));
  await show();
  fireEvent.click(screen.getAllByRole('button', { name: 'Sonucunu göster' })[1]!);
  const few = await screen.findByRole('region', { name: 'Bildirimden sonra gelenler' });
  expect(few).toHaveTextContent('Bildirim ulaşan 1 üyeden 0 üye geldi.');
  expect(few).not.toHaveTextContent('%');
  expect(few).toHaveTextContent('Mesajın gittiği gün sayılmaz.');
  cleanup();
  open(overview(), rules());
  await show();
  expect(screen.queryByRole('button', { name: 'Sonucunu göster' })).toBeNull();
  cleanup();
  open(overview({ permissions: { loyalty: false, content: false, notify: true } }), rules(true), { MOBILE_NOTIFY: 'ACCOUNT' });
  await show();
  expect(screen.queryByRole('button', { name: 'Sonucunu göster' })).toBeNull();
});
