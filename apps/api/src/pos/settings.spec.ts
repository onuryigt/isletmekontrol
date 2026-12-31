import { colorFor, minutesOpen, tableState } from './floor';
import { canSell, canTakePayment, closedPayButtons, DEFAULT_OFFLINE, DEFAULT_SETTINGS, effectiveSettings, normalizeColorRules, normalizePartial, normalizePayButtons, payButtonsAt, readOffline, SettingsError } from './settings';

describe('POS-3 ayar kalıtımı', () => {
  it('varsayılan → işletme → profil → terminal; her anahtarın kaynağı', () => {
    const { values, source } = effectiveSettings({
      business: { autoLockSec: 60, multiTicket: true },
      profile: { startPage: 'QUICK', autoLockSec: 30 },
      terminal: { autoLockSec: 0 },
    });
    expect(values.autoLockSec).toBe(0);
    expect(source.autoLockSec).toBe('terminal');
    expect(values.multiTicket).toBe(true);
    expect(source.multiTicket).toBe('business');
    expect(values.startPage).toBe('QUICK');
    expect(source.startPage).toBe('profile');
    expect(values.afterOrder).toBe(DEFAULT_SETTINGS.afterOrder);
    expect(source.afterOrder).toBe('default');
  });

  it('POS-1 hareketsizlik kilidi (5 dk) varsayılandır', () => {
    expect(effectiveSettings({}).values.autoLockSec).toBe(300);
  });

  it('aynı profilde ödeme, ekran klavyesi ve ürün seçenekleri birlikte uygulanır', () => {
    const profile = { confirmPayment: false, afterPayment: 'PIN', onScreenKeyboard: true, keepChoiceOpen: true, splitOptionsPerUnit: true };
    const { values, source } = effectiveSettings({ profile });
    expect(values).toMatchObject(profile);
    expect(source).toMatchObject(Object.fromEntries(Object.keys(profile).map((key) => [key, 'profile'])));
  });

  it('tutarlılık: iki satış biçimi birden kapanamaz, açılış sayfası açık olana düşer, zorunlu kişi sayısı sorulur', () => {
    expect(effectiveSettings({ business: { tableSales: false, quickSales: false } }).values).toMatchObject({ quickSales: true, startPage: 'QUICK' });
    expect(effectiveSettings({ business: { quickSales: false, startPage: 'QUICK' } }).values.startPage).toBe('TABLES');
    expect(effectiveSettings({ profile: { askGuestCount: false, guestCountRequired: true } }).values.askGuestCount).toBe(true);
  });

  it('bozuk saklı katman sessizce atlanır', () => {
    expect(effectiveSettings({ business: { autoLockSec: 5, layout: 'XX', eski: 1 } }).values).toMatchObject({ autoLockSec: 300, layout: 'AUTO' });
  });

  it('kısmi ayar doğrulaması', () => {
    expect(normalizePartial({ autoLockSec: 10, multiTicket: null })).toEqual({ autoLockSec: 10 });
    expect(() => normalizePartial({ autoLockSec: 5 })).toThrow(SettingsError);
    expect(() => normalizePartial({ autoLockSec: 4000 })).toThrow(SettingsError);
    expect(() => normalizePartial({ startPage: 'X' })).toThrow(SettingsError);
    expect(() => normalizePartial({ bilinmeyen: true })).toThrow('Bilinmeyen ayar');
    expect(() => normalizePartial({ multiTicket: 'evet' })).toThrow(SettingsError);
  });

  it('renk kuralları sıralanır, tekrar ve bozuk renk reddedilir', () => {
    expect(normalizeColorRules([{ minutes: 60, color: '#d14343' }, { minutes: 30, color: '#E6A700' }])).toEqual([
      { minutes: 30, color: '#E6A700' },
      { minutes: 60, color: '#D14343' },
    ]);
    expect(() => normalizeColorRules([{ minutes: 30, color: '#fff' }])).toThrow(SettingsError);
    expect(() => normalizeColorRules([{ minutes: 30, color: '#FFFFFF' }, { minutes: 30, color: '#000000' }])).toThrow(SettingsError);
    expect(() => normalizeColorRules([{ minutes: -1, color: '#FFFFFF' }])).toThrow(SettingsError);
  });

  it('roller: sipariş terminali ödeme alamaz; ekran rolleri satış yapamaz', () => {
    expect(canTakePayment('CASHIER')).toBe(true);
    expect(canTakePayment('ORDER')).toBe(false);
    expect(canSell('ORDER')).toBe(true);
    expect(canSell('KDS')).toBe(false);
    expect(canSell('CUSTOMER_DISPLAY')).toBe(false);
  });
});

describe('POS-3 masa durumu ve renk eşiği', () => {
  const rules = [
    { minutes: 30, color: '#E6A700' },
    { minutes: 60, color: '#D14343' },
  ];
  it('30/60 dk eşikleri', () => {
    expect(colorFor(0, rules)).toBeNull();
    expect(colorFor(29, rules)).toBeNull();
    expect(colorFor(30, rules)).toBe('#E6A700');
    expect(colorFor(59, rules)).toBe('#E6A700');
    expect(colorFor(60, rules)).toBe('#D14343');
    expect(colorFor(600, rules)).toBe('#D14343');
    expect(colorFor(0, [{ minutes: 0, color: '#00AA00' }])).toBe('#00AA00');
    expect(colorFor(45, [...rules].reverse())).toBe('#E6A700');
    expect(colorFor(45, [])).toBeNull();
  });

  it('geçen süre en eski adisyondan', () => {
    const now = Date.parse('2026-12-13T12:00:00Z');
    expect(minutesOpen([], now)).toBeNull();
    expect(minutesOpen([{ openedAt: '2026-12-13T11:29:30Z' }, { openedAt: '2026-12-13T11:50:00Z' }], now)).toBe(30);
  });

  it('altı durum; çoklu adisyonda en ileri durum', () => {
    const t = (o: Partial<{ itemCount: number; billRequestedAt: string | null; payingAt: string | null }>) => ({ openedAt: '2026-12-13T10:00:00Z', itemCount: 0, billRequestedAt: null, payingAt: null, ...o });
    expect(tableState([], null)).toBe('EMPTY');
    expect(tableState([], '2026-12-13T10:00:00Z')).toBe('DIRTY');
    expect(tableState([t({})], null)).toBe('WAITING');
    expect(tableState([t({ itemCount: 2 })], null)).toBe('OPEN');
    expect(tableState([t({ itemCount: 2 }), t({ billRequestedAt: 'x' })], null)).toBe('BILL');
    expect(tableState([t({ billRequestedAt: 'x' }), t({ payingAt: 'x' })], null)).toBe('PAYING');
  });
});

describe('hazır açılış tutarları', () => {
  it('en çok 6 tutar; sıralı ve tekil döner, boş katman üsttekini alır', () => {
    expect(DEFAULT_SETTINGS.openingPresets).toEqual([]);
    expect(normalizePartial({ openingPresets: [100000, 0, 50000, 50000] })).toEqual({ openingPresets: [0, 50000, 100000] });
    for (const bad of [[1, 2, 3, 4, 5, 6, 7], [-1], [1.5], ['100'], [2_000_000_001], 100, {}]) expect(() => normalizePartial({ openingPresets: bad })).toThrow(SettingsError);
    const of = (terminal?: unknown) => effectiveSettings({ business: { openingPresets: [50000] }, terminal }).values.openingPresets;
    expect([of(), of({ openingPresets: [70000] }), of({ openingPresets: [] }), of({ openingPresets: 'bozuk' })]).toEqual([[50000], [70000], [], [50000]]);
  });
});

describe('POS-10a çevrimdışı ayarı', () => {
  it('eksik ya da geçersiz alan varsayılanı alır', () => {
    expect(readOffline(null)).toEqual(DEFAULT_OFFLINE);
    expect(readOffline({ enabled: false, maxMinutes: 60 })).toEqual({ enabled: false, maxMinutes: 60, allowCash: true, cardLater: false, kitchenOnSync: 'ASK', moveTable: false, allowOps: false });
    expect(readOffline({ cardLater: true, kitchenOnSync: 'AUTO' })).toMatchObject({ cardLater: true, kitchenOnSync: 'AUTO' });
    expect(readOffline({ kitchenOnSync: 'BAZEN' }).kitchenOnSync).toBe('ASK');
    expect(readOffline({ maxMinutes: 10, allowCash: 'evet' })).toEqual(DEFAULT_OFFLINE);
    expect(readOffline({ maxMinutes: 721 }).maxMinutes).toBe(240);
    expect(readOffline({ maxMinutes: 720 }).maxMinutes).toBe(720);
    expect(readOffline([1, 2])).toEqual(DEFAULT_OFFLINE);
  });
});

describe('hazır nakit tutarıyla ödeme', () => {
  it('kapalı başlar; kasa ve profilde de açılabilir, açık/kapalı dışında değer almaz', () => {
    expect(effectiveSettings({}).values.cashQuickPay).toBe(false);
    expect(effectiveSettings({ business: { cashQuickPay: true }, terminal: { cashQuickPay: false } }).values.cashQuickPay).toBe(false);
    expect(effectiveSettings({ profile: { cashQuickPay: true } }).values.cashQuickPay).toBe(true);
    expect(() => normalizePartial({ cashQuickPay: 'evet' })).toThrow(SettingsError);
  });
});

describe('ödeme düğmesinin görünümü', () => {
  const T = '1b000000-0000-4000-8000-000000000001', R = '1b000000-0000-4000-8000-000000000002';
  const button = { name: 'Nakit', steps: [{ type: 'PAY', paymentMethodId: T }] };

  it('renk, geniş boy, cihaz ve rol isteğe bağlıdır; boş seçim ve bilinmeyen alan kayda geçmez', () => {
    expect(normalizePayButtons([{ ...button, color: '#1e7a46', wide: true, terminalIds: [T, T.toUpperCase()], roleIds: [R], x: 1 }]))
      .toEqual([{ ...button, color: '#1E7A46', wide: true, terminalIds: [T], roleIds: [R] }]);
    expect(normalizePayButtons([{ ...button, color: null, wide: false, terminalIds: [], roleIds: null }])).toEqual([button]);
  });

  it('satış ekranında da gösterme işareti yalnız açıkken saklanır ve kasaya iner', () => {
    const [shown] = normalizePayButtons([{ ...button, onTicket: true }]);
    expect(shown).toEqual({ ...button, onTicket: true });
    expect(payButtonsAt([shown], T)).toEqual([shown]);
    expect(normalizePayButtons([{ ...button, onTicket: false }])).toEqual([button]);
  });

  it.each([{ color: 'red' }, { color: '#12' }, { wide: 1 }, { onTicket: 'evet' }, { terminalIds: ['x'] }, { roleIds: 'x' }, { roleIds: Array(51).fill(R) }])('%j reddedilir', (over) => {
    expect(() => normalizePayButtons([{ ...button, ...over }])).toThrow(SettingsError);
  });

  it('düğme yalnız seçilen kasada ve rolde görünür; hesap sahibi rolden bağımsız görür', () => {
    const buttons = normalizePayButtons([button, { ...button, name: 'Bar', terminalIds: [T] }, { ...button, name: 'Müdür', roleIds: [R] }]);
    expect(payButtonsAt(buttons, T).map((b) => b.name)).toEqual(['Nakit', 'Bar', 'Müdür']);
    expect(payButtonsAt(buttons, R).map((b) => b.name)).toEqual(['Nakit', 'Müdür']);
    expect(payButtonsAt(buttons, T)[1]).not.toHaveProperty('terminalIds');
    expect(closedPayButtons(buttons, { isOwner: false, roleId: T })).toEqual(['Müdür']);
    expect(closedPayButtons(buttons, { isOwner: false, roleId: R })).toEqual([]);
    expect(closedPayButtons(buttons, { isOwner: true, roleId: T })).toEqual([]);
  });
});
