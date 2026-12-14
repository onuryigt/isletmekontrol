/**
 * POS-10a: satış ekranında çevrimdışı çalışma (docs/pos-cevrimdisi.md):
 * kalıcı kuyruk ve "Kuyrukta" rozeti, bağlantı göstergesi, son bilinen
 * hallerle açılış, çevrimdışı PIN, çakışma ekranı, deneme kipi, kesikken
 * kapalı işlemler ve eşleme kaldırma.
 */
import { CacheProvider } from '@emotion/react';
import { ThemeProvider } from '@mui/material/styles';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';

import type { SalePackage, StaffSession, TerminalHome, Ticket, TicketLine } from '../../lib/pos';
import { lineTotal } from '../../lib/pos';
import { POS_SESSION_KEY, POS_TERMINAL_KEY } from '../../lib/posTerminal';
import { freshEmotionCache } from '../../test/emotion';
import { makeTheme } from '../../theme';
import { createPosDb } from './offline/idb';
import { PosScreen } from './PosScreenPage';

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

const terminal = { id: 'term-1', name: 'Kasa 1', branchName: 'Kadıköy', businessName: 'Yılmaz Kafe', timezone: 'Europe/Istanbul', currency: 'TRY' };
const home: TerminalHome = {
  terminal,
  staff: [
    { membershipId: 'm-ayse', name: 'Ayşe Yılmaz', initials: 'AY', locked: false },
    { membershipId: 'm-ali', name: 'Ali Demir', initials: 'AD', locked: false },
  ],
};
const session: StaffSession = { sessionToken: 'pss_ayse', expiresAt: new Date(Date.now() + 8 * 3600_000).toISOString(), staff: { membershipId: 'm-ayse', name: 'Ayşe Yılmaz', initials: 'AY' } };
const ITEM_CAY = '0a000000-0000-4000-8000-000000000001';
const ITEM_TOST = '0a000000-0000-4000-8000-000000000002';
const pkg: SalePackage = {
  version: 'v1',
  terminal,
  categories: [{ id: 'c1', name: 'Kafe', color: null, sortOrder: 0 }],
  items: [
    { id: ITEM_CAY, categoryId: 'c1', name: 'Çay', code: null, barcode: null, price: 1500, taxRateBp: 1000, color: null, sortOrder: 0, kind: 'ITEM', groupIds: [], slots: [] },
    { id: ITEM_TOST, categoryId: 'c1', name: 'Tost', code: null, barcode: null, price: 6000, taxRateBp: 1000, color: null, sortOrder: 1, kind: 'ITEM', groupIds: [], slots: [] },
  ],
  optionGroups: [],
  notePresets: [],
  paymentMethods: [{ id: '0b000000-0000-4000-8000-000000000001', kind: 'CASH', name: 'Nakit' }],
};

type Json = Record<string, any>;

/** Yeni sunucu (POS-10a): istemci kimlikli açılış, clientOpId tekrarı, toplu yeniden oynatma, eşitleme raporu. */
function offlineServer(opts: { replay?: boolean } = {}) {
  const tickets = new Map<string, Ticket>();
  const seen = new Map<string, Ticket>();
  /** POS-10a sunucusu: eklemenin kalemi (tekrar gelen istekte de döner). */
  const added = new Map<string, string[]>();
  /** Sunucuya ulaşan her komut (tek uç ya da toplu). */
  const applied: Json[] = [];
  const opens: Json[] = [];
  const replays: Json[][] = [];
  const reports: Json[] = [];
  const net = { down: false };
  let n = 40;
  const json = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const err = (status: number, code: string, message: string, extra: Json = {}) => ({ status, body: { statusCode: status, code, message, ...extra } });

  function recalc(t: Ticket): Ticket {
    const total = t.lines.reduce((s, l) => s + l.total, 0);
    return { ...t, total, itemCount: t.lines.reduce((s, l) => s + l.quantity, 0) };
  }
  function open(body: Json): { status: number; body: Json } {
    if (seen.has(body.clientOpId)) return { status: 200, body: { ticket: seen.get(body.clientOpId), duplicate: true } };
    opens.push(body);
    const id = body.id ?? `srv-${n + 1}`;
    const t: Ticket = { id, number: ++n, status: 'OPEN', version: 1, orderType: 'TAKEAWAY', openedAt: new Date().toISOString(), openedByName: 'Ayşe Yılmaz', closedAt: null, closedByName: null, terminalName: 'Kasa 1', businessDate: '2026-12-13', total: 0, taxTotal: 0, paidTotal: 0, changeGiven: 0, itemCount: 0, customerLabel: null, hasSale: false, lines: [], payments: [] };
    tickets.set(id, t);
    seen.set(body.clientOpId, t);
    return { status: 200, body: { ticket: t, duplicate: false } };
  }
  function command(id: string, body: Json): { status: number; body: Json } {
    if (seen.has(body.clientOpId)) return { status: 200, body: { ticket: seen.get(body.clientOpId), duplicate: true, ...(added.has(body.clientOpId) ? { addedLineIds: added.get(body.clientOpId) } : {}) } };
    const t = tickets.get(id);
    if (!t) return err(404, 'TICKET_NOT_FOUND', 'Adisyon bulunamadı.');
    if (t.status !== 'OPEN') return err(409, 'TICKET_CLOSED', 'Bu adisyon ödenip kapanmış.', { ticket: t });
    if (body.version !== t.version) return err(409, 'TICKET_VERSION', 'Adisyon başka bir işlemle değişti; güncel hali yüklendi.', { ticket: t });
    applied.push({ ticketId: id, ...body });
    let lines = [...t.lines];
    if (body.type === 'ADD_ITEM') {
      const item = pkg.items.find((i) => i.id === body.menuItemId)!;
      const i = lines.findIndex((l) => l.menuItemId === item.id);
      const qty = (i >= 0 ? lines[i].quantity : 0) + (body.quantity ?? 1);
      const line: TicketLine = { id: i >= 0 ? lines[i].id : `line-${item.id.slice(-1)}`, menuItemId: item.id, kind: 'ITEM', name: item.name, code: null, categoryName: null, unitPrice: item.price, quantity: qty, total: lineTotal(item.price, qty), taxRateBp: 1000, addedByName: 'Ayşe Yılmaz', note: null, configKey: null, children: [], displayUnitPrice: item.price, displayTotal: lineTotal(item.price, qty) };
      if (i >= 0) lines[i] = line;
      else lines.push(line);
      added.set(body.clientOpId, [line.id]);
    } else if (body.type === 'SET_QUANTITY') lines = lines.map((l) => (l.id === body.lineId ? { ...l, quantity: body.quantity, total: lineTotal(l.unitPrice, body.quantity), displayTotal: lineTotal(l.unitPrice, body.quantity) } : l));
    else if (body.type === 'REMOVE_LINE') lines = lines.filter((l) => l.id !== body.lineId);
    const next = recalc({ ...t, lines, version: t.version + 1 });
    tickets.set(id, next);
    seen.set(body.clientOpId, next);
    return { status: 200, body: { ticket: next, duplicate: false, ...(added.has(body.clientOpId) ? { addedLineIds: added.get(body.clientOpId) } : {}) } };
  }

  const ctl: { loseResponses: () => boolean } = { loseResponses: () => false };
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const res = await handle(input, init);
    // Yanıt yolda kaybolur (istek sunucuda uygulandı): ağ hatası gibi.
    const path = new URL(String(input), 'http://test.local').pathname;
    if (ctl.loseResponses() && (path.endsWith('/replay') || path.endsWith('/commands'))) {
      net.down = true;
      throw new TypeError('Failed to fetch');
    }
    return res;
  }) as typeof fetch;
  const handle = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://test.local');
    const path = url.pathname.replace(/^\/api/, '');
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (net.down) throw new TypeError('Failed to fetch');
    if (path === '/health') return json(200, { ok: true });
    if (path === '/pos/stream') return json(404, {});
    if (method === 'GET' && path === '/pos/terminal') return json(200, home);
    if (method === 'GET' && path === '/pos/menu/terminal') return json(200, pkg);
    if (method === 'POST' && path === '/pos/session') return body.pin === '1234' ? json(200, { ...session, staff: { ...session.staff, membershipId: body.membershipId } }) : json(401, { statusCode: 401, code: 'POS_PIN_INVALID', attemptsLeft: 4, message: 'PIN hatalı. 4 deneme hakkınız kaldı.' });
    if (method === 'GET' && path === '/pos/tickets') return json(200, [...tickets.values()].filter((t) => t.status === 'OPEN'));
    if (method === 'POST' && path === '/pos/tickets') {
      const r = open(body);
      return json(r.status, r.body);
    }
    if (method === 'POST' && path === '/pos/terminal/sync-reports') {
      reports.push(body);
      return json(201, { ok: true });
    }
    if (method === 'POST' && path === '/pos/replay') {
      if (!opts.replay) return json(404, { statusCode: 404, message: 'Cannot POST /pos/replay' });
      replays.push(body.ops);
      const failed = new Set<string>();
      const results = body.ops.map((op: Json) => {
        const opId = op.body.clientOpId;
        const tid = op.kind === 'OPEN' ? op.body.id : op.ticketId;
        if (failed.has(tid)) return { opId, status: 'skipped' };
        const r = op.kind === 'OPEN' ? open(op.body) : command(op.ticketId, op.body);
        if (r.status !== 200) {
          failed.add(tid);
          return { opId, status: 'error', error: { status: r.status, code: r.body.code, message: r.body.message, details: r.body } };
        }
        return { opId, status: r.body.duplicate ? 'duplicate' : 'ok', ticket: r.body.ticket, ...(r.body.addedLineIds ? { addedLineIds: r.body.addedLineIds } : {}) };
      });
      return json(200, { results });
    }
    const m = /^\/pos\/tickets\/([^/]+)(\/commands)?$/.exec(path);
    if (m && method === 'GET' && !m[2]) {
      const t = tickets.get(m[1]);
      return t ? json(200, t) : json(404, { statusCode: 404, code: 'TICKET_NOT_FOUND', message: 'Adisyon bulunamadı.' });
    }
    if (m && method === 'POST' && m[2]) {
      const r = command(m[1], body);
      return json(r.status, r.body);
    }
    return json(404, { message: 'Not Found' });
  };

  return {
    fetchImpl,
    set loseResponses(fn: () => boolean) {
      ctl.loseResponses = fn;
    },
    net,
    tickets,
    applied,
    opens,
    replays,
    reports,
    /** Başka cihazda kapandı. */
    close(id: string) {
      const t = tickets.get(id)!;
      tickets.set(id, { ...t, status: 'PAID', version: t.version + 1 });
    },
  };
}

function renderPos(srv: ReturnType<typeof offlineServer>, opts: { signedIn?: boolean; paired?: boolean; factory?: IDBFactory } = {}) {
  if (opts.paired !== false) localStorage.setItem(POS_TERMINAL_KEY, 'ipt_device');
  if (opts.signedIn) sessionStorage.setItem(POS_SESSION_KEY, JSON.stringify(session));
  return render(
    <CacheProvider value={freshEmotionCache()}>
      <ThemeProvider theme={makeTheme('light')}>
        <PosScreen
          fetchImpl={srv.fetchImpl}
          retryDelays={[5]}
          liveBackoffMs={[50, 50]}
          idbFactory={opts.factory ?? new IDBFactory()}
          pinIterations={1000}
          connectivity={{ failRetryMs: 20, offlineProbeMs: 40, onlineProbeMs: 60_000 }}
        />
      </ThemeProvider>
    </CacheProvider>,
  );
}

const indicator = (re: RegExp) => screen.findByRole('button', { name: re });
const lineList = () => screen.getByRole('list', { name: 'Kalemler' });
const wait = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));

describe('çevrimdışı satış (POS-10a)', () => {
  it('kesikken eklenen ürün "Kuyrukta" rozetiyle kalır, ödeme "İnternet gerekli" der; bağlantı gelince aynı clientOpId ile bir kez gönderilir', async () => {
    const srv = offlineServer({ replay: true });
    renderPos(srv, { signedIn: true });
    await screen.findByRole('button', { name: /^Çay, ₺/ });
    expect(await indicator(/^Bağlantı: (Çevrimiçi|Bağlantı zayıf)/)).toBeInTheDocument();

    srv.net.down = true; // Wi-Fi var, internet yok
    await userEvent.click(screen.getByRole('button', { name: /^Çay, ₺/ }));
    expect(await indicator(/^Bağlantı: Çevrimdışı, kuyrukta 2 işlem/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^Çay, ₺/ }));
    await userEvent.click(screen.getByRole('button', { name: /^Tost, ₺/ }));
    expect(await within(await screen.findByRole('list', { name: 'Kalemler' })).findByRole('button', { name: /^Çay, 2 adet, ₺30,00, kuyrukta/ })).toBeInTheDocument();
    expect(within(lineList()).getAllByText('Kuyrukta')).toHaveLength(2);
    expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺90,00');
    expect(await screen.findByRole('heading', { name: 'Adisyon Ç-1' })).toBeInTheDocument();
    // Ödeme bu sürümde yalnız çevrimiçi: düğme kapalı, nedeni yazılı; F8 de açıklama gösterir.
    expect(screen.getByRole('button', { name: 'Nakit ile öde' })).toBeDisabled();
    expect(screen.getByRole('note')).toHaveTextContent('İnternet gerekli: ödeme bağlantı gelince alınır.');
    await userEvent.keyboard('{F8}');
    expect(await screen.findAllByText(/İnternet gerekli: ödeme bağlantı gelince alınır/)).not.toHaveLength(0);
    // POS-5 ödeme ekranı (bölme, kalem, diğer yöntemler) da kesikken kapalı; F7 nedenini söyler, ekran açılmaz.
    expect(screen.getByRole('button', { name: 'Ödeme ekranı' })).toBeDisabled();
    await userEvent.keyboard('{F7}');
    expect(screen.queryByRole('dialog', { name: /Ödeme/ })).not.toBeInTheDocument();

    // Eskiden ~5 sn sonra "Sunucuya ulaşılamadı" ile siliniyordu: artık kalır.
    await wait(400);
    expect(within(lineList()).getByRole('button', { name: /^Tost, 1 adet, ₺60,00, kuyrukta/ })).toBeInTheDocument();
    expect(srv.applied).toHaveLength(0);

    srv.net.down = false;
    await waitFor(() => expect(within(lineList()).queryAllByText('Kuyrukta')).toHaveLength(0));
    expect(await indicator(/^Bağlantı: (Çevrimiçi|Bağlantı zayıf)\. /)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺90,00'));
    // Toplu uç: açılış + üç ekleme sırayla; her clientOpId sunucuya bir kez ulaştı.
    expect(srv.replays).toHaveLength(1);
    expect(srv.replays[0].map((o) => o.kind)).toEqual(['OPEN', 'COMMAND', 'COMMAND', 'COMMAND']);
    expect(srv.opens[0]).toMatchObject({ offline: true, tempNumber: 1 });
    expect(srv.opens[0].clientAt).toMatch(/^\d{4}-/);
    const ids = srv.applied.map((c) => c.clientOpId);
    expect(new Set(ids).size).toBe(3);
    expect(srv.applied.every((c) => c.offline === true && c.clientAt)).toBe(true);
    const t = [...srv.tickets.values()][0];
    expect(t.lines.map((l) => [l.name, l.quantity])).toEqual([
      ['Çay', 2],
      ['Tost', 1],
    ]);
    expect(await screen.findByText(`Ç-1 → #${t.number}: çevrimdışı açılan adisyon sunucuya ulaştı.`)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: `Adisyon #${t.number}` })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Nakit ile öde' })).toBeEnabled());
    // Kesinti raporu sunucuya gider.
    await waitFor(() => expect(srv.reports).toHaveLength(1));
    expect(srv.reports[0]).toMatchObject({ test: false, queued: 4, sent: 4, conflicts: 0 });
  });

  it('sayfa kesikken yenilenince ekran son bilinen hallerle açılır ve kuyruktaki ürünler yeniden görünür; bağlantı gelince gönderilir (toplu uç yoksa tek tek)', async () => {
    const srv = offlineServer({ replay: false });
    const factory = new IDBFactory();
    const first = renderPos(srv, { signedIn: true, factory });
    await screen.findByRole('button', { name: /^Çay, ₺/ });
    srv.net.down = true;
    await userEvent.click(screen.getByRole('button', { name: /^Çay, ₺/ }));
    expect(await indicator(/^Bağlantı: Çevrimdışı, kuyrukta 2 işlem/)).toBeInTheDocument();
    first.unmount();

    // Yeniden açılış: terminal bilgisi, paket ve kuyruk cihazdan; hata ekranı yok.
    renderPos(srv, { signedIn: true, factory });
    expect(await screen.findByText('Kadıköy · Kasa 1')).toBeInTheDocument();
    expect(screen.queryByText('Satış ekranı açılamadı')).not.toBeInTheDocument();
    expect(await within(await screen.findByRole('list', { name: 'Kalemler' })).findByRole('button', { name: /^Çay, 1 adet, ₺15,00, kuyrukta/ })).toBeInTheDocument();
    expect(await indicator(/^Bağlantı: Çevrimdışı, kuyrukta 2 işlem/)).toBeInTheDocument();

    srv.net.down = false;
    await waitFor(() => expect(srv.applied).toHaveLength(1));
    expect(srv.opens).toHaveLength(1);
    await waitFor(() => expect(within(lineList()).queryAllByText('Kuyrukta')).toHaveLength(0));
  });

  it('çevrimdışı PIN: internet varken giren personel kesikken cihazdaki kayıtla girer; yanlış PIN kalan hakkı söyler; hiç girmemiş personele açıklama', async () => {
    const srv = offlineServer();
    const factory = new IDBFactory();
    renderPos(srv, { factory });
    await userEvent.click(await screen.findByRole('button', { name: 'Ayşe Yılmaz' }));
    await userEvent.keyboard('1234{Enter}');
    await screen.findByRole('button', { name: /^Çay, ₺/ });
    // Kayıt arka planda: düz PIN yok.
    const db = createPosDb(factory);
    await waitFor(async () => expect(await db.count('pins')).toBe(1));
    expect(JSON.stringify(await db.getAll('pins'))).not.toMatch(/1234|pss_ayse/);

    srv.net.down = true;
    await userEvent.click(screen.getByRole('button', { name: 'Ekranı kilitle' }));
    expect(await screen.findByText(/Sunucuya ulaşılamıyor; yalnız bu cihazda daha önce/)).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Ayşe Yılmaz, çevrimdışı girebilir' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Ali Demir, çevrimdışı giremez/ })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /^Ali Demir/ }));
    expect(screen.getByText('Bu cihazda çevrimdışı giriş için önce internet varken bir kez PIN ile giriş yapılmalı.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Personel seçimine dön' }));

    await userEvent.click(screen.getByRole('button', { name: /^Ayşe Yılmaz/ }));
    await userEvent.keyboard('9999{Enter}');
    expect(await screen.findByText('PIN hatalı. 4 deneme hakkınız kaldı.')).toBeInTheDocument();
    await userEvent.keyboard('1234{Enter}');
    expect(await screen.findByRole('button', { name: /^Çay, ₺/ })).toBeInTheDocument();
    expect(await indicator(/^Bağlantı: Çevrimdışı/)).toBeInTheDocument();
    expect(srv.opens).toHaveLength(0);
  });

  it('çakışma ekranı: kuyruktaki ürünün adisyonu başka cihazda kapandıysa ne olduğu ve seçenekler gösterilir; "yeni adisyona aktar" ürünü kaybetmez', async () => {
    const srv = offlineServer({ replay: true });
    renderPos(srv, { signedIn: true });
    await userEvent.click(await screen.findByRole('button', { name: /^Çay, ₺/ }));
    await waitFor(() => expect(srv.applied).toHaveLength(1));
    const first = [...srv.tickets.values()][0];

    srv.net.down = true;
    await userEvent.click(screen.getByRole('button', { name: /^Tost, ₺/ }));
    expect(await indicator(/^Bağlantı: Çevrimdışı, kuyrukta 1 işlem/)).toBeInTheDocument();
    srv.close(first.id); // başka kasada ödendi
    srv.net.down = false;

    expect(await indicator(/1 çakışma/)).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'Çakışmayı aç' }));
    const dialog = await screen.findByRole('dialog', { name: 'Çakışma: 1 işlem gönderilemedi' });
    expect(within(dialog).getByText('Adisyon başka cihazda kapandı ya da iptal edildi.')).toBeInTheDocument();
    expect(within(dialog).getByText(/Tost ekleme · Ayşe Yılmaz/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /^Vazgeç/ })).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole('button', { name: /^Kuyruktaki ürünleri yeni adisyona aktar/ }));
    await waitFor(() => expect(srv.tickets.size).toBe(2));
    const moved = [...srv.tickets.values()][1];
    await waitFor(() => expect(srv.tickets.get(moved.id)!.lines.map((l) => l.name)).toEqual(['Tost']));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /^Çakışma/ })).not.toBeInTheDocument());
    // Ekran yeni adisyona geçti: tost orada, kuyruk boş.
    expect(await screen.findByRole('heading', { name: `Adisyon #${moved.number}` })).toBeInTheDocument();
    expect(within(lineList()).getByRole('button', { name: /^Tost, 1 adet/ })).toBeInTheDocument();
  });

  it('çakışmada "Vazgeç" onay ister ve eşitleme günlüğüne yazılır', async () => {
    const srv = offlineServer({ replay: true });
    renderPos(srv, { signedIn: true });
    await userEvent.click(await screen.findByRole('button', { name: /^Çay, ₺/ }));
    await waitFor(() => expect(srv.applied).toHaveLength(1));
    const first = [...srv.tickets.values()][0];
    srv.net.down = true;
    await userEvent.click(screen.getByRole('button', { name: /^Tost, ₺/ }));
    expect(await indicator(/^Bağlantı: Çevrimdışı/)).toBeInTheDocument();
    srv.close(first.id);
    srv.net.down = false;
    await userEvent.click(await screen.findByRole('button', { name: 'Çakışmayı aç' }));
    const dialog = await screen.findByRole('dialog', { name: /^Çakışma/ });
    await userEvent.click(within(dialog).getByRole('button', { name: /^Vazgeç/ }));
    expect(within(dialog).getByText(/1 işlem gönderilmeyecek/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: /^Vazgeç: onayla/ }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /^Çakışma/ })).not.toBeInTheDocument());

    await userEvent.click(await indicator(/^Bağlantı:/));
    const panel = await screen.findByRole('dialog', { name: 'Bağlantı' });
    const log = within(panel).getByRole('region', { name: 'Eşitleme günlüğü' });
    expect(within(log).getByText(/Vazgeçildi \(Ayşe Yılmaz\): Ayşe Yılmaz · Tost ekleme/)).toBeInTheDocument();
    expect(within(panel).getByText('Kuyrukta bekleyen işlem yok.')).toBeInTheDocument();
  });

  it('deneme kipi: istekler yapay olarak kesilir, şerit görünür; bitince kuyruk gönderilir ve rapor "deneme" diye yazılır', async () => {
    const srv = offlineServer({ replay: true });
    renderPos(srv, { signedIn: true });
    await screen.findByRole('button', { name: /^Çay, ₺/ });
    await userEvent.click(await indicator(/^Bağlantı:/));
    const panel = await screen.findByRole('dialog', { name: 'Bağlantı' });
    expect(within(panel).getByRole('list', { name: 'Kesikken kapalı' })).toHaveTextContent(/Eşlemeyi kaldırma/);
    await userEvent.click(within(panel).getByLabelText('Çevrimdışını dene'));
    expect(await screen.findByText('Çevrimdışı deneme kipi — istekler yapay olarak kesiliyor')).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole('button', { name: 'Kapat' }));
    expect(await indicator(/^Bağlantı: Çevrimdışı \(deneme\)/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /^Çay, ₺/ }));
    expect(await within(await screen.findByRole('list', { name: 'Kalemler' })).findByRole('button', { name: /kuyrukta/ })).toBeInTheDocument();
    expect(srv.opens).toHaveLength(0);

    await userEvent.click(screen.getByRole('button', { name: 'Denemeyi bitir' }));
    await waitFor(() => expect(srv.applied).toHaveLength(1));
    await waitFor(() => expect(srv.reports).toHaveLength(1));
    expect(srv.reports[0]).toMatchObject({ test: true, queued: 2, sent: 2 });
    expect(srv.reports[0].detail.map((d: Json) => d.type)).toEqual(expect.arrayContaining(['test_start', 'offline', 'queued', 'test_end', 'sent']));
    expect(screen.queryByText('Çevrimdışı deneme kipi — istekler yapay olarak kesiliyor')).not.toBeInTheDocument();
  });

  it('gönderilmiş olabilecek eklemenin kalemi kesikken silinirse ekleme sessizce düşmez: silme arkasına kuyruğa yazılır, sunucuda kalem kalmaz', async () => {
    const srv = offlineServer({ replay: true });
    renderPos(srv, { signedIn: true });
    await screen.findByRole('button', { name: /^Çay, ₺/ });
    // İstek sunucuya ulaşıp uygulanıyor ama yanıt yolda kayboluyor: istemci "gönderilmiş olabilir" bilir.
    let lose = true;
    srv.loseResponses = () => lose;
    await userEvent.click(screen.getByRole('button', { name: /^Çay, ₺/ }));
    expect(await indicator(/^Bağlantı: Çevrimdışı, kuyrukta 1 işlem/)).toBeInTheDocument();
    expect([...srv.tickets.values()][0].lines).toHaveLength(1); // sunucuda uygulandı
    await userEvent.click(within(await screen.findByRole('list', { name: 'Kalemler' })).getByRole('button', { name: 'Çay kalemini sil' }));
    expect(await indicator(/kuyrukta 2 işlem/)).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Kalemler' })).not.toBeInTheDocument();
    lose = false;
    srv.net.down = false;
    await waitFor(() => expect([...srv.tickets.values()][0].lines).toHaveLength(0));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Bağlantı: .*kuyrukta/ })).not.toBeInTheDocument());
  });

  it('kesikken ve cihazda kayıtlı veri yokken hata ekranı açıklar; "Eşlemeyi kaldır" görünmez', async () => {
    const srv = offlineServer();
    srv.net.down = true;
    renderPos(srv, {});
    expect(await screen.findByRole('heading', { name: 'Satış ekranı açılamadı' })).toBeInTheDocument();
    expect(screen.getByText(/İnternet yokken eşleme kaldırılamaz/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Eşlemeyi kaldır' })).not.toBeInTheDocument();
    expect(localStorage.getItem(POS_TERMINAL_KEY)).toBe('ipt_device');
  });
});
