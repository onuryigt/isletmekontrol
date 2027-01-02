import { terminalOps } from './offlineTestKit';
import { DEFAULT_SETTINGS } from '../../lib/posFloor';
import { openBasketTools, openLineTools } from './ticketPanelTestTools';
import { CacheProvider } from '@emotion/react';
import { ThemeProvider } from '@mui/material/styles';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { GuestDialog } from './TableDialogs';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SaleItem, SaleOptionGroup, SalePackage, StaffSession, TerminalHome, Ticket, TicketChildLine, TicketLine } from '../../lib/pos';
import { lineTotal } from '../../lib/pos';
import { POS_SESSION_KEY, POS_TERMINAL_KEY, writeCachedPackage } from '../../lib/posTerminal';
import { scanBarcode } from '../../test/scanBarcode';
import { freshEmotionCache } from '../../test/emotion';
import { type FakeRequest, fakeApi, type Reply, reply, type Route } from '../../test/fakeApi';
import { makeTheme } from '../../theme';
import { PosScreen } from './PosScreenPage';
import { vatOf } from './ticketModel';

afterEach(() => {
  sessionStorage.clear();
});

const terminal = { id: 'term-1', name: 'Kasa 1', branchName: 'Kadıköy', businessName: 'Yılmaz Kafe', timezone: 'Europe/Istanbul', currency: 'TRY' };
const home: TerminalHome = {
  terminal,
  staff: [
    { membershipId: 'm-ayse', name: 'Ayşe Yılmaz', initials: 'AY', locked: false },
    { membershipId: 'm-ali', name: 'Ali Demir', initials: 'AD', locked: true },
  ],
};
const session: StaffSession = { sessionToken: 'pss_ayse', expiresAt: new Date(Date.now() + 8 * 3600_000).toISOString(), staff: { membershipId: 'm-ayse', name: 'Ayşe Yılmaz', initials: 'AY' } };

const ITEM_CAY = '0a000000-0000-4000-8000-000000000001';
const ITEM_TOST = '0a000000-0000-4000-8000-000000000002';
const ITEM_LATTE = '0a000000-0000-4000-8000-000000000003';
const ITEM_MENU = '0a000000-0000-4000-8000-000000000004';
const ITEM_BURGER = '0a000000-0000-4000-8000-000000000005';
const ITEM_TAVUK = '0a000000-0000-4000-8000-000000000006';
const ITEM_KOLA = '0a000000-0000-4000-8000-000000000007';
const ITEM_SUFLE = '0a000000-0000-4000-8000-000000000008';

const G_BOY: SaleOptionGroup = {
  id: 'g-boy', name: 'Boy', prompt: null, kind: 'PORTION', minSelect: 1, maxSelect: 1, allowRepeat: false,
  options: [
    { id: 'o-kucuk', name: 'Küçük', priceDelta: -1000, isDefault: false },
    { id: 'o-orta', name: 'Orta', priceDelta: 0, isDefault: true },
    { id: 'o-buyuk', name: 'Büyük', priceDelta: 1500, isDefault: false },
  ],
};
const G_SUT: SaleOptionGroup = {
  id: 'g-sut', name: 'Süt', prompt: 'Hangi süt?', kind: 'OPTION', minSelect: 1, maxSelect: 1, allowRepeat: false,
  options: [
    { id: 'o-inek', name: 'İnek sütü', priceDelta: 0, isDefault: false },
    { id: 'o-yulaf', name: 'Yulaf sütü', priceDelta: 1200, isDefault: false },
  ],
};
const G_EKSTRA: SaleOptionGroup = {
  id: 'g-ekstra', name: 'Ekstralar', prompt: null, kind: 'OPTION', minSelect: 0, maxSelect: 3, allowRepeat: true,
  options: [
    { id: 'o-shot', name: 'Ekstra shot', priceDelta: 900, isDefault: false },
    { id: 'o-tarcin', name: 'Tarçın', priceDelta: 0, isDefault: false },
  ],
};
const G_PISME: SaleOptionGroup = {
  id: 'g-pisme', name: 'Pişme', prompt: null, kind: 'OPTION', minSelect: 1, maxSelect: 1, allowRepeat: false,
  options: [
    { id: 'o-az', name: 'Az pişmiş', priceDelta: 0, isDefault: false },
    { id: 'o-iyi', name: 'İyi pişmiş', priceDelta: 0, isDefault: false },
  ],
};
// POS-2b: koşullu grup ("Soslu" seçilince "Sos türü") ve adet boyunca dağıtılan ürün.
const G_TERCIH: SaleOptionGroup = {
  id: 'g-tercih', name: 'Sos tercihi', prompt: null, kind: 'OPTION', minSelect: 1, maxSelect: 1, allowRepeat: false,
  options: [
    { id: 'o-sossuz', name: 'Sossuz', priceDelta: 0, isDefault: true },
    { id: 'o-soslu', name: 'Soslu', priceDelta: 0, isDefault: false },
  ],
};
const G_TUR: SaleOptionGroup = {
  id: 'g-tur', name: 'Sos türü', prompt: null, kind: 'OPTION', minSelect: 1, maxSelect: 1, allowRepeat: false,
  options: [
    { id: 'o-bbq', name: 'Barbekü', priceDelta: 500, isDefault: false },
    { id: 'o-ranch', name: 'Ranch', priceDelta: 500, isDefault: false },
  ],
};
const G_BUZ: SaleOptionGroup = {
  id: 'g-buz', name: 'Buz', prompt: null, kind: 'OPTION', minSelect: 1, maxSelect: 1, allowRepeat: false,
  options: [
    { id: 'o-buzlu', name: 'Buzlu', priceDelta: 0, isDefault: true },
    { id: 'o-buzsuz', name: 'Buzsuz', priceDelta: 0, isDefault: false },
  ],
};
const GROUPS = [G_BOY, G_SUT, G_EKSTRA, G_PISME, G_TERCIH, G_TUR, G_BUZ];
const PM_CASH = '0b000000-0000-4000-8000-000000000001';
const PM_CARD = '0b000000-0000-4000-8000-000000000002';

const basePkg: SalePackage = {
  version: 'v1',
  terminal,
  categories: [
    { id: 'c-icecek', name: 'İçecekler', color: '#2F7DD1', sortOrder: 0 },
    { id: 'c-yemek', name: 'Yiyecekler', color: null, sortOrder: 1 },
  ],
  items: [
    { id: ITEM_CAY, categoryId: 'c-icecek', name: 'Çay', code: 'C1', barcode: '8690000000017', price: 1500, taxRateBp: 1000, color: null, sortOrder: 0, kind: 'ITEM', groupIds: [], slots: [] },
    { id: ITEM_TOST, categoryId: 'c-yemek', name: 'Kaşarlı tost', code: null, barcode: null, price: 6000, taxRateBp: 1000, color: null, sortOrder: 1, kind: 'ITEM', groupIds: [], slots: [] },
    { id: ITEM_LATTE, categoryId: 'c-icecek', name: 'Latte', code: null, barcode: '8690000000024', price: 9000, taxRateBp: 1000, color: null, sortOrder: 2, kind: 'ITEM', groupIds: ['g-boy', 'g-sut', 'g-ekstra'], slots: [] },
    {
      id: ITEM_MENU, categoryId: 'c-yemek', name: 'Öğle menüsü', code: null, barcode: null, price: 35_000, taxRateBp: 1000, color: null, sortOrder: 3, kind: 'SET', groupIds: [],
      slots: [
        { id: 's-ana', name: 'Ana yemek', prompt: null, minSelect: 1, maxSelect: 1, allowRepeat: false, alternativeGroup: null, components: [
          { menuItemId: ITEM_BURGER, name: 'Burger', listPrice: 25_000, priceDelta: 0, isDefault: true, taxRateBp: 1000, groupIds: ['g-pisme'] },
          { menuItemId: ITEM_TAVUK, name: 'Tavuk', listPrice: 23_000, priceDelta: 0, isDefault: false, taxRateBp: 1000, groupIds: [] },
        ] },
        { id: 's-icecek', name: 'İçecek', prompt: null, minSelect: 1, maxSelect: 1, allowRepeat: false, alternativeGroup: 'Yan', components: [
          { menuItemId: ITEM_KOLA, name: 'Kola', listPrice: 5000, priceDelta: 0, isDefault: false, taxRateBp: 2000, groupIds: [] },
        ] },
        { id: 's-tatli', name: 'Tatlı', prompt: null, minSelect: 1, maxSelect: 1, allowRepeat: false, alternativeGroup: 'Yan', components: [
          { menuItemId: ITEM_SUFLE, name: 'Sufle', listPrice: 12_000, priceDelta: 3000, isDefault: false, taxRateBp: 1000, groupIds: [] },
        ] },
      ],
    },
  ],
  optionGroups: GROUPS,
  notePresets: [
    { id: 'n1', text: 'Acılı' },
    { id: 'n2', text: 'Soğansız' },
  ],
  paymentMethods: [
    { id: PM_CASH, kind: 'CASH', name: 'Nakit' },
    { id: PM_CARD, kind: 'CARD', name: 'Kredi kartı' },
  ],
};

/** Durumlu sahte POS sunucusu: adisyon sürümü, birleştirme, tekrar eden clientOpId. */
function posServer(pkg: SalePackage = basePkg) {
  let ticket: Ticket | null = null;
  const seen = new Map<string, Ticket>();
  const commands: FakeRequest[] = [];

  const plainLine = (item: SaleItem, qty: number): TicketLine => ({
    id: `line-${item.id}`, menuItemId: item.id, kind: 'ITEM', name: item.name, code: item.code, categoryName: null, unitPrice: item.price, quantity: qty, total: lineTotal(item.price, qty),
    taxRateBp: item.taxRateBp, addedByName: 'Ayşe Yılmaz', note: null, configKey: null, children: [], displayUnitPrice: item.price, displayTotal: lineTotal(item.price, qty),
  });
  const mkLine = (itemId: string, qty: number): TicketLine => plainLine(pkg.items.find((i) => i.id === itemId)!, qty);
  const child = (over: Partial<TicketChildLine>): TicketChildLine => ({ id: `c${++seq}`, kind: 'OPTION', name: '', groupName: null, slotName: null, optionId: null, menuItemId: null, unitPrice: 0, priceDelta: 0, quantity: 1, unitQuantity: 1, total: 0, children: [], ...over });
  let seq = 0;
  const err = (code: string, message: string) => reply(400, { statusCode: 400, code, message });

  /** Basit seçim çözümü (sunucunun kurallarının bu testlere yeten kısmı). */
  function resolveOpts(groupIds: string[], picks: { optionId: string; quantity?: number }[] | undefined, owner: string, qty: number, conditions: Record<string, string[]> = {}) {
    const all = GROUPS.filter((g) => groupIds.includes(g.id));
    const chosen0: { optionId: string; quantity?: number }[] = picks ?? all.filter((g) => !conditions[g.id]).flatMap((g) => g.options.filter((o) => o.isDefault).map((o) => ({ optionId: o.id })));
    // POS-2b: koşulu sağlanmayan grup sorulmaz; ondan seçim gelirse 400.
    const ids = new Set(chosen0.map((p) => p.optionId));
    const hiddenPick = all.find((g) => conditions[g.id] && !conditions[g.id].some((id) => ids.has(id)) && g.options.some((o) => ids.has(o.id)));
    if (hiddenPick) return { error: err('POS_OPTION_CONDITION', `${hiddenPick.name} bu seçimle sorulmaz.`) };
    const gs = all.filter((g) => !conditions[g.id] || conditions[g.id].some((id) => ids.has(id)));
    const chosen = chosen0;
    const kids: TicketChildLine[] = [];
    let portion = 0;
    const names: string[] = [];
    for (const g of gs) {
      const mine = chosen.filter((p) => g.options.some((o) => o.id === p.optionId));
      if (mine.length < (g.kind === 'PORTION' ? 1 : g.minSelect)) return { error: err('POS_OPTION_REQUIRED', `${owner}: ${g.name} seçilmeli.`) };
      for (const p of mine) {
        const o = g.options.find((x) => x.id === p.optionId)!;
        const uq = p.quantity ?? 1;
        if (g.kind === 'PORTION') {
          portion += o.priceDelta;
          names.push(o.name);
          kids.push(child({ kind: 'PORTION', name: o.name, optionId: o.id, groupName: g.name, priceDelta: o.priceDelta }));
        } else kids.push(child({ name: o.name, optionId: o.id, groupName: g.name, unitPrice: o.priceDelta, priceDelta: o.priceDelta, unitQuantity: uq, quantity: uq * qty, total: o.priceDelta * uq * qty }));
      }
    }
    return { kids, portion, names };
  }

  function configured(item: SaleItem, body: Record<string, any>, qty: number, id: string, note: string | null): TicketLine | Reply {
    if (item.kind === 'SET') {
      const comps: any[] | undefined = body.components;
      const filled = (slotIds: string[]) => (comps ?? []).some((c) => slotIds.includes(c.slotId));
      if (!comps || !filled(['s-ana']) || !filled(['s-icecek', 's-tatli'])) return err('POS_SET_REQUIRED', `${item.name}: İçecek / Tatlı seçilmeli.`);
      const kids: TicketChildLine[] = [];
      let unit = item.price;
      for (const c of comps) {
        const slot = item.slots.find((s) => s.id === c.slotId)!;
        const comp = slot.components.find((x) => x.menuItemId === c.menuItemId)!;
        const r = resolveOpts(comp.groupIds, c.options, comp.name, qty);
        if ('error' in r) return r.error!;
        unit += comp.priceDelta + r.kids.reduce((a, k) => a + k.unitPrice * k.unitQuantity, 0);
        kids.push(child({ kind: 'COMPONENT', name: comp.name, slotName: slot.name, menuItemId: comp.menuItemId, priceDelta: comp.priceDelta, quantity: qty, children: r.kids }));
      }
      return { ...plainLine(item, qty), id, kind: 'SET', unitPrice: 0, total: 0, note, children: kids, configKey: JSON.stringify(comps), displayUnitPrice: unit, displayTotal: lineTotal(unit, qty) };
    }
    const r = resolveOpts(item.groupIds, body.options, item.name, qty, item.conditions);
    if ('error' in r) return r.error!;
    const unitPrice = item.price + r.portion;
    const unit = unitPrice + r.kids.reduce((a, k) => a + k.unitPrice * k.unitQuantity, 0);
    const name = r.names.length ? `${item.name} (${r.names.join(', ')})` : item.name;
    const key = JSON.stringify([...(body.options ?? r.kids.map((k) => ({ optionId: k.optionId })))].map((p: any) => `${p.optionId}*${p.quantity ?? 1}`).sort());
    return { ...plainLine(item, qty), id, name, unitPrice, total: lineTotal(unitPrice, qty), note, children: r.kids, configKey: key, displayUnitPrice: unit, displayTotal: lineTotal(unit, qty) };
  }
  const recalc = (t: Ticket): Ticket => {
    const total = t.lines.reduce((s, l) => s + l.displayTotal, 0);
    return { ...t, total, taxTotal: t.lines.reduce((s, l) => s + vatOf(l.displayTotal, l.taxRateBp), 0), itemCount: t.lines.reduce((s, l) => s + l.quantity, 0) };
  };
  const scale = (l: TicketLine, qty: number): TicketLine => ({
    ...l, quantity: qty, total: lineTotal(l.unitPrice, qty), displayTotal: lineTotal(l.displayUnitPrice, qty),
    children: l.children.map(function sc(c: TicketChildLine): TicketChildLine {
      return { ...c, quantity: c.unitQuantity * qty, total: c.unitPrice * c.unitQuantity * qty, children: c.children.map(sc) };
    }),
  });

  function apply(body: Record<string, any>) {
    const t = ticket!;
    if (body.version !== t.version) return reply(409, { statusCode: 409, code: 'TICKET_VERSION', message: 'Adisyon başka bir işlemle değişti; güncel hali yüklendi.', ticket: t });
    if (t.status !== 'OPEN') return reply(409, { statusCode: 409, code: 'TICKET_CLOSED', message: 'Bu adisyon ödenip kapanmış.', ticket: t });
    let next: Ticket = { ...t, lines: [...t.lines] };
    switch (body.type) {
      case 'ADD_ITEM': {
        const item = body.menuItemId ? pkg.items.find((i) => i.id === body.menuItemId) : pkg.items.find((i) => i.barcode === body.barcode || i.barcodes?.includes(body.barcode));
        if (!item) return reply(400, { statusCode: 400, code: 'POS_ITEM_NOT_FOUND', message: `Barkod bulunamadı: ${body.barcode}` });
        const qty = body.quantity ?? 1;
        const note = body.note?.trim() || null;
        // POS-2b: adet boyunca dağıtılmış seçim; aynı seçimli ve notlu adetler birleşir.
        if (body.units) {
          if (body.quantity !== undefined && body.quantity !== body.units.length) return err('POS_QUANTITY_INVALID', 'Adet, adet adet seçim sayısına eşit olmalı.');
          for (const u of body.units) {
            const n = u.note?.trim() || null;
            const line = configured(item, u, 1, `line-${item.id}-${next.lines.length + 1}`, n);
            if ('status' in line) return line;
            const i = next.lines.findIndex((l) => l.menuItemId === item.id && l.configKey === line.configKey && l.note === n);
            if (i >= 0) next.lines[i] = scale(next.lines[i], next.lines[i].quantity + 1);
            else next.lines.push(line);
          }
          break;
        }
        if (item.kind === 'SET' || item.groupIds.length) {
          const line = configured(item, body, qty, `line-${item.id}-${next.lines.length + 1}`, note);
          if ('status' in line) return line;
          const i = next.lines.findIndex((l) => l.menuItemId === item.id && l.configKey === line.configKey && !l.note && !note);
          if (i >= 0) next.lines[i] = scale(next.lines[i], next.lines[i].quantity + qty);
          else next.lines.push(line);
          break;
        }
        // Kg kalemleri birleşmez: her tartım ayrı satır.
        if (item.saleUnit === 'KG') {
          next.lines.push({ ...mkLine(item.id, qty), id: `line-${item.id}-${next.lines.length + 1}` });
          break;
        }
        const i = next.lines.findIndex((l) => l.menuItemId === item.id);
        if (i >= 0) next.lines[i] = mkLine(item.id, next.lines[i].quantity + qty);
        else next.lines.push(mkLine(item.id, qty));
        break;
      }
      case 'UPDATE_LINE': {
        const i = next.lines.findIndex((l) => l.id === body.lineId);
        const old = next.lines[i];
        const item = pkg.items.find((x) => x.id === old.menuItemId)!;
        const line = configured(item, body, body.quantity ?? old.quantity, old.id, body.note === undefined ? old.note : body.note?.trim() || null);
        if ('status' in line) return line;
        next.lines[i] = line;
        break;
      }
      case 'SET_INFO':
        next.customerName = body.customerName;
        break;
      case 'SET_NOTE':
        next.lines = next.lines.map((l) => (l.id === body.lineId ? { ...l, note: body.note?.trim() || null } : l));
        break;
      case 'SET_QUANTITY':
        next.lines = next.lines.map((l) => (l.id === body.lineId ? scale(l, body.quantity) : l));
        break;
      case 'REMOVE_LINE':
        next.lines = next.lines.filter((l) => l.id !== body.lineId);
        break;
      case 'PAY': {
        const total = recalc(next).total;
        if (body.amount !== total) return reply(400, { statusCode: 400, code: 'POS_PAYMENT_AMOUNT', message: 'Ödeme tutarı adisyon toplamına eşit olmalı.' });
        const cash = body.paymentMethodId === PM_CASH;
        const tendered = cash ? (body.tendered ?? total) : null;
        if (cash && tendered! < total) return reply(400, { statusCode: 400, code: 'POS_TENDERED_SHORT', message: 'Alınan nakit tutardan az.' });
        const change = cash ? tendered! - total : 0;
        next = { ...next, status: 'PAID', paidTotal: total, changeGiven: change, closedAt: new Date().toISOString(), closedByName: 'Ayşe Yılmaz', payments: [{ id: 'p1', kind: cash ? 'CASH' : 'CARD', name: cash ? 'Nakit' : 'Kredi kartı', amount: total, tendered, change, takenByName: 'Ayşe Yılmaz', createdAt: new Date().toISOString() }] };
        break;
      }
      case 'DISCARD':
        if (next.lines.length) return reply(400, { statusCode: 400, code: 'POS_TICKET_NOT_EMPTY', message: 'Adisyonda ürün var; önce ürünleri çıkarın.' });
        next = { ...next, status: 'CANCELLED' };
        break;
    }
    ticket = recalc({ ...next, version: t.version + 1 });
    seen.set(body.clientOpId, ticket);
    return { ticket, duplicate: false };
  }

  const routes: Record<string, Route> = {
    'POST /pos/terminal/pair': (req: FakeRequest) =>
      req.body.code === 'ABCD-EFGH'
        ? { deviceToken: 'ipt_device', terminal: { id: terminal.id, name: terminal.name, branchName: terminal.branchName, businessName: terminal.businessName } }
        : reply(400, { statusCode: 400, code: 'POS_PAIRING_INVALID', message: 'Kod geçersiz ya da süresi dolmuş. Panelden yeni kod alın.' }),
    'GET /pos/terminal': home,
    'GET /pos/drawers/status': { open: true },
    'POST /pos/session': (req: FakeRequest) =>
      req.body.pin === '1234' ? session : reply(401, { statusCode: 401, code: 'POS_PIN_INVALID', attemptsLeft: 4, message: 'PIN hatalı. 4 deneme hakkınız kaldı.' }),
    'GET /pos/session': { staff: { membershipId: 'm-ayse', name: 'Ayşe Yılmaz' }, terminal },
    'GET /pos/menu/terminal': pkg,
    'GET /pos/tickets': () => (ticket && ticket.status === 'OPEN' ? [ticket] : []),
    'POST /pos/tickets': (req: FakeRequest) => {
      if (seen.has(req.body.clientOpId)) return { ticket: seen.get(req.body.clientOpId), duplicate: true };
      ticket = { customerName: req.body.customerName, id: 't1', number: 12, status: 'OPEN', version: 1, orderType: 'TAKEAWAY', openedAt: new Date().toISOString(), openedByName: 'Ayşe Yılmaz', closedAt: null, closedByName: null, terminalName: 'Kasa 1', businessDate: '2026-12-13', total: 0, taxTotal: 0, paidTotal: 0, changeGiven: 0, itemCount: 0, customerLabel: null, hasSale: false, lines: [], payments: [] };
      seen.set(req.body.clientOpId, ticket);
      return { ticket, duplicate: false };
    },
    'POST /pos/tickets/t1/commands': (req: FakeRequest) => {
      commands.push(req);
      if (seen.has(req.body.clientOpId)) return { ticket: seen.get(req.body.clientOpId), duplicate: true };
      return apply(req.body);
    },
  };
  return {
    routes,
    commands,
    mkLine,
    get ticket() {
      return ticket;
    },
    /** Başka cihazdan değişiklik: sürüm ilerler. */
    bumpElsewhere(fn: (t: Ticket) => Ticket) {
      ticket = recalc(fn({ ...ticket!, version: ticket!.version + 3 }));
    },
  };
}

function renderPos(routes: Record<string, Route>, opts: { paired?: boolean; signedIn?: boolean; wrapFetch?: (f: typeof fetch) => typeof fetch } = {}) {
  if (opts.paired || opts.signedIn) localStorage.setItem(POS_TERMINAL_KEY, 'ipt_device');
  if (opts.signedIn) sessionStorage.setItem(POS_SESSION_KEY, JSON.stringify(session));
  const api = fakeApi(routes);
  const fetchImpl = opts.wrapFetch ? opts.wrapFetch(api.fetchImpl) : api.fetchImpl;
  const utils = render(
    <CacheProvider value={freshEmotionCache()}>
      <ThemeProvider theme={makeTheme('light')}>
        <PosScreen fetchImpl={fetchImpl} retryDelays={[5, 5]} />
      </ThemeProvider>
    </CacheProvider>,
  );
  return { ...utils, api };
}

const payButton = (name: RegExp | string) => screen.getByRole('button', { name });

describe('satış ekranı (/satis)', () => {
  it.each(['önce', 'sonra'])('Z kaydı personeli hemen kilitler, 401 kapanış yanıtından %s gelse de sonuç görünür', async timing => {
    const previousUrl = window.location.href;
    window.history.replaceState(null, '', '/satis?ekran=kasa');
    const server = posServer();
    let expired!: (value: Reply) => void;
    // Hem mali cihaz hem de onFatal kullanan personel isteği kapanış sırasında yolda.
    const pending = new Promise<Reply>(resolve => { expired = resolve; });
    server.routes['GET /pos/terminal/work'] = () => pending;
    server.routes['POST /pos/terminal/fiscal/heartbeat'] = () => pending;
    server.routes['DELETE /pos/session'] = { ok: true, ended: true };
    server.routes['GET /pos/day-end'] = {
      day: '2026-04-01', timezone: 'Europe/Istanbul', from: '2026-04-01T02:00:00Z', to: '2026-04-02T02:00:00Z',
      session: { id: 's', cashier: 'Ayşe', opening: 0 }, expenses: [], denominations: [], control: { open: [] },
    };
    let finish!: () => void;
    const gate = new Promise<void>(resolve => { finish = resolve; });
    const result = {
      fiscalZ: { status: 'OK', expected: 31000, amount: 31000, difference: 0, devices: [] },
      cash: 31000, card: 0, mobile: 0, banks: [], totalDiff: 0, diff: { cash: 0, card: 0, mobile: 0 },
      system: { cash: 31000, card: 0, mobile: 0, courier: 0, cashPayout: 0, collections: 0, expenses: 0, flow: 0, refund: 0 },
    };
    server.routes['POST /pos/day-end'] = async () => { await gate; return result; };
    const { api, unmount } = renderPos(server.routes, { signedIn: true });
    try {
      fireEvent.click(await screen.findByRole('tab', { name: 'Gün sonu' }));
      fireEvent.click(screen.getByLabelText('Küpür adediyle say'));
      fireEvent.change(screen.getByLabelText('Nakit (₺)'), { target: { value: '310' } });
      const submit = screen.getByText('Sayımı kaydet ve Z al');
      await waitFor(() => expect(submit).toBeEnabled());
      fireEvent.click(submit);
      expect(api.find('POST', '/pos/day-end')).toHaveLength(0);
      await waitFor(() => expect(screen.getByText('Günü kapat')).toBeEnabled(), { timeout: 2500 });
      fireEvent.click(screen.getByText('Günü kapat'));
      await waitFor(() => expect(api.find('POST', '/pos/day-end')).toHaveLength(1));
      const unauthorized = reply(401, { code: 'POS_SESSION_REQUIRED', message: 'Oturum kapalı.' });
      if (timing === 'önce') {
        expired(unauthorized);
        expect(await screen.findByText('Kapanış sonucu bekleniyor…')).toBeVisible();
        expect(sessionStorage.getItem(POS_SESSION_KEY)).toBeNull();
      }
      finish();
      expect(await screen.findByText(/Net fiş toplamı ₺310,00/)).toBeVisible();
      expect(sessionStorage.getItem(POS_SESSION_KEY)).toBeNull();
      expect(sessionStorage.getItem('ik.pos.tokens')).toBe('{}');
      if (timing === 'sonra') {
        expect(api.find('DELETE', '/pos/session')).toHaveLength(1);
        await act(async () => { expired(unauthorized); });
      }
      expect(api.find('POST', '/pos/terminal/fiscal/heartbeat').length).toBeGreaterThan(0);
      expect(screen.queryByText('Kim satış yapıyor?')).toBeNull();
      expect(screen.queryByText('Sayımı kaydet ve Z al')).toBeNull();
      fireEvent.click(screen.getByText('PIN ekranına dön'));
      expect(await screen.findByText('Kim satış yapıyor?')).toBeVisible();
      expect(screen.queryByText(/Net fiş toplamı/)).toBeNull();
    } finally {
      unmount();
      window.history.replaceState(null, '', previousUrl);
    }
  });

  it('kasa penceresi kapandığında düşen bakiyeyi yeniden okur ve satıştaki uyarıyı kaldırır', async () => {
    const previousUrl = window.location.href;
    window.history.replaceState(null, '', '/satis?ekran=kasa');
    const server = posServer();
    let over = true;
    server.routes['GET /pos/drawers/status'] = () => ({ open: true, cashLimit: { over } });
    server.routes['GET /pos/day-end'] = {
      day: '2026-04-01', timezone: 'Europe/Istanbul', from: '2026-04-01T02:00:00Z', to: '2026-04-02T02:00:00Z',
      session: { id: 's', cashier: 'Ayşe', opening: 0 }, expenses: [], denominations: [], control: { open: [] },
    };
    const { api, unmount } = renderPos(server.routes, { signedIn: true });
    try {
      const dialog = await screen.findByRole('dialog');
      expect(await screen.findByText(/Kasada nakit birikti/)).toBeInTheDocument();
      const reads = () => api.find('GET', '/pos/drawers/status').length;
      const before = reads();
      over = false;
      await userEvent.click(within(dialog).getByRole('button', { name: 'Kapat' }));
      await waitFor(() => expect(reads()).toBeGreaterThan(before));
      await waitFor(() => expect(screen.queryByText(/Kasada nakit birikti/)).toBeNull());
      expect(server.commands).toHaveLength(0);
    } finally {
      unmount();
      window.history.replaceState(null, '', previousUrl);
    }
  });

  it('sınır aşımında kasa tutarını göstermeden uyarır ve nakit ödemeyi açık tutar', async () => {
    const server = posServer();
    server.routes['GET /pos/drawers/status'] = { open: true, cashLimit: { over: true, cash: 987654 } };
    renderPos(server.routes, { signedIn: true });
    await userEvent.click(await screen.findByRole('button', { name: /^Çay,/ }));
    expect(await screen.findByText(/Kasada nakit birikti/)).toBeVisible();
    expect(screen.queryByText(/9\.876,54/)).toBeNull();
    await waitFor(() => expect(payButton('Nakit ile öde')).toBeEnabled());
    await userEvent.click(payButton('Nakit ile öde'));
    expect(await screen.findByRole('dialog', { name: 'Nakit ile ödeme' })).toBeVisible();
  });

  it('kasa açılmamışsa nakit seçildiğinde tahsilat göndermeden açılışı sorar', async () => {
    const server = posServer();
    server.routes['GET /pos/drawers/status'] = { open: false };
    server.routes['GET /pos/day-end'] = {
      day: '2026-04-01', timezone: 'Europe/Istanbul', from: '2026-04-01T02:00:00Z', to: '2026-04-02T02:00:00Z',
      suggested: 500, expenses: [], session: null, denominations: [], control: { open: [] },
    };
    renderPos(server.routes, { signedIn: true });
    await userEvent.click(await screen.findByRole('button', { name: /^Çay,/ }));
    await waitFor(() => expect(payButton('Nakit ile öde')).toBeEnabled());
    await userEvent.click(payButton('Nakit ile öde'));
    expect(await screen.findByText('Kasayı başlat')).toBeVisible();
    expect(screen.queryByRole('dialog', { name: 'Nakit ile ödeme' })).toBeNull();
    expect(server.commands.some(c => c.body.type === 'PAY')).toBe(false);
  });

  it('eşleme → PIN → ürün ekle → nakit öde → para üstü görünür', async () => {
    const server = posServer();
    const { api } = renderPos(server.routes);

    // Eşleme
    expect(await screen.findByRole('heading', { name: 'Satış terminali kurulumu' })).toBeInTheDocument();
    expect(screen.getByText(/Panel › Satış ekranı › Terminaller'den kod alın/)).toBeInTheDocument();
    const code = screen.getByLabelText(/Eşleme kodu/);
    await userEvent.type(code, 'abcdefgh');
    expect(code).toHaveValue('ABCD-EFGH');
    await userEvent.click(screen.getByRole('button', { name: 'Eşle' }));
    await waitFor(() => expect(localStorage.getItem(POS_TERMINAL_KEY)).toBe('ipt_device'));
    expect(api.find('POST', '/pos/terminal/pair')[0].body).toEqual({ code: 'ABCD-EFGH' });

    // PIN
    expect(await screen.findByRole('heading', { name: 'Kim satış yapıyor?' })).toBeInTheDocument();
    expect(screen.getByText('Yılmaz Kafe')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ali Demir (PIN kilitli)' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Ayşe Yılmaz' }));
    await userEvent.keyboard('1234{Enter}');
    await waitFor(() => expect(api.find('POST', '/pos/session')).toHaveLength(1));
    expect(api.find('POST', '/pos/session')[0].body).toEqual({ membershipId: 'm-ayse', pin: '1234' });

    // Satış
    const cay = await screen.findByRole('button', { name: /^Çay, ₺15,00/ });
    expect(screen.getByRole('heading', { name: 'Kasa 1' })).toHaveAttribute('title', 'Kadıköy · Kasa 1');
    expect(screen.getByLabelText('Personel: Ayşe Yılmaz')).toBeInTheDocument();
    await userEvent.click(cay);
    await waitFor(() => expect(server.commands).toHaveLength(1));
    const cash = payButton('Nakit ile öde');
    await waitFor(() => expect(cash).toBeEnabled());
    expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺15,00');

    // Uçlar: cihaz anahtarı + personel oturumu, hesap başlığı yok
    const open = api.find('POST', '/pos/tickets')[0];
    expect(open.headers.Authorization).toBe('Bearer ipt_device');
    expect(open.headers['X-Pos-Session']).toBe('pss_ayse');
    expect(open.headers['X-Account-Id']).toBeUndefined();
    expect(server.commands[0].body).toMatchObject({ type: 'ADD_ITEM', menuItemId: ITEM_CAY, version: 1 });
    expect(server.commands[0].body.clientOpId).toMatch(/^[0-9a-f-]{36}$/);

    // Nakit öde: 20 TL alındı → 5 TL para üstü
    server.routes['GET /pos/drawers/status'] = () => ({
      open: true, cashLimit: { over: server.commands.some(c => c.body.type === 'PAY') },
    });
    await userEvent.click(cash);
    const dialog = await screen.findByRole('dialog', { name: 'Nakit ile ödeme' });
    await userEvent.click(within(dialog).getByRole('button', { name: '₺20,00 alındı' }));
    expect(within(dialog).getByLabelText('Para üstü')).toHaveTextContent('₺5,00');
    await userEvent.click(within(dialog).getByRole('button', { name: /Ödemeyi al/ }));

    const paid = await screen.findByRole('dialog', { name: 'Ödeme alındı' });
    expect(within(paid).getByLabelText('Verilecek para üstü')).toHaveTextContent('₺5,00');
    expect(within(paid).getByText(/Fiş #12/)).toBeInTheDocument();
    expect(server.commands[1].body).toMatchObject({ type: 'PAY', paymentMethodId: PM_CASH, amount: 1500, tendered: 2000, version: 2 });

    // Enter: yeni satış
    expect(within(paid).getByRole('button', { name: /Yeni satış/ })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ödeme alındı' })).not.toBeInTheDocument());
    expect(await screen.findByRole('heading', { name: 'Yeni satış' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Ürün ara' })).toHaveFocus());
    expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺0,00');
    expect(await screen.findByText(/Kasada nakit birikti/)).toBeVisible();
  });

  it('hatalı eşleme kodu gösterilir', async () => {
    renderPos(posServer().routes);
    await userEvent.type(await screen.findByLabelText(/Eşleme kodu/), 'WXYZ2345');
    await userEvent.click(screen.getByRole('button', { name: 'Eşle' }));
    expect(await screen.findByText('Kod geçersiz ya da süresi dolmuş. Panelden yeni kod alın.')).toBeInTheDocument();
    expect(localStorage.getItem(POS_TERMINAL_KEY)).toBeNull();
  });

  it('hatalı PIN kalan hakkı, kilitli PIN bitiş saatini söyler', async () => {
    const server = posServer();
    let locked = false;
    server.routes['POST /pos/session'] = () =>
      locked
        ? reply(423, { statusCode: 423, code: 'POS_PIN_LOCKED', lockedUntil: '2026-12-13T12:45:00Z', message: 'Çok fazla hatalı deneme.' })
        : reply(401, { statusCode: 401, code: 'POS_PIN_INVALID', attemptsLeft: 2, message: 'PIN hatalı. 2 deneme hakkınız kaldı.' });
    renderPos(server.routes, { paired: true });
    await userEvent.click(await screen.findByRole('button', { name: 'Ayşe Yılmaz' }));
    await userEvent.click(screen.getByRole('button', { name: '9' }));
    await userEvent.click(screen.getByRole('button', { name: '9' }));
    await userEvent.click(screen.getByRole('button', { name: '9' }));
    expect(screen.getByRole('button', { name: 'Giriş' })).toBeDisabled();
    await userEvent.keyboard('9{Backspace}8{Enter}');
    expect(await screen.findByText('PIN hatalı. 2 deneme hakkınız kaldı.')).toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'PIN: 0 hane girildi' })).toBeInTheDocument();

    locked = true;
    await userEvent.keyboard('123456'); // 6 hanede kendiliğinden gönderilir
    expect(await screen.findByText(/PIN .* kilitli/)).toBeInTheDocument();
  });

  it('modül kapalıysa tam ekran açıklama gösterilir', async () => {
    const server = posServer();
    server.routes['GET /pos/terminal'] = reply(403, { statusCode: 403, code: 'MODULE_DISABLED', module: 'POS', message: 'Satış ekranı modülü kapalı.' });
    renderPos(server.routes, { paired: true });
    expect(await screen.findByRole('heading', { name: 'Satış ekranı modülü kapalı' })).toBeInTheDocument();
    expect(screen.getByText(/Ayarlar › Modüller/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tekrar dene' })).toBeInTheDocument();
  });

  it('eşleme kaldırılmışsa anahtar silinir ve eşleme ekranına dönülür', async () => {
    const server = posServer();
    server.routes['GET /pos/terminal'] = reply(401, { statusCode: 401, code: 'POS_TERMINAL_NOT_PAIRED', message: 'Terminal eşli değil.' });
    renderPos(server.routes, { paired: true });
    expect(await screen.findByRole('heading', { name: 'Satış terminali kurulumu' })).toBeInTheDocument();
    expect(localStorage.getItem(POS_TERMINAL_KEY)).toBeNull();
  });

  it('personel oturumu düşerse PIN ekranına dönülür', async () => {
    const server = posServer();
    server.routes['GET /pos/menu/terminal'] = reply(401, { statusCode: 401, code: 'POS_SESSION_REQUIRED', message: 'Oturum gerekli.' });
    renderPos(server.routes, { signedIn: true });
    expect(await screen.findByRole('heading', { name: 'Kim satış yapıyor?' })).toBeInTheDocument();
    expect(sessionStorage.getItem(POS_SESSION_KEY)).toBeNull();
  });

  it('409 sürüm çatışması: kalem değişmediyse güncel sürümle yeniden uygulanır; kalem değiştiyse sunucudaki adisyon alınır', async () => {
    const server = posServer();
    renderPos(server.routes, { signedIn: true });
    await userEvent.click(await screen.findByRole('button', { name: /^Çay,/ }));
    await waitFor(() => expect(payButton('Nakit ile öde')).toBeEnabled());

    // Başka cihaz adisyona tost ekledi; bu ekran eski sürümle gönderir → 409. Çay kalemi değişmediği için
    // aynı clientOpId güncel sürümle yeniden gider (POS-10a, docs/pos-cevrimdisi.md §3).
    server.bumpElsewhere((t) => ({ ...t, lines: [...t.lines, { ...server.mkLine(ITEM_TOST, 1), addedByName: 'Ali' }] }));
    await userEvent.click(screen.getByRole('button', { name: 'Çay adedini artır' }));
    await waitFor(() => expect(server.commands.at(-1)!.body).toMatchObject({ type: 'SET_QUANTITY', quantity: 2, version: 5 }));
    const [first, again] = server.commands.slice(-2);
    expect(first.body).toMatchObject({ type: 'SET_QUANTITY', quantity: 2, version: 2 });
    expect(again.body.clientOpId).toBe(first.body.clientOpId);
    const lines = screen.getByRole('list', { name: 'Kalemler' });
    expect(within(lines).getByText('Kaşarlı tost')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺90,00'));

    // Başka cihaz aynı kalemin adedini değiştirdi: değişiklik uygulanmaz, sunucudaki hal gelir ve söylenir.
    server.bumpElsewhere((t) => ({ ...t, lines: t.lines.map((l) => (l.menuItemId === ITEM_CAY ? server.mkLine(ITEM_CAY, 5) : l)) }));
    await userEvent.click(screen.getByRole('button', { name: 'Çay adedini artır' }));
    expect(await screen.findByText('Adisyon başka bir işlemle değişti; güncel hali yüklendi.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺135,00'));
    expect(server.ticket!.lines.find((l) => l.menuItemId === ITEM_CAY)!.quantity).toBe(5);
  });

  it('ağ hatasında komut aynı clientOpId ile yeniden denenir ve tek uygulanır', async () => {
    const server = posServer();
    let dropped = 0;
    renderPos(server.routes, {
      signedIn: true,
      wrapFetch: (f) =>
        (async (input: RequestInfo | URL, init?: RequestInit) => {
          const res = await f(input, init);
          // İlk komut sunucuda uygulanır ama yanıt yolda kaybolur.
          if (String(input).endsWith('/commands') && dropped === 0) {
            dropped++;
            throw new TypeError('Failed to fetch');
          }
          return res;
        }) as typeof fetch,
    });
    await userEvent.click(await screen.findByRole('button', { name: /^Çay,/ }));
    await waitFor(() => expect(server.commands).toHaveLength(2));
    const [first, second] = server.commands;
    expect(second.body.clientOpId).toBe(first.body.clientOpId);
    await waitFor(() => expect(payButton('Nakit ile öde')).toBeEnabled());
    expect(server.ticket!.lines).toHaveLength(1);
    expect(server.ticket!.lines[0].quantity).toBe(1);
    expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺15,00');
  });

  it('eski merkez listesinde alt kategori eksikse üçüncü düzey ürün barkodla da eklenmez', async () => {
    const server = posServer({
      ...basePkg,
      categories: [
        { id: 'c-cay', parentId: 'c-sicak', name: 'Çaylar', color: null, sortOrder: 2 },
        { id: 'c-sicak', parentId: 'c-icecek', name: 'Sıcak', color: null, sortOrder: 1 },
        ...basePkg.categories,
      ],
      centerMenus: { terminal: ['c-icecek', 'c-sicak'], areas: [] },
      items: basePkg.items.map(item => item.id === ITEM_CAY ? { ...item, categoryId: 'c-cay' } : item),
    });
    renderPos(server.routes, { signedIn: true });
    expect(await screen.findByRole('button', { name: /^Çay,/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /^Kaşarlı tost,/ })).toBeEnabled();
    scanBarcode('8690000000017');
    expect(await screen.findByText('Çay · Bu bölümde satılmıyor')).toBeInTheDocument();
    expect(server.commands).toHaveLength(0);
  });

  it('masasız satışta merkez menüsü seçimli ürünün barkodunu durdurur, başka kategoriyi açık tutar', async () => {
    const server = posServer({ ...basePkg, centerMenus: { terminal: ['c-icecek'], areas: [] } });
    renderPos(server.routes, { signedIn: true });
    expect(await screen.findByRole('button', { name: /^Latte,/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /^Kaşarlı tost,/ })).toBeEnabled();
    scanBarcode('8690000000024');
    expect(await screen.findByText('Latte · Bu bölümde satılmıyor')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Latte' })).toBeNull();
    expect(server.commands).toHaveLength(0);
  });

  it('barkod okutma pakette eşleşeni ekler, bilinmeyen barkodu sunucuya sorar ve hatayı gösterir', async () => {
    const server = posServer();
    renderPos(server.routes, { signedIn: true });
    await screen.findByRole('button', { name: /^Çay,/ });
    scanBarcode('8690000000017');
    await waitFor(() => expect(server.commands).toHaveLength(1));
    expect(server.commands[0].body).toMatchObject({ type: 'ADD_ITEM', menuItemId: ITEM_CAY });
    await waitFor(() => expect(payButton('Nakit ile öde')).toBeEnabled());

    scanBarcode('1112223334');
    await waitFor(() => expect(server.commands).toHaveLength(2));
    expect(server.commands[1].body).toMatchObject({ type: 'ADD_ITEM', barcode: '1112223334' });
    expect(await screen.findByText('Barkod bulunamadı: 1112223334')).toBeInTheDocument();
  });

  it('arama birden fazla sonuç verdiğinde yanlış ürünü eklemez ve dokunarak temizlenir', async () => {
    const server = posServer();
    renderPos(server.routes, { signedIn: true });
    await screen.findByRole('button', { name: /^Çay,/ });
    const search = screen.getByRole('textbox', { name: 'Ürün ara' });
    await userEvent.type(search, 'a{Enter}');
    expect(await screen.findByText(/Birden fazla ürün bulundu/)).toBeVisible();
    expect(server.commands).toHaveLength(0);
    expect(search).toHaveValue('a');
    await userEvent.click(screen.getByRole('button', { name: 'Ürün aramasını temizle' }));
    expect(search).toHaveValue('');
  });

  it.each([true, false])('menü hatası üyelik denetleyen sunucuda normal kartı durdurmaz (kayıt izni %s)', async addMember => {
    writeCachedPackage(basePkg);
    const server = posServer();
    renderPos({ ...server.routes,
      'GET /pos/terminal/ops': terminalOps({ can: { ...terminalOps().can, addMember } }),
      'GET /pos/menu/terminal': reply(500, { message: 'Menü alınamadı.' }),
    }, { signedIn: true });
    await userEvent.click(await screen.findByRole('button', { name: /^Çay,/ }));
    await waitFor(() => expect(payButton('Kredi kartı ile öde')).toBeEnabled());
    await userEvent.keyboard('{F9}');
    expect(await screen.findByRole('dialog', { name: 'Kredi kartı ile ödeme' })).toBeVisible();
    expect(server.commands.map(req => req.body.type)).toEqual(['ADD_ITEM']);
  });

  it('menü hatası sırasında yeni sunucudaki üyesiz paket F9 ile kartı açmaz', async () => {
    writeCachedPackage(basePkg);
    const server = posServer();
    const detail = vi.fn(() => ({ ...server.ticket, requiresPackageMember: true }));
    renderPos({ ...server.routes,
      'GET /pos/terminal/ops': terminalOps({ can: { ...terminalOps().can, addMember: false } }),
      'GET /pos/menu/terminal': reply(500, { message: 'Menü alınamadı.' }),
      'GET /pos/tickets/t1': detail,
    }, { signedIn: true });
    await userEvent.click(await screen.findByRole('button', { name: /^Çay,/ }));
    await openBasketTools();
    await userEvent.click(await screen.findByRole('button', { name: 'Beklet' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Bekleyenler (1)' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Adisyon #12 devam et' }));
    await waitFor(() => expect(payButton('Kredi kartı ile öde')).toBeEnabled());
    expect(detail).toHaveBeenCalled();
    await userEvent.keyboard('{F9}');
    expect(await screen.findByRole('dialog', { name: 'Müşteri ekle' })).toBeVisible();
    expect(screen.queryByRole('dialog', { name: 'Kredi kartı ile ödeme' })).toBeNull();
    expect(server.commands.map(req => req.body.type)).toEqual(['ADD_ITEM']);
  });

  it('önbellekteki paket işaretsizse ilk menü doğrulanmadan kart ekranı açılmaz', async () => {
    writeCachedPackage(basePkg);
    const server = posServer({ ...basePkg, items: basePkg.items.map(item => item.id === ITEM_CAY ? { ...item, isPackage: true } : item) });
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const check = vi.fn(() => ({ member: null, packages: [] }));
    renderPos({ ...server.routes, 'GET /pos/terminal/packages': check }, {
      signedIn: true,
      wrapFetch: f => async (input, init) => {
        if (String(input).includes('/pos/menu/terminal')) await pending;
        return f(input, init);
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: /^Çay,/ }));
    await waitFor(() => expect(payButton('Kredi kartı ile öde')).toBeEnabled());
    await userEvent.keyboard('{F9}');
    expect(screen.queryByRole('dialog', { name: 'Kredi kartı ile ödeme' })).toBeNull();
    expect(check).not.toHaveBeenCalled();
    await act(async () => { release(); await pending; });
    await userEvent.keyboard('{F9}');
    expect(await screen.findByRole('dialog', { name: 'Müşteri ekle' })).toBeVisible();
    expect(server.commands.map(req => req.body.type)).toEqual(['ADD_ITEM']);
  });

  it.each([false, true])('paket satışında F9 kart çekiminden önce üyeyi kontrol eder (üye %s)', async member => {
    const server = posServer({ ...basePkg, items: basePkg.items.map(item => item.id === ITEM_CAY ? { ...item, isPackage: true } : item) });
    const check = vi.fn(() => ({ member: member ? { id: 'm', blocked: false } : null, packages: [] }));
    renderPos({ ...server.routes, 'GET /pos/terminal/packages': check }, { signedIn: true });
    await userEvent.click(await screen.findByRole('button', { name: /^Çay,/ }));
    await waitFor(() => expect(payButton('Kredi kartı ile öde')).toBeEnabled());
    await userEvent.keyboard('{F9}');
    expect(await screen.findByRole('dialog', { name: member ? 'Kredi kartı ile ödeme' : 'Müşteri ekle' })).toBeVisible();
    expect(check).toHaveBeenCalledOnce();
    expect(server.commands.map(req => req.body.type)).toEqual(['ADD_ITEM']);
    if (!member) expect(screen.queryByText(/Cihazda onaylandı, kaydet/)).toBeNull();
  });

  it('yazılan sipariş okunur: hazır olanlar tek dokunuşla eklenir, seçim isteyen kutuda kalıp pencereyle eklenir', async () => {
    const server = posServer();
    renderPos(server.routes, { signedIn: true });
    const search = await screen.findByRole('textbox', { name: 'Ürün ara' });
    const adds = () => server.commands.filter((c) => c.body.type === 'ADD_ITEM').map((c) => c.body);
    await userEvent.click(search);
    await userEvent.paste('iki çay açık, bir latte yulaf sütü, üç hamsi');
    const order = within(await screen.findByRole('region', { name: 'Yazılan sipariş' }));
    expect(order.getByText('2 × Çay')).toBeVisible();
    expect(order.getByText('Not: açık')).toBeVisible();
    expect(order.getByText('Menüde bulunamadı')).toBeVisible();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(adds()[0]).toMatchObject({ menuItemId: ITEM_CAY, quantity: 2, note: 'açık' }));
    await waitFor(() => expect(adds().length).toBeGreaterThan(1));
    expect(adds()[1]).toMatchObject({ menuItemId: ITEM_LATTE });
    expect(search).toHaveValue('üç hamsi');

    await userEvent.clear(search);
    await userEvent.paste('1 çay 2 latte');
    await userEvent.click(await screen.findByRole('button', { name: 'Latte: seç ve ekle' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Latte' }));
    expect(search).toHaveValue('1 çay 2 latte');
    await userEvent.click(dialog.getByRole('radio', { name: 'İnek sütü' }));
    await userEvent.click(dialog.getByRole('button', { name: /^Ekle · ₺180,00/ }));
    await waitFor(() => expect(adds()[2]).toMatchObject({ menuItemId: ITEM_LATTE, quantity: 2 }));
    await waitFor(() => expect(search).toHaveValue('1 çay'));
    await userEvent.click(await screen.findByRole('button', { name: '1 ürünü ekle' }));
    await waitFor(() => expect(adds()[3]).toMatchObject({ menuItemId: ITEM_CAY }));
    expect(search).toHaveValue('');

    // Anlaşılmayan söz: pencere açılır, vazgeçince yazı kaybolmaz.
    await userEvent.click(search);
    await userEvent.paste('bir buçuk çay');
    expect(screen.queryByRole('button', { name: '1 ürünü ekle' })).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: 'Çay: seç ve ekle' }));
    expect(within(await screen.findByRole('dialog', { name: 'Çay' })).getByDisplayValue('buçuk')).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(search).toHaveValue('bir buçuk çay');
    expect(adds()).toHaveLength(4);
  });

  it('yavaş bağlantıda ardından yazılan sipariş de eklenir; kilitte duranlar kutuya döner', async () => {
    const server = posServer();
    let gate: Promise<void> | null = null;
    renderPos(server.routes, { signedIn: true, wrapFetch: (f) => async (input, init) => { if (gate && String(input).endsWith('/commands')) await gate; return f(input, init); } });
    const search = await screen.findByRole('textbox', { name: 'Ürün ara' });
    const adds = () => server.commands.filter((c) => c.body.type === 'ADD_ITEM').map((c) => c.body.menuItemId);
    let open = () => {};
    gate = new Promise((r) => { open = r; });
    await userEvent.click(search);
    await userEvent.paste('2 çay 1 kaşarlı tost');
    await userEvent.keyboard('{Enter}');
    await userEvent.paste('3 kaşarlı tost 1 çay');
    await userEvent.keyboard('{Enter}');
    expect(search).toHaveValue('');
    await act(async () => { gate = null; open(); });
    await waitFor(() => expect(adds()).toHaveLength(4));
    expect(adds().sort()).toEqual([ITEM_CAY, ITEM_CAY, ITEM_TOST, ITEM_TOST].sort());

    server.routes['POST /pos/tickets/t1/commands'] = () => reply(409, { code: 'POS_CLOSED_ELSEWHERE', message: 'Adisyon kapandı.' });
    await userEvent.paste('2 çay 1 kaşarlı tost');
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(search).toHaveValue('2 çay, 1 kaşarlı tost'));

    // Belirsiz satırın tahmini kutuya sayıyla dönmez: ikinci Enter de eklemez.
    const before = server.commands.length;
    await userEvent.clear(search);
    await userEvent.paste('2 çay kaşarlı tost');
    await userEvent.keyboard('{Enter}{Enter}');
    expect(search).toHaveValue('2 çay kaşarlı tost');
    expect(server.commands).toHaveLength(before);
  });

  it('arama kutusunda Enter tek eşleşeni ekler; F9 kartla ödeme penceresini açar', async () => {
    const server = posServer();
    renderPos(server.routes, { signedIn: true });
    await screen.findByRole('button', { name: /^Çay,/ });
    await userEvent.keyboard('{F2}');
    const search = screen.getByRole('textbox', { name: 'Ürün ara' });
    expect(search).toHaveFocus();
    await userEvent.keyboard('tost');
    expect(screen.queryByRole('button', { name: /^Çay,/ })).not.toBeInTheDocument();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(server.commands).toHaveLength(1));
    expect(server.commands[0].body).toMatchObject({ type: 'ADD_ITEM', menuItemId: ITEM_TOST });
    expect(search).toHaveValue('');
    await waitFor(() => expect(payButton('Kredi kartı ile öde')).toBeEnabled());

    act(() => search.blur());
    await userEvent.keyboard('{F9}');
    const dialog = await screen.findByRole('dialog', { name: 'Kredi kartı ile ödeme' });
    expect(server.commands).toHaveLength(1);
    await userEvent.click(within(dialog).getByRole('button', { name: /Cihazda onaylandı, kaydet/ }));
    expect(await screen.findByRole('dialog', { name: 'Ödeme alındı' })).toBeInTheDocument();
    expect(server.commands[1].body).toMatchObject({ type: 'PAY', paymentMethodId: PM_CARD, amount: 6000, externalCardConfirmed: true });
    expect(server.commands[1].body.tendered).toBeUndefined();
  });

  it('boş katalogda yönlendirme gösterilir; ürün yokken ödeme kapalı', async () => {
    const server = posServer();
    server.routes['GET /pos/menu/terminal'] = { ...basePkg, items: [] };
    renderPos(server.routes, { signedIn: true });
    expect(await screen.findByText('Satışta ürün yok')).toBeInTheDocument();
    expect(screen.getByText(/Panel › Satış ekranı › Katalog/)).toBeInTheDocument();
    expect(payButton('Nakit ile öde')).toBeDisabled();
  });

  describe('ödenmemiş hızlı satıştan çıkarken sor', () => {
    const sale = { id: 't1', number: 12, status: 'OPEN', version: 1, orderType: 'TAKEAWAY', openedAt: new Date().toISOString(),
      waiterMembershipId: 'm-ayse', openedByName: 'Ayşe Yılmaz', terminalName: 'Kasa 1', customerName: null as string | null, total: 6000,
      taxTotal: 0, paidTotal: 0, changeGiven: 0, itemCount: 1, payments: [],
      lines: [{ id: 'l1', kind: 'ITEM', menuItemId: 'x', name: 'Tost', unitPrice: 6000, total: 6000, quantity: 1, taxRateBp: 1000, sent: true, note: null, children: [], addedByName: 'Ayşe' }] };
    async function leaving(settings: Record<string, unknown>, over: Partial<typeof sale> = {}) {
      const server = posServer();
      server.routes['GET /pos/terminal'] = { ...home, settings: { role: 'CASHIER', version: 'v2', source: {},
        settings: { ...DEFAULT_SETTINGS, tableSales: true, quickSales: true, startPage: 'QUICK', ...settings } } };
      server.routes['GET /pos/floor'] = { serverNow: new Date().toISOString(), quickTickets: [], areas: [] };
      const row = { ...sale, ...over };
      server.routes['GET /pos/tickets'] = [row];
      server.routes['GET /pos/tickets/t1'] = row;
      server.routes['POST /pos/tickets/t1/lock'] = { ticket: row };
      server.routes['POST /pos/tickets/t1/unlock'] = { ticket: row, released: true };
      renderPos(server.routes, { signedIn: true });
      await userEvent.click(await screen.findByRole('button', { name: /Bekleyenler/ }));
      await userEvent.click(await screen.findByRole('button', { name: 'Adisyon #12 devam et' }, { timeout: 4000 }));
      await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺60,00'));
      await userEvent.click(screen.getAllByRole('button', { name: /^Masalar/ })[0]);
    }
    const ask = { name: 'Bu satış ödenmedi' };

    it('açıkken sorar: vazgeçince satışta kalır, açık bırakınca çıkar', async () => {
      await leaving({ askQuickExit: true });
      const box = await screen.findByRole('dialog', ask);
      expect(box).toHaveTextContent('₺60,00');
      await userEvent.click(within(box).getByRole('button', { name: 'Vazgeç' }));
      await waitFor(() => expect(screen.queryByRole('dialog', ask)).toBeNull());
      expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺60,00');
      await userEvent.click(screen.getAllByRole('button', { name: /^Masalar/ })[0]);
      await userEvent.click(within(await screen.findByRole('dialog', ask)).getByRole('button', { name: 'Açık bırak' }));
      await waitFor(() => expect(screen.queryByLabelText('Toplam')).toBeNull());
    });

    describe('mutfağa gitmemiş ürün varken', () => {
      const taze = { lines: [{ ...sale.lines[0], sent: false }] };
      const gonder = async () => userEvent.click(within(await screen.findByRole('dialog', { name: 'Gönderilmemiş kalemler' })).getByRole('button', { name: 'Onayla ve çık' }));

      it('"Onayla ve çık"tan sonra da sorar; vazgeçince satışta kalır, açık bırakınca çıkar', async () => {
        await leaving({ askQuickExit: true }, taze);
        await gonder();
        const box = await screen.findByRole('dialog', ask);
        await userEvent.click(within(box).getByRole('button', { name: 'Vazgeç' }));
        await waitFor(() => expect(screen.queryByRole('dialog', ask)).toBeNull());
        expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺60,00');
        await userEvent.click(screen.getAllByRole('button', { name: /^Masalar/ })[0]);
        await gonder();
        await userEvent.click(within(await screen.findByRole('dialog', ask)).getByRole('button', { name: 'Açık bırak' }));
        await waitFor(() => expect(screen.queryByLabelText('Toplam')).toBeNull());
      });

      it('"Açık bırak"a çift dokunuş alttaki masaya geçmez: ekran bir an örtülü kalır, sonra çıkar', async () => {
        await leaving({ askQuickExit: true }, taze);
        await gonder();
        fireEvent.click(within(await screen.findByRole('dialog', ask)).getByRole('button', { name: 'Açık bırak' }));
        expect(screen.getByRole('dialog', { name: 'Kaydediliyor…', hidden: true })).toBeVisible();
        await new Promise(r => setTimeout(r, 250));
        expect(screen.getByRole('dialog', { name: 'Kaydediliyor…', hidden: true })).toBeVisible();
        await waitFor(() => expect(screen.queryByLabelText('Toplam')).toBeNull());
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      });

      it('ayar kapalıyken sormadan çıkar', async () => {
        await leaving({}, taze);
        await gonder();
        await waitFor(() => expect(screen.queryByLabelText('Toplam')).toBeNull());
        expect(screen.queryByRole('dialog', ask)).toBeNull();
      });
    });

    it('"Beklet" bilerek açık bırakır: gönderilmemiş ürün varken de sorulmaz', async () => {
      await leaving({ askQuickExit: true }, { lines: [{ ...sale.lines[0], sent: false }] });
      await userEvent.click(within(await screen.findByRole('dialog', { name: 'Gönderilmemiş kalemler' })).getByRole('button', { name: 'Vazgeç' }));
      await openBasketTools();
      await userEvent.click(await screen.findByRole('button', { name: 'Beklet' }));
      await userEvent.click(within(await screen.findByRole('dialog', { name: 'Gönderilmemiş kalemler' })).getByRole('button', { name: 'Onayla ve çık' }));
      expect(await screen.findByText(/bekletildi/)).toBeInTheDocument();
      expect(screen.queryByRole('dialog', ask)).toBeNull();
    });

    it('bir kısmı ödenmiş satışta kalanı söyler, iptal önermez', async () => {
      await leaving({ askQuickExit: true }, { paidTotal: 2000 });
      const box = await screen.findByRole('dialog', { name: 'Bu satışın kalanı ödenmedi' });
      expect(box).toHaveTextContent('₺40,00');
      expect(within(box).queryByRole('button', { name: 'Adisyonu iptal et' })).toBeNull();
    });

    it.each([['ayar kapalı', {}, {}], ['isme açılmış satış', { askQuickExit: true }, { customerName: 'Ela' }]])('%s: sormadan çıkar', async (_, settings, over) => {
      await leaving(settings, over);
      await waitFor(() => expect(screen.queryByLabelText('Toplam')).toBeNull());
      expect(screen.queryByRole('dialog', ask)).toBeNull();
    });
  });

  it('isim kapalıyken yeni ad istemez, ilk yüzün dışındaki eski adı bulur ve yalnız onayla kaldırır', async () => {
    const server = posServer();
    server.routes['GET /pos/terminal'] = { ...home, settings: { role: 'CASHIER', version: 'v2', source: {},
      settings: { ...DEFAULT_SETTINGS, namedTickets: false, tableSales: false, startPage: 'QUICK' } } };
    const old = { id: 't1', number: 12, status: 'OPEN', version: 1, orderType: 'TAKEAWAY', openedAt: new Date().toISOString(),
      waiterMembershipId: 'm-ayse', openedByName: 'Ayşe Yılmaz', terminalName: 'Kasa 1', customerName: 'Ela', total: 0,
      taxTotal: 0, paidTotal: 0, changeGiven: 0, itemCount: 0, lines: [], payments: [] };
    const queries: string[] = [];
    server.routes['GET /pos/tickets'] = ({ query }: FakeRequest) => {
      if (query.get('named') === 'true') { queries.push(query.toString()); return [old]; }
      return Array.from({ length: 100 }, (_, n) => ({ ...old, id: 'b' + n, number: 100 + n, customerName: null }));
    };
    server.routes['GET /pos/tickets/t1'] = old;
    const changes: unknown[] = [];
    server.routes['POST /pos/tickets/t1/commands'] = ({ body }: FakeRequest) => {
      changes.push(body);
      return { ticket: { ...old, version: 2, customerName: null }, duplicate: false };
    };
    renderPos(server.routes, { signedIn: true });
    const held = await screen.findByRole('button', { name: /Bekleyenler/ });
    expect(screen.queryByRole('button', { name: 'İsme aç' })).toBeNull();
    await userEvent.click(held);
    await userEvent.click(await screen.findByRole('button', { name: 'İsme açılanlar' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Adisyon #12 devam et' }, { timeout: 4000 }));
    expect(queries[0]).toContain('skip=0');
    const clear = await screen.findByRole('button', { name: /Adisyon adı: Ela/ });
    await userEvent.click(clear);
    expect(screen.queryByRole('textbox', { name: /Müşteri adı/ })).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: 'Vazgeç' }));
    expect(changes).toHaveLength(0);
    await userEvent.click(clear);
    await userEvent.click(await screen.findByRole('button', { name: 'Sil' }));
    await waitFor(() => expect(changes[0]).toMatchObject({ type: 'SET_INFO', customerName: null }));
    expect(changes[0]).not.toHaveProperty('guestCount');
  }, 20000);

  it('isme açarken boş adla satış başlatmaz, kişi sayısına dokunmadan adı saklar', async () => {
    const server = posServer();
    renderPos(server.routes, { signedIn: true });
    await userEvent.click(await screen.findByRole('button', { name: 'İsme aç' }));
    const input = await screen.findByRole('textbox', { name: /Müşteri adı/ });
    await userEvent.type(input, '   {Enter}');
    expect(server.ticket).toBeFalsy();
    await userEvent.type(input, 'Işıl  {Enter}');
    expect(await screen.findByRole('button', { name: 'Adisyon adını değiştir: Işıl' })).toBeEnabled();
    expect(server.commands).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Adisyon adını değiştir: Işıl' }));
    const edit = await screen.findByRole('textbox', { name: /Müşteri adı/ });
    await userEvent.clear(edit);
    await userEvent.type(edit, 'Ece{Enter}');
    await waitFor(() => expect(server.commands[0]?.body).toMatchObject({ type: 'SET_INFO', customerName: 'Ece' }));
    expect(server.commands[0].body).not.toHaveProperty('guestCount');
  });

  it('isme açarken o adla açık adisyon varsa gösterir, dokununca yeni adisyon yerine onu açar', async () => {
    const server = posServer();
    server.routes['GET /pos/tickets/t1'] = () => server.ticket;
    renderPos(server.routes, { signedIn: true });
    await userEvent.click(await screen.findByRole('button', { name: 'İsme aç' }));
    await userEvent.type(await screen.findByRole('textbox', { name: /Müşteri adı/ }), 'Işıl Kaya{Enter}');
    await screen.findByRole('button', { name: 'Adisyon adını değiştir: Işıl Kaya' });
    await openBasketTools();
    await userEvent.click(await screen.findByRole('button', { name: 'Beklet' }));
    await screen.findByRole('button', { name: 'Bekleyenler (1)' });
    await userEvent.click(await screen.findByRole('button', { name: 'İsme aç' }));
    const input = await screen.findByRole('textbox', { name: /Müşteri adı/ });
    await userEvent.type(input, 'i');
    expect(screen.queryByText('Bu adla açık adisyon var')).toBeNull();
    await userEvent.clear(input);
    await userEvent.type(input, 'kay');
    expect(await screen.findByText('Bu adla açık adisyon var')).toBeInTheDocument();
    await userEvent.clear(input);
    await userEvent.type(input, 'ışıl m');
    expect(screen.queryByText('Bu adla açık adisyon var')).toBeNull();
    await userEvent.clear(input);
    await userEvent.type(input, 'isil');
    const before = server.commands.length;
    await userEvent.click(await screen.findByRole('button', { name: /^Adisyon #12 · Işıl Kaya/ }));
    await screen.findByRole('button', { name: 'Adisyon adını değiştir: Işıl Kaya' });
    expect(screen.queryByRole('textbox', { name: /Müşteri adı/ })).toBeNull();
    expect(server.commands).toHaveLength(before);
  });

  it('tam aynı ad, onunla başlayan adlardan önce gelir', async () => {
    const named = ['Alina', 'Aliye', 'Alican', 'Ali'].map((name, i) => ({ id: name, title: 'Adisyon #' + i, name, total: '₺0,00' }));
    render(<GuestDialog open title="İsme aç" askName askGuests={false} guestsRequired={false} named={named} onOpenTicket={vi.fn()} onClose={vi.fn()} onSubmit={vi.fn()} />);
    await userEvent.type(screen.getByRole('textbox', { name: /Müşteri adı/ }), 'ali');
    expect(screen.getAllByRole('button', { name: /^Adisyon #/ }).map(b => b.textContent)).toEqual([expect.stringContaining('· Ali₺'), expect.stringContaining('Alina'), expect.stringContaining('Aliye')]);
  });

  it('ürün eklemeden isimli adisyonu bekletir, aynı hesaba dönüp ilk ürünü ekler', async () => {
    const server = posServer();
    server.routes['GET /pos/tickets/t1'] = () => server.ticket;
    renderPos(server.routes, { signedIn: true });
    await userEvent.click(await screen.findByRole('button', { name: 'İsme aç' }));
    await userEvent.type(await screen.findByRole('textbox', { name: /Müşteri adı/ }), 'Ela{Enter}');
    await screen.findByRole('button', { name: 'Adisyon adını değiştir: Ela' });
    await openBasketTools();
    const hold = await screen.findByRole('button', { name: 'Beklet' });
    expect(hold).toBeEnabled();
    await userEvent.click(hold);
    await userEvent.click(await screen.findByRole('button', { name: 'Bekleyenler (1)' }));
    await userEvent.click(await screen.findByRole('button', { name: 'İsme açılanlar' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Adisyon #12 devam et' }));
    await screen.findByRole('button', { name: 'Adisyon adını değiştir: Ela' });
    await userEvent.click(await screen.findByRole('button', { name: /^Çay,/ }));
    await waitFor(() => expect(server.ticket?.itemCount).toBe(1));
    expect(server.ticket?.customerName).toBe('Ela');
    expect(server.commands.map(c => c.body.type)).toEqual(['ADD_ITEM']);
  });

  it('paket üyesi bilgisi listede yoksa Bekleyenler dönüşünde F9 tek adisyonu kullanır', async () => {
    const server = posServer();
    const detail = vi.fn(() => ({ ...server.ticket, requiresPackageMember: true }));
    server.routes['GET /pos/tickets/t1'] = detail;
    renderPos(server.routes, { signedIn: true });
    await userEvent.click(await screen.findByRole('button', { name: /^Çay,/ }));
    await openBasketTools();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Beklet' })).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: 'Beklet' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Bekleyenler (1)' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Adisyon #12 devam et' }));
    await waitFor(() => expect(payButton('Kredi kartı ile öde')).toBeEnabled());
    expect(detail).toHaveBeenCalled();
    await userEvent.keyboard('{F9}');
    expect(await screen.findByRole('dialog', { name: 'Müşteri ekle' })).toBeVisible();
    expect(screen.queryByText(/Cihazda onaylandı, kaydet/)).toBeNull();
    expect(server.commands.map(req => req.body.type)).toEqual(['ADD_ITEM']);
  });

  it('Beklet adisyonu açık bırakır; Bekleyenler\'den devam edilir', async () => {
    const server = posServer();
    server.routes['GET /pos/tickets/t1'] = () => server.ticket;
    renderPos(server.routes, { signedIn: true });
    await userEvent.click(await screen.findByRole('button', { name: /^Çay,/ }));
    await openBasketTools();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Beklet' })).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: 'Beklet' }));
    expect(await screen.findByText(/Adisyon #12 bekletildi/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Yeni satış' })).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'Bekleyenler (1)' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Adisyon #12 devam et' }));
    expect(await screen.findByRole('heading', { name: 'Adisyon #12' })).toBeInTheDocument();
    expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺15,00');
  });

  it('Temizle kalemleri tek tek çıkarır, sonra boş adisyonu iptal eder', async () => {
    const server = posServer();
    renderPos(server.routes, { signedIn: true });
    await userEvent.click(await screen.findByRole('button', { name: /^Çay,/ }));
    await openBasketTools();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Temizle' })).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: 'Temizle' }));
    const confirm = await screen.findByRole('dialog', { name: 'Adisyon temizlensin mi?' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Temizle' }));
    await waitFor(() => expect(server.ticket!.status).toBe('CANCELLED'));
    expect(server.commands.map((c) => c.body.type)).toEqual(['ADD_ITEM', 'REMOVE_LINE', 'DISCARD']);
    expect(await screen.findByRole('heading', { name: 'Yeni satış' })).toBeInTheDocument();
  });

  describe('seçenekler ve set menü (POS-2)', () => {
    const lastCmd = (server: ReturnType<typeof posServer>) => server.commands.at(-1)!.body;

    it.each(['Latte', 'Öğle menüsü'])('güncel menüde %s seçenekleri, fiyat farkı ve toplam avro gösterir', async name => {
      const server = posServer();
      server.routes['GET /pos/menu/terminal'] = { ...basePkg, terminal: { ...basePkg.terminal, currency: 'EUR' } };
      renderPos(server.routes, { signedIn: true });
      await userEvent.click(await screen.findByRole('button', { name: new RegExp('^' + name + ', €') }));
      const selectionDialog = await screen.findByRole('dialog', { name });
      const dialog = within(selectionDialog);
      if (name === 'Latte') {
        await userEvent.click(dialog.getByRole('radio', { name: 'Yulaf sütü, +€12,00' }));
        await userEvent.click(dialog.getByRole('radio', { name: 'Büyük, +€15,00' }));
        expect(dialog.getByRole('button', { name: /^Ekle · €117,00/ })).toBeEnabled();
      } else {
        await userEvent.click(dialog.getByRole('radio', { name: 'Az pişmiş' }));
        await userEvent.click(dialog.getByRole('button', { name: 'İleri' }));
        await userEvent.click(dialog.getByRole('radio', { name: 'Tatlı' }));
        await userEvent.click(dialog.getByRole('radio', { name: 'Sufle, +€30,00' }));
        expect(selectionDialog).toHaveTextContent('€380,00');
      }
      expect(selectionDialog).not.toHaveTextContent('₺');
    });

    it('seçenek penceresi: varsayılan porsiyon seçili, zorunlu grup Ekle\'yi kapatır, 1–9 ve Enter ile eklenir', async () => {
      const server = posServer();
      renderPos(server.routes, { signedIn: true });
      expect(await screen.findByRole('button', { name: /^Latte, ₺90,00, seçenekli/ })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^Öğle menüsü, ₺350,00, menü/ })).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: /^Latte,/ }));
      const dialog = await screen.findByRole('dialog', { name: 'Latte' });

      // Varsayılan porsiyon seçili; zorunlu süt eksik.
      const boy = within(dialog).getByRole('radiogroup', { name: 'Boy' });
      expect(within(boy).getByRole('radio', { name: 'Orta' })).toHaveAttribute('aria-checked', 'true');
      expect(within(dialog).getAllByText('Zorunlu · 1 seçin')).toHaveLength(2);
      expect(within(dialog).getByText('İsteğe bağlı · en çok 3')).toBeInTheDocument();
      const add = within(dialog).getByRole('button', { name: /^Ekle · ₺90,00/ });
      expect(add).toBeDisabled();
      expect(within(dialog).getAllByText('Süt seçilmeli').length).toBeGreaterThan(0);

      // Odak ilk eksik grupta: "2" Yulaf sütünü seçer, odak sıradaki eksik gruba (yok) → Ekle.
      await waitFor(() => expect(within(dialog).getByRole('radio', { name: 'İnek sütü' })).toHaveFocus());
      await userEvent.keyboard('2');
      expect(within(dialog).getByRole('radio', { name: 'Yulaf sütü, +₺12,00' })).toHaveAttribute('aria-checked', 'true');
      await userEvent.click(within(boy).getByRole('radio', { name: 'Büyük, +₺15,00' }));
      expect(within(boy).getByRole('radio', { name: 'Orta' })).toHaveAttribute('aria-checked', 'false');
      expect(within(dialog).getByText('Latte (Büyük)')).toBeInTheDocument();
      // Tekrarlı seçenek: dokun + artır.
      await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Ekstra shot, +₺9,00' }));
      await userEvent.click(within(dialog).getByRole('button', { name: 'Ekstra shot artır' }));
      expect(within(dialog).getByRole('checkbox', { name: 'Ekstra shot, +₺9,00, 2 adet' })).toHaveAttribute('aria-checked', 'true');
      expect(within(dialog).getByRole('button', { name: /^Ekle · ₺135,00/ })).toBeEnabled();

      act(() => within(dialog).getByRole('radio', { name: 'Yulaf sütü, +₺12,00' }).focus());
      await userEvent.keyboard('{Enter}');
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Latte' })).not.toBeInTheDocument());
      expect(lastCmd(server)).toMatchObject({ type: 'ADD_ITEM', menuItemId: ITEM_LATTE, options: [{ optionId: 'o-buyuk' }, { optionId: 'o-yulaf' }, { optionId: 'o-shot', quantity: 2 }] });
      expect(lastCmd(server).quantity).toBeUndefined();
      expect(lastCmd(server).note).toBeUndefined();

      // Adisyon: porsiyon adda, seçenekler altta, tutar seçimlerle.
      const lines = screen.getByRole('list', { name: 'Kalemler' });
      await waitFor(() => expect(within(lines).getByText('Latte (Büyük)')).toBeInTheDocument());
      expect(within(lines).getByText('Yulaf sütü')).toBeInTheDocument();
      expect(within(lines).getByText('2× Ekstra shot')).toBeInTheDocument();
      expect(within(lines).queryByText('Büyük')).not.toBeInTheDocument();
      expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺135,00');

      // "+" aynı seçimi tekrarlar (adet).
      await userEvent.click(screen.getByRole('button', { name: 'Latte (Büyük) adedini artır' }));
      await waitFor(() => expect(lastCmd(server)).toMatchObject({ type: 'SET_QUANTITY', quantity: 2 }));
      await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺270,00'));

      // Son seçim hatırlanır.
      await userEvent.click(screen.getByRole('button', { name: /^Latte,/ }));
      const again = await screen.findByRole('dialog', { name: 'Latte' });
      await userEvent.click(within(again).getByRole('button', { name: 'Son seçim' }));
      expect(within(again).getByRole('button', { name: /^Ekle · ₺135,00/ })).toBeEnabled();
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Latte' })).not.toBeInTheDocument());
    });

    it('en çok seçilen hâl tek dokunuşla eklenir; artık satılmayan seçenekli hâl gösterilmez', async () => {
      const combos = [[{ optionId: 'o-buyuk' }, { optionId: 'o-yulaf' }], [{ optionId: 'o-orta' }, { optionId: 'o-kalkti' }], [{ optionId: 'o-buyuk' }]];
      const server = posServer({ ...basePkg, items: basePkg.items.map((i) => (i.id === ITEM_LATTE ? { ...i, frequentChoices: combos } : i)) });
      renderPos(server.routes, { signedIn: true });
      await userEvent.click(await screen.findByRole('button', { name: /^Latte,/ }));
      const often = within(within(await screen.findByRole('dialog', { name: 'Latte' })).getByRole('group', { name: 'En çok seçilenler' }));
      // Zorunlu sütü eksik ya da seçeneği kalkmış hâl düğme olmaz.
      expect(often.getAllByRole('button').map((b) => b.textContent)).toEqual(['Büyük, Yulaf sütü₺117,00']);
      const pick = often.getByRole('button');
      // Ürüne çift dokunuşun ikincisi hemen eklemez.
      fireEvent.click(pick);
      expect(server.commands.filter((c) => c.body.type === 'ADD_ITEM')).toHaveLength(0);
      await new Promise((r) => setTimeout(r, 550));
      await userEvent.click(pick);
      await waitFor(() => expect(lastCmd(server)).toMatchObject({ type: 'ADD_ITEM', menuItemId: ITEM_LATTE, options: [{ optionId: 'o-buyuk' }, { optionId: 'o-yulaf' }] }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Latte' })).not.toBeInTheDocument());
    });

    it('varsayılanı olmayan boy grubunda boy seçilmeden ürün eklenmez', async () => {
      const boy = { ...G_BOY, options: G_BOY.options.map((o) => ({ ...o, isDefault: false })) };
      const server = posServer({ ...basePkg, items: basePkg.items.map((i) => (i.id === ITEM_LATTE ? { ...i, groupIds: ['g-boy'] } : i)), optionGroups: [boy] });
      renderPos(server.routes, { signedIn: true });
      await userEvent.click(await screen.findByRole('button', { name: /^Latte,/ }));
      const dialog = await screen.findByRole('dialog', { name: 'Latte' });
      expect(within(dialog).getAllByRole('radio').map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'false', 'false']);
      expect(within(dialog).getAllByText('Boy seçilmeli').length).toBeGreaterThan(0);
      expect(within(dialog).getByRole('button', { name: /^Ekle/ })).toBeDisabled();
      expect(server.commands).toHaveLength(0);
      await userEvent.click(within(dialog).getByRole('radio', { name: 'Büyük, +₺15,00' }));
      await userEvent.click(within(dialog).getByRole('button', { name: /^Ekle · ₺105,00/ }));
      await waitFor(() => expect(lastCmd(server)).toMatchObject({ type: 'ADD_ITEM', menuItemId: ITEM_LATTE, options: [{ optionId: 'o-buyuk' }] }));
    });

    it('not ve adetle eklenir; kalem düzenlenince UPDATE_LINE, not değişince SET_NOTE gider', async () => {
      const server = posServer();
      renderPos(server.routes, { signedIn: true });
      await userEvent.click(await screen.findByRole('button', { name: /^Latte,/ }));
      const dialog = await screen.findByRole('dialog', { name: 'Latte' });
      await userEvent.click(within(dialog).getByRole('radio', { name: 'İnek sütü' }));
      await userEvent.click(within(dialog).getByRole('button', { name: 'Acılı' }));
      await userEvent.type(within(dialog).getByRole('textbox', { name: 'Kalem notu' }), ' · köpüksüz');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Adet artır' }));
      await userEvent.click(within(dialog).getByRole('button', { name: /^Ekle · ₺180,00/ }));
      await waitFor(() => expect(lastCmd(server)).toMatchObject({ type: 'ADD_ITEM', quantity: 2, note: 'Acılı · köpüksüz', options: [{ optionId: 'o-orta' }, { optionId: 'o-inek' }] }));
      const lines = screen.getByRole('list', { name: 'Kalemler' });
      expect(await within(lines).findByText('Acılı · köpüksüz')).toBeInTheDocument();

      // Dokunma: aynı pencere düzenleme kipinde, seçimler dolu.
      await userEvent.click(within(lines).getByRole('button', { name: /^Latte \(Orta\), 2 adet/ }));
      const edit = await screen.findByRole('dialog', { name: 'Latte' });
      expect(within(edit).getByRole('radio', { name: 'İnek sütü' })).toHaveAttribute('aria-checked', 'true');
      expect(within(edit).getByRole('textbox', { name: 'Kalem notu' })).toHaveValue('Acılı · köpüksüz');
      await userEvent.click(within(edit).getByRole('radio', { name: 'Yulaf sütü, +₺12,00' }));
      await userEvent.click(within(edit).getByRole('button', { name: /^Kaydet · ₺204,00/ }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Latte' })).not.toBeInTheDocument());
      const upd = lastCmd(server);
      expect(upd).toMatchObject({ type: 'UPDATE_LINE', options: [{ optionId: 'o-orta' }, { optionId: 'o-yulaf' }], note: 'Acılı · köpüksüz' });
      expect(upd.quantity).toBeUndefined();
      expect(upd.lineId).toBe(server.ticket!.lines[0].id);
      expect(await within(lines).findByText('Yulaf sütü')).toBeInTheDocument();

      // Not penceresi.
      await openLineTools('Latte (Orta)');
      await userEvent.click(screen.getByRole('button', { name: 'Latte (Orta) notu' }));
      const note = await screen.findByRole('dialog', { name: 'Latte (Orta) · not' });
      await userEvent.click(within(note).getByRole('button', { name: 'Acılı' })); // çıkar
      await userEvent.click(within(note).getByRole('button', { name: 'Soğansız' }));
      expect(within(note).getByRole('textbox', { name: 'Kalem notu' })).toHaveValue('köpüksüz · Soğansız');
      await userEvent.click(within(note).getByRole('button', { name: 'Kaydet' }));
      await waitFor(() => expect(lastCmd(server)).toMatchObject({ type: 'SET_NOTE', note: 'köpüksüz · Soğansız' }));
      expect(await within(lines).findByText('köpüksüz · Soğansız')).toBeInTheDocument();
    });

    it('kapalı bileşen reddedilince seçimi kapatır ve menüyü yeniler', async () => {
      const server = posServer();
      const menu = vi.fn(() => basePkg);
      server.routes['GET /pos/menu/terminal'] = menu;
      server.routes['POST /pos/tickets/t1/commands'] = reply(400, { code: 'POS_SET_INVALID', message: 'Bu ürün menüde seçilemiyor.' });
      renderPos(server.routes, { signedIn: true });
      await userEvent.click(await screen.findByRole('button', { name: /^Öğle menüsü,/ }));
      const dialog = within(await screen.findByRole('dialog', { name: 'Öğle menüsü' }));
      await userEvent.click(dialog.getByRole('radio', { name: 'Az pişmiş' }));
      await userEvent.click(dialog.getByRole('button', { name: 'İleri' }));
      await userEvent.click(dialog.getByRole('radio', { name: 'Tatlı' }));
      await userEvent.click(dialog.getByRole('radio', { name: 'Sufle, +₺30,00' }));
      // Açılıştaki çevrimdışı katalog ve satış ekranı isteklerini sayma.
      menu.mockClear();
      await userEvent.click(dialog.getByRole('button', { name: /^Ekle · ₺380,00/ }));
      await waitFor(() => expect(menu).toHaveBeenCalledTimes(1));
      expect(screen.queryByRole('dialog', { name: 'Öğle menüsü' })).toBeNull();
    });

    it.each(['normal', 'başka kasada not değişti'])('set menü: adım adım, bileşen seçeneği, alternatif bölüm, özet ve doğru bileşen yükü (%s)', async scenario => {
      const server = posServer();
      renderPos(server.routes, { signedIn: true });
      await userEvent.click(await screen.findByRole('button', { name: /^Öğle menüsü,/ }));
      const dialog = await screen.findByRole('dialog', { name: 'Öğle menüsü' });
      const steps = within(dialog).getByRole('navigation', { name: 'Menü adımları' });
      expect(within(steps).getByRole('button', { name: '1. Ana yemek, eksik' })).toHaveAttribute('aria-current', 'step');
      expect(within(steps).getByRole('button', { name: '2. İçecek ya da Tatlı, eksik' })).toBeInTheDocument();

      // Varsayılan burger seçili; kendi zorunlu seçimi (pişme) aynı adımda.
      expect(within(dialog).getByRole('radio', { name: 'Burger' })).toHaveAttribute('aria-checked', 'true');
      expect(within(dialog).getByText('Burger seçenekleri')).toBeInTheDocument();
      expect(within(dialog).getByRole('button', { name: /^Ekle · ₺350,00/ })).toBeDisabled();
      expect(within(dialog).getAllByText('Burger: Pişme seçilmeli').length).toBeGreaterThan(0);
      await userEvent.click(within(dialog).getByRole('radio', { name: 'Az pişmiş' }));
      await userEvent.click(within(dialog).getByRole('button', { name: 'İleri' }));

      // Alternatif bölüm: tatlı seçilince içecek boşalır; tek seçim dolunca özete geçilir.
      const alt = within(dialog).getByRole('radiogroup', { name: 'İçecek ya da Tatlı: bölüm seçin' });
      await userEvent.click(within(alt).getByRole('radio', { name: 'Tatlı' }));
      await userEvent.click(within(dialog).getByRole('radio', { name: 'Sufle, +₺30,00' }));
      expect(await within(dialog).findByRole('region', { name: 'Menü özeti' })).toBeInTheDocument();
      expect(within(dialog).getByText('Az pişmiş')).toBeInTheDocument();
      const add = within(dialog).getByRole('button', { name: /^Ekle · ₺380,00/ });
      expect(add).toBeEnabled();
      await userEvent.click(add);
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Öğle menüsü' })).not.toBeInTheDocument());
      expect(lastCmd(server)).toMatchObject({
        type: 'ADD_ITEM',
        menuItemId: ITEM_MENU,
        components: [
          { slotId: 's-ana', menuItemId: ITEM_BURGER, options: [{ optionId: 'o-az' }] },
          { slotId: 's-tatli', menuItemId: ITEM_SUFLE },
        ],
      });
      const lines = screen.getByRole('list', { name: 'Kalemler' });
      expect(await within(lines).findByText('Ana yemek: Burger')).toBeInTheDocument();
      expect(within(lines).getByText('Az pişmiş')).toBeInTheDocument();
      expect(within(lines).getByText('Tatlı: Sufle')).toBeInTheDocument();
      expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺380,00');

      // Düzenle: özetten açılır, bileşenler dolu; içeceğe geçilir.
      await openLineTools('Öğle menüsü');
      await userEvent.click(screen.getByRole('button', { name: 'Öğle menüsü seçimlerini düzenle' }));
      const edit = await screen.findByRole('dialog', { name: 'Öğle menüsü' });
      expect(within(edit).getByRole('region', { name: 'Menü özeti' })).toBeInTheDocument();
      await userEvent.click(within(edit).getByRole('button', { name: 'İçecek ya da Tatlı değiştir' }));
      await userEvent.click(within(edit).getByRole('radio', { name: 'İçecek' }));
      await userEvent.keyboard('1'); // Kola
      const save = within(edit).getByRole('button', { name: /^Kaydet · ₺350,00/ });
      if (scenario === 'başka kasada not değişti') {
        server.bumpElsewhere(t => ({ ...t, lines: t.lines.map(l => ({ ...l, note: 'Fındık alerjisi' })) }));
        await userEvent.click(save);
        expect(await within(edit).findByText('Adisyon değişti. Sepeti yeniden kontrol edin.')).toBeVisible();
        expect(save).toBeDisabled();
        await userEvent.keyboard('{Enter}');
        expect(server.ticket!.lines[0].note).toBe('Fındık alerjisi');
        expect(server.commands.filter(c => c.body.type === 'UPDATE_LINE')).toHaveLength(1);
        return;
      }
      await userEvent.click(save);
      await waitFor(() => expect(lastCmd(server)).toMatchObject({ type: 'UPDATE_LINE', components: [{ slotId: 's-ana', menuItemId: ITEM_BURGER, options: [{ optionId: 'o-az' }] }, { slotId: 's-icecek', menuItemId: ITEM_KOLA }] }));
      expect(await within(lines).findByText('İçecek: Kola')).toBeInTheDocument();
    });

    it('barkodla seçimli ürün: varsayılanla eksikse pencere açılır; seçim hatasında pencere açık kalır', async () => {
      const server = posServer();
      renderPos(server.routes, { signedIn: true });
      await screen.findByRole('button', { name: /^Latte,/ });
      scanBarcode('8690000000024');
      await waitFor(() => expect(server.commands).toHaveLength(1));
      expect(server.commands[0].body).toMatchObject({ type: 'ADD_ITEM', menuItemId: ITEM_LATTE });
      expect(server.commands[0].body.options).toBeUndefined();
      const dialog = await screen.findByRole('dialog', { name: 'Latte' });
      expect(screen.queryByText('Latte: Süt seçilmeli.')).not.toBeInTheDocument();

      // Sunucu seçimi reddederse (ör. seçenek tükendi) pencere açık kalır, mesaj görünür.
      const original = server.routes['POST /pos/tickets/t1/commands'] as (r: FakeRequest) => unknown;
      server.routes['POST /pos/tickets/t1/commands'] = (req: FakeRequest) =>
        req.body.type === 'ADD_ITEM' ? reply(400, { statusCode: 400, code: 'POS_OPTION_UNAVAILABLE', message: 'Yulaf sütü şu an seçilemiyor.' }) : original(req);
      await userEvent.click(within(dialog).getByRole('radio', { name: 'Yulaf sütü, +₺12,00' }));
      await userEvent.click(within(dialog).getByRole('button', { name: /^Ekle/ }));
      expect(await within(dialog).findByRole('alert')).toHaveTextContent('Yulaf sütü şu an seçilemiyor.');
      expect(screen.getByRole('dialog', { name: 'Latte' })).toBeInTheDocument();
    });
  });

  describe('seçenek ekleri (POS-2b)', () => {
    const ITEM_EVBURGER = '0a000000-0000-4000-8000-00000000000b';
    const ITEM_LIMON = '0a000000-0000-4000-8000-00000000000c';
    const pkg2b: SalePackage = {
      ...basePkg,
      items: [
        ...basePkg.items,
        { id: ITEM_EVBURGER, categoryId: 'c-yemek', name: 'Ev burgeri', code: null, barcode: null, price: 20_000, taxRateBp: 1000, color: null, sortOrder: 10, kind: 'ITEM', groupIds: ['g-tercih', 'g-tur'], conditions: { 'g-tur': ['o-soslu'] }, slots: [] },
        { id: ITEM_LIMON, categoryId: 'c-icecek', name: 'Limonata', code: null, barcode: null, price: 5000, taxRateBp: 1000, color: null, sortOrder: 11, kind: 'ITEM', groupIds: ['g-buz'], splitOptionsPerUnit: true, slots: [] },
      ],
    };
    const lastCmd = (server: ReturnType<typeof posServer>) => server.commands.at(-1)!.body;
    afterEach(() => localStorage.clear());

    it('koşullu grup: koşul sağlanınca belirir ve söylenir, zorunlu olur; koşul kalkınca gizlenir ve seçimi gitmez', async () => {
      const server = posServer(pkg2b);
      renderPos(server.routes, { signedIn: true });
      await userEvent.click(await screen.findByRole('button', { name: /^Ev burgeri,/ }));
      const dialog = await screen.findByRole('dialog', { name: 'Ev burgeri' });
      expect(within(dialog).queryByRole('radiogroup', { name: 'Sos türü' })).not.toBeInTheDocument();
      expect(within(dialog).getByRole('button', { name: /^Ekle · ₺200,00/ })).toBeEnabled();

      await userEvent.click(within(dialog).getByRole('radio', { name: 'Soslu' }));
      const tur = await within(dialog).findByRole('radiogroup', { name: 'Sos türü' });
      expect(within(dialog).getByText('Sos türü soruluyor.')).toBeInTheDocument();
      expect(within(dialog).getByRole('button', { name: /^Ekle · ₺200,00/ })).toBeDisabled();
      expect(within(dialog).getAllByText('Sos türü seçilmeli').length).toBeGreaterThan(0);
      await userEvent.click(within(tur).getByRole('radio', { name: 'Barbekü, +₺5,00' }));
      expect(within(dialog).getByRole('button', { name: /^Ekle · ₺205,00/ })).toBeEnabled();

      // Koşul kalkınca grup gizlenir, seçimi temizlenir, fiyat geri döner.
      await userEvent.click(within(dialog).getByRole('radio', { name: 'Sossuz' }));
      await waitFor(() => expect(within(dialog).queryByRole('radiogroup', { name: 'Sos türü' })).not.toBeInTheDocument());
      expect(within(dialog).getByText('Sos türü artık sorulmuyor.')).toBeInTheDocument();
      await userEvent.click(within(dialog).getByRole('radio', { name: 'Soslu' }));
      expect(within(await within(dialog).findByRole('radiogroup', { name: 'Sos türü' })).getByRole('radio', { name: 'Barbekü, +₺5,00' })).toHaveAttribute('aria-checked', 'false');
      await userEvent.click(within(dialog).getByRole('radio', { name: 'Ranch, +₺5,00' }));
      await userEvent.click(within(dialog).getByRole('button', { name: /^Ekle · ₺205,00/ }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ev burgeri' })).not.toBeInTheDocument());
      expect(lastCmd(server)).toMatchObject({ type: 'ADD_ITEM', menuItemId: ITEM_EVBURGER, options: [{ optionId: 'o-soslu' }, { optionId: 'o-ranch' }] });
    });

    it('adet boyunca dağıt: her adet ayrı sekmede, "Hepsine aynısını uygula"; tek ADD_ITEM + units, aynı seçimler tek kalem', async () => {
      const server = posServer(pkg2b);
      renderPos(server.routes, { signedIn: true });
      await userEvent.click(await screen.findByRole('button', { name: /^Limonata,/ }));
      const dialog = await screen.findByRole('dialog', { name: 'Limonata' });
      // Tek adette sekme yok.
      expect(within(dialog).queryByRole('tablist', { name: 'Adetler' })).not.toBeInTheDocument();
      await userEvent.click(within(dialog).getByRole('button', { name: 'Adet artır' }));
      await userEvent.click(within(dialog).getByRole('button', { name: 'Adet artır' }));
      const tabs = within(dialog).getByRole('tablist', { name: 'Adetler' });
      expect(within(tabs).getAllByRole('tab').map((t) => t.textContent)).toEqual(['1. adet', '2. adet', '3. adet']);
      expect(within(tabs).getByRole('tab', { name: '1. adet, tamam' })).toHaveAttribute('aria-selected', 'true');

      // 1. adet buzsuz, hepsine uygula; 3. adet buzlu.
      await userEvent.click(within(dialog).getByRole('radio', { name: 'Buzsuz' }));
      await userEvent.click(within(dialog).getByRole('button', { name: 'Hepsine aynısını uygula' }));
      await userEvent.click(within(tabs).getByRole('tab', { name: /^3\. adet/ }));
      expect(within(dialog).getByRole('tabpanel')).toBeInTheDocument();
      expect(within(dialog).getByRole('radio', { name: 'Buzsuz' })).toHaveAttribute('aria-checked', 'true');
      await userEvent.click(within(dialog).getByRole('radio', { name: 'Buzlu' }));
      // Klavye: sola ok önceki adede geçer.
      within(tabs).getByRole('tab', { name: /^3\. adet/ }).focus();
      await userEvent.keyboard('{ArrowLeft}');
      expect(within(tabs).getByRole('tab', { name: /^2\. adet/ })).toHaveAttribute('aria-selected', 'true');
      expect(within(dialog).getByRole('radio', { name: 'Buzsuz' })).toHaveAttribute('aria-checked', 'true');

      await userEvent.click(within(dialog).getByRole('button', { name: /^Ekle · ₺150,00/ }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Limonata' })).not.toBeInTheDocument());
      const cmd = lastCmd(server);
      expect(server.commands.filter((c) => c.body.type === 'ADD_ITEM')).toHaveLength(1);
      expect(cmd).toMatchObject({ type: 'ADD_ITEM', menuItemId: ITEM_LIMON, units: [{ options: [{ optionId: 'o-buzsuz' }] }, { options: [{ optionId: 'o-buzsuz' }] }, { options: [{ optionId: 'o-buzlu' }] }] });
      expect(cmd.options).toBeUndefined();
      expect(cmd.quantity).toBeUndefined();
      const lines = screen.getByRole('list', { name: 'Kalemler' });
      expect(await within(lines).findByRole('button', { name: /^Limonata, 2 adet, ₺100,00, \+ Buzsuz/ })).toBeInTheDocument();
      expect(within(lines).getByRole('button', { name: /^Limonata, 1 adet, ₺50,00, \+ Buzlu/ })).toBeInTheDocument();
    });

    it('eksik adet: Ekle hangi adedin eksik olduğunu söyler ve o adede geçer', async () => {
      const LIMON_SUT: SalePackage = { ...pkg2b, items: pkg2b.items.map((i) => (i.id === ITEM_LIMON ? { ...i, groupIds: ['g-sut'] } : i)) };
      const server = posServer(LIMON_SUT);
      renderPos(server.routes, { signedIn: true });
      await userEvent.click(await screen.findByRole('button', { name: /^Limonata,/ }));
      const dialog = await screen.findByRole('dialog', { name: 'Limonata' });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Adet artır' }));
      // 1. adet tamamlanınca sıradaki eksik adede geçilir.
      await userEvent.click(within(dialog).getByRole('radio', { name: 'İnek sütü' }));
      await waitFor(() => expect(within(dialog).getByRole('tab', { name: '2. adet, eksik' })).toHaveAttribute('aria-selected', 'true'));
      expect(within(dialog).getAllByText('2. adet: Süt seçilmeli').length).toBeGreaterThan(0);
      // Geri dönüp Enter: eksik adede geçer, gönderilmez.
      await userEvent.click(within(dialog).getByRole('tab', { name: '1. adet, tamam' }));
      act(() => within(dialog).getByRole('radio', { name: 'İnek sütü' }).focus());
      await userEvent.keyboard('{Enter}');
      await waitFor(() => expect(within(dialog).getByRole('tab', { name: /^2\. adet/ })).toHaveAttribute('aria-selected', 'true'));
      expect(within(dialog).getByRole('button', { name: /^Ekle/ })).toBeDisabled();
      expect(server.commands).toHaveLength(0);
    });

    it('"Eklemeden sonra açık kalsın": pencere aynı ürünle varsayılanlara döner; tercih terminalde hatırlanır', async () => {
      const server = posServer(pkg2b);
      renderPos(server.routes, { signedIn: true });
      await userEvent.click(await screen.findByRole('button', { name: /^Ev burgeri,/ }));
      let dialog = await screen.findByRole('dialog', { name: 'Ev burgeri' });
      const keep = within(dialog).getByLabelText('Eklemeden sonra açık kalsın');
      expect(keep).not.toBeChecked();
      await userEvent.click(keep);
      expect(localStorage.getItem('ik.pos.keepChoiceOpen')).toBe('1');
      await userEvent.click(within(dialog).getByRole('radio', { name: 'Soslu' }));
      await userEvent.click(within(dialog).getByRole('radio', { name: 'Barbekü, +₺5,00' }));
      await userEvent.click(within(dialog).getByRole('button', { name: /^Ekle · ₺205,00/ }));
      await waitFor(() => expect(server.commands).toHaveLength(1));
      dialog = await screen.findByRole('dialog', { name: 'Ev burgeri' });
      expect(await within(dialog).findByText('Ev burgeri eklendi. Yeni seçim yapabilirsiniz.')).toBeInTheDocument();
      expect(within(dialog).getByRole('radio', { name: 'Sossuz' })).toHaveAttribute('aria-checked', 'true');
      expect(within(dialog).queryByRole('radiogroup', { name: 'Sos türü' })).not.toBeInTheDocument();
      expect(within(dialog).getByLabelText('Eklemeden sonra açık kalsın')).toBeChecked();
      await userEvent.click(within(dialog).getByRole('button', { name: /^Ekle · ₺200,00/ }));
      await waitFor(() => expect(server.commands).toHaveLength(2));
      expect(server.ticket!.lines).toHaveLength(2);
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ev burgeri' })).not.toBeInTheDocument());
    });

    it('düzenlemede adet değişir (UPDATE_LINE quantity)', async () => {
      const server = posServer(pkg2b);
      renderPos(server.routes, { signedIn: true });
      await userEvent.click(await screen.findByRole('button', { name: /^Ev burgeri,/ }));
      await userEvent.click(within(await screen.findByRole('dialog', { name: 'Ev burgeri' })).getByRole('button', { name: /^Ekle/ }));
      const lines = screen.getByRole('list', { name: 'Kalemler' });
      await userEvent.click(await within(lines).findByRole('button', { name: /^Ev burgeri, 1 adet/ }));
      const edit = await screen.findByRole('dialog', { name: 'Ev burgeri' });
      expect(within(edit).queryByLabelText('Eklemeden sonra açık kalsın')).not.toBeInTheDocument();
      await userEvent.click(within(edit).getByRole('button', { name: 'Adet artır' }));
      await userEvent.click(within(edit).getByRole('button', { name: /^Kaydet · ₺400,00/ }));
      await waitFor(() => expect(lastCmd(server)).toMatchObject({ type: 'UPDATE_LINE', quantity: 2, options: [{ optionId: 'o-sossuz' }] }));
      await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺400,00'));
    });

    it('gönderilmekte olan kalemin seçenek alt satırları yanıt beklenmeden girintili görünür', async () => {
      const server = posServer(pkg2b);
      let release: () => void = () => {};
      const gate = new Promise<void>((r) => (release = r));
      renderPos(server.routes, {
        signedIn: true,
        wrapFetch: (f) =>
          (async (input: RequestInfo | URL, init?: RequestInit) => {
            if (String(input).endsWith('/commands')) await gate;
            return f(input, init);
          }) as typeof fetch,
      });
      await userEvent.click(await screen.findByRole('button', { name: /^Latte,/ }));
      const dialog = await screen.findByRole('dialog', { name: 'Latte' });
      await userEvent.click(within(dialog).getByRole('radio', { name: 'Yulaf sütü, +₺12,00' }));
      await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Ekstra shot, +₺9,00' }));
      await userEvent.click(within(dialog).getByRole('button', { name: /^Ekle/ }));
      // Pencere yanıtı bekler (hata olursa açık kalır); arkadaki adisyon bekleyen kalemi alt satırlarıyla gösterir.
      const lines = await screen.findByRole('list', { name: 'Kalemler', hidden: true });
      const pending = await within(lines).findByRole('button', { name: /^Latte \(Orta\), 1 adet, ₺111,00, \+ Yulaf sütü, \+ Ekstra shot/, hidden: true });
      expect(pending.closest('li')).toHaveAttribute('aria-busy', 'true');
      expect(within(lines).getByText('Yulaf sütü')).toBeInTheDocument();
      expect(within(lines).getByText('Gönderiliyor')).toBeInTheDocument();
      expect(server.commands).toHaveLength(0);
      release();
      await waitFor(() => expect(server.commands).toHaveLength(1));
      await waitFor(() => expect(within(lines).getByRole('button', { name: /^Latte \(Orta\), 1 adet/ }).closest('li')).not.toHaveAttribute('aria-busy'));
      expect(within(lines).getByText('Ekstra shot')).toBeInTheDocument();
    });
  });

  describe('katalog ekleri (POS-1b)', () => {
    const ITEM_PEYNIR = '0a000000-0000-4000-8000-000000000009';
    const ITEM_LIMONATA = '0a000000-0000-4000-8000-000000000010';
    const ITEM_PERSONEL = '0a000000-0000-4000-8000-000000000011';
    const plain = { kind: 'ITEM' as const, groupIds: [], slots: [], color: null, code: null, barcode: null, taxRateBp: 1000, imageUrl: null, barcodes: [] };
    const pkg1b: SalePackage = {
      ...basePkg,
      version: 'v1b',
      categories: [
        { id: 'c-icecek', name: 'İçecekler', color: '#2F7DD1', sortOrder: 0, parentId: null, showOnPos: true },
        { id: 'c-yemek', name: 'Yiyecekler', color: null, sortOrder: 1, parentId: null, showOnPos: true },
        { id: 'c-soguk', name: 'Soğuk içecekler', color: null, sortOrder: 2, parentId: 'c-icecek', showOnPos: true },
        { id: 'c-personel', name: 'Personel', color: null, sortOrder: 3, parentId: null, showOnPos: false },
      ],
      items: [
        ...basePkg.items.map((i) => (i.id === ITEM_CAY ? { ...i, barcodes: ['2000000000015'], imageUrl: '/pos/images/acc/cay.webp', saleUnit: 'PIECE' as const } : i)),
        { ...plain, id: ITEM_PEYNIR, categoryId: 'c-yemek', name: 'Beyaz peynir', price: 12_000, sortOrder: 5, saleUnit: 'KG' },
        { ...plain, id: ITEM_LIMONATA, categoryId: 'c-soguk', name: 'Limonata', price: 4000, sortOrder: 6, saleUnit: 'PIECE' },
        { ...plain, id: ITEM_PERSONEL, categoryId: 'c-personel', name: 'Personel yemeği', price: 10_000, sortOrder: 7, saleUnit: 'PIECE' },
      ],
      paymentMethods: [
        { id: PM_CASH, kind: 'CASH', name: 'Nakit', terminalType: 'CASH', printReceipt: false, openDrawer: true, showChangeCalculator: false, allowCloseWithoutIntegration: true },
        { id: PM_CARD, kind: 'CARD', name: 'Kredi kartı', terminalType: 'CARD', printReceipt: true, openDrawer: false, showChangeCalculator: false, allowCloseWithoutIntegration: true },
      ],
    };
    const lastCmd = (server: ReturnType<typeof posServer>) => server.commands.at(-1)!.body;

    it('alerjen ve kaloriyi sepete eklemeden gösterir, arama ve Enter satış başlatmaz', async () => {
      const server = posServer({ ...pkg1b, items: pkg1b.items.map(i => i.id === ITEM_PEYNIR
        ? { ...i, allergens: ['MILK', 'SESAME'], calories: 0 } : i) });
      renderPos(server.routes, { signedIn: true });
      const search = await screen.findByRole('textbox', { name: 'Ürün ara' });
      fireEvent.change(search, { target: { value: 'peynir' } });
      fireEvent.click(screen.getByRole('button', { name: 'Alerjen ve kalori' }));
      const dialog = within(await screen.findByRole('dialog', { name: 'Alerjen ve kalori' }));
      expect(dialog.getAllByRole('listitem').map(li => li.textContent)).toEqual(['Süt (laktoz dahil)', 'Susam']);
      expect(dialog.getByText('0 kcal')).toBeVisible();
      const field = dialog.getByRole('textbox');
      fireEvent.change(field, { target: { value: '2000000000015' } });
      fireEvent.keyDown(field, { key: 'Enter' });
      expect(dialog.getByText('Çay')).toBeVisible();
      expect(dialog.getAllByText('Bu kasada bilgi yok. Menüyü yenileyin.')).toHaveLength(2);
      expect(dialog.queryByText(/Süt/)).toBeNull();
      fireEvent.click(dialog.getByRole('button', { name: 'Kapat' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(search).toHaveValue('peynir');
      expect(server.commands).toHaveLength(0);
    });

    it('üst kategoride doğrudan ürün yoksa görünür alt kategorileri hemen listeler', async () => {
      const server = posServer({ ...pkg1b, items: pkg1b.items.filter(i => i.categoryId !== 'c-icecek') });
      renderPos(server.routes, { signedIn: true });
      await screen.findByRole('button', { name: /^Limonata,/ });
      const rail = await screen.findByRole('navigation', { name: 'Kategoriler' });
      await userEvent.click(within(rail).getByRole('button', { name: 'İçecekler' }));
      expect(screen.getByRole('button', { name: /^Limonata,/ })).toBeVisible();
      expect(screen.queryByRole('button', { name: /^Personel yemeği,/ })).not.toBeInTheDocument();
    });

    it('gizli kategori listelenmez ama aranır; üst kategoride alt kategori çipleri', async () => {
      const server = posServer(pkg1b);
      renderPos(server.routes, { signedIn: true });
      const rail = await screen.findByRole('navigation', { name: 'Kategoriler' });
      await screen.findByRole('button', { name: /^Çay,/ });
      expect(within(rail).getAllByRole('button').map((b) => b.textContent)).toEqual(['Tümü', 'İçecekler', 'Yiyecekler']);
      // "Tümü"nde gizli kategorinin ürünü yok; alt kategorinin ürünü var.
      expect(screen.queryByRole('button', { name: /^Personel yemeği,/ })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^Limonata,/ })).toBeInTheDocument();

      await userEvent.click(within(rail).getByRole('button', { name: 'İçecekler' }));
      const chips = screen.getByRole('navigation', { name: 'İçecekler alt kategorileri' });
      expect(within(chips).getByRole('button', { name: 'İçecekler' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('button', { name: /^Çay,/ })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Limonata,/ })).not.toBeInTheDocument();
      await userEvent.click(within(chips).getByRole('button', { name: 'Soğuk içecekler' }));
      expect(screen.getByRole('button', { name: /^Limonata, ₺40,00/ })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Çay,/ })).not.toBeInTheDocument();
      // Başka üst kategoride çip yok.
      await userEvent.click(within(rail).getByRole('button', { name: 'Yiyecekler' }));
      expect(screen.queryByRole('navigation', { name: /alt kategorileri/ })).not.toBeInTheDocument();

      // Arama gizli kategorideki ürünü de bulur.
      await userEvent.type(screen.getByRole('textbox', { name: 'Ürün ara' }), 'personel');
      await userEvent.click(await screen.findByRole('button', { name: /^Personel yemeği,/ }));
      await waitFor(() => expect(lastCmd(server)).toMatchObject({ type: 'ADD_ITEM', menuItemId: ITEM_PERSONEL }));
    });

    it('ek barkod okutulunca ürün eklenir; görsel tembel yüklenir, yüklenemezse renkli kutu', async () => {
      const server = posServer(pkg1b);
      const { container } = renderPos(server.routes, { signedIn: true });
      await screen.findByRole('button', { name: /^Çay,/ });
      const img = container.querySelector('img[alt="Çay"]')!;
      expect(img.getAttribute('src')).toMatch(/\/pos\/images\/acc\/cay\.webp$/);
      expect(img).toHaveAttribute('loading', 'lazy');
      fireEvent.error(img);
      expect(container.querySelector('img[alt="Çay"]')).toBeNull();
      expect(screen.getByTestId('tile-image-fallback')).toHaveTextContent('Ç');

      scanBarcode('2000000000015');
      await waitFor(() => expect(server.commands).toHaveLength(1));
      expect(server.commands[0].body).toMatchObject({ type: 'ADD_ITEM', menuItemId: ITEM_CAY });
      // Okuyucunun rakamları çarpan taslağı olarak kalmaz.
      expect(screen.queryByRole('status', { name: /Yazılan adet/ })).not.toBeInTheDocument();
    });

    it('paket ürünü tartılı tanımlansa bile kesirli satış yapılmaz, tam adet eklenir', async () => {
      const server = posServer({ ...pkg1b, items: pkg1b.items.map(item => item.id === ITEM_PEYNIR
        ? { ...item, isPackage: true, name: 'Kahvaltı paketi' } : item) });
      renderPos(server.routes, { signedIn: true });
      const button = await screen.findByRole('button', { name: /^Kahvaltı paketi,/ });
      await userEvent.keyboard('1,5*');
      await userEvent.click(button);
      expect(await screen.findByText('Kahvaltı paketi adetle satılır; çarpan tam sayı olmalı.')).toBeInTheDocument();
      expect(server.commands).toHaveLength(0);
      await userEvent.keyboard('2*');
      await userEvent.click(button);
      await waitFor(() => expect(lastCmd(server)).toMatchObject({ type: 'ADD_ITEM', menuItemId: ITEM_PEYNIR, quantity: 2 }));
    });

    it('kg ürünü: miktar penceresi canlı tutar gösterir, Enter ekler; kalemde miktar düzenlenir', async () => {
      const server = posServer(pkg1b);
      renderPos(server.routes, { signedIn: true });
      await userEvent.click(await screen.findByRole('button', { name: /^Beyaz peynir, ₺120,00 \/ kg, kilogramla/ }));
      const dialog = await screen.findByRole('dialog', { name: 'Beyaz peynir: miktar' });
      const field = within(dialog).getByLabelText(/Miktar \(kg\)/);
      expect(field).toHaveFocus();
      // Tuş takımı ve klavye birlikte.
      await userEvent.click(within(dialog).getByRole('button', { name: '0' }));
      await userEvent.click(within(dialog).getByRole('button', { name: 'Virgül' }));
      await userEvent.type(field, '35');
      expect(field).toHaveValue('0,35');
      expect(within(dialog).getByLabelText('Tutar')).toHaveTextContent('₺42,00');
      await userEvent.type(field, '0{Enter}');
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Beyaz peynir: miktar' })).not.toBeInTheDocument());
      expect(lastCmd(server)).toMatchObject({ type: 'ADD_ITEM', menuItemId: ITEM_PEYNIR, quantity: 0.35 });
      const lines = screen.getByRole('list', { name: 'Kalemler' });
      expect(await within(lines).findByText('0,350 kg × ₺120,00')).toBeInTheDocument();
      expect(within(lines).queryByRole('button', { name: 'Beyaz peynir adedini artır' })).not.toBeInTheDocument();
      await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺42,00'));

      // Kalemde +/− yerine miktar düzenleme; geçersiz miktar uyarılır, Esc kapatır.
      await userEvent.click(within(lines).getByRole('button', { name: 'Beyaz peynir miktarını düzenle (0,350 kg)' }));
      const edit = await screen.findByRole('dialog', { name: 'Beyaz peynir: miktar' });
      const f2 = within(edit).getByLabelText(/Miktar \(kg\)/);
      await userEvent.clear(f2);
      await userEvent.type(f2, '1,23456');
      expect(within(edit).getByText(/en çok 3 ondalık/)).toBeInTheDocument();
      expect(within(edit).getByRole('button', { name: /Miktarı güncelle/ })).toBeDisabled();
      await userEvent.clear(f2);
      await userEvent.type(f2, '500 g{Enter}');
      await waitFor(() => expect(lastCmd(server)).toMatchObject({ type: 'SET_QUANTITY', quantity: 0.5 }));
      expect(await within(lines).findByText('0,500 kg × ₺120,00')).toBeInTheDocument();

      // İkinci tartım ayrı satır olur.
      await userEvent.click(within(screen.getByRole('list', { name: 'Ürünler' })).getByRole('button', { name: /^Beyaz peynir,/ }));
      const again = await screen.findByRole('dialog', { name: 'Beyaz peynir: miktar' });
      await userEvent.type(within(again).getByLabelText(/Miktar \(kg\)/), '0,2');
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Beyaz peynir: miktar' })).not.toBeInTheDocument());
      expect(server.commands.filter((c) => c.body.type === 'ADD_ITEM')).toHaveLength(1);
    });

    it('çarpanı dokunmatik temizleme düğmesiyle iptal eder', async () => {
      const server = posServer(pkg1b);
      renderPos(server.routes, { signedIn: true });
      await screen.findByRole('button', { name: /^Çay,/ });
      await userEvent.keyboard('12*');
      await userEvent.click(await screen.findByRole('button', { name: 'Çarpanı temizle' }));
      expect(screen.queryByRole('status', { name: /Çarpan/ })).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: /^Çay,/ }));
      await waitFor(() => expect(lastCmd(server)).toMatchObject({ type: 'ADD_ITEM', menuItemId: ITEM_CAY }));
      expect(lastCmd(server).quantity ?? 1).toBe(1);
    });

    it('belirsiz çarpan seçim yapılmadan satışa uygulanmaz', async () => {
      const server = posServer(pkg1b);
      renderPos(server.routes, { signedIn: true });
      await screen.findByRole('button', { name: /^Çay,/ });
      await userEvent.keyboard('1.500*');
      const dialog = within(await screen.findByRole('dialog', { name: 'Toplu adet' }));
      expect(dialog.getByRole('button', { name: '× Çarpanı ayarla' })).toBeDisabled();
      expect(dialog.getByRole('button', { name: '1500' })).toBeEnabled();
      await userEvent.click(dialog.getByRole('button', { name: '1,500' }));
      await userEvent.click(dialog.getByRole('button', { name: '× Çarpanı ayarla' }));
      await userEvent.click(screen.getByRole('button', { name: /^Beyaz peynir,/ }));
      await waitFor(() => expect(lastCmd(server)).toMatchObject({ type: 'ADD_ITEM', menuItemId: ITEM_PEYNIR, quantity: 1.5 }));
    });

    it('toplu kalem: sayı ve * sonraki ürünü o adetle ekler; kg ürününde ondalık çarpan doğrudan kg olur; Esc iptal', async () => {
      const server = posServer(pkg1b);
      renderPos(server.routes, { signedIn: true });
      await screen.findByRole('button', { name: /^Çay,/ });
      await userEvent.keyboard('12*');
      expect(await screen.findByRole('status', { name: /Çarpan 12 ×/ })).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: /^Çay,/ }));
      await waitFor(() => expect(lastCmd(server)).toMatchObject({ type: 'ADD_ITEM', menuItemId: ITEM_CAY, quantity: 12 }));
      expect(screen.queryByRole('status', { name: /Çarpan/ })).not.toBeInTheDocument();
      await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺180,00'));

      // Kg ürününde ondalık çarpan: pencere açılmadan o kg ile.
      await userEvent.keyboard('0,25*');
      await userEvent.click(screen.getByRole('button', { name: /^Beyaz peynir,/ }));
      await waitFor(() => expect(lastCmd(server)).toMatchObject({ type: 'ADD_ITEM', menuItemId: ITEM_PEYNIR, quantity: 0.25 }));
      expect(screen.queryByRole('dialog', { name: 'Beyaz peynir: miktar' })).not.toBeInTheDocument();

      // Barkod okutması da çarpanı kullanır.
      await userEvent.keyboard('3*');
      scanBarcode('2000000000015');
      await waitFor(() => expect(lastCmd(server)).toMatchObject({ type: 'ADD_ITEM', menuItemId: ITEM_CAY, quantity: 3 }));

      // Esc ve Temizle iptal eder.
      await userEvent.keyboard('5*');
      expect(await screen.findByRole('status', { name: /Çarpan 5 ×/ })).toBeInTheDocument();
      await userEvent.keyboard('{Escape}');
      expect(screen.queryByRole('status', { name: /Çarpan/ })).not.toBeInTheDocument();
      // Dokunmatik: tuş takımıyla.
      await userEvent.click(screen.getByRole('button', { name: '× Toplu adet' }));
      const dialog = await screen.findByRole('dialog', { name: 'Toplu adet' });
      await userEvent.click(within(dialog).getByRole('button', { name: '2' }));
      await userEvent.click(within(dialog).getByRole('button', { name: '5' }));
      await userEvent.click(within(dialog).getByRole('button', { name: '× Çarpanı ayarla' }));
      expect(await screen.findByRole('status', { name: /Çarpan 25 ×/ })).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Çarpanı temizle' }));
      expect(screen.queryByRole('status', { name: /Çarpan/ })).not.toBeInTheDocument();
      // Adetli üründe ondalık çarpan reddedilir.
      await userEvent.keyboard('1,5*');
      const count = server.commands.length;
      await userEvent.click(screen.getByRole('button', { name: /^Kaşarlı tost,/ }));
      expect(await screen.findByText('Kaşarlı tost adetle satılır; çarpan tam sayı olmalı.')).toBeInTheDocument();
      expect(server.commands).toHaveLength(count);
    });

    it('para üstü hesaplayıcısı kapalı nakit tam tutarı tek dokunuşla alır', async () => {
      const server = posServer(pkg1b);
      renderPos(server.routes, { signedIn: true });
      await userEvent.click(await screen.findByRole('button', { name: /^Çay,/ }));
      await waitFor(() => expect(payButton('Nakit ile öde')).toBeEnabled());
      await userEvent.click(payButton('Nakit ile öde'));
      expect(screen.queryByRole('dialog', { name: 'Nakit ile ödeme' })).not.toBeInTheDocument();
      const paid = await screen.findByRole('dialog', { name: 'Ödeme alındı' });
      expect(within(paid).getByLabelText('Verilecek para üstü')).toHaveTextContent('₺0,00');
      expect(lastCmd(server)).toMatchObject({ type: 'PAY', paymentMethodId: PM_CASH, amount: 1500 });
      expect(lastCmd(server).tendered).toBeUndefined();
    });
  });
});

it('başka kasada eklenen alerji notunu eski pencerenin ikinci kaydı ezmez', async () => {
  const server = posServer();
  renderPos(server.routes, { signedIn: true });
  await userEvent.click(await screen.findByRole('button', { name: /^Çay,/ }));
  await waitFor(() => expect(payButton('Nakit ile öde')).toBeEnabled());
  await openLineTools('Çay');
  await userEvent.click(screen.getByRole('button', { name: 'Çay notu' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Çay · not' }));
  await userEvent.click(dialog.getByRole('button', { name: 'Soğansız' }));
  server.bumpElsewhere(t => ({ ...t, lines: t.lines.map(l => ({ ...l, note: 'Fındık alerjisi' })) }));
  await userEvent.click(dialog.getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(server.commands.some(c => c.body.type === 'SET_NOTE')).toBe(true));
  expect(await dialog.findByText('Adisyon değişti. Sepeti yeniden kontrol edin.')).toBeVisible();
  const again = dialog.getByRole('button', { name: 'Kaydet' });
  expect(again).toBeDisabled();
  fireEvent.click(again);
  fireEvent.keyDown(dialog.getByRole('textbox', { name: 'Kalem notu' }), { key: 'Enter' });
  await userEvent.click(dialog.getByRole('button', { name: 'Vazgeç' }));
  await openLineTools('Çay');
  await userEvent.click(screen.getByRole('button', { name: 'Çay notu' }));
  const fresh = within(await screen.findByRole('dialog', { name: 'Çay · not' }));
  expect(fresh.getByRole('textbox', { name: 'Kalem notu' })).toHaveValue('Fındık alerjisi');
  expect(fresh.getByRole('button', { name: 'Notu sil' })).toBeEnabled();
  expect(server.ticket!.lines[0].note).toBe('Fındık alerjisi');
  expect(server.commands.filter(c => c.body.type === 'SET_NOTE')).toHaveLength(1);
});

it('seçenek düzenlenirken diğer kasanın notu ikinci kayıtta korunur', async () => {
  const server = posServer();
  renderPos(server.routes, { signedIn: true });
  await userEvent.click(await screen.findByRole('button', { name: /^Latte,/ }));
  const dialog = await screen.findByRole('dialog', { name: 'Latte' });
  await userEvent.click(within(dialog).getByRole('radio', { name: 'İnek sütü' }));
  await userEvent.click(within(dialog).getByRole('button', { name: 'Acılı' }));
  await userEvent.type(within(dialog).getByRole('textbox', { name: 'Kalem notu' }), ' · köpüksüz');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Adet artır' }));
  await userEvent.click(within(dialog).getByRole('button', { name: /^Ekle · ₺180,00/ }));

  const lines = screen.getByRole('list', { name: 'Kalemler' });
  expect(await within(lines).findByText('Acılı · köpüksüz')).toBeInTheDocument();
  await userEvent.click(within(lines).getByRole('button', { name: /^Latte \(Orta\), 2 adet/ }));
  const edit = await screen.findByRole('dialog', { name: 'Latte' });
  expect(within(edit).getByRole('radio', { name: 'İnek sütü' })).toHaveAttribute('aria-checked', 'true');
  expect(within(edit).getByRole('textbox', { name: 'Kalem notu' })).toHaveValue('Acılı · köpüksüz');
  await userEvent.click(within(edit).getByRole('radio', { name: 'Yulaf sütü, +₺12,00' }));
  server.bumpElsewhere(t => ({ ...t, lines: t.lines.map(l => ({ ...l, note: 'Fındık alerjisi' })) }));
  const save = within(edit).getByRole('button', { name: /^Kaydet · ₺204,00/ });
  await userEvent.click(save);
  await waitFor(() => expect(server.commands.some(c => c.body.type === 'UPDATE_LINE')).toBe(true));
  expect(await within(edit).findByText('Adisyon değişti. Sepeti yeniden kontrol edin.')).toBeVisible();
  expect(save).toBeDisabled();
  fireEvent.click(save);
  expect(server.ticket!.lines[0].note).toBe('Fındık alerjisi');
  expect(server.commands.filter(c => c.body.type === 'UPDATE_LINE')).toHaveLength(1);
});

it('hazır notu doğrudan kaydet yalnız seçili satırı bir kere değiştirir', async () => {
  const server = posServer();
  renderPos(server.routes, { signedIn: true });
  await userEvent.click(await screen.findByRole('button', { name: /^Çay,/ }));
  await waitFor(() => expect(payButton('Nakit ile öde')).toBeEnabled());
  await openLineTools('Çay');
  await userEvent.click(screen.getByRole('button', { name: 'Çay notu' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Çay · not' }));
  await userEvent.click(dialog.getByRole('button', { name: 'Soğansız · Kaydet' }));
  await waitFor(() => expect(screen.queryByRole('dialog', {name: 'Çay · not'})).toBeNull());
  expect(server.commands.filter(c => c.body.type === 'SET_NOTE')).toHaveLength(1);
  expect(server.commands.at(-1)!.body).toMatchObject({ type:'SET_NOTE', lineId:server.ticket!.lines[0].id, note:'Soğansız' });
});
