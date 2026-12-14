/** POS-6: yazdırma ayarları ve kural tablosu (Kardo'nun 14 anahtarı ↔ kural satırları, hazır setler, Y-13). */
import {
  applyPreset,
  DEFAULT_PRINT_SETTINGS,
  defaultRules,
  diffFromDefaults,
  effectivePrintSettings,
  effectiveRules,
  keysFromRules,
  normalizePrintSettings,
  normalizeRules,
  PrintSettingsError,
  targetsFor,
} from './print-settings';

describe('yazdırma ayarları', () => {
  it('yalnız değiştirilen anahtarlar saklanır; bilinmeyen anahtar ve yanlış tür hata', () => {
    expect(normalizePrintSettings({ printOnOrder: false, billCopies: 2, labelSize: '60x40', courseNames: [' Başlangıç ', 'Ana'] })).toEqual({ printOnOrder: false, billCopies: 2, labelSize: '60x40', courseNames: ['Başlangıç', 'Ana'] });
    expect(() => normalizePrintSettings({ nope: true })).toThrow(PrintSettingsError);
    expect(() => normalizePrintSettings({ printOnOrder: 'evet' })).toThrow(PrintSettingsError);
    expect(() => normalizePrintSettings({ billCopies: 9 })).toThrow(PrintSettingsError);
    expect(() => normalizePrintSettings({ callNumberMode: 'X' })).toThrow(PrintSettingsError);
    const v = effectivePrintSettings({ printOnOrder: false });
    expect(v.printOnOrder).toBe(false);
    expect(diffFromDefaults(v)).toEqual({ printOnOrder: false });
    expect(effectivePrintSettings('bozuk')).toEqual(DEFAULT_PRINT_SETTINGS);
  });

  it('varsayılan kurallar Kardo anahtarlarından: her olayın bir satırı, kapalı anahtar kapalı satır', () => {
    const rules = defaultRules(DEFAULT_PRINT_SETTINGS);
    expect(rules.map((r) => r.event)).toEqual(['ORDER', 'MOVE_TABLE', 'MERGE', 'VOID', 'CLOSE_TABLE', 'CLOSE_QUICK', 'DELIVERY_CONFIRM', 'TAKEAWAY', 'NEW_COVER', 'BILL']);
    expect(targetsFor(rules, 'ORDER', 'DINE_IN')).toHaveLength(1);
    expect(targetsFor(rules, 'CLOSE_TABLE', 'DINE_IN')).toHaveLength(0);
    expect(targetsFor(rules, 'NEW_COVER', 'DINE_IN')).toHaveLength(0);
    expect(targetsFor(rules, 'DELIVERY_CONFIRM', 'DELIVERY')).toHaveLength(1);
    expect(targetsFor(rules, 'DELIVERY_CONFIRM', 'QUICK')).toHaveLength(0);
    // Y-13: kuver ve gel-al satırları birer fiş üretir; kopya sayısı kadar.
    const on = defaultRules({ ...DEFAULT_PRINT_SETTINGS, printOnNewCover: true, printOnCloseTable: true, billCopies: 2, customerCopy: true });
    expect(targetsFor(on, 'NEW_COVER', 'DINE_IN')).toEqual([expect.objectContaining({ target: 'STATIONS', copies: 1 })]);
    expect(targetsFor(on, 'TAKEAWAY', 'TAKEAWAY')).toHaveLength(1);
    expect(targetsFor(on, 'TAKEAWAY', 'DINE_IN')).toHaveLength(0);
    expect(targetsFor(on, 'CLOSE_TABLE', 'DINE_IN')).toEqual([expect.objectContaining({ target: 'BILL_PRINTER', copies: 3 })]);
    expect(targetsFor(on, 'BILL', 'QUICK')[0].copies).toBe(2);
  });

  it('"hızlı satışta ürün yazdır" kapalı: hızlı satış siparişi mutfağa basılmaz', () => {
    const rules = defaultRules({ ...DEFAULT_PRINT_SETTINGS, quickSaleKitchen: false });
    expect(targetsFor(rules, 'ORDER', 'QUICK')).toHaveLength(0);
    expect(targetsFor(rules, 'ORDER', 'DINE_IN')).toHaveLength(1);
    expect(keysFromRules(rules, DEFAULT_PRINT_SETTINGS).quickSaleKitchen).toBe(false);
  });

  it('kural tablosu → anahtarlar tutarlı kalır; doğrulama', () => {
    const rules = normalizeRules([
      { event: 'ORDER', target: 'STATIONS' },
      { event: 'VOID', target: 'PRINTER', printerId: '00000000-0000-4000-8000-000000000001', copies: 2, channels: ['DINE_IN'] },
    ]);
    const keys = keysFromRules(rules, DEFAULT_PRINT_SETTINGS);
    expect(keys).toMatchObject({ printOnOrder: true, printOnVoid: true, printOnTableMove: false, printOnMerge: false });
    expect(() => normalizeRules([{ event: 'X', target: 'STATIONS' }])).toThrow(PrintSettingsError);
    expect(() => normalizeRules([{ event: 'VOID', target: 'PRINTER' }])).toThrow(/yazıcı/);
    expect(() => normalizeRules([{ event: 'VOID', target: 'STATIONS', copies: 6 }])).toThrow(/kopya/);
    expect(effectiveRules([], DEFAULT_PRINT_SETTINGS).custom).toBe(false);
    expect(effectiveRules(rules, DEFAULT_PRINT_SETTINGS)).toMatchObject({ custom: true, rules: [{ id: 'rule-1' }, { id: 'rule-2', copies: 2 }] });
  });

  it('hazır setler', () => {
    const cafe = applyPreset(DEFAULT_PRINT_SETTINGS, 'CAFE');
    expect(cafe).toMatchObject({ quickSaleKitchen: true, printOnCloseQuick: true, coursesEnabled: false });
    const rest = applyPreset(DEFAULT_PRINT_SETTINGS, 'RESTAURANT');
    expect(rest).toMatchObject({ coursesEnabled: true, printOnCloseTable: true, quickSaleKitchen: false });
    expect(targetsFor(defaultRules(rest), 'ORDER', 'QUICK')).toHaveLength(0);
    const pkg = applyPreset(DEFAULT_PRINT_SETTINGS, 'DELIVERY_KITCHEN');
    expect(targetsFor(defaultRules(pkg), 'CLOSE_QUICK', 'DELIVERY')[0].copies).toBe(2);
  });
});
