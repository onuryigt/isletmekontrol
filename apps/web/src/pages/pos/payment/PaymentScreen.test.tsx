/**
 * POS-5 ödeme ekranı: kısmi nakit ve kalan, 1/2 bölme (≤ 4 dokunuş), kalem
 * bazlı ödeme (ödenen kalem seçilemez), bahşiş, kart terminali bekleme
 * (10/90 sn, sahte saat), ödeme silme (sebep + yönetici onayı), cari limit
 * hatası, ödenmez görünürlüğü, F-tuşuyla hızlı ödeme, fazla tutar engeli ve
 * ağ hatasında aynı clientOpId ile yeniden deneme.
 */
import { CacheProvider } from '@emotion/react';
import { ThemeProvider } from '@mui/material/styles';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../../../api/client';
import type { SalePackage, StaffSession, TerminalHome, Ticket, TicketLine, TicketPayment } from '../../../lib/pos';
import { DEFAULT_SETTINGS, type TerminalSettings } from '../../../lib/posFloor';
import type { TerminalOps } from '../../../lib/posTicketOps';
import { POS_SESSION_KEY, POS_TERMINAL_KEY } from '../../../lib/posTerminal';
import { freshEmotionCache } from '../../../test/emotion';
import { type FakeRequest, fakeApi, reply, type Route } from '../../../test/fakeApi';
import { makeTheme } from '../../../theme';
import { PaidScreen, PaymentDialog } from '../PaymentDialog';
import { createPosApi } from '../posApi';
import { PosScreen } from '../PosScreenPage';
import { splitShare } from './paymentModel';
import { SplitCountDialog } from './PaymentScreen';
import { AccountsScreen } from './AccountsScreen';
import { TerminalWait } from './TerminalWait';

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  vi.useRealTimers();
});

const terminal = { id: 'term-1', name: 'Kasa 1', branchName: 'Kadıköy', businessName: 'Yılmaz Kafe', timezone: 'Europe/Istanbul', currency: 'TRY' };
const session: StaffSession = { sessionToken: 'pss_ayse', expiresAt: new Date(Date.now() + 8 * 3600_000).toISOString(), staff: { membershipId: 'm-ayse', name: 'Ayşe Yılmaz', initials: 'AY' } };
const ITEM_CAY = '0a000000-0000-4000-8000-000000000001';
const ITEM_TOST = '0a000000-0000-4000-8000-000000000002';
const PM_CASH = '0b000000-0000-4000-8000-000000000001';
const PM_CARD = '0b000000-0000-4000-8000-000000000002';
const PM_MEAL = '0b000000-0000-4000-8000-000000000003';
const PM_UNPAID = '0b000000-0000-4000-8000-000000000004';
const PM_ACCOUNT = '0b000000-0000-4000-8000-000000000005';
const MANAGER = { membershipId: '9c000000-0000-4000-8000-000000000001', name: 'Mehmet Yönetici' };

const flags = { printReceipt: false, openDrawer: false, allowCloseWithoutIntegration: false, provider: null, loyaltyAllowed: true };
const pkg: SalePackage = {
  version: 'v1',
  terminal,
  categories: [{ id: 'c1', name: 'Menü', color: null, sortOrder: 0 }],
  items: [
    { id: ITEM_CAY, categoryId: 'c1', name: 'Çay', code: null, barcode: null, price: 1500, taxRateBp: 1000, color: null, sortOrder: 0, kind: 'ITEM', groupIds: [], slots: [] },
    { id: ITEM_TOST, categoryId: 'c1', name: 'Tost', code: null, barcode: null, price: 6000, taxRateBp: 1000, color: null, sortOrder: 1, kind: 'ITEM', groupIds: [], slots: [] },
  ],
  optionGroups: [],
  notePresets: [],
  paymentMethods: [
    { id: PM_CASH, kind: 'CASH', name: 'Nakit', ...flags, terminalType: 'NONE', showChangeCalculator: true, fastPayment: true, shortcutKey: null, allowTip: false },
    { id: PM_CARD, kind: 'CARD', name: 'Kredi kartı', ...flags, terminalType: 'CARD', showChangeCalculator: false, fastPayment: true, shortcutKey: null, allowTip: true },
    { id: PM_MEAL, kind: 'MEAL_CARD', name: 'Multinet', ...flags, allowCloseWithoutIntegration: true, terminalType: 'NONE', showChangeCalculator: false, fastPayment: false, shortcutKey: 'F5', allowTip: false },
    { id: PM_UNPAID, kind: 'UNPAID', name: 'Ödenmez', ...flags, terminalType: 'NONE', showChangeCalculator: false, fastPayment: false, shortcutKey: null, allowTip: false },
    { id: PM_ACCOUNT, kind: 'ACCOUNT', name: 'Cari hesap', ...flags, terminalType: 'NONE', showChangeCalculator: false, fastPayment: false, shortcutKey: null, allowTip: false },
  ],
};

const opsOf = (can: Record<string, boolean> = {}, accountsEnabled = false): TerminalOps =>
  ({
    reasons: { PAYMENT_VOID: [{ name: 'Yanlış tutar', needsNote: false }, { name: 'Diğer', needsNote: true }] },
    discounts: [],
    policy: { serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false, serviceChargeOrderTypes: [], allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled },
    rules: [],
    limit: null,
    can: { treat: true, void: true, waste: true, discount: true, priceOverride: true, moveTable: true, mergeTable: true, moveLines: true, approve: false, ...can },
    mergeUndoMinutes: 30,
  }) as unknown as TerminalOps;

const cfgOf = (over: Partial<typeof DEFAULT_SETTINGS> = {}): TerminalSettings => ({
  role: 'CASHIER', roleLabel: 'Kasa', profile: null, bridge: null, settings: { ...DEFAULT_SETTINGS, tableSales: false, quickSales: true, startPage: 'QUICK', ...over }, source: {} as TerminalSettings['source'], version: JSON.stringify(over),
  can: { takeover: true, stockOut: false, assignWaiter: false },
}) as TerminalSettings;

/**
 * POS-5 sahte sunucusu: kalan = toplam − ödenen − bekleyen; fazla tutar 422;
 * kalem bazlı ödeme kalemin ödenen adedini artırır; süren 1/n; kart ödemesi
 * `cardPending` iken PENDING; PAYMENT_VOID yönetici onayı ister (PIN 2468);
 * cari "Limitli Ltd" 422 ACCOUNT_LIMIT.
 */
function payServer(opts: { giftProvider?: string; voidedCash?: number; tableSale?: boolean; ops?: TerminalOps; cfg?: TerminalSettings; cardPending?: boolean; /** Alınan ödemenin kasası sayılmış; open: şimdi kasa açık mı. */ till?: { open: boolean; approval?: boolean } } = {}) {
  let ticket: Ticket | null = null;
  const seen = new Map<string, Ticket>();
  const cmds: FakeRequest[] = [];
  let seq = 0;
  const cfg = opts.cfg ?? cfgOf();
  const bad = (status: number, body: Record<string, unknown>) => reply(status, { statusCode: status, ...body });

  const recalc = (t: Ticket): Ticket => {
    const lines = t.lines.map((l) => ({ ...l, unpaidNet: l.displayTotal - (l.paidAmount ?? 0) }));
    const total = lines.reduce((a, l) => a + l.displayTotal, 0);
    const ok = t.payments.filter((p) => p.status === 'SUCCESS');
    const paidTotal = ok.reduce((a, p) => a + p.amount, 0);
    const pendingTotal = t.payments.filter((p) => p.status === 'PENDING').reduce((a, p) => a + p.amount, 0);
    const remaining = Math.max(0, total - paidTotal - pendingTotal);
    const split = t.split?.mode === 'EQUAL' ? { ...t.split, nextShare: splitShare(remaining, t.split.parts - t.split.paidParts) } : (t.split ?? null);
    const next: Ticket = {
      ...t, lines, total, taxTotal: Math.round(total / 11), itemCount: lines.reduce((a, l) => a + l.quantity, 0), paidTotal, pendingTotal, remaining, split,
      tipTotal: ok.reduce((a, p) => a + (p.tip ?? 0), 0), changeGiven: ok.reduce((a, p) => a + p.change, 0), canClose: t.status === 'OPEN' && remaining === 0 && pendingTotal === 0,
    };
    if (next.status === 'OPEN' && remaining === 0 && pendingTotal === 0 && paidTotal > 0 && cfg.settings.autoCloseOnPaid) return { ...next, status: 'PAID', currency: 'TRY', refundableTotal: total, closedAt: new Date().toISOString(), closedByName: 'Ayşe Yılmaz', canClose: false };
    return next;
  };

  const mkLine = (itemId: string, qty: number): TicketLine => {
    const it = pkg.items.find((i) => i.id === itemId)!;
    return { id: `line-${it.name}`, menuItemId: it.id, kind: 'ITEM', name: it.name, code: null, categoryName: null, unitPrice: it.price, quantity: qty, total: it.price * qty, taxRateBp: 1000, addedByName: 'Ayşe', note: null, configKey: null, children: [], displayUnitPrice: it.price, displayTotal: it.price * qty, netTotal: it.price * qty, paidQuantity: 0, paidAmount: 0, sent: true };
  };

  function apply(b: Record<string, any>) {
    const t = ticket!;
    if (b.version !== t.version) return bad(409, { code: 'TICKET_VERSION', message: 'Adisyon değişti.', ticket: t });
    if (b.type === 'REFUND' || b.type === 'REOPEN') {
      if (t.status !== 'PAID') return bad(409, { code: 'TICKET_CLOSED', message: 'Adisyon kapanmamış.', ticket: t });
      ticket = b.type === 'REFUND' ? { ...t, version: t.version + 1, refundedTotal: t.total, refundableTotal: 0 } : { ...t, version: t.version + 1, status: 'OPEN', reopenCount: 1, canClose: true };
      seen.set(b.clientOpId, ticket);
      return { ticket, duplicate: false };
    }
    if (t.status !== 'OPEN') return bad(409, { code: 'TICKET_CLOSED', message: 'Adisyon kapanmış.', ticket: t });
    let next: Ticket = { ...t, lines: [...t.lines], payments: [...t.payments] };
    const method = pkg.paymentMethods.find((m) => m.id === b.paymentMethodId);
    switch (b.type) {
      case 'ADD_ITEM': {
        const i = next.lines.findIndex((l) => l.menuItemId === b.menuItemId);
        const q = (i >= 0 ? next.lines[i].quantity : 0) + (b.quantity ?? 1);
        if (i >= 0) next.lines[i] = mkLine(b.menuItemId, q);
        else next.lines.push(mkLine(b.menuItemId, q));
        if (opts.tableSale) next.tableId = 'table-1';
        if (opts.voidedCash && !next.payments.length) next.payments.push({
          id: 'old', kind: 'CASH', name: 'Nakit', source: 'MANUAL', status: 'VOIDED', amount: opts.voidedCash,
          change: 1000, tendered: opts.voidedCash + 1000, takenByName: 'Ayşe', createdAt: new Date().toISOString(), paymentMethodId: PM_CASH,
        });
        break;
      }
      case 'SET_SPLIT':
        if (b.split?.mode === 'ITEMS') {
          next.split = { mode: 'ITEMS', groups: b.split.groups.map((g: {label: string; lines: {lineId: string; quantity: number}[]}) => ({
            ...g, paid: false, amount: g.lines.reduce((sum, row) => sum + row.quantity * t.lines.find(l => l.id === row.lineId)!.unitPrice, 0),
          })) };
          break;
        }
        if (b.split && (b.split.parts < 2 || b.split.parts > 999)) return bad(400, { code: 'POS_SPLIT_INVALID', message: 'Kişi sayısı 2–999.' });
        next.split = b.split ? { mode: 'EQUAL', parts: b.split.parts, paidParts: 0, nextShare: 0 } : null;
        break;
      case 'PAY': {
        const remaining = t.remaining ?? t.total;
        let amount: number = b.amount ?? remaining;
        if (b.mode === 'ITEMS') {
          amount = 0;
          for (const x of b.lines) {
            const i = next.lines.findIndex((l) => l.id === x.lineId);
            const l = next.lines[i];
            const left = l.quantity - (l.paidQuantity ?? 0);
            if (x.quantity > left) return bad(409, { code: 'LINE_PAID', message: 'Kalem ödenmiş.' });
            const share = x.quantity === left ? l.displayTotal - (l.paidAmount ?? 0) : Math.round(((l.displayTotal - (l.paidAmount ?? 0)) * x.quantity) / left);
            amount += share;
            next.lines[i] = { ...l, paidQuantity: (l.paidQuantity ?? 0) + x.quantity, paidAmount: (l.paidAmount ?? 0) + share };
          }
        }
        if (amount > remaining) return bad(422, { code: 'PAYMENT_EXCEEDS_REMAINING', message: 'Tutar kalan tutardan fazla olamaz.' });
        if (method!.kind === 'UNPAID' && !b.reason) return bad(400, { code: 'POS_REASON_REQUIRED', message: 'Sebep seçin.' });
        if (method!.kind === 'ACCOUNT' && b.partyId === 'acc-limit' && !b.approval) return bad(422, { code: 'ACCOUNT_LIMIT', message: 'Cari limiti aşılıyor: kalan limit ₺10,00.' });
        const tip = b.tip ?? 0;
        const cash = method!.kind === 'CASH';
        if (cash && b.tendered !== undefined && b.tendered < amount + tip) return bad(400, { code: 'POS_TENDERED_SHORT', message: 'Alınan nakit az.' });
        const status = method!.kind === 'CARD' && opts.cardPending ? 'PENDING' : 'SUCCESS';
        const p: TicketPayment = {
          ...(b.giftCardNumber ? { paymentMethodId: b.paymentMethodId, provider: opts.giftProvider ?? 'GIFT_CARD' } : {}),
          id: `p${++seq}`, kind: method!.kind, name: method!.name, amount, tip, tendered: cash ? (b.tendered ?? amount) : null, change: cash ? (b.tendered ?? amount) - amount - tip : 0,
          status, ...(opts.till && status === 'SUCCESS' ? { returnable: true } : {}), mode: b.mode ?? 'FULL', takenByName: 'Ayşe Yılmaz', createdAt: new Date().toISOString(), reason: b.reason ?? null,
          ...(t.split?.mode === 'EQUAL' && b.mode === 'SPLIT' ? { splitPart: t.split.paidParts + 1, splitOf: t.split.parts, splitLabel: `Kişi ${t.split.paidParts + 1}/${t.split.parts}` } : {}),
        };
        next.payments.push(p);
        if (t.split?.mode === 'EQUAL' && b.mode === 'SPLIT') next.split = { ...t.split, paidParts: t.split.paidParts + 1 };
        break;
      }
      case 'PAYMENT_RESTORE':
        next.payments = next.payments.map(p => p.id === b.paymentId && p.status === 'VOIDED' ? { ...p, status: 'SUCCESS' } : p);
        break;
      case 'PAYMENT_VOID': {
        if (!b.approval) return bad(403, { code: 'POS_APPROVAL_REQUIRED', message: 'Onay gerekli.', action: 'PAYMENT_DELETE', actionLabel: 'Ödeme silme', amount: 0, reasons: ['PERMISSION'], details: ['Bu işlem için yetkiniz yok.'], approvers: [MANAGER] });
        if (b.approval.pin !== '2468') return bad(403, { code: 'POS_APPROVER_PIN_INVALID', attemptsLeft: 4, message: "Onay PIN'i hatalı. 4 deneme hakkı kaldı." });
        next.payments = next.payments.map((p) => (p.id === b.paymentId ? { ...p, status: 'VOIDED', voidReason: b.reason, voidedByName: MANAGER.name } : p));
        break;
      }
      case 'PAYMENT_RETURN':
        if (!opts.till?.open) return bad(409, { code: 'DRAWER_REQUIRED', message: 'İade edilen para açık kasadan çıkar. Önce kasayı başlatın.' });
        if (opts.till.approval && b.approval?.pin !== '2468') return bad(403, { code: 'POS_APPROVAL_REQUIRED', message: 'Onay gerekli.', action: 'REFUND', actionLabel: 'İade', amount: 2_000, reasons: ['RULE'], details: ['İşletme kuralı: 10,00 ₺ ve üstü onay ister.'], approvers: [MANAGER] });
        next.payments = next.payments.map((p) => (p.id === b.paymentId ? { ...p, status: 'RETURNED', returnable: undefined } : p));
        break;
      case 'CLOSE':
        if ((t.remaining ?? 0) !== 0) return bad(409, { code: 'TICKET_UNBALANCED', message: 'Kalan ödenmeden kapanmaz.' });
        next = { ...next, status: 'PAID', currency: 'TRY' };
        break;
    }
    ticket = recalc({ ...next, version: t.version + 1 });
    seen.set(b.clientOpId, ticket);
    return { ticket, duplicate: false };
  }

  const home: TerminalHome = { terminal, staff: [{ membershipId: 'm-ayse', name: 'Ayşe Yılmaz', initials: 'AY', locked: false }], settings: cfg };
  const routes: Record<string, Route> = {
    'GET /pos/drawers/status': { open: true },
    'GET /pos/terminal': home,
    'GET /pos/session': { staff: session.staff, terminal },
    'GET /pos/terminal/settings': cfg,
    'GET /pos/terminal/ops': opts.ops ?? opsOf(),
    'GET /pos/terminal/approvers': [MANAGER],
    'GET /pos/menu/terminal': pkg,
    'GET /pos/tickets': [],
    'GET /pos/payments/pending': () => ({ payments: [] }),
    'GET /pos/accounts/pick': [
      { id: 'acc-ok', name: 'Ahmet Usta', phone: '0532', balance: -5000, allowNegative: true, creditLimit: 100_000 },
      { id: 'acc-limit', name: 'Limitli Ltd', phone: '0533', balance: -99_000, allowNegative: true, creditLimit: 100_000 },
    ],
    'POST /pos/tickets': (req: FakeRequest) => {
      if (seen.has(req.body.clientOpId)) return { ticket: seen.get(req.body.clientOpId), duplicate: true };
      ticket = recalc({ id: 't1', number: 12, status: 'OPEN', version: 1, orderType: 'TAKEAWAY', openedAt: new Date().toISOString(), openedByName: 'Ayşe Yılmaz', closedAt: null, closedByName: null, terminalName: 'Kasa 1', businessDate: '2026-12-13', total: 0, taxTotal: 0, paidTotal: 0, changeGiven: 0, itemCount: 0, customerLabel: null, hasSale: false, lines: [], payments: [], split: null });
      seen.set(req.body.clientOpId, ticket);
      return { ticket, duplicate: false };
    },
    'POST /pos/tickets/t1/commands': (req: FakeRequest) => {
      cmds.push(req);
      if (seen.has(req.body.clientOpId)) return { ticket: seen.get(req.body.clientOpId), duplicate: true };
      return apply(req.body);
    },
    // Bu örnek sunucu yalnız servis bedelsiz, tam iadeyi hesaplar.
    'POST /pos/tickets/t1/refund-preview': ({ body }: FakeRequest) => {
      if (!ticket || ticket.status !== 'PAID' || !ticket.refundableTotal || body.lines) {
        return bad(400, { code: 'POS_REFUND_INVALID' });
      }
      return {
        version: ticket.version, kind: 'FULL', amount: ticket.refundableTotal, service: 0,
        lines: ticket.lines.map(l => ({ lineId: l.id, quantity: l.quantity, amount: l.displayTotal, service: 0 })),
        payments: ticket.payments.filter(p => p.status === 'SUCCESS').map(p => ({ paymentId: p.id, kind: p.kind, amount: p.amount })),
      };
    },
    'GET /pos/tickets/t1': () => ticket,
  };
  return {
    routes,
    cmds,
    pays: () => cmds.filter((c) => c.body.type === 'PAY').map((c) => c.body),
    get ticket() {
      return ticket!;
    },
  };
}

function renderPos(routes: Record<string, Route>, wrapFetch?: (f: typeof fetch) => typeof fetch) {
  localStorage.setItem(POS_TERMINAL_KEY, 'ipt_device');
  sessionStorage.setItem(POS_SESSION_KEY, JSON.stringify(session));
  const api = fakeApi(routes);
  const base = (async (input: RequestInfo | URL, init?: RequestInit) => (String(input).endsWith('/pos/stream') ? new Response('{}', { status: 404 }) : api.fetchImpl(input, init))) as typeof fetch;
  render(
    <CacheProvider value={freshEmotionCache()}>
      <ThemeProvider theme={makeTheme('light')}>
        <PosScreen fetchImpl={wrapFetch ? wrapFetch(base) : base} retryDelays={[5, 5]} liveBackoffMs={[5, 5, 5]} />
      </ThemeProvider>
    </CacheProvider>,
  );
  return api;
}

/** Ürünleri ekler ve adisyonun sunucudan dönmesini bekler. */
async function addItems(srv: ReturnType<typeof payServer>, names: string[]) {
  for (const n of names) {
    const count = srv.cmds.length;
    await userEvent.click(await screen.findByRole('button', { name: new RegExp(`^${n},`) }));
    await waitFor(() => expect(srv.cmds.length).toBe(count + 1));
  }
  await waitFor(() => expect(screen.getByRole('button', { name: 'Ödeme ekranı' })).toBeEnabled());
}

/** Dokunuş sayacı: kullanıcı tıklamaları ve tuşlar. */
function touches() {
  let n = 0;
  return {
    click: async (el: Element) => {
      n++;
      await userEvent.click(el);
    },
    key: async (k: string) => {
      n++;
      await userEvent.keyboard(k);
    },
    get count() {
      return n;
    },
  };
}

const payScreen = () => screen.findByRole('dialog', { name: /^Ödeme · #12/ });

describe('ödeme ekranı (POS-5)', () => {
  it('kapalı cari hesaplarda hata ile birlikte yükleme ve seçim gösterilmez', async () => {
    const api = { accounts: async () => { throw new ApiError(409, 'Cari kapalı', 'ACCOUNTS_DISABLED'); } };
    render(<ThemeProvider theme={makeTheme('light')}><AccountsScreen api={api as never} open onClose={vi.fn()} /></ThemeProvider>);
    await screen.findByRole('alert');
    expect(screen.queryByLabelText('Yükleniyor')).toBeNull();
    expect(screen.queryByText('Bir cari seçin.')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByLabelText('Baş harf')).toBeNull();
    expect(screen.queryByText('Yeni müşteri')).toBeNull();
  });

  it('D·P8 · baş harf sorgusu yetki hatası verince geç gelen eski liste cari ekranını yeniden açmaz', async () => {
    let resolveList!: (value: unknown) => void;
    const first = new Promise((resolve) => { resolveList = resolve; });
    const accounts = vi.fn().mockReturnValueOnce(first)
      .mockRejectedValue(new ApiError(403, 'Cari yetkisi yok.', 'POS_ACCOUNT_NOT_ALLOWED'));
    render(<ThemeProvider theme={makeTheme('light')}><AccountsScreen api={{ accounts } as never} open onClose={vi.fn()} /></ThemeProvider>);
    await waitFor(() => expect(accounts).toHaveBeenCalledWith('', ''));
    await userEvent.click(screen.getByLabelText('Baş harf'));
    await userEvent.click(await screen.findByRole('option', { name: 'Ö' }));
    await screen.findByRole('alert');
    expect(accounts).toHaveBeenLastCalledWith('', 'Ö');
    await act(async () => { resolveList({ items: [{ id: 'c', name: 'Örnek Cari', balance: 0 }] }); });
    expect(screen.getByRole('alert')).toBeVisible();
    expect(screen.queryByText('Örnek Cari')).toBeNull();
    expect(screen.queryByText('Yeni müşteri')).toBeNull();
  });

  it.each(['USD', 'EUR'])('ürün kutusu ve adisyon oturumdaki eski lira yerine güncel menü birimini gösterir (%s)', async currency => {
    const srv = payServer();
    const symbol = currency === 'EUR' ? '€' : '$';
    renderPos({ ...srv.routes, 'GET /pos/menu/terminal': { ...pkg, terminal: { ...terminal, currency } } });
    await addItems(srv, ['Tost']);
    const tile = screen.getByRole('button', { name: /^Tost, [^0-9]/ });
    expect(tile.getAttribute('aria-label')).toContain(symbol + '60,00');
    expect(tile).toHaveTextContent(symbol + '60');
    const line = screen.getByRole('button', { name: /^Tost, 1 adet/ });
    expect(line.getAttribute('aria-label')).toContain(symbol + '60,00');
    await userEvent.click(screen.getByRole('button', { name: 'Toplam dökümü' }));
    expect(screen.getByLabelText('KDV')).toHaveTextContent(symbol);
    expect(document.body.textContent).not.toContain('₺60');
  });

  it('nakit sınırı eşit ilk payı geçirir, ikinci pay ve F8 toplam sınırını aşamaz', async () => {
    const srv = payServer({ ops: { ...opsOf(), cashLimit: { mode: 'BLOCK', limit: 3750 } } });
    renderPos(srv.routes);
    await addItems(srv, ['Tost', 'Çay']);
    await userEvent.click(screen.getByRole('button', { name: 'Ödeme ekranı' }));
    const ps = within(await payScreen());
    expect(ps.getByRole('button', { name: 'Nakit ile öde' })).toBeDisabled();
    expect(ps.getByText(/Kalan nakit sınırı.*37,50/)).toBeVisible();
    await userEvent.click(ps.getByRole('button', { name: 'Yarıya böl (1/2)' }));
    await ps.findByText(/Kişi 1\/2 · pay ₺37,50/);
    await userEvent.click(ps.getByRole('button', { name: 'Nakit ile öde' }));
    await screen.findByRole('dialog', { name: 'Nakit ile ödeme' });
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(srv.pays()).toHaveLength(1));
    await ps.findByText(/Kalan nakit sınırı.*₺0,00/);
    expect(await ps.findByRole('button', { name: 'Nakit ile öde' })).toBeDisabled();
    await userEvent.keyboard('{F8}{Enter}');
    expect(screen.queryByRole('dialog', { name: 'Nakit ile ödeme' })).toBeNull();
    expect(srv.pays()).toHaveLength(1);
  });

  it('nakit sınırı uyarısında hızlı tuş onayı atlamaz, tutar değişince eski onay kalkar', async () => {
    const srv = payServer({ ops: { ...opsOf(), cashLimit: { mode: 'WARN', limit: 5000 } } });
    renderPos(srv.routes);
    await addItems(srv, ['Tost', 'Çay']);
    await userEvent.keyboard('{F8}');
    const cash = within(await screen.findByRole('dialog', { name: 'Nakit ile ödeme' }));
    const consent = cash.getByRole('checkbox', { name: /Sınırı aşarak/ });
    await userEvent.keyboard('{Enter}');
    expect(srv.pays()).toHaveLength(0);
    await userEvent.click(consent);
    const input = cash.getByLabelText('Alınan nakit');
    fireEvent.change(input, { target: { value: '50' } });
    expect(cash.queryByRole('checkbox')).toBeNull();
    fireEvent.change(input, { target: { value: '60' } });
    expect(cash.getByRole('checkbox')).not.toBeChecked();
    await userEvent.click(cash.getByRole('checkbox'));
    await userEvent.click(cash.getByRole('button', { name: /60,00 al, kalanı bırak/ }));
    await waitFor(() => expect(srv.pays()).toHaveLength(1));
    expect(srv.pays()[0].amount).toBe(6000);
  });

  it('nakit sınırı hesaplayıcısız hızlı nakitte de onay ister', async () => {
    const srv = payServer({ ops: { ...opsOf(), cashLimit: { mode: 'WARN', limit: 5999 } }, cfg: cfgOf({ confirmPayment: false }) });
    renderPos({ ...srv.routes, 'GET /pos/menu/terminal': {
      ...pkg, paymentMethods: pkg.paymentMethods.map(m => m.id === PM_CASH ? { ...m, showChangeCalculator: false } : m),
    } });
    await addItems(srv, ['Tost']);
    await userEvent.keyboard('{F8}');
    const cash = within(await screen.findByRole('dialog', { name: 'Nakit ile ödeme' }));
    expect(cash.queryByLabelText('Alınan nakit')).toBeNull();
    expect(cash.getByRole('checkbox')).not.toBeChecked();
    expect(srv.pays()).toHaveLength(0);
  });

  it.each(['ekran', 'F8'])('nakit sınırı kısayolu yalnız tutarı doldurur, kuruşlu ödeme onay bekler (%s)', async source => {
    const srv = payServer({ ops: { ...opsOf(), cashLimit: { mode: 'BLOCK', limit: 4999 } } });
    renderPos(srv.routes);
    await addItems(srv, ['Tost']);
    if (source === 'ekran') {
      await userEvent.click(screen.getByRole('button', { name: 'Ödeme ekranı' }));
      const ps = within(await payScreen());
      await userEvent.click(ps.getByRole('button', { name: /Nakit sınırını kullan.*49,99/ }));
      expect(srv.pays()).toHaveLength(0);
      expect(ps.getByRole('button', { name: 'Nakit ile öde' })).toBeEnabled();
      await userEvent.click(ps.getByRole('button', { name: 'Nakit ile öde' }));
    } else {
      await userEvent.keyboard('{F8}');
    }
    const cash = within(await screen.findByRole('dialog', { name: 'Nakit ile ödeme' }));
    if (source === 'F8') await userEvent.click(cash.getByRole('button', { name: /Nakit sınırını kullan.*49,99/ }));
    expect(cash.queryByRole('button', { name: /Nakit sınırını kullan/ })).toBeNull();
    expect(srv.pays()).toHaveLength(0);
    await userEvent.click(cash.getByRole('button', { name: /^(Ödemeyi al|.*49,99 al, kalanı bırak)/ }));
    await waitFor(() => expect(srv.pays()).toHaveLength(1));
    expect(srv.pays()[0].amount).toBe(4999);
  });

  it('nakit sınırı hızlı girişte kısmi ödemeyi kuruşuna kadar denetler', async () => {
    const srv = payServer({ ops: { ...opsOf(), cashLimit: { mode: 'BLOCK', limit: 5000 } } });
    renderPos(srv.routes);
    await addItems(srv, ['Tost']);
    await userEvent.keyboard('{F8}');
    const cash = within(await screen.findByRole('dialog', { name: 'Nakit ile ödeme' }));
    expect(cash.getByRole('button', { name: /^Ödemeyi al/ })).toBeDisabled();
    const input = cash.getByLabelText('Alınan nakit');
    fireEvent.change(input, { target: { value: '50,01' } });
    expect(cash.getByRole('button', { name: /al, kalanı bırak/ })).toBeDisabled();
    fireEvent.change(input, { target: { value: '50' } });
    await userEvent.click(cash.getByRole('button', { name: /50,00 al, kalanı bırak/ }));
    await waitFor(() => expect(srv.pays()).toHaveLength(1));
    expect(srv.pays()[0].amount).toBe(5000);
  });

  it.each([true, false])('para üstü bahşişi açık seçim gerektirir, tutar değişince sıfırlanır (%s)', async keep => {
    const srv = payServer();
    renderPos({ ...srv.routes, 'GET /pos/menu/terminal': {
      ...pkg, paymentMethods: pkg.paymentMethods.map(m => m.id === PM_CASH ? { ...m, allowTip: true, tipMaxPercent: 10 } : m),
    } });
    await addItems(srv, ['Tost']);
    await userEvent.keyboard('{F8}');
    const cash = within(await screen.findByRole('dialog', { name: 'Nakit ile ödeme' }));
    const input = cash.getByLabelText('Alınan nakit');
    const set = (value: string) => fireEvent.change(input, { target: { value } });
    const choice = () => cash.getByRole('checkbox', { name: /Üstü kalsın/ });
    set('66,01');
    expect(cash.queryByRole('checkbox', { name: /Üstü kalsın/ })).toBeNull();
    set('66');
    expect(choice()).not.toBeChecked();
    await userEvent.click(choice());
    expect(cash.getByLabelText('Para üstü')).toHaveTextContent('₺0,00');
    set('65,25');
    expect(choice()).not.toBeChecked();
    expect(cash.getByLabelText('Para üstü')).toHaveTextContent('₺5,25');
    await userEvent.click(choice());
    expect(cash.getByRole('button', { name: /Ödemeyi al.*Bahşiş.*5,25/ })).toBeVisible();
    if (!keep) await userEvent.click(choice());
    expect(srv.pays()).toHaveLength(0);
    await userEvent.click(cash.getByRole('button', { name: /^Ödemeyi al/ }));
    await waitFor(() => expect(srv.pays()).toHaveLength(1));
    expect(srv.pays()[0]).toMatchObject({ amount: 6000, tendered: 6525 });
    expect(srv.pays()[0].tip ?? 0).toBe(keep ? 525 : 0);
  });

  it.each([true, false])('para üstü bahşişi hem terminal hem yöntem izni ister (terminal %s)', async tipsEnabled => {
    const srv = payServer({ cfg: cfgOf({ tipsEnabled }) });
    renderPos({ ...srv.routes, 'GET /pos/menu/terminal': {
      ...pkg, paymentMethods: pkg.paymentMethods.map(m => m.id === PM_CASH ? { ...m, allowTip: !tipsEnabled } : m),
    } });
    await addItems(srv, ['Tost']);
    await userEvent.keyboard('{F8}');
    const cash = within(await screen.findByRole('dialog', { name: 'Nakit ile ödeme' }));
    fireEvent.change(cash.getByLabelText('Alınan nakit'), { target: { value: '65' } });
    expect(cash.getByLabelText('Para üstü')).toHaveTextContent('₺5,00');
    expect(cash.queryByRole('checkbox', { name: /Üstü kalsın/ })).toBeNull();
  });

  it('masasız satışta merkezin kapalı dövizini gizler, diğerini gösterir', async () => {
    const srv = payServer();
    renderPos({ ...srv.routes, 'GET /pos/menu/terminal': {
      ...pkg, currencyRates: [{ code: 'EUR', rate: 40 }, { code: 'USD', rate: 35 }],
      centerCurrencies: { terminal: ['EUR'], areas: [{ areaId: 'a1', codes: ['USD'] }] },
    } });
    await addItems(srv, ['Tost']);
    await userEvent.click(screen.getByRole('button', { name: 'Nakit ile öde' }));
    const cash = within(await screen.findByRole('dialog', { name: 'Nakit ile ödeme' }));
    expect(cash.queryByRole('button', { name: 'EUR' })).toBeNull();
    expect(cash.getByRole('button', { name: 'USD' })).toBeEnabled();
    expect(srv.pays()).toHaveLength(0);
  });

  it('dövizle kısmi ödeme yalnız ekrandaki kur ve döviz tutarıyla gider', async () => {
    const srv = payServer();
    renderPos({ ...srv.routes, 'GET /pos/menu/terminal': { ...pkg, currencyRates: [{ code: 'EUR', rate: 40 }] } });
    await addItems(srv, ['Tost', 'Çay']);
    await userEvent.click(screen.getByRole('button', { name: 'Nakit ile öde' }));
    const cash = within(await screen.findByRole('dialog', { name: 'Nakit ile ödeme' }));
    await userEvent.click(cash.getByRole('button', { name: 'EUR' }));
    await userEvent.type(cash.getByLabelText('Alınan nakit'), '1,25');
    await userEvent.click(cash.getByRole('button', { name: /₺50,00 al, kalanı bırak/ }));
    await waitFor(() => expect(srv.pays()).toHaveLength(1));
    expect(srv.pays()[0]).toMatchObject({ paymentMethodId: PM_CASH, mode: 'AMOUNT', amount: 5000,
      foreign: { code: 'EUR', rate: 40, amount: 125 } });
    expect(srv.pays()[0]).not.toHaveProperty('tendered');
    expect(await screen.findByLabelText('Kalan')).toHaveTextContent('Kalan ₺25,00');
  });

  it('kısmi nakit: alınan kalan tutardan azsa "kalan X kalacak" uyarısı; ödeme sonrası panelde ödenen ve kalan', async () => {
    const srv = payServer();
    srv.routes['GET /pos/drawers/status'] = () => ({ open: true, cashLimit: { over: srv.pays().length > 0 } });
    renderPos(srv.routes);
    await addItems(srv, ['Tost', 'Çay']);
    expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺75,00');

    await userEvent.click(screen.getByRole('button', { name: 'Nakit ile öde' }));
    const dlg = await screen.findByRole('dialog', { name: 'Nakit ile ödeme' });
    await userEvent.type(within(dlg).getByLabelText('Alınan nakit'), '50');
    expect(within(dlg).getByRole('status')).toHaveTextContent('kalan ₺25,00 kalacak');
    await userEvent.click(within(dlg).getByRole('button', { name: /₺50,00 al, kalanı bırak/ }));

    await waitFor(() => expect(srv.pays()).toHaveLength(1));
    expect(srv.pays()[0]).toMatchObject({ type: 'PAY', paymentMethodId: PM_CASH, mode: 'AMOUNT', amount: 5000, tendered: 5000 });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Nakit ile ödeme' })).not.toBeInTheDocument());
    expect(await screen.findByLabelText('Kalan')).toHaveTextContent('Kalan ₺25,00');
    expect(screen.getByLabelText('Ödenen')).toHaveTextContent('₺50,00');
    expect(screen.getByText('₺50,00 alındı · kalan ₺25,00')).toBeInTheDocument();

    expect(await screen.findByText(/Kasada nakit birikti/)).toBeVisible();

    // Kalanın tamamı: Nakit → Enter (iki dokunuş) adisyonu kapatır.
    await userEvent.click(await screen.findByRole('button', { name: 'Nakit ile öde' }));
    await screen.findByRole('dialog', { name: 'Nakit ile ödeme' });
    await userEvent.keyboard('{Enter}');
    const paid = await screen.findByRole('dialog', { name: 'Ödeme alındı' });
    expect(srv.pays()[1]).toMatchObject({ amount: 2500, tendered: 2500 });
    expect(srv.pays()[1].mode).toBe('FULL');
    expect(within(paid).getByRole('list', { name: 'Ödemeler' })).toBeInTheDocument();
    expect(within(paid).getByRole('button', { name: 'İade' })).toBeInTheDocument();
  });

  it('aynı satırdaki iki çaydan ikinci kişinin payı nakit onayına ve komuta taşınır', async () => {
    const srv = payServer();
    renderPos(srv.routes);
    await addItems(srv, ['Çay']);
    await userEvent.click(await screen.findByRole('button', { name: /^Çay, ₺15,00, adisyonda 1/ }));
    await waitFor(() => expect(srv.ticket.lines[0].quantity).toBe(2));
    await userEvent.click(screen.getByRole('button', { name: 'Ödeme ekranı' }));
    const ps = await payScreen();
    for (const name of ['Kişilere böl', 'Çay adetlerini paylaştır', 'Bölmeyi kaydet', 'Kişi 2 payını seç', 'Nakit ile öde']) {
      await userEvent.click(await within(ps).findByRole('button', { name }));
    }
    const cash = await screen.findByRole('dialog', { name: 'Nakit ile ödeme' });
    await userEvent.click(within(cash).getByRole('button', { name: /Ödemeyi al/ }));
    await waitFor(() => expect(srv.pays()).toEqual([expect.objectContaining({
      splitLabel: 'Kişi 2', mode: 'SPLIT', amount: 1500, lines: [{ lineId: 'line-Çay', quantity: 1 }],
    })]));
    await waitFor(() => expect(within(ps).getByLabelText('Kalan')).toHaveTextContent('₺15,00'));
    await waitFor(() => expect(within(ps).getByRole('button', { name: 'Nakit ile öde' })).toBeEnabled());
    expect(within(ps).queryByText(/Bağlantı veya adisyon değişti/)).toBeNull();
  }, 30000);

  it('pay değişince ilk kişinin bahşişi ikinci kişinin kart komutuna eklenmez', async () => {
    const srv = payServer();
    renderPos(srv.routes);
    await addItems(srv, ['Çay']);
    await userEvent.click(await screen.findByRole('button', { name: /^Çay, ₺15,00, adisyonda 1/ }));
    await waitFor(() => expect(srv.ticket.lines[0].quantity).toBe(2));
    await userEvent.click(screen.getByRole('button', { name: 'Ödeme ekranı' }));
    const ps = within(await payScreen());
    for (const name of ['Kişilere böl', 'Çay adetlerini paylaştır', 'Bölmeyi kaydet', 'Kişi 1 payını seç', 'Yüzde 10 bahşiş']) {
      await userEvent.click(await ps.findByRole('button', { name }));
    }
    expect(ps.getByText(/Kartta çekilecek/)).toHaveTextContent('₺16,50');
    await userEvent.click(ps.getByRole('button', { name: 'Kişi 2 payını seç' }));
    await userEvent.click(ps.getByRole('button', { name: 'Kredi kartı ile öde' }));
    const card = await screen.findByRole('dialog', { name: 'Kredi kartı ile ödeme' });
    await userEvent.click(within(card).getByRole('button', { name: /Terminale gönder/ }));
    await waitFor(() => expect(srv.pays()).toHaveLength(1));
    expect(srv.pays()[0]).toMatchObject({
      paymentMethodId: PM_CARD, splitLabel: 'Kişi 2', mode: 'SPLIT', amount: 1500,
      lines: [{ lineId: 'line-Çay', quantity: 1 }],
    });
    expect(srv.pays()[0].tip ?? 0).toBe(0);
    await waitFor(() => expect(ps.getByLabelText('Kalan')).toHaveTextContent('₺15,00'));
  }, 30000);

  it('adisyon üzerinden Böl kişi sayısını sorar, vazgeçince ödeme veya bölme kaydetmez', async () => {
    const srv = payServer();
    renderPos(srv.routes);
    await addItems(srv, ['Tost']);
    await userEvent.click(screen.getByRole('button', { name: 'Böl' }));
    const dialog = await screen.findByRole('dialog', { name: 'Kaç kişiye bölünsün?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Vazgeç' }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(srv.cmds.some(c => ['PAY', 'SET_SPLIT'].includes(c.body.type))).toBe(false);
  });

  it('1/2 bölme en çok 4 dokunuşla: Ödeme ekranı → 1/2 → Nakit → Enter; sıradaki pay alana gelir', async () => {
    const srv = payServer();
    renderPos(srv.routes);
    await addItems(srv, ['Tost', 'Çay']);

    const t = touches();
    await t.click(screen.getByRole('button', { name: 'Ödeme ekranı' }));
    const ps = await payScreen();
    await t.click(within(ps).getByRole('button', { name: 'Yarıya böl (1/2)' }));
    expect(await within(ps).findByText(/Kişi 1\/2 · pay ₺37,50/)).toBeInTheDocument();
    expect(srv.cmds.find((c) => c.body.type === 'SET_SPLIT')!.body).toMatchObject({ split: { mode: 'EQUAL', parts: 2 } });
    await t.click(within(ps).getByRole('button', { name: 'Nakit ile öde' }));
    const cash = await screen.findByRole('dialog', { name: 'Nakit ile ödeme' });
    expect(within(cash).getByLabelText('Ödenecek tutar')).toHaveTextContent('₺37,50');
    await t.key('{Enter}');
    await waitFor(() => expect(srv.pays()).toHaveLength(1));
    expect(t.count).toBeLessThanOrEqual(4);
    expect(srv.pays()[0]).toMatchObject({ paymentMethodId: PM_CASH, mode: 'SPLIT', amount: 3750 });

    // İkinci kişi: pay alana gelir, geçmişte birinci ödeme "Başarılı".
    expect(await within(ps).findByText(/Kişi 2\/2 · pay ₺37,50/)).toBeInTheDocument();
    const hist = await within(ps).findByRole('list', { name: 'Ödeme geçmişi' });
    expect(within(hist).getByText('Başarılı')).toBeInTheDocument();
    expect(within(hist).getByText(/Kişi 1\/2/)).toBeInTheDocument();

    // Elle başka tutar yazılınca bölme biter ve söylenir.
    await userEvent.click(within(ps).getByRole('button', { name: '2' }));
    expect(await within(ps).findByText('Bölme bitti: elle tutar girildi.')).toBeInTheDocument();
    await waitFor(() => expect(srv.cmds.filter((c) => c.body.type === 'SET_SPLIT').at(-1)!.body).toMatchObject({ split: null }));
    expect(within(ps).getByLabelText('Ödenecek tutar')).toHaveTextContent('₺2');
  });

  it('1/n: 1 ve 1000 satır içinde reddedilir; 3 kişi kabul edilir', async () => {
    const srv = payServer();
    renderPos(srv.routes);
    await addItems(srv, ['Tost']);
    await userEvent.click(screen.getByRole('button', { name: 'Ödeme ekranı' }));
    const ps = await payScreen();
    await userEvent.click(within(ps).getByRole('button', { name: 'Kişi sayısına böl (1/n)' }));
    const n = await screen.findByRole('dialog', { name: 'Kaç kişiye bölünsün?' });
    await userEvent.type(within(n).getByLabelText('Kişi sayısı'), '1{Enter}');
    expect(within(n).getByText('En az 2 kişiye bölünür.')).toBeInTheDocument();
    await userEvent.clear(within(n).getByLabelText('Kişi sayısı'));
    await userEvent.type(within(n).getByLabelText('Kişi sayısı'), '1000{Enter}');
    expect(within(n).getByText('En çok 999 kişiye bölünür.')).toBeInTheDocument();
    await userEvent.clear(within(n).getByLabelText('Kişi sayısı'));
    await userEvent.type(within(n).getByLabelText('Kişi sayısı'), '3{Enter}');
    expect(await within(ps).findByText(/Kişi 1\/3 · pay ₺20,00/)).toBeInTheDocument();
  });

  it('seçilen kalemler varken etkisiz tuş takımı yerine özeti ve tek dokunuşla tutara dönüşü gösterir', async () => {
    const srv = payServer();
    renderPos(srv.routes);
    await addItems(srv, ['Tost', 'Çay']);
    await userEvent.click(screen.getByRole('button', { name: 'Ödeme ekranı' }));
    const ps = within(await payScreen());
    await userEvent.click(ps.getByRole('checkbox', { name: /^Çay,/ }));
    expect(ps.queryByRole('group', { name: 'Tuş takımı' })).not.toBeInTheDocument();
    await userEvent.click(ps.getByRole('button', { name: 'Yüzde 10 bahşiş' }));
    await userEvent.click(ps.getByRole('button', { name: 'Kalem seçimini kaldır' }));
    expect(ps.getByRole('group', { name: 'Tuş takımı' })).toBeVisible();
    expect(ps.getByRole('checkbox', { name: /^Çay,/ })).toHaveAttribute('aria-checked', 'false');
    expect(ps.queryByText(/Kartta çekilecek/)).not.toBeInTheDocument();
    expect(srv.pays()).toHaveLength(0);
  });

  it('kendi yarım ödemesi sonrası F8 kalan hesabı açar', async () => {
    const srv = payServer();
    renderPos(srv.routes);
    await addItems(srv, ['Tost', 'Çay']);
    await userEvent.click(screen.getByRole('button', { name: 'Ödeme ekranı' }));
    const ps = within(await payScreen());
    await userEvent.click(ps.getByRole('checkbox', { name: /^Tost,/ }));
    await userEvent.click(ps.getByRole('button', { name: 'Tost · 1/2 · ₺30,00' }));
    expect(ps.getByLabelText('Seçilen')).toHaveTextContent('₺30,00');
    expect(srv.pays()).toHaveLength(0);
    await userEvent.click(ps.getByRole('button', { name: 'Nakit ile öde' }));
    const cash = within(await screen.findByRole('dialog', { name: 'Nakit ile ödeme' }));
    await userEvent.click(cash.getByRole('button', { name: /Ödemeyi al/ }));
    await ps.findByRole('checkbox', { name: /^Tost, 0,5 adet/ });
    await waitFor(() => expect(ps.getByRole('button', { name: 'Nakit ile öde' })).toBeEnabled());
    expect(ps.queryByText(/Bağlantı veya adisyon değişti/)).toBeNull();
    await userEvent.keyboard('{F8}');
    const rest = within(await screen.findByRole('dialog', { name: 'Nakit ile ödeme' }));
    expect(srv.pays()).toHaveLength(1);
    await userEvent.click(rest.getByRole('button', { name: /Ödemeyi al/ }));
    await waitFor(() => expect(srv.pays()).toHaveLength(2));
    expect(srv.pays()[1]).toMatchObject({ paymentMethodId: PM_CASH, mode: 'FULL', amount: 4500 });
  }, 30000);

  it('tostun iki yarısını nakit ve kartla alır, çay ödenmeden kalır', async () => {
    const srv = payServer();
    renderPos(srv.routes);
    await addItems(srv, ['Tost', 'Çay']);
    await userEvent.click(screen.getByRole('button', { name: 'Ödeme ekranı' }));
    const ps = within(await payScreen());
    await userEvent.click(ps.getByRole('checkbox', { name: /^Tost,/ }));
    await userEvent.click(ps.getByRole('button', { name: 'Tost · 1/2 · ₺30,00' }));
    expect(ps.getByLabelText('Seçilen')).toHaveTextContent('₺30,00');
    expect(srv.pays()).toHaveLength(0);
    await userEvent.click(ps.getByRole('button', { name: 'Nakit ile öde' }));
    const cash = within(await screen.findByRole('dialog', { name: 'Nakit ile ödeme' }));
    await userEvent.click(cash.getByRole('button', { name: /Ödemeyi al/ }));
    await userEvent.click(await ps.findByRole('checkbox', { name: /^Tost, 0,5 adet/ }));
    expect(ps.queryByRole('button', { name: /Tost · 1\/2/ })).toBeNull();
    expect(ps.getByLabelText('Kalan')).toHaveTextContent('₺45,00');
    await userEvent.click(ps.getByRole('button', { name: 'Kredi kartı ile öde' }));
    const card = within(await screen.findByRole('dialog', { name: 'Kredi kartı ile ödeme' }));
    await userEvent.click(card.getByRole('button', { name: /Terminale gönder/ }));
    expect(await ps.findByRole('checkbox', { name: 'Tost, ödendi' })).toBeDisabled();
    expect(ps.getByLabelText('Kalan')).toHaveTextContent('₺15,00');
    expect(ps.getByRole('checkbox', { name: /^Çay, 1 adet/ })).toBeEnabled();
    expect(srv.pays()).toMatchObject([PM_CASH, PM_CARD].map(paymentMethodId => ({
      paymentMethodId, mode: 'ITEMS', amount: 3000, lines: [{ lineId: 'line-Tost', quantity: 0.5 }],
    })));
  }, 30000);

  it('kalem bazlı: seçilen kalem ITEMS ile ödenir; ödenen kalem soluk, "Ödendi" ve seçilemez; Seçilen tutarı görünür', async () => {
    const srv = payServer();
    renderPos(srv.routes);
    await addItems(srv, ['Tost', 'Çay']);
    await userEvent.click(screen.getByRole('button', { name: 'Ödeme ekranı' }));
    const ps = await payScreen();
    const list = within(ps).getByRole('list', { name: 'Ödenecek kalemler' });
    await userEvent.click(within(list).getByRole('checkbox', { name: /^Çay,/ }));
    expect(within(ps).getByLabelText('Seçilen')).toHaveTextContent('₺15,00');
    expect(within(ps).getByText('Bu ödemeden sonra kalan ₺60,00')).toBeInTheDocument();
    await userEvent.click(within(ps).getByRole('button', { name: 'Yüzde 10 bahşiş' }));
    await userEvent.click(within(ps).getByRole('button', { name: 'Kredi kartı ile öde' }));
    // Kart: onay (terminale gönder) penceresi.
    const dlg = await screen.findByRole('dialog', { name: 'Kredi kartı ile ödeme' });
    await userEvent.click(within(dlg).getByRole('button', { name: /Terminale gönder/ }));
    await waitFor(() => expect(srv.pays()).toHaveLength(1));
    expect(srv.pays()[0]).toMatchObject({ paymentMethodId: PM_CARD, mode: 'ITEMS', amount: 1500, lines: [{ lineId: 'line-Çay', quantity: 1 }] });

    const cay = await within(list).findByRole('checkbox', { name: 'Çay, ödendi' });
    expect(cay).toBeDisabled();
    expect(srv.pays()[0]).toMatchObject({ tip: 150 });
    expect(within(ps).queryByText(/Kartta çekilecek/)).not.toBeInTheDocument();
    expect(within(list).getByText('Ödendi')).toBeInTheDocument();
    expect(within(ps).getByLabelText('Kalan')).toHaveTextContent('₺60,00');
    // "Tümünü seç" yalnız ödenmemişleri seçer.
    await userEvent.click(await within(ps).findByRole('button', { name: 'Tümünü seç' }));
    expect(within(list).getByRole('checkbox', { name: /^Tost,/ })).toHaveAttribute('aria-checked', 'true');
    expect(cay).toHaveAttribute('aria-checked', 'false');
    expect(within(ps).getByLabelText('Seçilen')).toHaveTextContent('₺60,00');
  });

  it('bahşiş tavanı kısmi ödemeye uygulanır, kart ve kısayol aşamaz', async () => {
    const srv = payServer();
    renderPos({ ...srv.routes, 'GET /pos/menu/terminal': {
      ...pkg, paymentMethods: pkg.paymentMethods.map(m => m.id === PM_CARD ? { ...m, tipMaxPercent: 5, shortcutKey: 'F3' } : m),
    } });
    await addItems(srv, ['Tost']);
    await userEvent.click(screen.getByRole('button', { name: 'Ödeme ekranı' }));
    const ps = within(await payScreen());
    await userEvent.keyboard('22,50');
    await userEvent.click(ps.getByRole('button', { name: 'Yüzde 10 bahşiş' }));
    const reason = ps.getByText(/Kredi kartı.*₺1,12/);
    expect(reason).toBeVisible();
    expect(reason.compareDocumentPosition(ps.getByRole('button', { name: 'Kredi kartı ile öde' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(ps.getByRole('button', { name: 'Kredi kartı ile öde' })).toBeDisabled();
    expect(ps.getByRole('button', { name: 'Nakit ile öde' })).toBeEnabled();
    await userEvent.keyboard('{F3}');
    expect(screen.queryByRole('dialog', { name: 'Kredi kartı ile ödeme' })).toBeNull();
    expect(srv.pays()).toHaveLength(0);
    await userEvent.click(ps.getByRole('button', { name: 'Yüzde 5 bahşiş' }));
    await userEvent.keyboard('{F3}');
    const dlg = await screen.findByRole('dialog', { name: 'Kredi kartı ile ödeme' });
    expect(within(dlg).getByLabelText('Bahşiş')).toHaveTextContent('₺1,12');
  });

  it('bahşiş: kartta yüzde bahşiş eklenir ve çekilecek tutar yazılır; nakitte (izinsiz) bahşiş gitmez', async () => {
    const srv = payServer();
    renderPos(srv.routes);
    await addItems(srv, ['Tost']);
    await userEvent.click(screen.getByRole('button', { name: 'Ödeme ekranı' }));
    const ps = await payScreen();
    await userEvent.click(within(ps).getByRole('button', { name: 'Yüzde 10 bahşiş' }));
    expect(within(ps).getByText('Kartta çekilecek: ₺66,00 (₺60,00 + bahşiş ₺6,00)')).toBeInTheDocument();
    await userEvent.click(within(ps).getByRole('button', { name: 'Kredi kartı ile öde' }));
    const dlg = await screen.findByRole('dialog', { name: 'Kredi kartı ile ödeme' });
    expect(within(dlg).getByLabelText('Bahşiş')).toHaveTextContent('₺6,00');
    await userEvent.click(within(dlg).getByRole('button', { name: /Terminale gönder/ }));
    await screen.findByRole('dialog', { name: 'Ödeme alındı' });
    expect(srv.pays()[0]).toMatchObject({ paymentMethodId: PM_CARD, amount: 6000, tip: 600 });
  });

  it('fazla tutar istemcide engellenir: yöntem düğmeleri kapanır, PAY gitmez', async () => {
    const srv = payServer();
    renderPos(srv.routes);
    await addItems(srv, ['Çay']);
    await userEvent.click(screen.getByRole('button', { name: 'Ödeme ekranı' }));
    const ps = await payScreen();
    expect(within(ps).getByLabelText('Ödenecek tutar')).toHaveTextContent('₺15');
    await userEvent.keyboard('99');
    expect(within(ps).getByRole('alert')).toHaveTextContent('Tutar kalandan fazla olamaz (kalan ₺15,00).');
    expect(within(ps).getByRole('button', { name: 'Nakit ile öde' })).toBeDisabled();
    await userEvent.keyboard('{Enter}');
    expect(srv.pays()).toHaveLength(0);
    await userEvent.keyboard('{Backspace}{Backspace}5');
    expect(within(ps).getByRole('button', { name: 'Nakit ile öde' })).toBeEnabled();
  });

  it('ödeme silme: sebep zorunlu, yönetici onayıyla aynı komut yeniden gider; geçmişte "Silindi"', async () => {
    const srv = payServer({ cfg: cfgOf({ autoCloseOnPaid: false }) });
    let refreshed = false;
    srv.routes['GET /pos/drawers/status'] = () => {
      if (srv.cmds.at(-1)?.body.type === 'PAYMENT_VOID') refreshed = true;
      return { open: true };
    };
    renderPos(srv.routes);
    await addItems(srv, ['Tost']);
    // Yalnız ilgili düğmenin erişilebilir adını denetle. Her PIN tuşunda
    // arka plandaki bütün ödeme yöntemlerini yeniden taramak gerekmiyor.
    const user = userEvent.setup();
    const press = async (root: HTMLElement, label: string) => {
      const key = within(root).getByLabelText(label, { selector: 'button' });
      expect(key).toBeVisible();
      expect(key).toHaveAccessibleName(label);
      await user.click(key);
    };
    await press(document.body, 'Ödeme ekranı');
    const ps = await payScreen();
    await press(ps, '2');
    await press(ps, '0');
    await press(ps, 'Kredi kartı ile öde');
    await user.click(within(await screen.findByRole('dialog', { name: 'Kredi kartı ile ödeme' })).getByRole('button', { name: /Terminale gönder/ }));
    await waitFor(() => expect(srv.pays()).toHaveLength(1));

    await user.click(await within(ps).findByRole('button', { name: 'Kredi kartı ₺20,00 ödemesini sil' }));
    const rp = await screen.findByRole('dialog', { name: /Ödemeyi sil/ });
    await user.click(within(rp).getByRole('button', { name: 'Ödemeyi sil' }));
    expect(within(rp).getByText('Sebep seçin.')).toBeInTheDocument();
    await user.click(within(rp).getByRole('radio', { name: 'Yanlış tutar' }));
    await user.click(within(rp).getByRole('button', { name: 'Ödemeyi sil' }));

    const ap = await screen.findByRole('dialog', { name: 'Yönetici onayı' });
    for (const k of '2468') await press(ap, k);
    await user.click(within(ap).getByRole('button', { name: 'Onayla' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Yönetici onayı' })).not.toBeInTheDocument());

    const voids = srv.cmds.filter((c) => c.body.type === 'PAYMENT_VOID').map((c) => c.body);
    expect(voids).toHaveLength(2);
    expect(voids[0]).toMatchObject({ paymentId: 'p1', reason: 'Yanlış tutar' });
    expect(voids[1]).toMatchObject({ paymentId: 'p1', reason: 'Yanlış tutar', approval: { membershipId: MANAGER.membershipId, pin: '2468' } });
    const hist = within(ps).getByRole('list', { name: 'Ödeme geçmişi' });
    expect(await within(hist).findByText('Silindi')).toBeInTheDocument();
    expect(within(ps).getByLabelText('Kalan')).toHaveTextContent('₺60,00');
    await waitFor(() => expect(refreshed).toBe(true));
  });

  it.each(['TABLES', 'PIN'] as const)('masa kapandığında geri alındı mesajı yeni ekranda kalır (%s)', async afterPayment => {
    const srv = payServer({ ops: opsOf({ takePayment: true, paymentVoid: true }), cfg: cfgOf({ autoCloseOnPaid: true, tableSales: true, afterPayment }), voidedCash: 6000, tableSale: true });
    srv.routes['GET /pos/floor'] = { areas: [], quickTickets: [], settingsVersion: '1', serverNow: new Date().toISOString() };
    renderPos(srv.routes);
    await addItems(srv, ['Tost']);
    await userEvent.click(screen.getByRole('button', { name: 'Ödeme ekranı' }));
    const ps = await payScreen();
    await userEvent.click(await within(ps).findByRole('button', { name: /ödemesini geri al/ }));
    await userEvent.click(await screen.findByText('Kaydı geri al'));
    await waitFor(() => expect(srv.ticket?.status).toBe('PAID'));
    await waitFor(() => expect(ps).not.toBeInTheDocument());
    if (afterPayment === 'PIN') await screen.findByLabelText('PIN tuş takımı');
    else await screen.findByText('Henüz salon tanımlı değil');
    expect(await screen.findByText('Silinen ödeme geri alındı. Yeniden tahsilat yapmayın.')).toBeVisible();
  });

  it.each([2000, 6000])('silinen nakdi tek komutla geri alır, tekrar para üstü göstermez (%i)', async amount => {
    const srv = payServer({ ops: opsOf({ takePayment: true, paymentVoid: true }), cfg: cfgOf({ autoCloseOnPaid: true }), voidedCash: amount });
    renderPos(srv.routes);
    await addItems(srv, ['Tost']);
    await userEvent.click(screen.getByRole('button', { name: 'Ödeme ekranı' }));
    const ps = await payScreen();
    await userEvent.click(await within(ps).findByRole('button', { name: /ödemesini geri al/ }));
    await userEvent.click(await screen.findByText('Kaydı geri al'));
    await waitFor(() => expect(srv.ticket?.paidTotal).toBe(amount));
    if (amount === 6000) {
      await waitFor(() => expect(ps).not.toBeInTheDocument());
      expect(srv.ticket?.status).toBe('PAID');
    } else await waitFor(() => expect(within(ps).getByLabelText('Kalan')).toHaveTextContent('₺40,00'));
    expect(screen.queryByLabelText('Verilecek para üstü')).toBeNull();
    expect(srv.pays()).toHaveLength(0);
    expect(srv.cmds.filter(c => c.body.type === 'PAYMENT_RESTORE').map(c => c.body.paymentId)).toEqual(['old']);
  });

  it('kasası sayılmış ödeme: silme ve düzeltme yerine tek düğmeyle iade edilir; kasa kapalıysa ne yapılacağı yazar', async () => {
    const till = { open: false };
    const srv = payServer({ cfg: cfgOf({ autoCloseOnPaid: false }), till });
    let refreshed = false;
    srv.routes['GET /pos/drawers/status'] = () => {
      if (srv.cmds.at(-1)?.body.type === 'PAYMENT_RETURN') refreshed = true;
      return { open: true };
    };
    renderPos(srv.routes);
    await addItems(srv, ['Tost']);
    await userEvent.click(screen.getByRole('button', { name: 'Ödeme ekranı' }));
    const ps = await payScreen();
    await userEvent.click(within(ps).getByRole('button', { name: '2' }));
    await userEvent.click(within(ps).getByRole('button', { name: '0' }));
    await userEvent.click(within(ps).getByRole('button', { name: 'Nakit ile öde' }));
    await screen.findByRole('dialog', { name: 'Nakit ile ödeme' });
    await userEvent.keyboard('{Enter}');

    const back = await within(ps).findByRole('button', { name: 'Nakit ₺20,00 ödemesini iade et' });
    expect(within(ps).queryByRole('button', { name: /ödemesini sil$/ })).not.toBeInTheDocument();
    expect(within(ps).queryByRole('button', { name: /yöntemini düzelt$/ })).not.toBeInTheDocument();
    await userEvent.click(back);
    const rp = await screen.findByRole('dialog', { name: /Ödemeyi iade et/ });
    expect(rp).toHaveTextContent('Para açık kasadan çıkar. Sayılmış kasa değişmez.');
    await userEvent.click(within(rp).getByRole('radio', { name: 'Müşteri iade etti' }));
    await userEvent.click(within(rp).getByRole('button', { name: 'İade et' }));
    expect(await within(rp).findByText('İade edilen para açık kasadan çıkar. Önce kasayı başlatın.')).toBeInTheDocument();

    till.open = true;
    await userEvent.click(within(rp).getByRole('button', { name: 'İade et' }));
    await waitFor(() => expect(rp).not.toBeInTheDocument());
    expect(srv.cmds.at(-1)!.body).toMatchObject({ type: 'PAYMENT_RETURN', paymentId: 'p1', reason: 'Müşteri iade etti' });
    const hist = within(ps).getByRole('list', { name: 'Ödeme geçmişi' });
    expect(await within(hist).findByText('İade edildi')).toBeInTheDocument();
    expect(within(hist).queryByRole('button')).not.toBeInTheDocument();
    expect(within(ps).getByLabelText('Kalan')).toHaveTextContent('₺60,00');
    await waitFor(() => expect(refreshed).toBe(true));
  });

  it('kasası sayılmış ödemenin iadesi onay isterse onay penceresi açılır, aynı iade PIN ile yeniden gider', async () => {
    const srv = payServer({ cfg: cfgOf({ autoCloseOnPaid: false }), till: { open: true, approval: true } });
    renderPos(srv.routes);
    await addItems(srv, ['Tost']);
    await userEvent.click(screen.getByRole('button', { name: 'Ödeme ekranı' }));
    const ps = await payScreen();
    await userEvent.click(within(ps).getByRole('button', { name: '2' }));
    await userEvent.click(within(ps).getByRole('button', { name: '0' }));
    await userEvent.click(within(ps).getByRole('button', { name: 'Nakit ile öde' }));
    await screen.findByRole('dialog', { name: 'Nakit ile ödeme' });
    await userEvent.keyboard('{Enter}');
    await userEvent.click(await within(ps).findByRole('button', { name: 'Nakit ₺20,00 ödemesini iade et' }));
    const rp = await screen.findByRole('dialog', { name: /Ödemeyi iade et/ });
    await userEvent.click(within(rp).getByRole('radio', { name: 'Müşteri iade etti' }));
    await userEvent.click(within(rp).getByRole('button', { name: 'İade et' }));
    const ap = await screen.findByRole('dialog', { name: 'Yönetici onayı' });
    expect(ap).toHaveTextContent('10,00 ₺ ve üstü onay ister');
    for (const n of '2468') await userEvent.click(within(ap).getByRole('button', { name: n }));
    await userEvent.click(within(ap).getByRole('button', { name: 'Onayla' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Yönetici onayı' })).not.toBeInTheDocument());
    const sent = srv.cmds.filter((c) => c.body.type === 'PAYMENT_RETURN').map((c) => c.body);
    expect(sent).toHaveLength(2);
    expect(sent[0]).not.toHaveProperty('approval');
    expect(sent[1]).toMatchObject({ paymentId: 'p1', reason: 'Müşteri iade etti', approval: { membershipId: MANAGER.membershipId, pin: '2468' } });
    expect(await within(within(ps).getByRole('list', { name: 'Ödeme geçmişi' })).findByText('İade edildi')).toBeInTheDocument();
  });

  it('cari ödeme tutarı ve son onay güncel avro biriminde kalır', async () => {
    const srv = payServer({ ops: opsOf({}, true) });
    renderPos({ ...srv.routes, 'GET /pos/menu/terminal': { ...pkg, terminal: { ...terminal, currency: 'EUR' } } });
    await addItems(srv, ['Tost']);
    await userEvent.click(screen.getByRole('button', { name: 'Ödeme ekranı' }));
    await userEvent.click(within(await payScreen()).getByRole('button', { name: 'Cari hesap ile öde' }));
    const pick = await screen.findByRole('dialog', { name: /Cariye yaz ·/ });
    expect(pick).toHaveAccessibleName('Cariye yaz · €60,00');
    await userEvent.click(await within(pick).findByRole('button', { name: /^Limitli Ltd/ }));
    const confirm = await screen.findByRole('dialog', { name: 'Cari hesaba yazılsın mı?' });
    expect(confirm).toHaveTextContent('€60,00');
    expect(srv.pays()).toHaveLength(0);
  });

  it('cari: limit aşımında 422 mesajı pencerede kalır, "Yetkili onayıyla yaz" sunulur; uygun cariye yazılır', async () => {
    const srv = payServer({ ops: opsOf({}, true) });
    renderPos(srv.routes);
    await addItems(srv, ['Tost']);
    await userEvent.click(screen.getByRole('button', { name: 'Ödeme ekranı' }));
    const ps = await payScreen();
    await userEvent.click(within(ps).getByRole('button', { name: 'Cari hesap ile öde' }));
    const pick = await screen.findByRole('dialog', { name: /Cariye yaz · ₺60,00/ });
    const row = await within(pick).findByRole('button', { name: /^Limitli Ltd/ });
    expect(row).toHaveAccessibleName(/Limit ₺1\.000,00 · kalan ₺10,00/);
    await userEvent.click(row);
    const first = await screen.findByRole('dialog', { name: 'Cari hesaba yazılsın mı?' });
    expect(first).toHaveTextContent('Limitli Ltd');
    expect(first).toHaveTextContent('₺60,00');
    expect(srv.pays()).toHaveLength(0);
    await userEvent.click(within(first).getByRole('button', { name: 'Geri dön' }));
    expect(srv.pays()).toHaveLength(0);
    await userEvent.click(row);
    await userEvent.click(screen.getByRole('button', { name: 'Hesaba yaz' }));
    expect(await within(pick).findByText('Cari limiti aşılıyor: kalan limit ₺10,00.')).toBeInTheDocument();
    expect(within(pick).getByRole('button', { name: 'Yetkili onayıyla yaz' })).toBeInTheDocument();
    expect(srv.pays()[0]).toMatchObject({ paymentMethodId: PM_ACCOUNT, partyId: 'acc-limit', mode: 'FULL', amount: 6000 });

    await userEvent.click(within(pick).getByRole('button', { name: 'Yetkili onayıyla yaz' }));
    expect(screen.getByText(/Cari limit aşılıyor/)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Geri dön' }));
    await userEvent.click(within(pick).getByRole('button', { name: /^Ahmet Usta/ }));
    const second = await screen.findByRole('dialog', { name: 'Cari hesaba yazılsın mı?' });
    expect(second).toHaveTextContent('Ahmet Usta');
    expect(second).toHaveTextContent('0532');
    expect(second).not.toHaveTextContent('Limitli Ltd');
    expect(srv.pays()).toHaveLength(1);
    await userEvent.click(within(second).getByRole('button', { name: 'Hesaba yaz' }));
    await screen.findByRole('dialog', { name: 'Ödeme alındı' });
    expect(srv.pays()[1]).toMatchObject({ paymentMethodId: PM_ACCOUNT, partyId: 'acc-ok', mode: 'FULL' });
  });

  it.each([[true, 'GIFT_CARD'], [false, 'GIFT_CARD'], [false, 'OTHER']] as const)('hediye kartı cari kapalıyken açık onay ve doğru sağlayıcı gerektirir (%s, %s)', async (smsRequired, giftProvider) => {
    const srv = payServer({ giftProvider });
    const card = { id: 'gift', number: 'AB123456', groupName: 'Bahçe', balance: 8500, state: 'ACTIVE', usable: true, validHere: true, smsRequired, phoneEnd: '18' };
    renderPos({ ...srv.routes,
      'GET /pos/menu/terminal': { ...pkg, paymentMethods: pkg.paymentMethods.map(m => m.id === PM_ACCOUNT
        ? { ...m, provider: 'GIFT_CARD', name: 'Hediye kartı' } : m) },
      'POST /pos/gift-cards/lookup': { card },
      'POST /pos/gift-cards/gift/code': { sent: true, expiresInSeconds: 180 },
    });
    await addItems(srv, ['Tost']);
    await userEvent.click(screen.getByRole('button', { name: 'Ödeme ekranı' }));
    await userEvent.click(within(await payScreen()).getByRole('button', { name: 'Hediye kartı ile öde' }));
    const field = await screen.findByLabelText('Kartı okutun veya numarayı girin');
    fireEvent.change(field, { target: { value: 'ab-123456' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await screen.findByText(/Ödemeden sonra.*25,00/);
    expect(srv.pays()).toHaveLength(0);
    const confirm = screen.getByRole('button', { name: /Ödemeyi onayla/ });
    if (smsRequired) {
      expect(confirm).toBeDisabled();
      await userEvent.click(screen.getByRole('button', { name: /SMS kodu gönder/ }));
      fireEvent.change(await screen.findByLabelText('SMS kodu'), { target: { value: '654321' } });
    }
    await act(async () => { fireEvent.click(confirm); fireEvent.click(confirm); });
    if (giftProvider !== 'GIFT_CARD') {
      await screen.findByText(/Hediye kartı ödemesi doğrulanamadı/);
      expect(screen.queryByRole('dialog', { name: 'Ödeme alındı' })).toBeNull();
    } else await screen.findByRole('dialog', { name: 'Ödeme alındı' });
    expect(srv.pays()).toHaveLength(1);
    expect(srv.pays()[0]).toMatchObject({ paymentMethodId: PM_ACCOUNT, giftCardNumber: card.number, amount: 6000 });
    expect(srv.pays()[0].giftCardCode).toBe(smsRequired ? '654321' : undefined);
    expect(srv.pays()[0].partyId).toBeUndefined();
  });

  it('ödenmez yetkisizken görünmez; yetkiyle sebep zorunlu pencere açılır', async () => {
    const srv = payServer();
    renderPos(srv.routes);
    await addItems(srv, ['Çay']);
    await userEvent.click(screen.getByRole('button', { name: 'Ödeme ekranı' }));
    const ps = await payScreen();
    // Cari kapalı, Ödenmez yetkisiz: üç yöntem doğrudan, "Diğer ödemeler" yok.
    expect(within(ps).queryByRole('button', { name: 'Ödenmez ile öde' })).not.toBeInTheDocument();
    expect(within(ps).queryByRole('button', { name: 'Diğer ödemeler' })).not.toBeInTheDocument();
    expect(within(ps).queryByRole('button', { name: 'Cari hesap ile öde' })).not.toBeInTheDocument();
  });

  it('ödenmez yetkiliyse görünür; sebepsiz gönderilmez, sebeple PAY reason taşır', async () => {
    const srv = payServer({ ops: opsOf({ unpaid: true }) });
    renderPos(srv.routes);
    await addItems(srv, ['Çay']);
    await userEvent.click(screen.getByRole('button', { name: 'Ödeme ekranı' }));
    const ps = await payScreen();
    await userEvent.click(within(ps).getByRole('button', { name: 'Ödenmez ile öde' }));
    const dlg = await screen.findByRole('dialog', { name: 'Ödenmez: ₺15,00' });
    await userEvent.click(within(dlg).getByRole('radio', { name: 'Personel yemeği' }));
    await userEvent.click(within(dlg).getByRole('button', { name: 'Ödenmez yaz · ₺15,00' }));
    await screen.findByRole('dialog', { name: 'Ödeme alındı' });
    expect(srv.pays()[0]).toMatchObject({ paymentMethodId: PM_UNPAID, amount: 1500, reason: 'Personel yemeği' });
  });

  it('role kapalı kart ve yemek kartı hızlı düğme, kısayol ve ödeme ekranında kullanılamaz', async () => {
    const ops = { ...opsOf(), restrictedPaymentMethodIds: [PM_CARD, PM_MEAL] };
    const srv = payServer({ ops });
    renderPos(srv.routes);
    await addItems(srv, ['Tost']);
    expect(screen.getByRole('button', { name: 'Nakit ile öde' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: /^Kredi kartı ile öde/ })).toBeNull();
    await userEvent.keyboard('{F9}{F5}');
    expect(srv.pays()).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Ödeme ekranı' }));
    const ps = within(await payScreen());
    expect(ps.queryByRole('button', { name: 'Kredi kartı ile öde' })).toBeNull();
    expect(ps.queryByRole('button', { name: 'Multinet ile öde' })).toBeNull();
    await userEvent.keyboard('{F9}{F5}');
    expect(srv.pays()).toHaveLength(0);
    await userEvent.keyboard('{F8}');
    expect(await screen.findByRole('dialog', { name: 'Nakit ile ödeme' })).toBeVisible();
  });

  it('role kapalı kartın F9 tuşu başka karta devredilmez', async () => {
    const ops = { ...opsOf(), restrictedPaymentMethodIds: [PM_CARD] };
    const srv = payServer({ ops });
    const alt = { ...pkg.paymentMethods.find(m => m.id === PM_CARD)!, name: 'Diğer kart', id: 'other-card' };
    renderPos({ ...srv.routes, 'GET /pos/menu/terminal': { ...pkg, paymentMethods: [...pkg.paymentMethods, alt] } });
    await addItems(srv, ['Tost']);
    const button = screen.getByRole('button', { name: /^Diğer kart ile öde/ });
    expect(button).not.toHaveAttribute('aria-keyshortcuts', 'F9');
    await userEvent.keyboard('{F9}');
    expect(srv.pays()).toHaveLength(0);
    expect(button).toBeEnabled();
  });

  it('role kapalı tüm yöntemler için ayar eksikliği yerine izin bilgisi verilir', async () => {
    const ops = { ...opsOf(), restrictedPaymentMethodIds: pkg.paymentMethods.map(m => m.id) };
    const srv = payServer({ ops });
    renderPos(srv.routes);
    await addItems(srv, ['Tost']);
    await userEvent.click(screen.getByRole('button', { name: 'Ödeme ekranı' }));
    const ps = within(await payScreen());
    expect(ps.getByText('Bu hesapla kullanabileceğiniz bir ödeme yöntemi yok.')).toBeVisible();
    await userEvent.keyboard('{F8}{F9}{Enter}');
    expect(srv.pays()).toHaveLength(0);
  });

  it('F-tuşu: yöntemin kısayolu (F5) yemek kartı için cihaz onayını bekler; adisyon yüklenmeden tetiklenmez', async () => {
    const srv = payServer();
    renderPos(srv.routes);
    await screen.findByRole('button', { name: /^Tost,/ });
    await userEvent.keyboard('{F5}');
    expect(srv.pays()).toHaveLength(0);
    await addItems(srv, ['Tost']);
    expect(screen.getByRole('button', { name: 'Nakit ile öde' })).toHaveAttribute('aria-keyshortcuts', 'F8');
    await userEvent.keyboard('{F5}');
    expect(srv.pays()).toHaveLength(0);
    await userEvent.click(await screen.findByRole('button', { name: /Cihazda onaylandı, kaydet/ }));
    await screen.findByRole('dialog', { name: 'Ödeme alındı' });
    expect(srv.pays()).toEqual([expect.objectContaining({ type: 'PAY', paymentMethodId: PM_MEAL, amount: 6000, externalCardConfirmed: true })]);
    expect(srv.pays()[0].mode).toBe('FULL');
  });

  it('kısmi nakitten sonra hızlı kart yalnız kalanı ister, cihaz yanıtından önce kapatmaz', async () => {
    const srv = payServer({ cardPending: true });
    renderPos(srv.routes);
    await addItems(srv, ['Tost', 'Çay']);
    await userEvent.keyboard('{F8}');
    const cash = await screen.findByRole('dialog', { name: 'Nakit ile ödeme' });
    await userEvent.type(within(cash).getByLabelText('Alınan nakit'), '50');
    await userEvent.click(within(cash).getByRole('button', { name: /₺50,00 al, kalanı bırak/ }));
    await waitFor(() => expect(cash).not.toBeInTheDocument());
    await userEvent.keyboard('{F9}');
    expect(await screen.findByRole('dialog', { name: 'Terminal bekleniyor' })).toBeInTheDocument();
    expect(srv.pays()).toHaveLength(2);
    expect(srv.pays()[1]).toMatchObject({ mode: 'FULL', paymentMethodId: PM_CARD, amount: 2500 });
    expect(srv.ticket).toMatchObject({ status: 'OPEN', paidTotal: 5000, pendingTotal: 2500, remaining: 0 });
    expect(screen.queryByRole('dialog', { name: 'Ödeme alındı' })).not.toBeInTheDocument();
  });

  it('confirmPayment açıksa hızlı ödeme "Emin misiniz?" sorar', async () => {
    const srv = payServer({ cfg: cfgOf({ confirmPayment: true }) });
    renderPos(srv.routes);
    await addItems(srv, ['Tost']);
    await userEvent.click(screen.getByRole('button', { name: /^Kredi kartı ile öde( |$)/ }));
    const dlg = await screen.findByRole('dialog', { name: 'Kredi kartı ile ödeme' });
    expect(within(dlg).getByText('Emin misiniz? Bu ödeme kayda geçer.')).toBeInTheDocument();
    expect(srv.pays()).toHaveLength(0);
  });

  it('kalan 0 ve otomatik kapanış kapalı: "Adisyonu kapat" CLOSE gönderir', async () => {
    const srv = payServer({ cfg: cfgOf({ autoCloseOnPaid: false }) });
    renderPos(srv.routes);
    await addItems(srv, ['Çay']);
    await userEvent.click(screen.getByRole('button', { name: /^Kredi kartı ile öde( |$)/ }));
    await waitFor(() => expect(srv.pays()).toHaveLength(1));
    const close = await screen.findByRole('button', { name: 'Adisyonu kapat' });
    await userEvent.click(close);
    await screen.findByRole('dialog', { name: 'Ödeme alındı' });
    expect(srv.cmds.at(-1)!.body).toMatchObject({ type: 'CLOSE' });
  });

  it('bekleyen marş varken F7 ve hızlı kart ödeme yerine marş seçeneklerini gösterir', async () => {
    const srv = payServer();
    srv.routes['GET /pos/kitchen/tickets/t1'] = {
      ticketId: 't1', lines: [], courseNames: [], courses: [{ number: 2, name: 'Tatlı', pending: 1, status: 'HELD' }],
      print: { pending: 1, printed: 0, failed: 0, failures: [] },
    };
    renderPos(srv.routes);
    await addItems(srv, ['Çay']);
    await screen.findByText(/Bekliyor 1 · Basıldı 0/);
    await userEvent.keyboard('{F7}');
    const dialog = await screen.findByRole('dialog', { name: 'Bekleyen marş var' });
    expect(within(dialog).getByText(/Tatlı için 1 kalem/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Vazgeç' }));
    await userEvent.click(await screen.findByRole('button', { name: /^Kredi kartı ile öde( |$)/ }));
    const again = await screen.findByRole('dialog', { name: 'Bekleyen marş var' });
    await userEvent.click(within(again).getByRole('button', { name: 'Gönder' }));
    await waitFor(() => expect(srv.cmds.at(-1)?.body).toMatchObject({ type: 'FIRE_COURSE', course: 2 }));
    expect(srv.pays()).toHaveLength(0);
  });

  it('kart yanıtı ve işlem sorgusu kaybolursa sonraki dokunuş yalnız önceki ödemeyi sorgular', async () => {
    const srv = payServer();
    const probes: string[] = [];
    let available = false;
    renderPos(srv.routes, f => async (input, init) => {
      const url = String(input);
      if (url.includes('/pos/ops/')) {
        const clientOpId = url.split('/').pop()!;
        probes.push(clientOpId);
        if (!available) return new Response(JSON.stringify({ clientOpId, applied: false }));
        return new Response(JSON.stringify({ clientOpId, applied: true, ticket: srv.ticket }));
      }
      const res = await f(input, init);
      if (url.endsWith('/commands') && JSON.parse(String(init?.body)).type === 'PAY') {
        return new Response('{}', { status: 504 });
      }
      return res;
    });
    await addItems(srv, ['Çay']);
    const card = () => screen.getByRole('button', { name: /^Kredi kartı ile öde( |$)/ });
    await userEvent.click(card());
    await screen.findByText(/Ödemenin sonucu bilinmiyor/);
    const attempts = srv.pays().length;
    expect(new Set(srv.pays().map(p => p.clientOpId)).size).toBe(1);
    await userEvent.click(card());
    await screen.findByText(/Önceki ödemenin sonucu bilinmiyor/);
    available = true;
    await userEvent.click(card());
    await waitFor(() => expect(probes.length).toBeGreaterThanOrEqual(3));
    expect(new Set(probes)).toEqual(new Set([srv.pays()[0].clientOpId]));
    expect(srv.pays()).toHaveLength(attempts);
    expect(srv.ticket.payments).toHaveLength(1);
  });

  it('aynı anda iki ödeme onayı tek işlem başlatır ve iptal edilen yönetici onayı pencereyi kilitlemez', async () => {
    let finish!: () => void;
    const submit = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
    render(<ThemeProvider theme={makeTheme('light')}>
      <PaymentDialog step={{ method: pkg.paymentMethods[0], amount: 1500, remaining: 1500, mode: 'FULL', tip: 0 }}
        onClose={() => undefined} onConfirm={submit} />
    </ThemeProvider>);
    const pay = screen.getByRole('button', { name: 'Ödemeyi al' });
    const form = pay.closest('form')!;
    act(() => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(pay).toBeDisabled();
    await act(async () => finish());
    expect(pay).toBeEnabled();
  });

  it('bağlantı hatasında PAY aynı clientOpId ile yeniden denenir ve tek uygulanır', async () => {
    const srv = payServer();
    let dropped = 0;
    renderPos(srv.routes, (f) =>
      (async (input: RequestInfo | URL, init?: RequestInit) => {
        const res = await f(input, init);
        if (String(input).endsWith('/commands') && init?.body && JSON.parse(String(init.body)).type === 'PAY' && dropped === 0) {
          dropped++;
          throw new TypeError('Failed to fetch');
        }
        return res;
      }) as typeof fetch,
    );
    await addItems(srv, ['Çay']);
    await userEvent.click(screen.getByRole('button', { name: /^Kredi kartı ile öde( |$)/ }));
    await screen.findByRole('dialog', { name: 'Ödeme alındı' });
    const pays = srv.cmds.filter((c) => c.body.type === 'PAY');
    expect(pays).toHaveLength(2);
    expect(pays[1].body.clientOpId).toBe(pays[0].body.clientOpId);
    expect(srv.ticket.payments).toHaveLength(1);
  });
});

describe('kapanmış adisyon', () => {
  it.each([[2500, 0], [1500, 500]])('iki nakitte ilk para üstü %i, son tahsilatta yalnız %i kuruş', (ilk, son) => {
    const nakit = (id: string, change: number) => ({
      id, name: 'Nakit', kind: 'CASH', amount: 2500, tendered: 2500 + change, change,
      status: 'SUCCESS', createdAt: '2026-01-01T12:00:00Z',
    });
    const ticket = { number: 1, total: 5000, paidTotal: 5000, remaining: 0, changeGiven: ilk + son,
      payments: [nakit('1', ilk), nakit('2', son), { ...nakit('3', 900), status: 'VOIDED' }] } as Ticket;
    render(<ThemeProvider theme={makeTheme('light')}><PaidScreen ticket={ticket} onNew={vi.fn()} /></ThemeProvider>);
    expect(screen.getByLabelText('Verilecek para üstü')).toHaveTextContent(son ? '₺5,00' : '₺0,00');
  });

  it('yalnız ikramla kapanınca tahsilat ve para üstü göstermez', () => {
    const ticket = { number: 1, total: 0, paidTotal: 0, treatTotal: 5000, payments: [] } as unknown as Ticket;
    render(<ThemeProvider theme={makeTheme('light')}><PaidScreen ticket={ticket} onNew={vi.fn()} onRefund={vi.fn()} /></ThemeProvider>);
    expect(screen.getByRole('dialog')).toHaveAccessibleName('İkramla kapatıldı');
    expect(screen.queryByLabelText('Verilecek para üstü')).toBeNull();
    expect(screen.queryByText('İade')).toBeNull();
  });

  it('önizlemede adisyon bulunamazsa ekrandaki eski tutarla iade başlatmaz', async () => {
    const srv = payServer();
    srv.routes['POST /pos/tickets/t1/refund-preview'] = () => reply(404, { message: 'Adisyon bulunamadı.' });
    renderPos(srv.routes);
    await addItems(srv, ['Çay']);
    await userEvent.click(screen.getByRole('button', { name: /^Kredi kartı ile öde( |$)/ }));
    const paid = await screen.findByRole('dialog', { name: 'Ödeme alındı' });
    await userEvent.click(within(paid).getByRole('button', { name: 'İade' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Adisyon #12: iade' }));
    await userEvent.click(dialog.getByRole('radio', { name: 'Müşteri iade etti' }));
    expect(await dialog.findByText(/İade tutarı doğrulanamadı/)).toBeVisible();
    expect(dialog.getByRole('button', { name: 'İade et' })).toBeDisabled();
    expect(srv.cmds.filter(c => c.body.type === 'REFUND')).toHaveLength(0);
  });

  it.each(['tutar', 'yöntem', 'bekleyen', 'bağlantı', 'servis payı', 'kalem hakkı', 'para birimi'])('iade onayı güncel adisyonla uyuşmazsa komut göndermez (%s)', async durum => {
    const srv = payServer();
    renderPos(srv.routes);
    await addItems(srv, ['Çay']);
    await userEvent.click(screen.getByRole('button', { name: /^Kredi kartı ile öde( |$)/ }));
    const paid = await screen.findByRole('dialog', { name: 'Ödeme alındı' });
    await userEvent.click(within(paid).getByRole('button', { name: 'İade' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Adisyon #12: iade' }));
    await userEvent.click(dialog.getByRole('radio', { name: 'Müşteri iade etti' }));
    // Ekrandaki tutarın gösterilmesi ile onay arasındaki değişikliği canlandır.
    srv.routes['GET /pos/tickets/t1'] = () => {
      const t = srv.ticket;
      if (t.status !== 'PAID') return t;
      if (durum === 'bağlantı') return reply(503, { message: 'Geçici kesinti' });
      if (durum === 'para birimi') return { ...t, currency: 'EUR' };
      if (durum === 'servis payı') return { ...t, refundableService: 100 };
      if (durum === 'kalem hakkı') return { ...t, lines: t.lines.map(l => ({ ...l, refundable: { quantity: 0, amount: 0, service: 0 } })) };
      if (durum === 'yöntem') return { ...t, payments: t.payments.map(p => ({ ...p, kind: 'CASH' })) };
      if (durum === 'bekleyen') return { ...t, refundAttempts: [{ id: 'p', seq: 1, amount: 500, status: 'PENDING' }] };
      return { ...t, version: t.version + 1, refundedTotal: 500, refundableTotal: 1000 };
    };
    await userEvent.click(await dialog.findByRole('button', { name: 'İade et · ₺15,00' }));
    await waitFor(() => {
      expect(srv.cmds.filter(c => c.body.type === 'REFUND')).toHaveLength(0);
      expect(dialog.getByText(durum === 'bağlantı' ? /Adisyon doğrulanamadı/ : /Adisyon (?:değişti veya bekleyen bir iade var|bu sırada değişti)\./)).toBeVisible();
    }, { timeout: 1500 });
  });

  it('"Ödeme alındı" ekranından iade: sebep zorunlu, REFUND tam iade ve stoğa geri alma ile gider', async () => {
    const srv = payServer();
    let refreshed = false;
    srv.routes['GET /pos/drawers/status'] = () => {
      if (srv.cmds.at(-1)?.body.type === 'REFUND') refreshed = true;
      return { open: true };
    };
    renderPos(srv.routes);
    await addItems(srv, ['Çay']);
    await userEvent.click(screen.getByRole('button', { name: /^Kredi kartı ile öde( |$)/ }));
    const paid = await screen.findByRole('dialog', { name: 'Ödeme alındı' });
    await userEvent.click(within(paid).getByRole('button', { name: 'İade' }));
    const dlg = await screen.findByRole('dialog', { name: 'Adisyon #12: iade' });
    expect(await within(dlg).findByRole('button', { name: 'İade et · ₺15,00' })).toBeInTheDocument();
    await userEvent.click(within(dlg).getByRole('radio', { name: 'Müşteri iade etti' }));
    await userEvent.click(await within(dlg).findByRole('button', { name: 'İade et · ₺15,00' }));
    await waitFor(() => expect(srv.cmds.at(-1)!.body).toMatchObject({ type: 'REFUND', reason: 'Müşteri iade etti', restock: true }));
    expect(srv.cmds.at(-1)!.body.lines).toBeUndefined();
    expect(await screen.findByText(/Adisyon #12: iade alındı/)).toHaveTextContent('₺15,00');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ödeme alındı' })).toBeNull());
    await waitFor(() => expect(refreshed).toBe(true));
  });

  it('iade sonrası masalara dönülse de iade sonucu görünür', async () => {
    const srv = payServer({ cfg: cfgOf({ tableSales: true, afterPayment: 'TABLES' }) });
    srv.routes['GET /pos/floor'] = { areas: [], quickTickets: [], settingsVersion: '1', serverNow: new Date().toISOString() };
    renderPos(srv.routes);
    await addItems(srv, ['Çay']);
    await userEvent.click(screen.getByRole('button', { name: /^Kredi kartı ile öde( |$)/ }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Ödeme alındı' })).getByRole('button', { name: 'İade' }));
    const dlg = await screen.findByRole('dialog', { name: 'Adisyon #12: iade' });
    await userEvent.click(within(dlg).getByRole('radio', { name: 'Müşteri iade etti' }));
    await userEvent.click(await within(dlg).findByRole('button', { name: 'İade et · ₺15,00' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Çay,/ })).toBeNull());
    expect(screen.getByText(/Adisyon #12: iade alındı/)).toHaveTextContent('₺15,00');
  });
});

describe('kart terminali bekleme', () => {
  it('10. sn "Kontrol et", 90. sn "Kapat (ödeme beklemede kalır)" ve "İptal et"; onay gelince kapanır', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    const pending: Ticket = {
      id: 't1', number: 12, status: 'OPEN', version: 3, orderType: 'TAKEAWAY', openedAt: '', openedByName: '', closedAt: null, closedByName: null, terminalName: null, businessDate: null, total: 6000, taxTotal: 0, paidTotal: 0, pendingTotal: 6000, remaining: 0, changeGiven: 0, itemCount: 1, customerLabel: null, hasSale: false, lines: [],
      payments: [{ id: 'p1', kind: 'CARD', name: 'Kredi kartı', amount: 6000, tip: 0, tendered: null, change: 0, status: 'PENDING', takenByName: 'A', createdAt: '' }],
    };
    const approved: Ticket = { ...pending, version: 4, status: 'PAID', paidTotal: 6000, pendingTotal: 0, payments: [{ ...pending.payments[0], status: 'SUCCESS', cardLast4: '4242' }] };
    const fake = fakeApi({ 'POST /pos/tickets/t1/payments/p1/check': { ticket: approved }, 'POST /pos/tickets/t1/payments/p1/cancel': { ticket: pending } });
    const api = createPosApi({ fetchImpl: fake.fetchImpl, getDeviceToken: () => 'ipt', getSessionToken: () => 'pss' });
    const onTicket = vi.fn();
    const onDone = vi.fn();
    const onClose = vi.fn();
    const { rerender } = render(
      <ThemeProvider theme={makeTheme('light')}>
        <TerminalWait api={api} ticket={pending} paymentId="p1" onTicket={onTicket} onDone={onDone} onClose={onClose} onRetry={() => undefined} onOther={() => undefined} />
      </ThemeProvider>,
    );
    expect(screen.getByRole('dialog', { name: 'Terminal bekleniyor' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Kontrol et' })).not.toBeInTheDocument();
    act(() => vi.advanceTimersByTime(9000));
    expect(screen.queryByRole('button', { name: 'Kontrol et' })).not.toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByRole('button', { name: 'Kontrol et' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Kapat (ödeme beklemede kalır)' })).not.toBeInTheDocument();
    act(() => vi.advanceTimersByTime(80_000));
    expect(screen.getByRole('button', { name: 'Kapat (ödeme beklemede kalır)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'İptal et' })).toBeInTheDocument();
    act(() => screen.getByRole('button', { name: 'Kapat (ödeme beklemede kalır)' }).click());
    expect(onClose).toHaveBeenCalled();

    vi.useRealTimers();
    act(() => screen.getByRole('button', { name: 'Kontrol et' }).click());
    await waitFor(() => expect(onTicket).toHaveBeenCalledWith(approved));
    expect(fake.find('POST', '/pos/tickets/t1/payments/p1/check')).toHaveLength(1);
    rerender(
      <ThemeProvider theme={makeTheme('light')}>
        <TerminalWait api={api} ticket={approved} paymentId="p1" onTicket={onTicket} onDone={onDone} onClose={onClose} onRetry={() => undefined} onOther={() => undefined} />
      </ThemeProvider>,
    );
    expect(onDone).toHaveBeenCalledWith(approved);
  });

  it('ret: hata metni, "Yeniden dene" ve "Başka yöntem"', () => {
    const failed = {
      id: 't1', number: 12, status: 'OPEN', version: 3, orderType: 'TAKEAWAY', openedAt: '', openedByName: '', closedAt: null, closedByName: null, terminalName: null, businessDate: null, total: 6000, taxTotal: 0, paidTotal: 0, changeGiven: 0, itemCount: 1, customerLabel: null, hasSale: false, lines: [],
      payments: [{ id: 'p1', kind: 'CARD', name: 'Kredi kartı', amount: 6000, tendered: null, change: 0, status: 'FAILED', failureMessage: 'Yetersiz bakiye', failureCode: '51', takenByName: 'A', createdAt: '' }],
    } as Ticket;
    const api = createPosApi({ fetchImpl: fakeApi({}).fetchImpl, getDeviceToken: () => null, getSessionToken: () => null });
    const onRetry = vi.fn();
    render(
      <ThemeProvider theme={makeTheme('light')}>
        <TerminalWait api={api} ticket={failed} paymentId="p1" onTicket={() => undefined} onDone={() => undefined} onClose={() => undefined} onRetry={onRetry} onOther={() => undefined} />
      </ThemeProvider>,
    );
    expect(screen.getByRole('dialog', { name: 'Ödeme geçmedi' })).toBeInTheDocument();
    expect(screen.getByText(/Yetersiz bakiye/)).toBeInTheDocument();
    act(() => screen.getByRole('button', { name: 'Yeniden dene' }).click());
    expect(onRetry).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Başka yöntem' })).toBeInTheDocument();
  });
});

describe('dokunmatik Böl', () => {
  it('iki kişi seçilince payı gösterir, onaya kadar kayıt açmaz, nakitte yalnız ilk payı alır', async () => {
    const srv = payServer();
    renderPos(srv.routes);
    await addItems(srv, ['Tost', 'Çay']);
    await userEvent.click(screen.getByRole('button', { name: 'Böl' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Kaç kişiye bölünsün?' }));
    await userEvent.click(dialog.getByRole('button', { name: '2 kişi' }));
    expect(dialog.getByRole('status')).toHaveTextContent('2 × ₺37,50');
    expect(srv.cmds.some(req => ['PAY', 'SET_SPLIT'].includes(req.body.type))).toBe(false);
    await userEvent.click(dialog.getByRole('button', { name: 'Böl' }));
    const ps = within(await payScreen());
    await ps.findByText(/Kişi 1\/2 · pay ₺37,50/);
    await userEvent.click(ps.getByRole('button', { name: 'Nakit ile öde' }));
    const confirm = within(await screen.findByRole('dialog', { name: 'Nakit ile ödeme' }));
    await userEvent.click(confirm.getByRole('button', { name: /Ödemeyi al/ }));
    await waitFor(() => expect(srv.ticket.remaining).toBe(3750));
    expect(srv.ticket.paidTotal).toBe(3750);
    expect(srv.pays()).toHaveLength(1);
  });

  it('kuruş farkını gösterir, elle sayı değiştirilebilir ve vazgeçince bölmez', async () => {
    const onSubmit = vi.fn();
    const onClose = vi.fn();
    render(<SplitCountDialog remaining={1000} onSubmit={onSubmit} onClose={onClose} />);
    await userEvent.click(screen.getByRole('button', { name: '3 kişi' }));
    expect(screen.getByRole('status')).toHaveTextContent('2 × ₺3,33 + 1 × ₺3,34');
    fireEvent.change(screen.getByLabelText('Kişi sayısı'), { target: { value: '5' } });
    expect(screen.getByRole('status')).toHaveTextContent('5 × ₺2,00');
    await userEvent.click(screen.getByRole('button', { name: 'Vazgeç' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('kuruştan küçük payları kısayoldan ve elle girişten engeller', async () => {
    const onSubmit = vi.fn();
    render(<SplitCountDialog remaining={2} onSubmit={onSubmit} onClose={vi.fn()} />);
    expect(screen.getByRole('button', { name: '2 kişi' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '3 kişi' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '4 kişi' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Kişi sayısı'), { target: { value: '3' } });
    await userEvent.click(screen.getByRole('button', { name: 'Böl' }));
    expect(screen.getByText('Her pay en az bir kuruş olmalı.')).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
