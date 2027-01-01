import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it } from 'vitest';

import { ApiError } from '../../api/client';
import { ACCOUNT_ID } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const TOKEN = `${ACCOUNT_ID}.b1.imza`;
const program = { name: 'Kahve puan', type: 'POINTS', stampThreshold: 10, stampReward: 'Kahve', codeFormat: 'QR', cardTitle: null, earnRateBp: 500, discountRateBp: 1000 };
const FEATURES = { intro: true, articles: true, branchInfo: true, suggestions: true, coupons: true };
const home = { business: 'Deneme Kahve', program, stories: [], sliders: [], popup: null, campaigns: [], pushPublicKey: 'B', smsLogin: false, payments: 'NONE', intro: [], features: FEATURES };
const me = { member: { id: 'm1', name: 'Ayşe', code: '12345678', balance: 0, visitCount: 0, frozen: false }, program, transactions: [], orders: [], gifts: [], giftsLeftToday: 3, payments: [], devices: 0 };
const noArticles = { items: [], total: 0, page: 1, pageSize: 5 };
const branch = (id: string, name: string, over = {}) => ({ id, name, address: null, latitude: null, longitude: null, phone: null, note: null, hours: [], state: { known: false, open: false, closesInMin: null, opensAt: null }, directionsUrl: null, ...over });
const coupon = (id: string, name: string, over = {}) => ({ id, code: 'ABCDE-23456', name, description: null, freeItem: true, status: 'AVAILABLE', startsAt: null, endsAt: null, weekdays: [], dailyStart: null, dailyEnd: null, branches: [], claimedAt: '2026-12-01T00:00:00Z', ...over });
const signIn = () => { localStorage.setItem('uye-uygulama', TOKEN); localStorage.setItem('uye-oturum:b1', 'oturum'); };
beforeEach(() => localStorage.clear());

it('tanıtım girişten önce bir kez görünür; geçilince duyuru ve giriş açılır', async () => {
  const intro = [1, 2].map((n) => ({ id: `i${n}`, title: `Tanıtım ${n}`, body: null, imageUrl: '/x.webp', linkUrl: null, updatedAt: '2026-12-01T00:00:00Z' }));
  const popup = { id: 'p', title: 'Duyuru', body: null, imageUrl: null, frames: [], linkUrl: null, updatedAt: '2026-12-01T00:00:00Z' };
  const routes = { 'GET /mobile-app/home': { ...home, intro, popup }, 'GET /mobile-app/articles': noArticles, 'POST /mobile-app/contents/p/view': {} };
  const first = renderApp('/uye#' + TOKEN, { routes });
  expect(await screen.findByRole('heading', { name: 'Tanıtım 1' })).toBeVisible();
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'İleri' }));
  expect(screen.getByRole('heading', { name: 'Tanıtım 2' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Başla' }));
  expect(await screen.findByRole('dialog')).toHaveTextContent('Duyuru');
  first.unmount();
  renderApp('/uye#' + TOKEN, { routes });
  expect(await screen.findByLabelText(/Ad veya takma ad/)).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Tanıtım 1' })).toBeNull();
});

it('yazı listeden açılır; izinsiz içerik gösterilmez', async () => {
  signIn();
  const a = { id: 'a1', title: 'Kış çorbası', summary: 'Kolay tarif', imageUrl: null, publishedAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' };
  renderApp('/uye', { routes: { 'GET /mobile-app/home': home, 'GET /mobile-app/me': me, 'GET /mobile-app/articles': { items: [a], total: 1, page: 1, pageSize: 5 }, 'GET /mobile-app/articles/a1': { ...a, html: '<h2>Malzeme</h2><img src=x onerror=alert(1)><p>Mercimek</p>' } } });
  fireEvent.click(await screen.findByRole('button', { name: /Kış çorbası/ }));
  const d = await screen.findByRole('dialog');
  expect(await within(d).findByRole('heading', { name: 'Malzeme' })).toBeVisible();
  expect(d).toHaveAccessibleName(a.title);
  expect(d.querySelector('img')).toBeNull();
});

it('rehberler girişten önce de görünür, sırasıyla açılır; tarih yazmaz, çoksa gerisi istenince gelir', async () => {
  const guides = [1, 2, 3, 4, 5].map((n) => ({ id: `g${n}`, title: `Rehber ${n}`, summary: n === 1 ? 'Kısa' : null, imageUrl: null, video: n === 2 }));
  renderApp('/uye#' + TOKEN, { routes: { 'GET /mobile-app/home': { ...home, guides }, 'GET /mobile-app/articles': noArticles, 'GET /mobile-app/articles/g1': { ...guides[0], publishedAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', html: '<ol><li>Kodu gösterin</li></ol>' } } });
  const list = await screen.findByRole('list', { name: 'Nasıl kullanılır' });
  expect(within(list).getAllByRole('listitem').map((x) => x.textContent)).toEqual(['Rehber 1Kısa', 'Rehber 2Video', 'Rehber 3', 'Rehber 4']);
  fireEvent.click(screen.getByRole('button', { name: 'Tümünü göster (5)' }));
  expect(within(list).getAllByRole('listitem')).toHaveLength(5);
  fireEvent.click(screen.getByRole('button', { name: /Rehber 1/ }));
  const d = await screen.findByRole('dialog');
  expect(await within(d).findByText('Kodu gösterin')).toBeVisible();
  expect(d).not.toHaveTextContent('2026');
});

it('videolu yazı listede belli olur; video kapağıyla açılır ve açılamazsa yazar', async () => {
  signIn();
  const a = { id: 'a1', title: 'Mantı', summary: null, imageUrl: '/api/mobile-app/files/h/k.webp', video: true, publishedAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' };
  renderApp('/uye', { routes: { 'GET /mobile-app/home': home, 'GET /mobile-app/me': me, 'GET /mobile-app/articles': { items: [a], total: 1, page: 1, pageSize: 5 }, 'GET /mobile-app/articles/a1': { ...a, html: '<p>Açın</p>', videoUrl: '/api/mobile-app/files/h/v.mp4' } } });
  fireEvent.click(await screen.findByRole('button', { name: /Mantı.*Video/ }));
  const d = await screen.findByRole('dialog');
  const video = await waitFor(() => { const v = d.querySelector('video'); expect(v).not.toBeNull(); return v!; });
  expect(video).toHaveAttribute('src', '/api/mobile-app/files/h/v.mp4');
  expect(video).toHaveAttribute('poster', a.imageUrl);
  expect(video).not.toHaveAttribute('autoplay');
  fireEvent.error(video);
  expect(within(d).getByRole('alert')).toHaveTextContent('Video bu telefonda açılamadı.');
});

it('kupon eklenir, barkodu gösterilir; kullanılanın kodu gizlenir', async () => {
  signIn();
  let items = [coupon('u', 'Eski', { status: 'USED', code: 'ZZZZZ-99999' })];
  const { api } = renderApp('/uye', { routes: { 'GET /mobile-app/home': home, 'GET /mobile-app/me': me, 'GET /mobile-app/articles': noArticles, 'GET /mobile-app/coupons': () => ({ items }),
    'POST /mobile-app/coupons': () => { const c = coupon('y', 'Kahve bizden', { weekdays: [1, 2], dailyStart: '09:00', dailyEnd: '12:00', branches: ['Moda'] }); items = [c, ...items]; return { coupon: c }; } } });
  fireEvent.click(await screen.findByRole('button', { name: 'Hediye' }));
  expect(await screen.findByText('Eski')).toBeVisible();
  expect(screen.queryByText('ZZZZZ-99999')).toBeNull();
  fireEvent.change(screen.getByLabelText('Kupon kodu'), { target: { value: 'abcde 23456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Ekle' }));
  expect(await screen.findByText('Kupon eklendi.')).toBeVisible();
  expect(api.find('POST', '/mobile-app/coupons')[0]!.body).toEqual({ code: 'abcde 23456' });
  expect(await screen.findByText('ABCDE-23456')).toBeVisible();
  expect(screen.getByText('Pzt, Sal · 09:00–12:00 · Moda')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Kahve bizden: barkodu göster' }));
  expect(screen.getByRole('img', { name: 'Kupon barkodu ABCDE-23456' })).toBeInTheDocument();
});

it('öneri: yanıtı kaybolan gönderim aynı kimlikle yinelenir; işletmenin yanıtı görünür', async () => {
  signIn();
  let fail = true;
  const { api } = renderApp('/uye', { routes: { 'GET /mobile-app/home': home, 'GET /mobile-app/me': me, 'GET /mobile-app/articles': noArticles,
    'GET /mobile-app/branches': { items: [branch('b1', 'Moda', { imageUrl: '/moda.webp', reviewUrl: 'https://g.page/r/x/review' }), branch('b2', 'Bostancı')] },
    'GET /mobile-app/suggestions': { items: [{ id: 's', message: 'Müzik kısık olsun', createdAt: '2026-12-01T00:00:00Z', branchName: 'Moda', replies: [{ text: 'Kıstık, teşekkürler', createdAt: '2026-12-02T00:00:00Z' }] }] },
    'POST /mobile-app/suggestions': () => { if (fail) { fail = false; throw new ApiError(0, 'Bağlantı koptu'); } return { id: 'yeni', createdAt: '2026-12-03T00:00:00Z' }; } } });
  fireEvent.click(await screen.findByRole('button', { name: 'Şubeler' }));
  expect(await screen.findByRole('link', { name: 'Yorum yaz' })).toHaveAttribute('href', 'https://g.page/r/x/review');
  expect(await screen.findByText('Kıstık, teşekkürler')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Mesajınız'), { target: { value: 'Bahçeye ısıtıcı koyun' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gönder' }));
  await waitFor(() => expect(api.find('POST', '/mobile-app/suggestions')).toHaveLength(1));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Gönder' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Gönder' }));
  expect(await screen.findByText('Öneriniz iletildi. Teşekkürler.')).toBeVisible();
  const [a, b] = api.find('POST', '/mobile-app/suggestions').map((x) => x.body as { message: string; clientRequestId: string });
  expect(a).toMatchObject({ message: 'Bahçeye ısıtıcı koyun' });
  expect(b!.clientRequestId).toBe(a!.clientRequestId);
});

it('eski sunucu: yazı, kupon ve öneri çıkmaz, istek atılmaz', async () => {
  signIn();
  const { features: _f, intro: _i, ...old } = home;
  const { api } = renderApp('/uye', { routes: { 'GET /mobile-app/home': old, 'GET /mobile-app/me': me, 'GET /mobile-app/branches': { items: [] } } });
  fireEvent.click(await screen.findByRole('button', { name: 'Hediye' }));
  expect(screen.queryByText('Kuponlarım')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Şubeler' }));
  expect(screen.queryByText('Öneri gönder')).toBeNull();
  for (const p of ['articles', 'coupons', 'suggestions']) expect(api.find('GET', '/mobile-app/' + p)).toHaveLength(0);
});
