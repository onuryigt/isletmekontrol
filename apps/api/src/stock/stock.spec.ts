import type { Tx } from '../db/prisma.service';
import { ensureUnits } from './stock-common';
import {
  convertQuantity,
  convertUnitPrice,
  crossedBelowCritical,
  dec,
  DEFAULT_UNITS,
  formatQty,
  isCritical,
  MOVEMENT_TYPES,
  nextProductCode,
  normalizeBarcode,
  normalizeCode,
  parseNumberCell,
  parsePriceCell,
  parseQuantityCell,
  parseTypeCell,
  ratioExample,
  signFits,
  splitBarcodes,
  UnitMismatchError,
  valueOf,
} from './stock';

const unit = (key: string) => {
  const u = DEFAULT_UNITS.find((d) => d.key === key)!;
  return { family: u.family, ratio: u.ratio, abbreviation: u.abbreviation };
};

describe('stok birimleri', () => {
  it('on iki hazır birim gelir; her ailenin temel birimi 1 oranındadır', () => {
    expect(DEFAULT_UNITS).toHaveLength(12);
    expect(new Set(DEFAULT_UNITS.map((u) => u.key)).size).toBe(12);
    for (const family of ['WEIGHT', 'VOLUME', 'LENGTH', 'PIECE']) {
      expect(DEFAULT_UNITS.filter((u) => u.family === family && u.ratio === 1)).toHaveLength(1);
    }
  });

  it('A·P-58/45 ve /51 miligramı grama, milimetreyi santimetreye çevirir', () => {
    expect(convertQuantity(1000, unit('MG'), unit('G')).toString()).toBe('1');
    expect(convertQuantity(10, unit('MM'), unit('CM')).toString()).toBe('1');
    expect(ratioExample(unit('MG'))).toBe('1 mg = 0,001 g');
    expect(ratioExample(unit('MM'))).toBe('1 mm = 0,1 cm');
  });

  it('özel birim adı ve kısaltması çakışırsa yalnız o hesaptaki hazır birimi atlar', async () => {
    const defaults = DEFAULT_UNITS.slice(0, 10).map(u => ({ ...u, systemKey: u.key }));
    const existing = [...defaults, { name: ' MİLİGRAM ', abbreviation: 'özel' }, { name: 'Başka', abbreviation: 'MM' }];
    const findMany = jest.fn().mockResolvedValueOnce(existing).mockResolvedValueOnce(defaults);
    const createMany = jest.fn();
    const tx = { stockUnit: { findMany, createMany } } as unknown as Tx;
    await ensureUnits(tx, 'ilk');
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { accountId: 'ilk', archivedAt: null } }));
    expect(createMany).not.toHaveBeenCalled();
    await ensureUnits(tx, 'ikinci');
    expect(createMany.mock.calls[0][0].data).toEqual([
      expect.objectContaining({ systemKey: 'MG', accountId: 'ikinci', ratio: 0.001 }),
      expect.objectContaining({ systemKey: 'MM', accountId: 'ikinci', ratio: 0.1 }),
    ]);
  });

  it('miktarı aynı aile içinde çevirir ve 4 haneye yuvarlar', () => {
    expect(convertQuantity(250, unit('G'), unit('KG')).toString()).toBe('0.25');
    expect(convertQuantity('1.5', unit('KG'), unit('G')).toString()).toBe('1500');
    expect(convertQuantity(2, unit('DOZEN'), unit('PIECE')).toString()).toBe('24');
    expect(convertQuantity(33, unit('CL'), unit('L')).toString()).toBe('0.33');
    expect(convertQuantity(1, unit('G'), unit('KG')).toString()).toBe('0.001');
    // 4 haneden küçük kalan miktar sıfıra yuvarlanır (çağıran bunu reddeder).
    expect(convertQuantity('0.01', unit('G'), unit('KG')).isZero()).toBe(true);
    // Özel birim: 1 koli = 24 adet.
    expect(convertQuantity(3, { family: 'PIECE', ratio: 24 }, unit('PIECE')).toString()).toBe('72');
    expect(convertQuantity(36, unit('PIECE'), { family: 'PIECE', ratio: 24 }).toString()).toBe('1.5');
  });

  it('farklı ailelerde çevrim yapmaz', () => {
    expect(() => convertQuantity(1, unit('KG'), unit('L'))).toThrow(UnitMismatchError);
    expect(() => convertUnitPrice(1, unit('PIECE'), unit('G'))).toThrow(UnitMismatchError);
  });

  it('birim fiyatı ters yönde çevirir', () => {
    // 30 TL/kg = 3 kuruş/g.
    expect(convertUnitPrice(3000, unit('KG'), unit('G')).toString()).toBe('3');
    expect(convertUnitPrice(3, unit('G'), unit('KG')).toString()).toBe('3000');
    // 24'lük koli 480 TL ise adedi 20 TL.
    expect(convertUnitPrice(48000, { family: 'PIECE', ratio: 24 }, unit('PIECE')).toString()).toBe('2000');
  });

  it('çevrim örneğini ve miktarı Türkçe yazar', () => {
    expect(ratioExample(unit('KG'))).toBe('1 kg = 1.000 g');
    expect(ratioExample({ abbreviation: 'koli', family: 'PIECE', ratio: 24 })).toBe('1 koli = 24 adet');
    expect(formatQty(dec('1250.5'))).toBe('1.250,5');
    expect(formatQty(dec('-0.2500'))).toBe('-0,25');
    expect(formatQty(12)).toBe('12');
  });

  it('tutarı kuruşa yuvarlar; fiyat yoksa tutar da yoktur', () => {
    expect(valueOf(dec('2.5'), dec('3000'))).toBe(7500);
    expect(valueOf(dec('0.333'), dec('100'))).toBe(33);
    expect(valueOf(dec(5), null)).toBeNull();
  });
});

describe('hareket türleri', () => {
  it('giriş artı, çıkış eksi olmalı; sıfır hareket olmaz', () => {
    expect(signFits('PURCHASE', dec(1))).toBe(true);
    expect(signFits('PURCHASE', dec(-1))).toBe(false);
    expect(signFits('WASTE', dec(-1))).toBe(true);
    expect(signFits('WASTE', dec(1))).toBe(false);
    expect(signFits('ADJUSTMENT', dec(-3))).toBe(true);
    expect(signFits('ADJUSTMENT', dec(3))).toBe(true);
    expect(signFits('ADJUSTMENT', dec(0))).toBe(false);
  });

  it('50. aşamadan sonra ayrılmış tür kalmaz', () => {
    const reserved = Object.entries(MOVEMENT_TYPES)
      .filter(([, t]) => t.reserved)
      .map(([k]) => k);
    expect(reserved).toEqual([]);
    expect(MOVEMENT_TYPES.TRANSFER_REVERSAL.direction).toBe('BOTH');
  });
});

describe('kritik seviye', () => {
  it('seviyede ya da altında kritik sayılır; seviye yoksa ya da 0 ise izlenmez', () => {
    expect(isCritical(dec(5), dec(5))).toBe(true);
    expect(isCritical(dec('4.9'), dec(5))).toBe(true);
    expect(isCritical(dec('5.1'), dec(5))).toBe(false);
    expect(isCritical(dec(0), null)).toBe(false);
    expect(isCritical(dec(0), dec(0))).toBe(false);
  });

  it('yalnızca aşağı doğru geçişte bildirir', () => {
    expect(crossedBelowCritical(dec(8), dec(5), dec(5))).toBe(true);
    expect(crossedBelowCritical(dec(8), dec(6), dec(5))).toBe(false);
    // Zaten kritik: tekrar etmez.
    expect(crossedBelowCritical(dec(5), dec(3), dec(5))).toBe(false);
    // Yukarı çıkış bildirmez.
    expect(crossedBelowCritical(dec(3), dec(9), dec(5))).toBe(false);
    expect(crossedBelowCritical(dec(8), dec(0), null)).toBe(false);
  });
});

describe('stok kodu ve barkod', () => {
  it('sıradaki otomatik kodu üretir; elle girilen kodlara takılmaz', () => {
    expect(nextProductCode([])).toBe('ST000001');
    expect(nextProductCode(['ST000007', 'SUT-01', 'ST000002'])).toBe('ST000008');
    expect(nextProductCode(['ST1000000'])).toBe('ST1000001');
  });

  it('kodu ve barkodu düzeltir, uygunsuzu reddeder', () => {
    expect(normalizeCode('  süt-01 ')).toBe('SÜT-01');
    expect(normalizeCode('iki kelime')).toBeNull();
    expect(normalizeCode('')).toBeNull();
    expect(normalizeBarcode(' 8690 5260 1234 5 ')).toBe('8690526012345');
    expect(normalizeBarcode('12')).toBeNull();
    expect(normalizeBarcode('çğ123')).toBeNull();
    expect(splitBarcodes('869001; 869002,869003 | 869004')).toEqual(['869001', '869002', '869003', '869004']);
  });
});

describe('içe aktarma hücreleri', () => {
  it('sayıyı Türkçe ve noktalı yazımla okur', () => {
    expect(parseNumberCell('12,5')).toEqual(dec('12.5'));
    expect(parseNumberCell('1.250,75')).toEqual(dec('1250.75'));
    expect(parseNumberCell('12.5')).toEqual(dec('12.5'));
    expect(parseNumberCell('1.250.000')).toEqual(dec('1250000'));
    // Tek nokta ondalıktır: dışa aktarılan dosya geri okunabilsin.
    expect(parseNumberCell('2.125')).toEqual(dec('2.125'));
    expect(parseNumberCell(7)).toEqual(dec(7));
    expect(parseNumberCell('  ')).toBeNull();
    expect(parseNumberCell(null)).toBeNull();
    expect(parseNumberCell('on iki')).toBe('invalid');
    for (const bad of ['1,250.00', '12.34,50', '1..250,75', '5.0,00', '5 0,00', '5 0', '1 25', '1.250 000,5', '1,2,3']) expect(parseNumberCell(bad)).toBe('invalid');
    for (const good of ['1 250,75', '1\u00a0250,75', '1250,75', '1.250,75', '1 250.75', ' 1250.75 ']) expect(parseNumberCell(good)).toEqual(dec('1250.75'));
    for (const bad of ['5 0,00', '1TL2', '1₺2', '1TRY2', '1\n250', '1\t250', '₺5 TL', 'TL']) expect(parsePriceCell(bad)).toBe('invalid');
    for (const good of ['12 TL', '₺12', '12try', 'TL 12,00', '12\n']) expect(parsePriceCell(good)).toBe(1200);
    expect(parsePriceCell('₺ 1 250,75')).toBe(125075);
    expect(parsePriceCell('1.250 TL')).toBe(125000);
    expect(parseNumberCell('-1.250,75')).toEqual(dec('-1250.75'));
  });

  it('miktar eksi olamaz; fiyat kuruşa çevrilir', () => {
    expect(parseQuantityCell('-1')).toBe('invalid');
    expect(parseQuantityCell('2,12345')).toEqual(dec('2.1235'));
    expect(parsePriceCell('45,90 TL')).toBe(4590);
    expect(parsePriceCell(12.5)).toBe(1250);
    expect(parsePriceCell('')).toBeNull();
    expect(parsePriceCell('-3')).toBe('invalid');
    // Fiyatta nokta ve üç hane binliktir; menü fiyatı ve satış hedefi dosyasıyla aynı okunur.
    expect(['1.250', '1.250 TL', '12.750', '1.250.000', '1250.5', '1.250,50', '0.250'].map(parsePriceCell)).toEqual([125_000, 125_000, 1_275_000, 125_000_000, 125_050, 125_050, 25]);
  });

  it('ürün tipini Türkçe adından tanır', () => {
    expect(parseTypeCell('Hammadde')).toBe('RAW');
    expect(parseTypeCell('YARI MAMUL')).toBe('SEMI');
    expect(parseTypeCell('mamül')).toBe('FINISHED');
    expect(parseTypeCell('')).toBeNull();
    expect(parseTypeCell('içecek')).toBe('invalid');
  });
});
