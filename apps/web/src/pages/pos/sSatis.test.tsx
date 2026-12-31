/**
 * s-satis: satış ekranı yetki düğmeleri, anlaşmalı şirket kodu, panelden kalan
 * adet, misafir menüsü araması, QR Excel açıklama sütunu ve derin kategori ağacı.
 */
import { CacheProvider } from '@emotion/react';
import { ThemeProvider } from '@mui/material/styles';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { matchesCatalogSearch } from '../../lib/posD1b';
import type { MenuAdmin, MenuCategory, MenuItem, Ticket } from '../../lib/pos';
import type { TerminalOps } from '../../lib/posTicketOps';
import { freshEmotionCache } from '../../test/emotion';
import { makeTheme } from '../../theme';
import { labelDefaults } from '../panel/pos/catalogBarcodes';
import { categoryPaths, parseRemaining, type StockOutBoard } from '../panel/pos/PosStockOutsPage';
import { mapProductHeaders, productImportRows } from '../panel/pos/productImport';
import { chainOf } from '../panel/sales-reports/ReportComparison';
import { guestFind } from './delivery/guestSearch';
import { menuSections, searchText } from './delivery/MobileMenu';
import { KitchenTools } from './kds/TerminalKitchen';
import { TicketMenuDialog } from './OpsMenus';
import { CorporateCode, corporateAmount, type CorporateLookup } from './payment/CorporateCode';
import type { PosApi } from './posApi';

afterEach(cleanup);

const wrap = (node: ReactNode) =>
  render(
    <CacheProvider value={freshEmotionCache()}>
      <ThemeProvider theme={makeTheme('light')}>{node}</ThemeProvider>
    </CacheProvider>,
  );

const can = (over: Partial<TerminalOps['can']> = {}): TerminalOps['can'] => ({
  treat: true, void: true, waste: true, discount: true, priceOverride: true, moveTable: true, mergeTable: true, moveLines: true, approve: false, ...over,
});
const ops = (c: TerminalOps['can']): TerminalOps => ({
  reasons: {}, discounts: [], policy: { serviceChargeType: 'NONE' } as TerminalOps['policy'], rules: [{ action: 'TICKET_CANCEL', threshold: 0 }], limit: null, can: c, mergeUndoMinutes: 30,
});
const ticket = { id: 't1', number: 4, lines: [{ id: 'l1' }], payments: [], paidTotal: 0, tableId: null, promotions: [], total: 1000 } as unknown as Ticket;

describe('(1) satış ekranında izne göre düğmeler', () => {
  const menu = (c: TerminalOps['can']) => {
    wrap(<TicketMenuDialog ticket={ticket} ops={ops(c)} tableSales={false} canAssignWaiter={false} canUseLoyalty={false} onPick={() => undefined} onClose={() => undefined} />);
    return within(screen.getByRole('menu', { name: 'Adisyon işlemleri' }));
  };

  it('adisyon iptali izni yoksa "Adisyonu iptal et" hiç görünmez (onay kuralı olsa da)', () => {
    expect(menu(can({ cancelTicket: false })).queryByRole('menuitem', { name: /Adisyonu iptal et/ })).toBeNull();
  });

  it('izin varsa görünür ve onay istemez; eski sunucuda (alan yok) kalem iptali yetkisine bakılır', () => {
    expect(menu(can({ cancelTicket: true, void: false })).getByRole('menuitem', { name: /Adisyonu iptal et/ })).not.toHaveTextContent('Onay iste');
    cleanup();
    expect(menu(can({ void: false })).getByRole('menuitem', { name: /Adisyonu iptal et/ })).toHaveTextContent('Onay iste');
  });

  it('yeniden yazdırma izni yoksa "Son fişi bas" görünmez', async () => {
    const api = { kitchenGet: vi.fn(async () => ({ printers: [] })), kitchenPost: vi.fn() } as unknown as PosApi;
    const props = { api, ticket: null, send: vi.fn(), disabled: false, open: true, toggle: () => undefined };
    wrap(<KitchenTools {...props} canReprint={false} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Yazıcıyı dene' })).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Son fişi bas' })).toBeNull();
    cleanup();
    wrap(<KitchenTools {...props} />);
    expect(await screen.findByRole('button', { name: 'Son fişi bas' })).toBeInTheDocument();
  });
});

describe('(2) anlaşmalı şirket çalışan kodu', () => {
  const found: CorporateLookup = {
    usable: true, problem: null, partyId: 'p1', company: { id: 'c1', title: 'Acme' }, employee: { id: 'e1', fullName: 'Ayşe Kaya' },
    employeeRemaining: 50_000, companyRemaining: 900_000, mealsToday: 0, dailyMealLimit: 1, companyShare: 6_000, employeeShare: 4_000, withinLimits: true,
  };

  it('şirket payı ödeme tutarından azsa yalnız şirket payı yazılır', () => {
    expect(corporateAmount(found, 10_000)).toBe(6_000);
    expect(corporateAmount({ ...found, companyShare: null }, 10_000)).toBe(10_000);
    expect(corporateAmount({ ...found, companyShare: 20_000 }, 10_000)).toBe(10_000);
  });

  it('avro adisyonunda şirket payı ve çalışandan alınacak tutar aynı birimde görünür', async () => {
    const corporateLookup = vi.fn(async () => found);
    wrap(<CorporateCode currency="EUR" api={{ corporateLookup } as unknown as PosApi} ticketId="t1" amount={10_000} onPay={vi.fn()} />);
    await userEvent.type(screen.getByLabelText('Anlaşmalı şirket çalışan kodu'), 'AC-1001{Enter}');
    expect(await screen.findByText(/Şirket payı €60,00; kalan €40,00/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Şirkete yaz · €60,00' })).toBeEnabled();
  });

  it('kod sorgulanır (gövdede), çalışan ve şirket görünür, "Şirkete yaz" kod ve payla gönderir; limit aşımı yetkili onayıyla', async () => {
    const corporateLookup = vi.fn(async () => found);
    const onPay = vi.fn(async (_r: CorporateLookup, _c: string, _a: number, override: boolean) => {
      if (!override) {
        const { ApiError } = await import('../../api/client');
        throw new ApiError(422, 'Aşılıyor: kişi aylık limiti.', 'CORPORATE_LIMIT', { approvable: true });
      }
    });
    wrap(<CorporateCode api={{ corporateLookup } as unknown as PosApi} ticketId="t1" amount={10_000} onPay={onPay} />);
    await userEvent.type(screen.getByLabelText('Anlaşmalı şirket çalışan kodu'), 'AC-1001{Enter}');
    expect(corporateLookup).toHaveBeenCalledWith({ code: 'AC-1001', ticketId: 't1', amount: 10_000 });
    expect(await screen.findByText('Ayşe Kaya · Acme')).toBeInTheDocument();
    expect(screen.getByText(/kalan ₺40,00 çalışandan/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Şirkete yaz/ }));
    expect(onPay).toHaveBeenLastCalledWith(found, 'AC-1001', 6_000, false);
    await userEvent.click(await screen.findByRole('button', { name: 'Yetkili onayıyla yaz' }));
    expect(onPay).toHaveBeenLastCalledWith(found, 'AC-1001', 6_000, true);
  });

  it('kod değişince geciken sorgu önceki çalışanı yeni kodla ödemeye açmaz', async () => {
    let finish!: (value: CorporateLookup) => void;
    const pending = new Promise<CorporateLookup>(resolve => { finish = resolve; });
    const corporateLookup = vi.fn().mockReturnValueOnce(pending).mockResolvedValue({
      ...found, employee: { id: 'e2', fullName: 'Can Ak' }, companyShare: 2000,
    });
    const onPay = vi.fn();
    wrap(<CorporateCode api={{ corporateLookup } as unknown as PosApi} amount={10_000} onPay={onPay} />);
    const input = screen.getByLabelText('Anlaşmalı şirket çalışan kodu');
    await userEvent.type(input, 'AC-1{Enter}');
    await userEvent.clear(input);
    await userEvent.type(input, 'AC-2');
    await act(async () => { finish(found); });
    expect(screen.queryByText(/Ayşe Kaya/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Şirkete yaz/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Sorgula' }));
    await userEvent.click(await screen.findByRole('button', { name: /Şirkete yaz/ }));
    expect(onPay).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ employee: { id: 'e2', fullName: 'Can Ak' } }), 'AC-2', 2000, false);
  });

  it('geciken eski hata yeni sorgunun kilidini açmaz ve çift dokunuş tek ödeme gönderir', async () => {
    let fail!: (reason: Error) => void;
    let finish!: (value: CorporateLookup) => void;
    const first = new Promise<CorporateLookup>((_, reject) => { fail = reject; });
    const second = new Promise<CorporateLookup>(resolve => { finish = resolve; });
    const corporateLookup = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second);
    const onPay = vi.fn();
    wrap(<CorporateCode api={{ corporateLookup } as unknown as PosApi} amount={10_000} onPay={onPay} />);
    const input = screen.getByLabelText('Anlaşmalı şirket çalışan kodu');
    await userEvent.type(input, 'AC-1{Enter}');
    await userEvent.clear(input);
    await userEvent.type(input, 'AC-2{Enter}');
    expect(corporateLookup).toHaveBeenCalledTimes(2);
    await act(async () => { fail(new Error('Gecikmiş hata')); });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Sorgula' })).toBeDisabled();
    await act(async () => { finish(found); });
    const pay = screen.getByRole('button', { name: /Şirkete yaz/ });
    await act(async () => { pay.click(); pay.click(); });
    expect(onPay).toHaveBeenCalledExactlyOnceWith(found, 'AC-2', 6000, false);
  });

  it('kullanım izni yoksa sebep eksik dönse de şirkete yazmaz', async () => {
    const corporateLookup = vi.fn(async () => ({ ...found, usable: false }));
    wrap(<CorporateCode api={{ corporateLookup } as unknown as PosApi} amount={10_000} onPay={vi.fn()} />);
    await userEvent.type(screen.getByLabelText('Anlaşmalı şirket çalışan kodu'), 'AC-1{Enter}');
    expect(screen.queryByRole('button', { name: /Şirkete yaz/ })).toBeNull();
    expect(screen.getByRole('alert')).toBeVisible();
  });

  it('kullanılamayan kodda yazma düğmesi yok, sebep görünür', async () => {
    const corporateLookup = vi.fn(async () => ({ ...found, usable: false, problem: { code: 'CORPORATE_CONTRACT_ENDED', message: 'Sözleşme bitmiş.' } }));
    wrap(<CorporateCode api={{ corporateLookup } as unknown as PosApi} amount={10_000} onPay={vi.fn()} />);
    await userEvent.type(screen.getByLabelText('Anlaşmalı şirket çalışan kodu'), 'AC-1{Enter}');
    expect(await screen.findByText('Sözleşme bitmiş.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Şirkete yaz/ })).toBeNull();
  });
});

describe('(3) panelden kalan adet', () => {
  it('boş: hemen tükendi; virgüllü kesir yalnız kilogramda; sınır ve hatalı metin', () => {
    expect(parseRemaining('', false)).toEqual({ value: null, error: null });
    expect(parseRemaining(' 12 ', false)).toEqual({ value: 12, error: null });
    expect(parseRemaining('0', false)).toEqual({ value: 0, error: null });
    expect(parseRemaining('1,5', true)).toEqual({ value: 1.5, error: null });
    expect(parseRemaining('1,5', false).error).toMatch(/kilogram/);
    expect(parseRemaining('-2', false).error).toBeTruthy();
    expect(parseRemaining('on', false).error).toBeTruthy();
    expect(parseRemaining('100000', false).error).toMatch(/99\.999/);
  });
});

describe('(4) misafir menüsü araması çeviriyle', () => {
  const items = [
    { id: 'a', name: 'Mercimek çorbası', names: { en: 'Lentil soup' }, category: 'Çorbalar', categoryNames: { en: 'Soups' }, categoryPath: ['Yemekler', 'Çorbalar'], categoryPathNames: [{ en: 'Dishes' }, { en: 'Soups' }] },
    { id: 'b', name: 'Künefe', category: 'Tatlılar', categoryPath: ['Tatlılar'] },
  ];
  const find = (q: string, lang: string) => menuSections(guestFind(items, (i) => searchText(i, lang), () => '', q).items).flatMap((s) => s.items.map((i) => i.id));

  it('seçilen dilde ürün, kategori ve üst kategori adıyla; Türkçe adla da bulunur', () => {
    expect(find('lentil', 'en')).toEqual(['a']);
    expect(find('soups', 'en')).toEqual(['a']);
    expect(find('dishes', 'en')).toEqual(['a']);
    expect(find('mercimek', 'en')).toEqual(['a']);
    expect(find('yemekler', 'en')).toEqual(['a']);
    expect(find('künefe', 'en')).toEqual(['b']);
    // Türkçe menüde başka dilin çevirisi aramaya karışmaz.
    expect(find('lentil', 'tr')).toEqual([]);
  });
});

describe('(5) QR menü Excel içe aktarma: açıklama sütunu', () => {
  it('"Açıklama" başlığı eşlenir ve satıra taşınır', () => {
    const table = [
      ['Kategori', 'Ürün', 'Fiyat (TL)', 'Açıklama'],
      ['Kahveler', 'Americano', '75,50', 'Espresso ve sıcak su'],
      ['Kahveler', 'Latte', 90, null],
    ];
    const m = mapProductHeaders(table[0]);
    expect(m.description).toBe(3);
    expect(productImportRows(table, m)).toEqual([
      expect.objectContaining({ row: 2, name: 'Americano', description: 'Espresso ve sıcak su' }),
      expect.objectContaining({ row: 3, name: 'Latte', description: null }),
    ]);
    expect(mapProductHeaders(['Ürün', 'Fiyat', 'Kategori', 'Ürün açıklaması']).description).toBe(3);
  });
});

describe('(7) derin kategori ağacı (parentId kök sayılmaz)', () => {
  // İçecekler › Sıcak › Kahve › Filtre
  const cats = [
    { id: 'ic', name: 'İçecekler', parentId: null },
    { id: 'si', name: 'Sıcak', parentId: 'ic' },
    { id: 'ka', name: 'Kahve', parentId: 'si' },
    { id: 'fi', name: 'Filtre', parentId: 'ka' },
  ];

  it('tükenenler panosu tam yolu yazar', () => {
    expect(categoryPaths(cats as StockOutBoard['categories']).get('fi')).toBe('İçecekler / Sıcak / Kahve / Filtre');
  });

  it('satış ekranı araması bütün üst kategori adlarına genişler', () => {
    const item = { name: 'V60', code: null, barcode: null, barcodes: [], menuCategoryId: 'fi' } as unknown as MenuItem;
    expect(matchesCatalogSearch(item, 'içecek', cats as MenuCategory[])).toBe(true);
    expect(matchesCatalogSearch(item, 'sıcak', cats as MenuCategory[])).toBe(true);
    expect(matchesCatalogSearch(item, 'tatlı', cats as MenuCategory[])).toBe(false);
  });

  it('etiket basımı en yakın tanımlı üst kategoriden devralınır', () => {
    const menu = {
      categories: [{ ...cats[0], printLabel: true }, { ...cats[1] }, { ...cats[2], printLabel: false }, { ...cats[3] }, { id: 'x', name: 'X', parentId: null }],
      items: [
        { id: 'derin', menuCategoryId: 'fi' },
        { id: 'orta', menuCategoryId: 'si' },
        { id: 'yok', menuCategoryId: 'x' },
      ],
    } as unknown as MenuAdmin;
    // "Kahve" kendi ayarında kapalı: altındaki "Filtre" kapalıdan devralır; "Sıcak" kökten açık.
    expect(labelDefaults(menu).map((i) => i.id)).toEqual(['orta']);
  });

  it('satış raporu kategori seçiminde grup başlığı kök kategoridir', () => {
    const parent = new Map<string, string | null>([['Filtre', 'Kahve'], ['Kahve', 'Sıcak'], ['Sıcak', 'İçecekler'], ['İçecekler', null]]);
    expect(chainOf(parent, 'Filtre')).toEqual(['İçecekler', 'Sıcak', 'Kahve']);
    expect(chainOf(parent, 'İçecekler')).toEqual([]);
    expect(chainOf(new Map([['a', 'b'], ['b', 'a']]), 'a')).toEqual(['b']);
  });
});
