/**
 * POS-2 geriye dönük (d1c): satış ekranında çoklu barkod eşleşmesi seçim
 * listesi, ürün bağında gizlenen seçenek ve terminal profilinin "açık
 * kalsın" / "adet boyunca dağıt" varsayılanları.
 */
import { CacheProvider } from '@emotion/react';
import { ThemeProvider } from '@mui/material/styles';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import type { SaleItem, SalePackage, StaffSession, TerminalHome, Ticket, TicketLine } from '../../lib/pos';
import { lineTotal } from '../../lib/pos';
import { DEFAULT_SETTINGS, type PosSettingsValues, type TerminalSettings } from '../../lib/posFloor';
import { KEEP_OPEN_KEY } from '../../lib/posOptions';
import { POS_SESSION_KEY, POS_TERMINAL_KEY } from '../../lib/posTerminal';
import { freshEmotionCache } from '../../test/emotion';
import { type FakeRequest, fakeApi, reply, type Route } from '../../test/fakeApi';
import { makeTheme } from '../../theme';
import { barcodeCandidatesOf } from './BarcodeChoiceDialog';
import { idleHeld } from './hooks';
import { PosScreen } from './PosScreenPage';

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

const terminal = { id: 'term-1', name: 'Bar 1', branchName: 'Kadıköy', businessName: 'Deneme Kafe', timezone: 'Europe/Istanbul', currency: 'TRY' };
const session: StaffSession = { sessionToken: 'pss_ayse', expiresAt: new Date(Date.now() + 8 * 3600_000).toISOString(), staff: { membershipId: 'm-ayse', name: 'Deneme Kasiyeri', initials: 'AY' } };

const AMERICANO = '0c000000-0000-4000-8000-000000000001';
const MOCHA = '0c000000-0000-4000-8000-000000000002';
const CAY = '0c000000-0000-4000-8000-000000000003';

const boy = { id: 'g-boy', name: 'Boy', prompt: null, kind: 'PORTION' as const, minSelect: 1, maxSelect: 1, allowRepeat: false, options: [{ id: 'o-orta', name: 'Orta', priceDelta: 0, isDefault: true }, { id: 'o-buyuk', name: 'Büyük', priceDelta: 1500, isDefault: false }] };
const sut = { id: 'g-sut', name: 'Süt', prompt: null, kind: 'OPTION' as const, minSelect: 1, maxSelect: 1, allowRepeat: false, options: [{ id: 'o-inek', name: 'İnek', priceDelta: 0, isDefault: true }, { id: 'o-yulaf', name: 'Yulaf', priceDelta: 1000, isDefault: false }, { id: 'o-badem', name: 'Badem', priceDelta: 1200, isDefault: false }] };

const item = (o: Partial<SaleItem>): SaleItem => ({ id: CAY, categoryId: 'c1', name: 'Çay', code: null, barcode: null, price: 2000, taxRateBp: 1000, color: null, sortOrder: 0, kind: 'ITEM', groupIds: [], slots: [], ...o });
const pkg: SalePackage = {
  version: 'v1',
  terminal,
  categories: [{ id: 'c1', name: 'Kahveler', color: null, sortOrder: 0 }],
  items: [
    item({ id: AMERICANO, name: 'Americano', price: 8000, groupIds: ['g-boy'] }),
    item({ id: MOCHA, name: 'Mocha', price: 11000, sortOrder: 1, groupIds: ['g-boy', 'g-sut'] }),
    // Sütlü çayda yulaf gizli (ürün bağında gizleme).
    item({ id: CAY, name: 'Sütlü çay', price: 4000, sortOrder: 2, groupIds: ['g-sut'], hiddenOptions: { 'g-sut': ['o-yulaf'] } }),
  ],
  optionGroups: [boy, sut],
  notePresets: [],
  paymentMethods: [{ id: 'pm-1', kind: 'CASH', name: 'Nakit' }],
};

function cfg(over: Partial<PosSettingsValues> = {}): TerminalSettings {
  const settings = { ...DEFAULT_SETTINGS, tableSales: false, quickSales: true, startPage: 'QUICK' as const, ...over };
  return { role: 'CASHIER', roleLabel: 'Kasa', profile: { id: 'p-bar', name: 'Bar' }, bridge: null, settings, source: Object.fromEntries(Object.keys(settings).map((k) => [k, 'default'])) as TerminalSettings['source'], version: 'v' };
}

function server(settings: TerminalSettings = cfg(), requireChoice = false) {
  let ticket: Ticket | null = null;
  const commands: FakeRequest[] = [];
  const line = (it: SaleItem, name: string, unitPrice: number): TicketLine => ({
    id: `line-${commands.length}`, menuItemId: it.id, kind: 'ITEM', name, code: null, categoryName: null, unitPrice, quantity: 1, total: unitPrice, taxRateBp: 1000, addedByName: 'Deneme Kasiyeri', note: null, configKey: 'k', children: [], displayUnitPrice: unitPrice, displayTotal: unitPrice,
  });
  const home: TerminalHome = { terminal, staff: [{ membershipId: 'm-ayse', name: 'Deneme Kasiyeri', initials: 'AY', locked: false }], settings };
  const routes: Record<string, Route> = {
    'GET /pos/terminal': home,
    'GET /pos/session': { staff: session.staff, terminal },
    'GET /pos/terminal/settings': settings,
    'GET /pos/menu/terminal': pkg,
    'GET /pos/tickets': [],
    'POST /pos/tickets': () => {
      ticket = { id: 't1', number: 5, status: 'OPEN', version: 1, orderType: 'TAKEAWAY', openedAt: '2026-12-13T10:00:00.000Z', openedByName: 'Deneme Kasiyeri', closedAt: null, closedByName: null, terminalName: 'Bar 1', businessDate: '2026-12-13', total: 0, taxTotal: 0, paidTotal: 0, changeGiven: 0, itemCount: 0, customerLabel: null, hasSale: false, lines: [], payments: [] };
      return { ticket, duplicate: false };
    },
    'POST /pos/tickets/t1/commands': (req: FakeRequest) => {
      commands.push(req);
      const b = req.body;
      if (b.type === 'ADD_ITEM' && b.barcode === 'BOY-BUYUK-1' && !b.menuItemId) {
        return reply(400, {
          statusCode: 400,
          code: 'POS_BARCODE_AMBIGUOUS',
          message: 'Bu boy barkodu birden çok üründe; hangi ürün olduğunu seçin.',
          barcode: 'BOY-BUYUK-1',
          candidates: [
            { menuItemId: AMERICANO, name: 'Americano', portionName: 'Büyük', unitPrice: 9500 },
            { menuItemId: MOCHA, name: 'Mocha', portionName: 'Büyük', unitPrice: 12500 },
          ],
        });
      }
      if (requireChoice && b.menuItemId === MOCHA && !b.options) {
        return reply(400, { statusCode: 400, code: 'POS_OPTION_REQUIRED', message: 'Süt seçin.', menuItemId: MOCHA, portionPick: 'o-buyuk' });
      }
      const it = pkg.items.find((i) => i.id === b.menuItemId)!;
      const big = b.barcode === 'BOY-BUYUK-1';
      const price = it.price + (big ? 1500 : 0);
      const next = [...ticket!.lines, line(it, big ? `${it.name} (Büyük)` : it.name, price)];
      ticket = { ...ticket!, version: ticket!.version + 1, lines: next, total: next.reduce((a, l) => a + lineTotal(l.unitPrice, l.quantity), 0), itemCount: next.length };
      return { ticket, duplicate: false };
    },
  };
  return { routes, commands };
}

function renderPos(routes: Record<string, Route>) {
  localStorage.setItem(POS_TERMINAL_KEY, 'ipt_device');
  sessionStorage.setItem(POS_SESSION_KEY, JSON.stringify(session));
  const api = fakeApi(routes);
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => (String(input).endsWith('/pos/stream') ? new Response('{}', { status: 404 }) : api.fetchImpl(input, init))) as typeof fetch;
  render(
    <CacheProvider value={freshEmotionCache()}>
      <ThemeProvider theme={makeTheme('light')}>
        <PosScreen fetchImpl={fetchImpl} retryDelays={[5]} liveBackoffMs={[5, 5, 5]} />
      </ThemeProvider>
    </CacheProvider>,
  );
  return api;
}

// Okuyucu algısı tuşlar arasındaki süreye bakar. Varsayılan klavye benzetimi her tuştan sonra
// zamanlayıcı bekler; makine yüklüyken aralık okuyucu eşiğini aşar ve kod yarıda kesilir.
// Tuşları beklemesiz gönder.
const scan = (code: string) => userEvent.setup({ delay: null }).keyboard(`${code}{Enter}`);

describe('çoklu barkod eşleşmesi (D2-11)', () => {
  it('aday listesi açılır (ad, boy, fiyat); Enter ilk ürünü okutulan boyla ekler', async () => {
    const s = server();
    renderPos(s.routes);
    await screen.findByRole('button', { name: /^Americano,/ });
    await scan('BOY-BUYUK-1');
    const dialog = await screen.findByRole('dialog', { name: 'Hangi ürün?' });
    const list = within(dialog).getByRole('list', { name: 'Barkodun ürünleri' });
    const options = within(list).getAllByRole('button');
    expect(options.map((b) => b.getAttribute('aria-label'))).toEqual(['Americano (Büyük), ₺95,00', 'Mocha (Büyük), ₺125,00']);
    await waitFor(() => expect(options[0]).toHaveFocus());
    expect(idleHeld()).toBe(true);
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(s.commands).toHaveLength(2));
    expect(s.commands[1].body).toMatchObject({ type: 'ADD_ITEM', menuItemId: AMERICANO, barcode: 'BOY-BUYUK-1' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Hangi ürün?' })).not.toBeInTheDocument());
    expect(await screen.findByText('Americano (Büyük)')).toBeInTheDocument();
    await waitFor(() => expect(idleHeld()).toBe(false));
  });

  it('rakamla ya da dokunarak seçilir; Vazgeç komut göndermez', async () => {
    const s = server();
    renderPos(s.routes);
    await screen.findByRole('button', { name: /^Mocha,/ });
    await scan('BOY-BUYUK-1');
    let dialog = await screen.findByRole('dialog', { name: 'Hangi ürün?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Vazgeç' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Hangi ürün?' })).not.toBeInTheDocument());
    expect(s.commands).toHaveLength(1);
    await scan('BOY-BUYUK-1');
    dialog = await screen.findByRole('dialog', { name: 'Hangi ürün?' });
    await userEvent.keyboard('2');
    await waitFor(() => expect(s.commands).toHaveLength(3));
    expect(s.commands[2].body).toMatchObject({ menuItemId: MOCHA, barcode: 'BOY-BUYUK-1' });
  });

  it('adaydan sonra zorunlu seçim sorulursa okutulan boy korunur', async () => {
    const s = server(cfg(), true);
    renderPos(s.routes);
    await screen.findByRole('button', { name: /^Mocha,/ });
    await scan('BOY-BUYUK-1');
    const list = await screen.findByRole('dialog', { name: 'Hangi ürün?' });
    await userEvent.click(within(list).getByRole('button', { name: /^Mocha/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Mocha' });
    expect(within(dialog).getByRole('radio', { name: /Büyük/ })).toBeChecked();
    await userEvent.click(within(dialog).getByRole('radio', { name: /Badem/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: /^Ekle ·/ }));
    await waitFor(() => expect(s.commands[2]?.body.options).toEqual([expect.objectContaining({ optionId: 'o-buyuk' }), expect.objectContaining({ optionId: 'o-badem' })]));
  });

  it('açık fiyatlı adayda fiyat ve okutulan boy birlikte korunur', async () => {
    const s = server(cfg(), true);
    s.routes['GET /pos/menu/terminal'] = { ...pkg, items: pkg.items.map((i) => i.id === MOCHA ? { ...i, openPrice: true } : i) };
    renderPos(s.routes);
    await screen.findByRole('button', { name: /^Mocha,/ });
    await scan('BOY-BUYUK-1');
    const list = await screen.findByRole('dialog', { name: 'Hangi ürün?' });
    await userEvent.click(within(list).getByRole('button', { name: /^Mocha/ }));
    const price = await screen.findByRole('dialog', { name: 'Mocha: fiyat' });
    const input = within(price).getByLabelText('Birim fiyat');
    await userEvent.clear(input);
    await userEvent.type(input, '135,50');
    await userEvent.click(within(price).getByRole('button', { name: 'Adisyona ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Mocha' });
    expect(within(dialog).getByRole('radio', { name: /Büyük/ })).toBeChecked();
    await userEvent.click(within(dialog).getByRole('button', { name: /^Ekle ·/ }));
    await waitFor(() => expect(s.commands[2]?.body).toMatchObject({ unitPrice: 13550, options: expect.arrayContaining([expect.objectContaining({ optionId: 'o-buyuk' })]) }));
  });

  it('bozuk gövdede aday yoksa liste açılmaz', () => {
    expect(barcodeCandidatesOf(undefined)).toEqual([]);
    expect(barcodeCandidatesOf({ candidates: [{ name: 'x' }] })).toEqual([]);
    expect(barcodeCandidatesOf({ candidates: [{ menuItemId: 'a', name: 'A', portionName: 'B', unitPrice: 5 }] })).toHaveLength(1);
  });
});

describe('ürün bağında gizlenen seçenek (D2-6)', () => {
  it('sütlü çayda yulaf görünmez, mochada görünür', async () => {
    renderPos(server().routes);
    await userEvent.click(await screen.findByRole('button', { name: /^Sütlü çay,/ }));
    let dialog = await screen.findByRole('dialog', { name: 'Sütlü çay' });
    expect(within(dialog).queryByRole('radio', { name: /Yulaf/ })).not.toBeInTheDocument();
    expect(within(dialog).getByRole('radio', { name: /Badem/ })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await userEvent.click(await screen.findByRole('button', { name: /^Mocha,/ }));
    dialog = await screen.findByRole('dialog', { name: 'Mocha' });
    expect(within(dialog).getByRole('radio', { name: /Yulaf/ })).toBeInTheDocument();
  });
});

describe('terminal profili varsayılanı (D2b-1)', () => {
  it('profilde "açık kalsın" açıksa pencerede açık gelir; kasiyer kapatırsa bu terminalde kapalı kalır', async () => {
    renderPos(server(cfg({ keepChoiceOpen: true })).routes);
    await userEvent.click(await screen.findByRole('button', { name: /^Americano,/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Americano' });
    const keep = within(dialog).getByLabelText('Eklemeden sonra açık kalsın');
    expect(keep).toBeChecked();
    await userEvent.click(keep);
    expect(keep).not.toBeChecked();
    expect(localStorage.getItem(KEEP_OPEN_KEY)).toBe('0');
  });

  it('dağıtım açıkken çarpanla açılan pencerede eksik adet oluşmaz', async () => {
    renderPos(server(cfg({ splitOptionsPerUnit: true })).routes);
    const item = await screen.findByRole('button', { name: /^Mocha,/ });
    await userEvent.keyboard('3*');
    await userEvent.click(item);
    const dialog = await screen.findByRole('dialog', { name: 'Mocha' });
    expect(within(dialog).getAllByRole('tab')).toHaveLength(3);
  });

  it('salon profilinde (kapalı) kapalı gelir; "adet boyunca dağıt" profilde açıksa bayraksız üründe de adetler ayrı sorulur', async () => {
    renderPos(server(cfg({ keepChoiceOpen: false, splitOptionsPerUnit: true })).routes);
    await userEvent.click(await screen.findByRole('button', { name: /^Mocha,/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Mocha' });
    expect(within(dialog).getByLabelText('Eklemeden sonra açık kalsın')).not.toBeChecked();
    expect(within(dialog).queryByRole('tablist', { name: 'Adetler' })).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Adet artır' }));
    const tabs = await within(dialog).findByRole('tablist', { name: 'Adetler' });
    expect(within(tabs).getAllByRole('tab').map((t) => t.textContent)).toEqual(['1. adet', '2. adet']);
  });
});
