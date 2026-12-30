import { QueryClient } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { NotificationItem } from '../api/types';
import { freshItems, topicMatches } from '../lib/liveNotices';
import { ACCOUNT_ID, ownerAccess, reply, signedInRoutes, type Route } from '../test/fakeApi';
import { renderApp } from '../test/render';
import { notificationTarget } from './NotificationBell';
import { TOAST_MS } from './NoticeToasts';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const item = (n: number, over: Partial<NotificationItem> = {}): NotificationItem => ({
  id: `aaaaaaaa-0000-4000-8000-00000000000${n}`,
  kind: 'LEAVE_REQUESTED',
  title: `Bildirim ${n}`,
  body: 'Ayrıntı metni',
  link: null,
  entityType: 'LEAVE',
  entityId: null,
  read: false,
  createdAt: `2026-12-20T09:0${n}:00.000Z`,
  ...over,
});

function mount(extra: Record<string, Route> = {}, old = false, path = '/panel/kategoriler') {
  let push: (event: string, data?: unknown) => void = () => undefined;
  const state = { items: [item(1)] };
  const stream = () =>
    new Response(
      new ReadableStream<Uint8Array>({
        start: (c) => {
          push = (event, data = {}) => c.enqueue(new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        },
      }),
      { headers: { 'Content-Type': 'text/event-stream' } },
    );
  const utils = renderApp(path, {
    ...signedIn,
    routes: {
      ...signedInRoutes(ownerAccess()),
      'GET /notifications': () => ({ unread: state.items.length, items: state.items, ...(old ? {} : { next: null }) }),
      'GET /notifications/stream': stream,
      ...extra,
    },
  });
  const count = (path: string) => utils.api.find('GET', path).length;
  return { ...utils, state, count, push: (event: string, data?: unknown) => act(async () => push(event, data)) };
}

const hide = (hidden: boolean) =>
  act(async () => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
    document.dispatchEvent(new Event('visibilitychange'));
  });
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete (document as { visibilityState?: unknown }).visibilityState;
});

describe('canlı bildirim', () => {
  it('ilk bağlantıda eskiyi göstermez; yeni düşen bir kez görünür, "Aç" okundu sayıp ekranına götürür', async () => {
    const user = userEvent.setup();
    const { api, state, count, push, unmount } = mount({ [`POST /notifications/${item(2).id}/read`]: {} });
    await waitFor(() => expect(count('/notifications/stream')).toBe(1));
    const counted = count('/notifications/unread-count');
    await push('hello');
    await waitFor(() => expect(count('/notifications/unread-count')).toBeGreaterThan(counted));
    expect(screen.queryByText('Bildirim 1')).not.toBeInTheDocument();

    state.items = [item(2), item(1)];
    await push('notification', { count: 1 });
    const toast = await screen.findByTestId(`notice-toast-${item(2).id}`);
    expect(toast).toHaveTextContent('Bildirim 2');
    // Ekrana başkası bakıyor olabilir: yalnız başlık yazılır.
    expect(toast).not.toHaveTextContent('Ayrıntı metni');
    expect(screen.queryByTestId(`notice-toast-${item(1).id}`)).not.toBeInTheDocument();

    await user.click(within(toast).getByRole('button', { name: 'Aç: Bildirim 2' }));
    await waitFor(() => expect(api.find('POST', `/notifications/${item(2).id}/read`)).toHaveLength(1));
    expect(screen.getByTestId('location')).toHaveTextContent('/panel/izinler');
    expect(screen.queryByTestId(`notice-toast-${item(2).id}`)).not.toBeInTheDocument();
    await push('notification', { count: 1 });
    expect(screen.queryByTestId(`notice-toast-${item(2).id}`)).not.toBeInTheDocument();
    unmount();
  });

  it('en çok üç kısa mesaj durur; kapatılan okundu sayılır', async () => {
    const user = userEvent.setup();
    const { api, state, count, push, unmount } = mount({ [`POST /notifications/${item(5).id}/read`]: {} });
    await waitFor(() => expect(count('/notifications/stream')).toBe(1));
    state.items = [item(5), item(4), item(3), item(2), item(1)];
    await push('notification', { count: 4 });
    await waitFor(() => expect(screen.getAllByTestId(/^notice-toast-/)).toHaveLength(3));
    expect(screen.queryByTestId(`notice-toast-${item(2).id}`)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Kapat: Bildirim 5' }));
    await waitFor(() => expect(api.find('POST', `/notifications/${item(5).id}/read`)).toHaveLength(1));
    expect(screen.getAllByTestId(/^notice-toast-/)).toHaveLength(2);
    unmount();
  });

  it('hazır rapor iletisi kapatılana kadar durur ve içinden indirilir; hazırlanamayanda referans kodu yazar', async () => {
    const user = userEvent.setup();
    const FILE = 'bbbbbbbb-0000-4000-8000-000000000001';
    const report = (n: number, kind: string) => item(n, { kind, title: `Rapor ${n}`, entityType: 'REPORT_FILE', entityId: FILE, link: `/panel/raporlar/dosyalar?dosya=${FILE}&hesap=${ACCOUNT_ID}` });
    const saved: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      if (this.download) saved.push(this.download);
    });
    Object.assign(URL, { createObjectURL: () => 'blob:rapor', revokeObjectURL: () => undefined });
    const { api, state, count, push, unmount } = mount({ [`POST /notifications/${item(2).id}/read`]: {}, [`GET /report-files/${FILE}/download`]: { ok: true } });
    await waitFor(() => expect(count('/notifications/stream')).toBe(1));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    state.items = [report(3, 'REPORT_FILE_FAILED'), report(2, 'REPORT_FILE_READY'), item(1)];
    await push('notification', { count: 2 });
    const ready = await screen.findByTestId(`notice-toast-${item(2).id}`);
    const broken = screen.getByTestId(`notice-toast-${item(3).id}`);
    await act(async () => vi.advanceTimersByTime(TOAST_MS * 2));
    vi.useRealTimers();
    expect(ready).toBeInTheDocument();
    expect(broken).toHaveTextContent('Referans kodu: BBBBBBBB');
    expect(within(broken).queryByRole('button', { name: /Dosyayı indir/ })).toBeNull();
    await user.click(within(ready).getByRole('button', { name: 'Dosyayı indir: Rapor 2' }));
    await waitFor(() => expect(api.find('POST', `/notifications/${item(2).id}/read`)).toHaveLength(1));
    expect(saved).toHaveLength(1);
    expect(screen.queryByTestId(`notice-toast-${item(2).id}`)).not.toBeInTheDocument();
    unmount();
  });

  it('sekme arka plana geçince bağlantı kapanır, öne gelince yeniden açılır', async () => {
    const { count, unmount } = mount();
    await waitFor(() => expect(count('/notifications/stream')).toBe(1));
    await hide(true);
    expect(count('/notifications/stream')).toBe(1);
    await hide(false);
    await waitFor(() => expect(count('/notifications/stream')).toBe(2));
    unmount();
  });

  it('personel ana sayfasından çıkıp dönünce gösterilmiş bildirim yeniden çıkmaz, arada düşen çıkar', async () => {
    const user = userEvent.setup();
    const { state, count, push, unmount } = mount({}, false, '/m');
    await waitFor(() => expect(count('/notifications/stream')).toBe(1));
    state.items = [item(2), item(1)];
    await push('notification', { count: 1 });
    await screen.findByTestId(`notice-toast-${item(2).id}`);

    await user.click(await screen.findByRole('button', { name: /profil/i }));
    await waitFor(() => expect(screen.getByTestId('location')).not.toHaveTextContent(/^\/m$/));
    expect(screen.queryByTestId(`notice-toast-${item(2).id}`)).not.toBeInTheDocument();
    state.items = [item(3), item(2), item(1)];
    const streams = count('/notifications/stream');
    await user.click(await screen.findByRole('button', { name: 'Ana ekrana dön' }));
    await waitFor(() => expect(count('/notifications/stream')).toBeGreaterThan(streams));
    await push('hello');
    await screen.findByTestId(`notice-toast-${item(3).id}`);
    expect(screen.queryByTestId(`notice-toast-${item(2).id}`)).not.toBeInTheDocument();
    unmount();
  });

  it('eski sunucuda akışa hiç bağlanmaz', async () => {
    const { count, unmount } = mount({}, true);
    await waitFor(() => expect(count('/notifications')).toBeGreaterThan(0));
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    expect(count('/notifications/stream')).toBe(0);
    unmount();
  });

  it('yetki reddinde yeniden denemez', async () => {
    const { count, unmount } = mount({ 'GET /notifications/stream': reply(403, { statusCode: 403, message: 'Yetki yok' }) });
    await waitFor(() => expect(count('/notifications/stream')).toBe(1));
    await act(async () => new Promise((r) => setTimeout(r, 1300)));
    expect(count('/notifications/stream')).toBe(1);
    unmount();
  });

  it('değişen konu yalnız ilgili sorguları tazeler, bilinmeyen konu atlanır', () => {
    const qc = new QueryClient();
    const q = (queryKey: unknown[]) => qc.getQueryCache().build(qc, { queryKey });
    expect(topicMatches(['LEAVES'], q(['leaves', 'a', {}]))).toBe(true);
    expect(topicMatches(['LEAVES'], q(['shifts', 'a']))).toBe(false);
    expect(topicMatches(['YENI_KONU'], q(['leaves', 'a']))).toBe(false);
    expect(topicMatches(['COMPLAINTS'], q(['pos6', 'a', 'complaints?x=1']))).toBe(true);
    expect(topicMatches(['COMPLAINTS'], q(['pos6', 'a', 'promotions']))).toBe(false);
  });

  it('yalnız okunmamış, görülmemiş ve sonradan gelenler eskiden yeniye sıralanır', () => {
    const list = [item(5), item(4, { read: true }), item(3), item(2), item(1)];
    expect(freshItems(list, new Set([item(3).id]), item(1).createdAt).map((n) => n.title)).toEqual(['Bildirim 2', 'Bildirim 5']);
  });
});

describe('yeni bildirim türlerinin bağlantıları', () => {
  const id = '33333333-3333-4333-8333-333333333333';
  it('okunan fatura, mesaiye gelmeyen ve açık adisyon kendi ekranını açar', () => {
    const batch = { kind: 'FINANCE_INVOICE_BATCH_READ', entityType: 'INVOICE_BATCH', link: `/panel/finans/toplu-fatura-okuma?parti=${id}` };
    expect(notificationTarget(batch, 'panel')).toBe(batch.link);
    const single = { ...batch, link: `/panel/finans/faturalar/yeni?tur=alis&okunan=${id}` };
    expect(notificationTarget(single, 'panel')).toBe(single.link);
    expect(notificationTarget({ ...batch, link: 'https://kotu.example' }, 'panel')).toBe('/panel/finans/toplu-fatura-okuma');
    expect(notificationTarget(batch, 'staff')).toBeNull();
    expect(notificationTarget({ kind: 'ATTENDANCE_NO_SHOW_TEAM', entityType: 'BRANCH', entityId: id }, 'panel')).toBe('/panel/gec-kalanlar');
    expect(notificationTarget({ kind: 'POS_OPEN_TICKETS', entityType: 'BRANCH', entityId: id }, 'panel')).toBe(`/panel/satis-ekrani/kasa?sube=${id}`);
    expect(notificationTarget({ kind: 'POS_OPEN_TICKETS', entityType: 'BRANCH', entityId: '../x' }, 'panel')).toBe('/panel/satis-ekrani/kasa');
    expect(notificationTarget({ kind: 'POS_OPEN_TICKETS', entityType: 'BRANCH', entityId: id }, 'staff')).toBeNull();
  });
});
