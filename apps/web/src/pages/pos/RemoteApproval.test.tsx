import { openLineTools } from './ticketPanelTestTools';
import { CacheProvider } from '@emotion/react';
import { ThemeProvider } from '@mui/material/styles';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MyAccess } from '../../api/types';
import { DEFAULT_SETTINGS } from '../../lib/posFloor';
import { POS_SESSION_KEY, POS_TERMINAL_KEY } from '../../lib/posTerminal';
import { freshEmotionCache } from '../../test/emotion';
import { ACCOUNT_ID, fakeApi, type FakeRequest, ownerAccess, reply, signedInRoutes, type Route } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { makeTheme } from '../../theme';
import { ApprovalCard } from './ApprovalCard';
import { metrics, pushHandler, type RequestRow } from './approvals';
import { kuyruk, pinSaklanmadi } from './kesintiKorumaKit';
import { PosScreen } from './PosScreenPage';
import type { PosApi } from './posApi';
import { TerminalQr } from './TerminalQr';
import { VersionBanner } from './VersionBanner';

const now = '2032-03-15T08:00:00.000Z';
const expiresAt = '2032-03-15T08:10:00.000Z';
const row: RequestRow = {
  id: 'r1', action: 'TREAT', createdAt: now, expiresAt, amount: 1500, decision: 'PENDING', canDecide: true, ticketId: 'tk', branchId: 'b',
  summary: 'Bir ürün ikramı', requesterName: 'Satıcı Bir',
  snapshot: { number: 4, branchName: 'Şube A', terminalName: 'Salon', tableName: 'Masa 1', total: 1500, version: 2, discountTotal: 0, suspicious: true,
    lines: [{ id: 'l', name: 'Çay', quantity: 1, unitPrice: 1500, selected: true }], payments: [], treats: { amount: 1500, count: 1 }, voids: { amount: 0, count: 0 } },
};

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(now)); });
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear(); sessionStorage.clear();
});

function mount(extra: Record<string, Route> = {}, stream?: ReadableStream<Uint8Array>, hasPin = true, idbFactory?: IDBFactory) {
  localStorage.setItem(POS_TERMINAL_KEY, 'ipt_deneme');
  const staff = { membershipId: 's', name: 'Satıcı Bir', initials: 'SB' };
  sessionStorage.setItem(POS_SESSION_KEY, JSON.stringify({ sessionToken: 'pss_deneme', expiresAt, staff }));
  const settings = { ...DEFAULT_SETTINGS, tableSales: true, startPage: 'TABLES', layout: 'PHONE', askGuestCount: false, askCustomerName: false, afterOrder: 'TABLES' };
  const cfg = { role: 'ORDER', version: 'v', settings, can: {} };
  const terminal = { id: 'd', name: 'Terminal', branchName: 'Şube A', businessName: 'Deneme', timezone: 'Europe/Istanbul', currency: 'TRY' };
  const item = { id: 'c', name: 'Çay', nameI18n: { en: 'Tea' }, kind: 'ITEM', price: 1500, taxRateBp: 1000, categoryId: null, sortOrder: 0, groupIds: [], slots: [] };
  const line = { id: 'l', name: 'Çay', kind: 'ITEM', menuItemId: 'c', unitPrice: 1500, quantity: 1, total: 1500, taxRateBp: 1000, addedByName: staff.name,
    displayUnitPrice: 1500, displayTotal: 1500, children: [], sent: true };
  const ticket = { id: 'tk', number: 4, version: 1, status: 'OPEN', orderType: 'DINE_IN', tableId: 'm', tableName: 'Masa 1', openedAt: now,
    openedByName: staff.name, total: 0, lines: [], payments: [], itemCount: 0, taxTotal: 0, paidTotal: 0, changeGiven: 0 };
  const full = { ...ticket, lines: [line], version: 2, total: 1500, itemCount: 1 };
  const approvers = hasPin ? [{ membershipId: 'y', name: 'Yetkili Bir' }] : [];
  const api = fakeApi({
    'GET /pos/terminal': { terminal, staff: [staff], settings: cfg },
    'GET /pos/terminal/settings': cfg,
    'GET /pos/terminal/work': { tasks: [], present: 2, onBreak: 1, start: false },
    'GET /pos/terminal/approvals': { rows: [] },
    'GET /pos/terminal/ops': { can: { treat: false }, local: { TREAT: approvers }, reasons: { TREAT: [{ name: 'İşletme ikramı', needsNote: false }] }, discounts: [], rules: [{ action: 'TREAT', threshold: 1500, scope: 'BRANCH' }], limit: null, policy: {} },
    'GET /pos/menu/terminal': { version: '1', terminal, items: [item], categories: [], paymentMethods: [{ id: 'p', kind: 'CASH', name: 'Nakit' }] },
    'GET /pos/tickets': [],
    'GET /pos/tickets/tk': { ...full, version: 3, total: 0, lines: [{ ...line, treat: true, total: 0, displayTotal: 0 }] },
    'GET /pos/floor': { serverNow: now, settingsVersion: 'v', quickTickets: [], areas: [{ id: 'a', name: 'Salon', gridCols: 3, gridRows: 3, showPlan: false,
      colorRules: [], fixtures: [], tables: [{ id: 'm', name: 'Masa 1', shape: 'RECT', x: 0, y: 0, w: 1, h: 1, seats: 4, tickets: [], state: 'EMPTY' }] }] },
    'POST /pos/tickets': { ticket },
    'POST /pos/tickets/tk/lock': { ticket },
    'POST /pos/tickets/tk/unlock': { ticket: full, released: true },
    'POST /pos/tickets/tk/commands': (r: FakeRequest) => r.body.type === 'TREAT' && !r.body.approval ?
      reply(403, { code: 'POS_APPROVAL_REQUIRED', action: 'TREAT', actionLabel: 'İkram', amount: 1500, reasons: ['PERMISSION', 'RULE'], approvers, details: [], requestedAt: now }) : { ticket: full },
    'POST /pos/terminal/approvals/ticket/tk': { id: row.id },
    ...extra,
  });
  render(<CacheProvider value={freshEmotionCache()}><ThemeProvider theme={makeTheme('light')}><PosScreen idbFactory={idbFactory} fetchImpl={(input, init) => stream && String(input).endsWith('/pos/stream')
    ? Promise.resolve(new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } }))
    : api.fetchImpl(input, init)} /></ThemeProvider></CacheProvider>);
  return api;
}

async function order() {
  await userEvent.click(await screen.findByRole('button', { name: /^Masa 1, Boş/ }));
  await userEvent.click(await screen.findByRole('button', { name: /^Çay, ₺15/ }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Gönder' })).toBeEnabled());
}
async function openTeaActions() {
  if (!screen.queryByRole('complementary', { name: 'Adisyon' })) {
    const nav = await screen.findByRole('navigation', { name: 'El terminali' });
    await userEvent.click(await within(nav).findByRole('button', { name: /^Adisyon 1/ }));
  }
  await openLineTools('Çay');
}
async function treat() {
  await openTeaActions();
  await userEvent.click(screen.getByRole('button', { name: 'Çay işlemleri' }));
  const item = await screen.findByRole('menuitem', { name: /^İkram/ });
  expect(item).toHaveTextContent('Onay iste');
  await userEvent.click(item);
  await userEvent.click(await screen.findByRole('radio', { name: 'İşletme ikramı' }));
  await userEvent.click(screen.getByRole('button', { name: /^İkram et/ }));
  return within(await screen.findByRole('dialog', { name: 'Yönetici onayı' }));
}

describe('Garson telefonu ve yönetici onayı', () => {
  it('terminalde mesai ve sürüm uyarıları gösterilirken garson çağrısı görünür kalır', async () => {
    mount({
      'GET /pos/terminal/settings': {
        role: 'ORDER', version: 'çağrı', can: {},
        settings: { ...DEFAULT_SETTINGS, tableSales: true, startPage: 'TABLES', layout: 'PHONE', waiterCalls: true },
      },
      'GET /pos/terminal/work': { tasks: [], present: 1, onBreak: 0, start: true },
      'GET /pos/waiter-calls': { calls: [{ id: 'zil', status: 'OPEN', tableId: 'm', tableName: 'Masa 1', kindLabel: 'Su' }] },
      'GET /pos/terminal/delivery/inbox': {
        calls: [{ id: 'qr', kind: 'BILL', tableId: 'm', table: 'Masa 1' }], requests: [], tables: [], bell: false,
      },
    });
    expect(await screen.findByText('Masa 1 · Su')).toBeVisible();
    const masa = within(await screen.findByRole('button', { name: /^Masa 1, Boş/ }));
    expect(await masa.findByText('Su')).toBeVisible();
    expect(await masa.findByText('Hesap')).toBeVisible();
    expect(screen.getByText('Mesaiyi başlat?')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Sonra' }));
    fireEvent(window, new Event('pos-update-required'));
    expect(screen.getByText(/Güncelleme zorunlu/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Üstlen' })).toBeEnabled();
  });

  it('360 pikselde masa, ürün ve gönder üç dokunuş, sipariş terminalinde ödeme yok', async () => {
    vi.stubGlobal('innerWidth', 360);
    const api = mount();
    await order();
    const send = screen.getByRole('button', { name: 'Gönder' });
    expect(getComputedStyle(send).minHeight).toBe('52px');
    expect(screen.queryByRole('button', { name: 'Nakit' })).toBeNull();
    await userEvent.click(send);
    await screen.findByRole('button', { name: /^Masa 1, Boş/ });
    expect(api.find('POST', '/pos/tickets/tk/commands')[0].body.type).toBe('ADD_ITEM');
    expect(api.find('POST', '/pos/tickets/tk/unlock')).toHaveLength(1);
  });

  it('telefon görünümünde dil seçimi katalog adını ve alt çubuğu değiştirir', async () => {
    mount();
    await userEvent.click(await screen.findByRole('button', { name: 'EN' }));
    await userEvent.click(screen.getByRole('button', { name: /^Masa 1, Free/ }));
    expect(await screen.findByRole('button', { name: /^Tea,/ })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    const bar = screen.getByRole('button', { name: 'Lock screen' }).closest('header')!;
    expect(getComputedStyle(bar).flexWrap).toBe('wrap');
  });

  it('talep anındaki sürümü kullanır, uzaktan onay isteği doğrudan gider', async () => {
    const api = mount();
    await order();
    const dialog = await treat();
    await userEvent.click(dialog.getByRole('button', { name: 'Uzaktan onay iste' }));
    await waitFor(() => expect(api.find('POST', '/pos/terminal/approvals/ticket/tk')).toHaveLength(1));
    expect(api.find('POST', '/pos/terminal/approvals/ticket/tk')[0].body).toMatchObject({ version: 2, type: 'TREAT', lineId: 'l' });
  });

  it('sadece uzaktan onaycı varsa PIN tuş takımı açılmadan talep gönderilebilir', async () => {
    const api = mount({}, undefined, false);
    await order();
    const dialog = await treat();
    expect(dialog.queryByRole('group', { name: 'Onay PIN tuş takımı' })).toBeNull();
    expect(dialog.queryByText(/PIN'i tanımlı bir yönetici yok/)).toBeNull();
    await userEvent.click(dialog.getByRole('button', { name: 'Uzaktan onay iste' }));
    await waitFor(() => expect(api.find('POST', '/pos/terminal/approvals/ticket/tk')).toHaveLength(1));
  });

  /** Kesintide PIN istenmez; yazılan rakamlar hiçbir isteğe, kuyruğa ve depoya girmez. */
  async function pinCikmaz(api: ReturnType<typeof mount>, db: IDBFactory, komut: number) {
    expect(screen.queryByRole('dialog', { name: 'Yönetici onayı' })).toBeNull();
    // İnsan hızı: saat bu dosyada durur, barkod okuyucu aralıksız rakamları okuma sayardı.
    for (const tus of ['2', '8', '6', '4', '1', '7', '{Enter}']) {
      vi.setSystemTime(Date.now() + 150);
      await userEvent.keyboard(tus);
    }
    expect(screen.queryByRole('dialog', { name: 'Yönetici onayı' })).toBeNull();
    expect(JSON.stringify(api.calls)).not.toMatch(/286417|"approval"/);
    expect(api.find('POST', '/pos/tickets/tk/commands')).toHaveLength(komut);
    expect(api.find('POST', '/pos/terminal/approvals/ticket/tk')).toHaveLength(0);
    expect(await kuyruk(db)).toEqual([]);
    await pinSaklanmadi(db, ['286417']);
  }
  async function acikPencereleriKapat() {
    for (let i = 0; i < 4 && screen.queryByRole('dialog'); i++) await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  }
  /** Bağlantı dönünce işlem baştan başlatılır; PIN çevrimiçi istekle ve ilk istek zamanıyla gider. */
  async function yenidenBaslat(api: ReturnType<typeof mount>, db: IDBFactory, tuslar = '286417') {
    act(() => { window.dispatchEvent(new Event('online')); });
    await acikPencereleriKapat();
    // İşlem kendiliğinden sürmez.
    expect(JSON.stringify(api.calls)).not.toContain('"approval"');
    const dialog = await treat();
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Uzaktan onay iste' })).toBeEnabled());
    await userEvent.keyboard(tuslar);
    const pin = tuslar.replace('{Enter}', '');
    await waitFor(() => expect(api.find('POST', '/pos/tickets/tk/commands').at(-1)?.body).toMatchObject({
      type: 'TREAT', lineId: 'l', version: 2, approval: { membershipId: 'y', pin, requestedAt: now },
    }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Yönetici onayı' })).toBeNull());
    expect(api.find('POST', '/pos/terminal/approvals/ticket/tk')).toHaveLength(0);
    // Dört haneli PIN zaman damgalarında rastlantıyla geçebilir; depolarda altı haneli aranır.
    if (pin.length === 6) await pinSaklanmadi(db, [pin]);
  }

  it('bağlantı onay penceresi açıkken kesilirse pencere kapanır, PIN hiçbir yere gitmez; bağlantı dönünce işlem yeniden yapılır', async () => {
    const db = new IDBFactory();
    const api = mount({}, undefined, true, db);
    await order();
    await waitFor(async () => expect(await kuyruk(db)).toEqual([])); // siparişin kendisi sunucuya ulaştı
    await treat();
    await userEvent.keyboard('28'); // yarım girilmiş PIN de kapanan pencereyle gider
    const komut = api.find('POST', '/pos/tickets/tk/commands').length;
    act(() => { window.dispatchEvent(new Event('offline')); });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Yönetici onayı' })).toBeNull());
    await pinCikmaz(api, db, komut);
    await yenidenBaslat(api, db);
  }, 45_000);

  it('kesintide onay isteyen işlem PIN penceresi açmaz, istek ve kuyruk kaydı oluşturmaz; bağlantı dönünce çalışır', async () => {
    const db = new IDBFactory();
    const api = mount({}, undefined, true, db);
    await order();
    await waitFor(async () => expect(await kuyruk(db)).toEqual([]));
    const komut = api.find('POST', '/pos/tickets/tk/commands').length;
    act(() => { window.dispatchEvent(new Event('offline')); });
    // Düğme kapalı olabilir ya da sebep penceresi işlemi göndermeyebilir: açık olan yolun sonuna kadar gidilir.
    await openTeaActions();
    const islemler = screen.queryByRole('button', { name: 'Çay işlemleri' }) as HTMLButtonElement | null;
    if (islemler && !islemler.disabled) await userEvent.click(islemler);
    const ikram = screen.queryByRole('menuitem', { name: /^İkram/ }) as HTMLButtonElement | null;
    if (ikram && !ikram.disabled) {
      await userEvent.click(ikram);
      const sebep = screen.queryByRole('radio', { name: 'İşletme ikramı' });
      if (sebep) await userEvent.click(sebep);
      const et = screen.queryByRole('button', { name: /^İkram et/ }) as HTMLButtonElement | null;
      if (et && !et.disabled) await userEvent.click(et);
    }
    await pinCikmaz(api, db, komut);
    await yenidenBaslat(api, db, '2864{Enter}');
  }, 45_000);

  it('panelde bağlam, süre, karar notu ve ret teyidi; onaydan sonraki başarısızlık ayrı', async () => {
    const decide = vi.fn().mockResolvedValue(undefined);
    const card = (item: RequestRow) => <ApprovalCard expanded onToggle={() => undefined} row={item} decide={decide} />;
    const view = render(card(row));
    expect(screen.getByText(/10:00/)).toBeInTheDocument();
    expect(screen.getByText('Şüpheli işlem')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Karar notu'), 'Tekrar incele');
    await userEvent.click(screen.getByRole('button', { name: 'Reddet' }));
    expect(decide).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Reddetmeyi doğrula' }));
    expect(decide).toHaveBeenCalledWith(row.id, 'REJECTED', 'Tekrar incele');
    view.rerender(card({ ...row, decision: 'APPROVED', result: 'FAILED', failureCode: 'targets_changed' }));
    expect(screen.getByText(/Uygulanamadı/)).toHaveTextContent('Adisyon değişti');
    expect(screen.queryByRole('button', { name: 'Onayla' })).toBeNull();
    view.rerender(card({ ...row, decision: 'APPROVED', action: 'PAYMENT_DELETE' }));
    expect(screen.getByText("POS'tan iptal bekleniyor")).toBeVisible();
  });

  it('panel adresinden detay açılır, geçmiş ve bekleyen liste ayrıdır', async () => {
    const a = ownerAccess();
    const access = { ...a, permissions: { ...a.permissions, POS_APPROVE: 'ACCOUNT', POS_MANAGE: 'ACCOUNT' }, modules: { POS: true } } as MyAccess;
    renderApp('/panel/satis-ekrani/onaylar?id=r1', { token: 'deneme', accountId: ACCOUNT_ID, routes: {
      ...signedInRoutes(access),
      'GET /pos/approvals': { branches: [{ id: 'b', name: 'Şube A', manage: true }], rows: [row, { ...row, id: 'r2', summary: 'Eski talep', decision: 'EXPIRED' }] },
    } });
    expect(await screen.findByText('Şüpheli işlem')).toBeVisible();
    await userEvent.click(screen.getByRole('tab', { name: 'Geçmiş' }));
    expect(await screen.findByText('Eski talep')).toBeVisible();
    expect(screen.queryByText('Bir ürün ikramı')).toBeNull();
  });

  it('telefona gelen POS bildirimi ayrıntıyı açar, adres değişiminden sonra aynı bildirim ikinci defa açmaz', async () => {
    const a = ownerAccess();
    const access = { ...a, permissions: { ...a.permissions, POS_APPROVE: 'ACCOUNT' }, modules: { POS: true } } as MyAccess;
    const worker = new EventTarget();
    const descriptor = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: worker });
    const push = () => worker.dispatchEvent(new MessageEvent('message', { data: { kind: 'POS_APPROVAL', accountId: ACCOUNT_ID, id: 'r1' } }));
    try {
      const view = renderApp('/panel/satis-ekrani/onaylar', { token: 'deneme', accountId: ACCOUNT_ID, routes: {
        ...signedInRoutes(access),
        'GET /pos/approvals': { branches: [{ id: 'b', name: 'Şube A' }], rows: [row] },
      } });
      await screen.findByText('Bir ürün ikramı');
      act(() => { push(); });
      expect(await screen.findByText('Şüpheli işlem')).toBeVisible();
      await userEvent.click(screen.getByRole('button', { name: 'Listeye dön' }));
      const before = view.api.find('GET', '/pos/approvals').length;
      act(() => { push(); });
      expect(screen.queryByText('Şüpheli işlem')).toBeNull();
      expect(view.api.find('GET', '/pos/approvals')).toHaveLength(before);
      view.unmount();
    } finally {
      if (descriptor) Object.defineProperty(navigator, 'serviceWorker', descriptor);
      else Reflect.deleteProperty(navigator, 'serviceWorker');
    }
  });

  it('tipli bildirim aynı hesap ve kimlik için üç saniyede tek kez açılır, süre özeti hesaplanır', () => {
    const show = vi.fn();
    const push = pushHandler('a', show);
    const data = { accountId: 'a', id: 'r', kind: 'POS_APPROVAL' };
    push({ ...data, accountId: 'b' }, 100);
    push(data, 101); push(data, 3100); push(data, 3101);
    expect(show.mock.calls).toEqual([['r'], ['r']]);
    expect(metrics([{ ...row, decision: 'EXPIRED' }, { ...row, decision: 'APPROVED', decidedAt: '2032-03-15T08:00:08Z' }])).toEqual({ seconds: 8, expired: 50 });
  });

  it('yinelenen canlı karar ve adisyon olayı yalnız birer kez okunur', async () => {
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const api = mount({}, new ReadableStream<Uint8Array>({
      start(c) {
        controller = c;
        // Sunucu bağlantıyı hello ile açar. Aksi halde iki saniyelik bağlantı
        // yoklaması da yinelenen olayların istek sayısına karışır.
        c.enqueue(new TextEncoder().encode('event: hello\ndata: {}\n\n'));
      },
    }));
    await order();
    const count = api.find('GET', '/pos/terminal/approvals').length;
    const push = (event: string, data: object) => controller.enqueue(new TextEncoder().encode('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n'));
    await act(async () => {
      for (let i = 0; i < 2; i++) {
        push('approval', { requestId: 'r1', ticketId: 'tk', state: 'APPLIED' });
        push('ticket', { ticketId: 'tk', version: 3 });
      }
    });
    expect(await screen.findByText('Onay talebi · Uygulandı')).toBeVisible();
    expect(api.find('GET', '/pos/terminal/approvals')).toHaveLength(count + 1);
    expect(api.find('GET', '/pos/tickets/tk')).toHaveLength(1);
  });

  it('QR isteği reddedilince seçili dilde uyarır ve kendiliğinden tekrar denemez', async () => {
    vi.useRealTimers(); vi.useFakeTimers();
    localStorage.setItem('ik.pos.language', 'ru');
    const qr = vi.fn().mockRejectedValue(new Error('network'));
    const onSession = vi.fn();
    render(<TerminalQr api={{ qr } as unknown as PosApi} onSession={onSession} />);
    fireEvent.click(screen.getByRole('button', { name: 'Вход с телефона' }));
    await act(() => vi.advanceTimersByTimeAsync(10000));
    expect(screen.getByRole('alert')).toHaveTextContent('Ошибка подключения');
    expect(qr).toHaveBeenCalledTimes(1);
    expect(onSession).not.toHaveBeenCalled();
  });

  it.each(['vazgeç', 'gizle', 'çevrimdışı', 'zaman aşımı'])('PIN beklerken kod istemez, %s sonrası geç onayı reddeder', async reason => {
    vi.useRealTimers(); vi.useFakeTimers();
    const qr = vi.fn(async () => ({ token: 'kod', expiresAt: new Date(Date.now() + 30000).toISOString(), svg: '<svg />' }));
    let finish!: () => void;
    const consume = vi.fn(() => new Promise(resolve => { finish = () => resolve({ sessionToken: 'geç' }); }));
    const onSession = vi.fn();
    render(<TerminalQr api={{ qr, consume } as unknown as PosApi} onSession={onSession} />);
    await act(() => vi.advanceTimersByTimeAsync(90000));
    expect(qr).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Telefonla giriş' }));
    await act(() => vi.advanceTimersByTimeAsync(1300));
    if (reason === 'vazgeç') fireEvent.click(screen.getByRole('button', { name: 'Vazgeç' }));
    if (reason === 'gizle') {
      const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
      fireEvent(document, new Event('visibilitychange'));
      hidden.mockRestore();
    }
    if (reason === 'çevrimdışı') fireEvent(window, new Event('offline'));
    if (reason === 'zaman aşımı') await act(() => vi.advanceTimersByTimeAsync(60000));
    expect(screen.queryByRole('dialog')).toBeNull();
    finish();
    await act(() => vi.advanceTimersByTimeAsync(60000));
    expect(onSession).not.toHaveBeenCalled();
    expect(consume).toHaveBeenCalledTimes(1);
    expect(qr).toHaveBeenCalledTimes(1);
  });

  it('QR süresi dolunca kod yenilenir, giriş için yalnız yeni kod yoklanır', async () => {
    vi.useRealTimers(); vi.useFakeTimers(); vi.setSystemTime(new Date(now));
    const start = Date.now();
    const qr = vi.fn(async () => ({ token: String(Date.now()), expiresAt: new Date(Date.now() + 30000).toISOString(), svg: '<svg />' }));
    const consume = vi.fn(async (token: string) => token === String(start) ? { pending: true } : { sessionToken: 'oturum' });
    const onSession = vi.fn();
    render(<TerminalQr api={{ qr, consume } as unknown as PosApi} onSession={onSession} />);
    fireEvent.click(screen.getByRole('button', { name: 'Telefonla giriş' }));
    await act(() => vi.advanceTimersByTimeAsync(31200));
    expect(qr).toHaveBeenCalledTimes(2);
    expect(consume).toHaveBeenLastCalledWith(String(start + 30000));
    expect(onSession).toHaveBeenCalledWith({ sessionToken: 'oturum' });
  });

  it('girişte vardiya tek dokunuşla başlar, görev yanıtı ve mesai bağlantısı açılır', async () => {
    const task = { id: 'g', title: 'Salonu hazırla', noteRequired: true, checklist: [] };
    const api = mount({
      'GET /pos/terminal/work': { tasks: [task], present: 2, onBreak: 1, start: true },
      'POST /pos/terminal/clock-in': {},
      'POST /pos/terminal/tasks/g/complete': {},
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Başlat' }));
    await waitFor(() => expect(api.find('POST', '/pos/terminal/clock-in')).toHaveLength(1));
    await userEvent.click(await screen.findByRole('button', { name: 'Görevler 1' }));
    expect(await screen.findByText(task.title)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Yapıldı' })).toBeDisabled();
    await userEvent.type(screen.getByRole('textbox', { name: /^Yanıt/ }), 'Hazır');
    await userEvent.click(screen.getByRole('button', { name: 'Yapıldı' }));
    await waitFor(() => expect(api.find('POST', '/pos/terminal/tasks/g/complete')[0].body).toEqual({ done: true, note: 'Hazır' }));
    await userEvent.click(screen.getByRole('button', { name: 'Kapat' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Mesai 2/1' }));
    expect(await screen.findByRole('link', { name: 'Mesai kodu okut' })).toHaveAttribute('href', '/m/qr');
  });

  it('garson bekleyen kendi talebini geri çeker, başka talebin geri çekme düğmesi yoktur', async () => {
    const api = mount({
      'GET /pos/terminal/approvals': { rows: [{ ...row, own: true, local: true, canDecide: false }, { ...row, id: 'r2', canDecide: false }] },
      'POST /pos/terminal/approvals/r1/withdraw': {},
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Onaylar 2' }));
    await userEvent.click(screen.getByRole('tab', { name: 'Tüm açık talepler' }));
    expect(screen.getAllByRole('button', { name: 'Geri çek' })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Yerinde PIN ile onayla' })).toBeEnabled();
    await userEvent.click(screen.getByRole('button', { name: 'Geri çek' }));
    await waitFor(() => expect(api.find('POST', '/pos/terminal/approvals/r1/withdraw')).toHaveLength(1));
  });

  it('sunucuda iptal edilen oturum 401 gelince PIN ekranına döner', async () => {
    mount({ 'GET /pos/terminal/approvals': reply(401, { code: 'POS_SESSION_REQUIRED', message: 'Giriş gerekli.' }) });
    expect(await screen.findByRole('status', { name: /PIN: 0/ })).toBeVisible();
    expect(sessionStorage.getItem(POS_SESSION_KEY)).toBeNull();
  });

  it('şube ayarında rol, süre ve eşiğe ulaşan işlem sayısı gösterilir', async () => {
    const a = ownerAccess();
    const access = { ...a, permissions: { ...a.permissions, POS_APPROVE: 'ACCOUNT', POS_MANAGE: 'ACCOUNT' }, modules: { POS: true } } as MyAccess;
    const settings = { people: [], roles: ['rol'], minutes: 5, timeout: 'WAIT', rules: [{ action: 'TREAT', enabled: true, threshold: 2000 }] };
    renderApp('/panel/satis-ekrani/onaylar?sube=b', { token: 'deneme', accountId: ACCOUNT_ID, routes: {
      ...signedInRoutes(access),
      'GET /pos/approvals': { branches: [{ id: 'b', name: 'Şube A', manage: true }], rows: [] },
      'GET /pos/approvals/settings/b': { settings, limits: [{ role: { name: 'Satış' }, maxDiscountPercent: 15 }], roles: [{ id: 'rol', name: 'Onaycı' }], people: [], terminals: [],
        recent: [{ type: 'TREAT', amount: 2000 }, { type: 'TREAT', amount: 1999 }] },
    } });
    await userEvent.click(await screen.findByRole('button', { name: 'Onaycılar ve kanallar' }));
    expect(await screen.findByRole('checkbox', { name: 'Onaycı' })).toBeChecked();
    expect(screen.getByText(/İndirim %15/)).toBeVisible();
    expect(screen.getByLabelText('Karar süresi (dk)')).toHaveValue(5);
    expect(screen.getByText('Son 30 günde eşiğe ulaşan 1 işlem')).toBeVisible();
  });

  it('bekleyen sürüm kontrolü devralmadan yenileme başlatmaz', async () => {
    vi.useFakeTimers();
    const registration = Object.assign(new EventTarget(), { waiting: {} });
    const worker = Object.assign(new EventTarget(), { controller: {}, getRegistration: async () => registration });
    const descriptor = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: worker });
    try {
      const reload = vi.fn();
      render(<VersionBanner occupied={false} refresh={reload} />);
      await act(async () => { await Promise.resolve(); });
      act(() => vi.advanceTimersByTime(15000));
      expect(reload).not.toHaveBeenCalled();
      expect(screen.queryByText(/Yeni sürüm hazır/)).toBeNull();
    } finally {
      if (descriptor) Object.defineProperty(navigator, 'serviceWorker', descriptor);
      else Reflect.deleteProperty(navigator, 'serviceWorker');
      vi.useRealTimers();
    }
  });

  it('sürüm bandı dolu adisyonda bekler, boşalınca yeniler; 426 zorunlu uyarı verir', () => {
    vi.useRealTimers();
    vi.useFakeTimers();
    const worker = Object.assign(new EventTarget(), { controller: {}, getRegistration: async () => undefined });
    const descriptor = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: worker });
    try {
      const reload = vi.fn();
      const view = render(<VersionBanner occupied refresh={reload} />);
      act(() => { worker.dispatchEvent(new Event('controllerchange')); vi.advanceTimersByTime(6000); });
      expect(screen.getByRole('button', { name: 'Yenile' })).toBeDisabled();
      expect(reload).not.toHaveBeenCalled();
      view.rerender(<VersionBanner occupied={false} refresh={reload} />);
      act(() => vi.advanceTimersByTime(5000));
      expect(reload).toHaveBeenCalledTimes(1);
      fireEvent(window, new Event('pos-update-required'));
      expect(screen.getByText(/Güncelleme zorunlu/)).toBeVisible();
    } finally {
      if (descriptor) Object.defineProperty(navigator, 'serviceWorker', descriptor);
      else Reflect.deleteProperty(navigator, 'serviceWorker');
    }
  });
});
